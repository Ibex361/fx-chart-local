/* Other-timeframe series: one live series of the broker's own bars for every extra timeframe an indicator is calculated
   on (Calculation > Timeframe). No DOM and no globals of the page: everything it needs is passed to create(), so the
   tests drive it with fakes; the page wires it up in indicators-ui.js.

   Rules (candle_accuracy still holds: these are broker bars, never rebuilt from the chart's bars)
   - Loading: the newest bars of that timeframe, enough to cover the chart's loaded bars plus a warm-up (at most FIRST),
     sent as pri=low so the chart's own data never waits on them. Older bars are read the same way when the chart is
     scrolled to a time the series does not reach (at most CAP bars in all; a lower timeframe than the chart cannot go
     back as far, and the indicator shows nothing before its first bar).
   - Saved bars: like the chart's, the last SAVE_MAX bars are kept in IndexedDB (d.saved) and painted first; only the
     bars since the newest are then requested and merged with Candles.merge, so the broker's bars still win.
   - Live: every tick extends the newest bar (Candles.tick, the same rules as the chart). A new bar or a D1/W1 roll-over
     asks the broker for the exact bars; the newest bars are also re-read every SYNC_MS while the page is visible.
   - dirty = the first index that changed since the indicators last read the series; clean() resets it. */
