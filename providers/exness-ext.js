import { readFileSync } from 'node:fs';
import '../public/candles.js';
import { fail, norm } from './util.js';
import exness from './exness.js';

/* "Exness + <source>" (exness_ctrader, exness_oanda, exness_capital, exness_deriv): Exness is the truth for every
   bar it has. When a request reaches back past the start of Exness's history, the older part is borrowed from the
   other source, moved by a measured price offset and, for H4/D1/W1, rebuilt on Exness's own fixed UTC grid with
   Candles.aggregate. No source is special: each one has its own offsets in feed-offsets.json. Borrowed bars carry x:
     x = 1  derived from the source's intraday bars (M1-H1 as they are, H4/D1/W1 rebuilt from H1)
     x = 2  derived from the source's own daily bars (before its hourly history starts): its day boundary is not
            Exness's 00:00 UTC (for example 17:00 New York), so open/close there are approximate
   Volume: real Exness bars carry Exness's own volume; borrowed (x=1/x=2) bars carry the other source's own
   volume, summed across buckets when H4/D1/W1 are rebuilt. The two are never mixed within one bar.
   Only symbols listed for that source in feed-offsets.json are borrowed (offset measured with
   tools/feed-compare.mjs --src <source>). Live ticks, symbols and alerts come from Exness alone. */

const { Candles } = globalThis;
const SPAN = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
const INTRA = new Set(['M1', 'M5', 'M15', 'M30', 'H1']);
const CAP = { H4: 400, D1: 300, W1: 60 }; // buckets borrowed per request (each costs several source calls)
const PER = { D1: 21, W1: 105 };          // typical H1 bars per bucket (23 h days, Sunday stub, weekends)
const dayKey = (t) => Math.floor((t + 43200) / 86400) * 86400; // UTC day that a source's own day (e.g. 17:00 NY open) mostly covers
const has = (src, tf) => !src.tfs || src.tfs.includes(tf);       // a source may lack a timeframe (Deriv has no W1)
/* Borrowed bars keep the other source's own volume (Exness gives none of its own for them); only
   real Exness bars carry Exness volume. aggregate() already sums it across rebuilt H4/D1/W1 buckets. */
const tag = (bars, x) => bars.map((b) => ({ ...b, volume: b.volume || 0, x }));

export const BORROW_FROM = ['ctrader', 'oanda', 'capital', 'deriv'];
export const extId = (srcId) => `exness_${srcId}`;
export const LEGACY_IDS = { exness_ext: 'exness_ctrader' }; // the old name of "Exness + history"

/* feed-offsets.json, keyed by the EXNESS symbol, then by the source it is borrowed from:
     { "XAUUSD": { "ctrader": 0.065 }, "USTEC": { "oanda": { "offset": 1.5, "sym": "NAS100USD" } } }
   `sym` is the instrument's name on the source when it differs. The old forms still load and mean cTrader:
   { "XAUUSD": 0.065 } and { "USTEC": { "offset": 1.5, "ct": "US100" } }.
   Returns { sourceId: { SYMBOL: { offset, sym } } }. */
export function loadOffsets(url, log = () => {}) {
  let raw = {};
  try { raw = JSON.parse(readFileSync(url, 'utf8')); } catch (e) { log('feed-offsets.json not usable:', e.message); }
  const out = Object.fromEntries(BORROW_FROM.map((id) => [id, {}]));
  const put = (id, k, o) => { if (out[id] && Number.isFinite(o?.offset)) out[id][norm(k)] = { offset: o.offset, sym: norm(o.sym || o.ct || k) }; };
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number') put('ctrader', k, { offset: v });
    else if (v && typeof v === 'object' && 'offset' in v) put('ctrader', k, v);
    else if (v && typeof v === 'object') for (const [id, o] of Object.entries(v)) put(id.toLowerCase(), k, typeof o === 'number' ? { offset: o } : o);
  }
  return out;
}

