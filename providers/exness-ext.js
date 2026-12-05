import { readFileSync } from 'node:fs';
import '../public/candles.js';
import { fail, norm } from './util.js';
import exness from './exness.js';

/* "Exness + history": Exness is the truth for every bar it has. When a request reaches back past the start of
   Exness's history, the older part is borrowed from cTrader (Pepperstone), moved by a measured price offset and,
   for H4/D1/W1, rebuilt on Exness's own fixed UTC grid with Candles.aggregate. Borrowed bars carry x:
     x = 1  derived from cTrader intraday bars (M1-H1 as they are, H4/D1/W1 rebuilt from H1)
     x = 2  derived from cTrader's own daily bars (before its hourly history starts, about 2011): the day boundary
            there is 17:00 New York, not 00:00 UTC, so open/close are approximate
   Only symbols listed in feed-offsets.json are borrowed (offset measured with tools/feed-compare.mjs).
   Live ticks, symbols and alerts come from Exness alone. */

const { Candles } = globalThis;
const SPAN = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
const INTRA = new Set(['M1', 'M5', 'M15', 'M30', 'H1']);
const CAP = { H4: 400, D1: 300, W1: 60 }; // buckets borrowed per request (each costs several cTrader calls)
const PER = { D1: 21, W1: 105 };          // typical H1 bars per bucket (23 h days, Sunday stub, weekends)
const dayKey = (t) => Math.floor((t + 43200) / 86400) * 86400; // UTC day that a cTrader 17:00-NY day mostly covers
const tag = (bars, x) => bars.map((b) => ({ ...b, volume: 0, x }));

export function loadOffsets(url, log = () => {}) {
  let raw = {};
  try { raw = JSON.parse(readFileSync(url, 'utf8')); } catch (e) { log('feed-offsets.json not usable:', e.message); }
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const o = typeof v === 'number' ? { offset: v } : v;
    if (Number.isFinite(o?.offset)) out[norm(k)] = { offset: o.offset, ct: norm(o.ct || k) };
  }
  return out;
}