(() => {
  'use strict';
  const FIXED = 14400, FIRST = 5000, CHUNK = 2000, CAP = 15000, WARM = 300, SYNC_MS = 30000, TTL = 7 * 864e5, SAVE_MAX = 5000, SAVE_MS = 15000, SETTLE_S = 20;

  /* d: src-independent hooks
       id() string for source + symbol + feed revision (everything changes when it does), q(tf) query string for /api/bars,
       span(tf) seconds, tfs() keys the source offers, api(url) -> json, saved { get, put } | null, now() ms, first() time (s)
       of the chart's oldest bar or 0, counts(m) how much a tick adds to the volume, visible(), notify(tf, from),
       later(fn, ms) (setTimeout), auto (false: no timers, for tests). */
  function create(d) {
    const C = globalThis.Candles, map = new Map(), later = d.later || ((f, ms) => setTimeout(f, ms));
    const now = d.now || Date.now;
    let base = '';

    const kill = (s) => { s.dead = true; if (s.t) clearTimeout(s.t); };
    const check = () => { // another symbol, source or feed revision: nothing here belongs to the chart any more
      const id = d.id();
      if (id === base) return;
      for (const s of map.values()) kill(s);
      map.clear(); base = id;
    };
    const skey = (s) => `m|${base}|${s.tf}`;
    const url = (s, extra) => `/api/bars?${d.q(s.tf)}&${extra}&pri=low`;

    function persist(s) {
      s.saveDirty = false;
      if (!d.saved || !s.synced || !s.bars.length) return;
      d.saved.put(skey(s), { v: 1, at: now(), born: s.born, buf: C.pack(s.bars.slice(-SAVE_MAX)) });
    }

    async function load(s) {
      try {
        let old = null;
        const rec = d.saved ? await d.saved.get(skey(s)) : null;
        if (s.dead) return;
        const t0 = rec && rec.v === 1 ? rec.born || rec.at : 0;
        if (t0 && now() - t0 < TTL) old = C.unpack(rec.buf);
        s.born = old ? t0 : now();
        const t = now() / 1000, first = d.first() || t;
        const need = Math.min(FIRST, Math.max(500, Math.ceil((t - first) / s.span) + WARM + 2));
        if (old) { s.bars = old; s.ready = true; d.notify(s.tf, 0); } // instant: the broker's newest bars follow below
        const count = old ? C.deltaCount(old[old.length - 1].time, t, s.span) : need;
        let { bars } = await d.api(url(s, `count=${count}`));
        if (s.dead) return;
        if (old && C.joins(old, bars)) bars = C.merge(old, bars, false).candles;
        else if (old && count < need) ({ bars } = await d.api(url(s, `count=${need}`))); // saved bars do not reach the broker's window
        if (s.dead) return;
        if (!bars.length) throw Object.assign(new Error('No data'), { status: 404 });
        s.bars = bars; s.ready = true; s.synced = true; s.err = ''; s.dirty = 0;
        persist(s); d.notify(s.tf, 0);
      } catch (e) {
        if (s.dead) return;
        s.err = e.message || 'No data'; s.ready = s.bars.length > 0;
        d.notify(s.tf, 0);
        if (!e.status || e.status >= 500) later(() => { if (!s.dead) s.p = load(s); }, 3000); // transient: try again quietly
      }
    }

    /* Re-read the newest bars and merge them (coalesced, at least 3 s apart, like the chart's own sync). */
    function sync(s, delay = 0, count = 3) {
      s.count = Math.max(s.count || 3, count);
      if (s.t) return;
      s.t = later(() => { s.t = 0; run(s); }, Math.max(delay, s.syncAt + 3000 - now()));
    }
    async function run(s) {
      if (s.dead || !s.synced || !d.visible()) return;
      if (s.busy) { s.again = true; return; }
      s.busy = true; s.syncAt = now();
      const count = s.count || 3; s.count = 3;
      try {
        const { bars } = await d.api(url(s, `count=${count}`));
        if (s.dead || !bars.length) return;
        const res = C.merge(s.bars, bars, now() - s.tickAt < 15000, now() / 1000 - (s.tf === 'MN1' ? 31 * 86400 : s.span) - SETTLE_S);
        if (res.changed) {
          const was = s.bars, now2 = res.candles; // the first bar that really differs: only that far back is recomputed
          let from = now2.length;
          for (let i = Math.max(0, now2.findIndex((c) => c.time >= bars[0].time)); i < now2.length; i++) {
            const a = was[i], b = now2[i];
            if (!a || a.time !== b.time || a.open !== b.open || a.high !== b.high || a.low !== b.low || a.close !== b.close || a.volume !== b.volume) { from = i; break; }
          }
          s.bars = now2; s.dirty = Math.min(s.dirty, from); s.saveDirty = true;
          d.notify(s.tf, from);
        }
      } catch (e) { if (!s.dead && (!e.status || e.status >= 500)) sync(s, 5000, count); }
      finally { s.busy = false; if (s.again) { s.again = false; sync(s); } }
    }

    /* The series of a timeframe (started on first use), or null when the source does not offer it. */
    function get(tf) {
      check();
      let s = map.get(tf);
      if (!s) {
        if (!d.tfs().includes(tf)) return null;
        s = { tf, span: d.span(tf), bars: [], ready: false, err: '', synced: false, busy: false, again: false, more: false, exhausted: false, dead: false, dirty: Infinity, born: 0, syncAt: 0, tickAt: 0, saveDirty: false, t: 0, count: 3, p: null };
        map.set(tf, s);
        s.p = load(s);
      }
      return s;
    }
    /* Only these timeframes stay; the others are dropped (their bars are already saved). */
    function want(tfs) {
      for (const [tf, s] of [...map]) if (!tfs.includes(tf)) { if (s.saveDirty) persist(s); kill(s); map.delete(tf); }
    }
    const clean = (tf) => { for (const s of tf ? [map.get(tf)] : map.values()) if (s) s.dirty = Infinity; }; // tf: only that series

    /* A live tick (m = { t ms, b bid, n volume }): extends the newest bar of every series that has the broker's bars. */
    function tick(m) {
      for (const s of map.values()) {
        if (!s.synced || s.dead) continue;
        const r = C.tick(s.bars, C.spanOf(s.tf, s.bars[s.bars.length - 1].time), s.span <= FIXED, m.t / 1000, m.b, d.counts(m));
        if (r === C.NONE) continue;
        s.tickAt = now(); s.saveDirty = true; s.dirty = Math.min(s.dirty, s.bars.length - 1);
        if (r === C.NEXT) sync(s, 800); else if (r === C.NEW) sync(s, 2000); // the bar that just closed gets its exact broker OHLC
      }
    }
    const syncAll = () => { for (const s of map.values()) if (s.synced) sync(s); };
    const persistAll = () => { for (const s of map.values()) if (s.saveDirty) persist(s); };

    /* Make sure the series reach back to time t (s): older bars are read until they do, the broker has no more, or CAP. */
    async function cover(t) {
      check();
      for (const s of map.values()) {
        while (!s.dead && s.synced && !s.more && !s.exhausted && s.bars.length && s.bars.length < CAP && s.bars[0].time > t - WARM * s.span) {
          s.more = true;
          try {
            const { bars } = await d.api(url(s, `count=${CHUNK}&to=${s.bars[0].time * 1000 - 1}`));
            if (s.dead) break;
            const older = bars.filter((b) => b.time < s.bars[0].time);
            if (!older.length) { s.exhausted = true; break; }
            s.bars = older.concat(s.bars); s.dirty = 0; s.saveDirty = true;
            d.notify(s.tf, 0);
          } catch { break; } finally { s.more = false; }
        }
      }
    }

    if (d.auto !== false) {
      setInterval(() => { if (d.visible()) for (const s of map.values()) if (s.synced && now() - s.syncAt >= SYNC_MS - 1000) sync(s); }, 5000);
      setInterval(persistAll, SAVE_MS);
    }
    return { get, want, clean, tick, cover, syncAll, persistAll, when: (tf) => map.get(tf)?.p, tfs: () => [...map.keys()] };
  }

  globalThis.Mtf = { create };
})();