export function makeExtended({ ex, getSrc, offsets, log = () => {}, now = Date.now, srcLabel = 'The source' }) {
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

  /* Up to n bars of the source strictly before beforeSec (ascending); ran = the source's history ran out first */
  async function pull(src, sym, tf, beforeSec, n) {
    const out = new Map();
    let to = beforeSec * 1000 - 1, ran = false;
    while (out.size < n) {
      const b = (await src.bars(sym, tf, to, Math.min(src.batch || 1000, n - out.size))).filter((x) => x.time < beforeSec);
      const before = out.size;
      for (const x of b) out.set(x.time, x);
      if (!b.length || out.size === before) { ran = true; break; }
      to = b[0].time * 1000 - 1;
    }
    return { bars: [...out.values()].sort((a, b) => a.time - b.time), ran };
  }

  async function borrow(src, cfg, sym, tf, cut, need, exBars) {
    const sh = (b) => Candles.shift(b, -cfg.offset), span = SPAN[tf];
    if (INTRA.has(tf)) {
      if (!has(src, tf)) throw fail(`${srcLabel} has no ${tf} bars`, 400);
      return tag(sh((await pull(src, cfg.sym, tf, cut, need)).bars), 1);
    }
    if (!has(src, 'H1')) throw fail(`${srcLabel} has no H1 bars to rebuild ${tf} from`, 400);
    const anchor = await anchorOf(sym, tf, exBars), n = Math.min(need, CAP[tf]);
    if (tf === 'H4') {
      const { bars } = await pull(src, cfg.sym, 'H1', cut, n * 4 + 8);
      return tag(Candles.aggregate(sh(bars), anchor, span).filter((b) => b.time + span <= cut).slice(-n), 1);
    }
    // D1 / W1: rebuild from H1 where the source has it, and from its own daily bars before that
    const { bars: h1, ran } = await pull(src, cfg.sym, 'H1', cut, n * PER[tf] + 60);
    const agg = Candles.aggregate(sh(h1), anchor, span).filter((b) => b.time + span <= cut).slice(-n);
    const short = n - agg.length;
    let older = [];
    if (ran && short > 0 && has(src, 'D1')) {
      const rawCut = agg.length ? agg[0].time : cut;
      if (tf === 'D1') {
        const { bars } = await pull(src, cfg.sym, 'D1', rawCut - 43200, short + 5);
        const keyed = new Map(sh(bars).map((b) => [dayKey(b.time), { ...b, time: dayKey(b.time) }]));
        older = tag([...keyed.values()].sort((a, b) => a.time - b.time).filter((b) => b.time < rawCut).slice(-short), 2);
      } else {
        const { bars } = await pull(src, cfg.sym, 'D1', rawCut - 43200, short * 5 + 10);
        const days = [...new Map(sh(bars).map((b) => [dayKey(b.time), { ...b, time: dayKey(b.time) }])).values()].sort((a, b) => a.time - b.time);
        older = tag(Candles.aggregate(days, anchor, span).filter((b) => b.time + span <= rawCut).slice(-short), 2);
      }
    }
    return older.concat(tag(agg, 1));
  }

  return {
    /* Accuracy check: the same window twice, Exness's own bars and bars rebuilt purely from the source (offset-shifted,
       on Exness's grid, exactly as borrowed history is made), so the two can be compared where both exist. */
    async compare(sym, tf, to, count) {
      const cfg = offsets[sym];
      if (!cfg) throw fail(`${sym} has no entry in feed-offsets.json`, 400);
      if (!SPAN[tf]) throw fail(`Unknown timeframe ${tf}`, 400);
      const src = getSrc();
      if (!src) throw fail(`${srcLabel} is not available`, 503);
      const exness = await ex.bars(sym, tf, to, count);
      if (!exness.length) return { exness, derived: [], offset: cfg.offset };
      const cut = exness[exness.length - 1].time + SPAN[tf];
      const derived = (await borrow(src, cfg, sym, tf, cut, exness.length, exness)).filter((b) => b.time >= exness[0].time);
      return { exness, derived, offset: cfg.offset };
    },
    async bars(sym, tf, to, count) {
      const cfg = offsets[sym], sk = `${sym}|${tf}`, known = starts.get(sk);
      const before = cfg && count >= 50 && SPAN[tf] && known != null && Math.floor(to / 1000) <= known;
      const exBars = before ? [] : await ex.bars(sym, tf, to, count);
      // Exness returns fewer bars than asked only when its history has run out (count >= 50 keeps tiny live syncs out of this)
      if (!cfg || (!before && exBars.length >= count) || count < 50 || !SPAN[tf]) return exBars;
      if (exBars.length) starts.set(sk, Math.min(exBars[0].time, starts.get(sk) ?? Infinity));
      const src = getSrc();
      if (!src) return exBars;
      const cut = exBars.length ? exBars[0].time : Math.floor(to / 1000);
      try {
        const older = await borrow(src, cfg, sym, tf, cut, count - exBars.length, exBars);
        return older.filter((b) => b.time < cut).concat(exBars);
      } catch (e) {
        if (e.status >= 500) throw e; // the source is still connecting or timed out: let the page retry
        log(`no borrowed history for ${sym} ${tf}: ${e.message}`);
        return exBars;
      }
    },
  };
}

/* Factory for one "Exness + <source>" provider. ctx.peek(id) reads another provider without starting it (label,
   configured); ctx.base(id) starts it on first use. */
export function exnessPlus(srcId, offsetsUrl = new URL('../feed-offsets.json', import.meta.url)) {
  return function extended({ env, emit, status, log, base, peek, cacheOf = (_, p) => p }) {
    const inner = cacheOf('exness', exness({ env, emit, status, log })); // same bar-cache entries as plain Exness
    const offsets = loadOffsets(offsetsUrl, log)[srcId] || {};
    const other = peek(srcId);
    let src = null;
    const core = makeExtended({ ex: inner, getSrc: () => src, offsets, log, srcLabel: other.label });
    return {
      id: extId(srcId), label: `Exness + ${other.label}`, borrow: other.label, volume: true, tickVolume: false, tfs: inner.tfs,
      get configured() { return inner.configured && !!other.configured; },
      get hidden() { return !Object.keys(offsets).length; }, // no symbol borrowed from this source: identical to plain Exness
      start() {
        inner.start();
        try { src = base(srcId); } catch (e) { log(`${other.label} unavailable, no borrowed history:`, e.message); }
      },
      ready: () => inner.ready(),
      symbols: () => inner.symbols(),
      digitsPaced: true, // inner's lane (see digits.js)
      digits: (s) => inner.digits(s), // the Exness decimals: its bars are what is shown, the borrowed ones are shifted onto them
      contract: (s) => inner.contract(s),
      bars: core.bars,
      compare: core.compare,
      watch: (s) => inner.watch(s),
      unwatch: (s) => inner.unwatch(s),
    };
  };
}
