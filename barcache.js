import { gzipSync, gunzipSync } from 'node:zlib';

/* Closed-bar cache for the broker history calls, stored in a key-value store (Cloudflare R2, see r2.js).
   Nothing is kept in this process: not a bar, not a chunk. The store is the cache.

   How a request is served (provider.bars(sym, tf, to, count), wrapped by wrap()):
   - Under MIN_COUNT bars (live syncs) it goes straight to the broker, so the newest bars are never cached.
   - Time is cut into chunks of CH bars (chunk i = bar times [i*W, (i+1)*W), W = CH bar lengths). A chunk is "final"
     once it ended more than two bar lengths plus SETTLE seconds ago, so every bar in it has closed and the broker's
     history call has settled. Only final chunks are stored.
   - The newest part (after the last final chunk) always comes from the broker. Older parts are read from the store,
     newest chunk first. A chunk that is missing is fetched from the broker (one call for a run of missing chunks)
     and stored, but only when the broker's own answer proves the chunk complete: it returned a bar from before the
     chunk started. A chunk that cannot be proven (start of history, provider limit) is used but not stored, and the
     rest of the request goes to the broker exactly as if there were no cache.
   - Same answer as the broker would give: the newest `count` bars up to `to`, ascending.
   - If the store is slow or down, requests fall back to the broker and the cache pauses for PAUSE_MS. */

const SPAN = { M1: 60, M2: 120, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400, W1: 604800 }; // no MN1: a monthly series is a few hundred bars and is cheap to ask for
export const CH = 500;      // bars per stored chunk
const MIN_COUNT = 50;       // smaller requests are live syncs
const SETTLE = 30;          // s a closed bar needs before the broker's number is final
const BATCH = 4;            // chunks read from the store at once (and the most chunks one broker call refills)
const MAX_CHUNKS = 40;      // chunks walked per request before the broker serves the rest
const PAUSE_MS = 60000;
const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');

export const encode = (bars) => gzipSync(JSON.stringify(bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume || 0])));
export function decode(buf) {
  const rows = JSON.parse(gunzipSync(buf));
  if (!Array.isArray(rows)) throw new Error('bad chunk');
  return rows.map((r) => {
    if (!Array.isArray(r) || r.length !== 6 || !r.every(Number.isFinite)) throw new Error('bad chunk');
    return { time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] };
  });
}

export function createBarCache({ store, log = () => {}, now = Date.now }) {
  const stats = { hit: 0, miss: 0, fill: 0, put: 0, bypass: 0, corrupt: 0, errors: 0, paused: false };
  const pending = new Set(), flights = new Map();
  let fails = 0, downUntil = 0;

  const good = () => { fails = 0; };
  const bad = (e) => {
    stats.errors++;
    if (++fails >= 3) { fails = 0; downUntil = now() + PAUSE_MS; log(`store unreachable (${e.message}); cache paused for ${PAUSE_MS / 1000} s`); }
    else if (stats.errors === 1) log('store error:', e.message);
  };
  const usable = () => now() >= downUntil;
  const once = (k, fn) => {
    if (flights.has(k)) return flights.get(k);
    const p = fn().finally(() => flights.delete(k));
    flights.set(k, p);
    return p;
  };

  async function read(key, a, b) {
    if (!usable()) return null;
    try {
      const buf = await store.get(key);
      good();
      if (!buf) { stats.miss++; return null; }
      try {
        const bars = decode(buf);
        if (bars.every((x) => x.time >= a && x.time < b)) { stats.hit++; return bars; }
      } catch { /* falls through */ }
      stats.corrupt++; // unreadable or foreign content: treat as missing, the refill overwrites it
      return null;
    } catch (e) { bad(e); return null; }
  }
  function write(key, bars) {
    if (!usable()) return;
    const p = (async () => {
      try { await store.put(key, encode(bars)); stats.put++; good(); } catch (e) { bad(e); }
    })();
    pending.add(p);
    p.finally(() => pending.delete(p));
  }

  async function serve(scope, prov, raw, sym, tf, to, count) {
    const span = SPAN[tf];
    if (!span || !(count >= MIN_COUNT)) { stats.bypass++; return raw(sym, tf, to, count); }
    const W = span * CH, toSec = Math.floor(to / 1000);
    const lastFinal = Math.floor((Math.floor(now() / 1000) - 2 * span - SETTLE) / W) - 1, tailFrom = (lastFinal + 1) * W;
    const key = (i) => `bars/v1/${safe(scope)}/${safe(sym)}/${tf}/${i}.gz`;
    const maxRun = Math.max(1, Math.min(BATCH, Math.floor(((prov.batch || 5000) - 2) / CH))); // a provider may cap one call
    const got = new Map();
    const add = (bars) => { for (const b of bars) if (b.time <= toSec && !got.has(b.time)) got.set(b.time, b); };
    const out = () => [...got.values()].sort((x, y) => x.time - y.time).slice(-count);

    // 1. the newest bars: always from the broker
    if (toSec >= tailFrom) {
      const k = Math.min(count, Math.ceil((toSec - tailFrom) / span) + 3);
      const rows = await raw(sym, tf, to, k);
      add(rows);
      if (got.size >= count || rows.length < k) return out();
    }

    // 2. older bars: chunks from the store, missing ones refilled from the broker
    let need = count - got.size, i = Math.min(Math.floor(toSec / W), lastFinal), walked = 0, stop = false, exhausted = false;
    const take = (bars) => { add(bars); need = count - got.size; };
    while (need > 0 && !stop && i >= 0 && walked < MAX_CHUNKS) {
      const ids = [];
      for (let n = 0; n < BATCH && i - n >= 0; n++) ids.push(i - n);
      const have = await Promise.all(ids.map((ix) => read(key(ix), ix * W, ix * W + W)));
      for (let n = 0; n < ids.length && need > 0 && !stop;) {
        if (have[n]) { take(have[n]); n++; walked++; continue; }
        let m = n + 1;
        while (m < ids.length && !have[m] && m - n < maxRun) m++;
        const run = ids.slice(n, m), k = run.length * CH + 2;
        const rows = await once(`${scope}|${sym}|${tf}|${run[0]}|${run.length}`, () => raw(sym, tf, (run[0] + 1) * W * 1000 - 1, k));
        stats.fill++;
        let minT = Infinity;
        for (const b of rows) if (b.time < minT) minT = b.time;
        for (const ix of run) {
          const a = ix * W, bars = rows.filter((x) => x.time >= a && x.time < a + W);
          take(bars);
          if (rows.length && minT < a) write(key(ix), bars); // proven complete (even when empty, e.g. a weekend)
          else { stop = true; exhausted = !rows.length; break; } // history starts here, or a provider limit: stop reading chunks
        }
        n = m; walked += run.length;
      }
      i -= ids.length;
    }

    // 3. whatever is still missing goes to the broker, as it would without a cache
    if (need > 0 && !exhausted) {
      let oldest = Infinity;
      for (const t of got.keys()) if (t < oldest) oldest = t;
      add(await raw(sym, tf, got.size ? oldest * 1000 - 1 : to, need));
    }
    return out();
  }

  return {
    /* Replace provider.bars with the cached version. scope names the account the bars come from (demo and live,
       or two Exness account types, can differ), so one store can serve several setups. */
    wrap(scope, prov) {
      const raw = prov.bars.bind(prov);
      prov.bars = (sym, tf, to, count) => serve(scope, prov, raw, sym, tf, to, count);
      return prov;
    },
    stats: () => ({ ...stats, paused: !usable() }),
    flush: () => Promise.allSettled([...pending]),
  };
}