export function makeExtended({ ex, getCt, offsets, log = () => {}, now = Date.now }) {
  const anchors = new Map();
  /* Where Exness's own history starts, per symbol+timeframe, learned the first time a request reaches past it.
     Later requests that end at or before that point skip Exness entirely: it can only answer with empty windows,
     and paging through those burns its rate limit for nothing. */
  const starts = new Map();
  async function anchorOf(sym, tf, exBars) {
    const k = `${sym}|${tf}`;
    if (exBars.length) anchors.set(k, exBars[0].time);
    if (!anchors.has(k)) {
      const b = await ex.bars(sym, tf, now(), 3);
      if (!b.length) throw fail(`No Exness ${tf} bar to align to`, 502);
      anchors.set(k, b[b.length - 1].time);
    }
    return anchors.get(k);
  }

  /* Up to n bars of cTrader strictly before beforeSec (ascending); ran = cTrader's history ran out first */
  async function pull(ct, sym, tf, beforeSec, n) {
    const out = new Map();
    let to = beforeSec * 1000 - 1, ran = false;
    while (out.size < n) {
      const b = (await ct.bars(sym, tf, to, Math.min(1000, n - out.size))).filter((x) => x.time < beforeSec);
      const before = out.size;
      for (const x of b) out.set(x.time, x);
      if (!b.length || out.size === before) { ran = true; break; }
      to = b[0].time * 1000 - 1;
    }
    return { bars: [...out.values()].sort((a, b) => a.time - b.time), ran };
  }

  async function borrow(ct, cfg, sym, tf, cut, need, exBars) {
    const sh = (b) => Candles.shift(b, -cfg.offset), span = SPAN[tf];
    if (INTRA.has(tf)) return tag(sh((await pull(ct, cfg.ct, tf, cut, need)).bars), 1);
    const anchor = await anchorOf(sym, tf, exBars), n = Math.min(need, CAP[tf]);
    if (tf === 'H4') {
      const { bars } = await pull(ct, cfg.ct, 'H1', cut, n * 4 + 8);
      return tag(Candles.aggregate(sh(bars), anchor, span).filter((b) => b.time + span <= cut).slice(-n), 1);
    }
    // D1 / W1: rebuild from H1 where cTrader has it, and from its own daily bars before that
    const { bars: h1, ran } = await pull(ct, cfg.ct, 'H1', cut, n * PER[tf] + 60);
    const agg = Candles.aggregate(sh(h1), anchor, span).filter((b) => b.time + span <= cut).slice(-n);
    const short = n - agg.length;
    let older = [];
    if (ran && short > 0) {
      const rawCut = agg.length ? agg[0].time : cut;
      if (tf === 'D1') {
        const { bars } = await pull(ct, cfg.ct, 'D1', rawCut - 43200, short + 5);
        const keyed = new Map(sh(bars).map((b) => [dayKey(b.time), { ...b, time: dayKey(b.time) }]));
        older = tag([...keyed.values()].sort((a, b) => a.time - b.time).filter((b) => b.time < rawCut).slice(-short), 2);
      } else {
        const { bars } = await pull(ct, cfg.ct, 'D1', rawCut - 43200, short * 5 + 10);
        const days = [...new Map(sh(bars).map((b) => [dayKey(b.time), { ...b, time: dayKey(b.time) }])).values()].sort((a, b) => a.time - b.time);
        older = tag(Candles.aggregate(days, anchor, span).filter((b) => b.time + span <= rawCut).slice(-short), 2);
      }
    }
    return older.concat(tag(agg, 1));
  }

  return {
    /* Accuracy check: the same window twice, Exness's own bars and bars rebuilt purely from cTrader (offset-shifted,
       on Exness's grid, exactly as borrowed history is made), so the two can be compared where both exist. */
    async compare(sym, tf, to, count) {
      const cfg = offsets[sym];
      if (!cfg) throw fail(`${sym} has no entry in feed-offsets.json`, 400);
      if (!SPAN[tf]) throw fail(`Unknown timeframe ${tf}`, 400);
      const ct = getCt();
      if (!ct) throw fail('cTrader is not available', 503);
      const exness = await ex.bars(sym, tf, to, count);
      if (!exness.length) return { exness, derived: [], offset: cfg.offset };
      const cut = exness[exness.length - 1].time + SPAN[tf];
      const derived = (await borrow(ct, cfg, sym, tf, cut, exness.length, exness)).filter((b) => b.time >= exness[0].time);
      return { exness, derived, offset: cfg.offset };
    },
    async bars(sym, tf, to, count) {
      const cfg = offsets[sym], sk = `${sym}|${tf}`, known = starts.get(sk);
      const before = cfg && count >= 50 && SPAN[tf] && known != null && Math.floor(to / 1000) <= known;
      const exBars = before ? [] : await ex.bars(sym, tf, to, count);
      // Exness returns fewer bars than asked only when its history has run out (count >= 50 keeps tiny live syncs out of this)
      if (!cfg || (!before && exBars.length >= count) || count < 50 || !SPAN[tf]) return exBars;
      if (exBars.length) starts.set(sk, Math.min(exBars[0].time, starts.get(sk) ?? Infinity));
      const ct = getCt();
      if (!ct) return exBars;
      const cut = exBars.length ? exBars[0].time : Math.floor(to / 1000);
      try {
        const older = await borrow(ct, cfg, sym, tf, cut, count - exBars.length, exBars);
        return older.filter((b) => b.time < cut).concat(exBars);
      } catch (e) {
        if (e.status >= 500) throw e; // cTrader still connecting or timed out: let the page retry
        log(`no borrowed history for ${sym} ${tf}: ${e.message}`);
        return exBars;
      }
    },
  };
}

export default function extended({ env, emit, status, log, base }) {
  const inner = exness({ env, emit, status, log });
  const offsets = loadOffsets(new URL('../feed-offsets.json', import.meta.url), log);
  const ctOk = !!(env.CT_CLIENT_ID && env.CT_CLIENT_SECRET && env.CT_ACCESS_TOKEN);
  let ct = null;
  const core = makeExtended({ ex: inner, getCt: () => ct, offsets, log });
  return {
    id: 'exness_ext', label: 'Exness + history', volume: false, tfs: inner.tfs,
    configured: inner.configured && ctOk,
    start() {
      inner.start();
      try { ct = base('ctrader'); } catch (e) { log('cTrader unavailable, no borrowed history:', e.message); }
    },
    ready: () => inner.ready(),
    symbols: () => inner.symbols(),
    bars: core.bars,
    compare: core.compare,
    watch: (s) => inner.watch(s),
    unwatch: (s) => inner.unwatch(s),
  };
}
