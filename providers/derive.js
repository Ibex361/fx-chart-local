import '../public/candles.js';
import { fail } from './util.js';

/* Timeframes a broker does not serve are built from its smaller bars, the way TradingView's Advanced Charts does when a
   datafeed lists a resolution only in supported_resolutions: from the closest smaller one, and never a daily, weekly or
   monthly bar from intraday bars (a month is built from daily bars). A timeframe the broker serves itself is always read
   from the broker (candle_accuracy), so what is built here depends on the source:
     2m, 3m   from 1m bars, on the minute grid (every session starts on a whole minute, and 60 is a multiple of both)
     2h       from 1h bars, as the two halves of the broker's own 4h bars, so a 2h bar never straddles the broker's 4h grid
              (OANDA's day starts at 17:00 New York, which moves with daylight saving time; Exness' grid is UTC)
     monthly  from daily bars, one per calendar month of the trading day, named by its first trading day (TradingView: bars
              of a month or longer are anchored to the start of the year)
   The page sees ordinary bars: it syncs them, ticks extend the newest one, and the bar cache sits below this layer, so the
   closed base bars are cached once and shared by every timeframe built from them. */

const { Candles } = globalThis;
export const PLAN = {
  M2: { base: 'M1', per: 2, rule: 'grid' },
  M3: { base: 'M1', per: 3, rule: 'grid' },
  H2: { base: 'H1', per: 2, rule: 'nest', parent: 'H4' },
  MN1: { base: 'D1', per: 31, rule: 'month', max: 240 }, // 20 years a request; older months come with the page's older-bars request
};

const order = (tfs) => [...new Set(tfs)].sort((a, b) => (Candles.SPAN[a] || 1e9) - (Candles.SPAN[b] || 1e9));

/* Wrap a provider (in place, like the bar cache): its tfs gains the timeframes it can build, and bars() builds them. */
export function derive(p) {
  const native = new Set(p.tfs);
  const built = Object.keys(PLAN).filter((tf) => !native.has(tf) && native.has(PLAN[tf].base) && (!PLAN[tf].parent || native.has(PLAN[tf].parent)));
  if (!built.length) return p;
  const raw = p.bars.bind(p), batch = Math.max(50, Math.min(p.batch || 1000, 1000));

  /* Base bars of timeframe tf up to toMs, newest first in chunks, until done(bars) says enough (bars ascending) or the
     broker's history ran out. Returns { bars, ran }. */
  async function pull(sym, tf, toMs, want, done) {
    const got = new Map();
    let to = toMs, ran = false;
    for (;;) {
      const rows = await raw(sym, tf, to, Math.min(batch, Math.max(1, want - got.size)));
      const before = got.size;
      for (const b of rows) got.set(b.time, b);
      if (!rows.length || got.size === before) { ran = true; break; }
      const bars = [...got.values()].sort((a, b) => a.time - b.time);
      if (done(bars) || got.size >= want) return { bars, ran: false };
      to = bars[0].time * 1000 - 1;
    }
    return { bars: [...got.values()].sort((a, b) => a.time - b.time), ran };
  }

  async function build(sym, tf, to, count) {
    const plan = PLAN[tf], n = Math.max(1, Math.min(count, plan.max || count));
    const want = plan.per * (n + 1) + plan.per; // an upper bound: stops as soon as n + 1 buckets exist
    let base, ran, rule;
    if (plan.rule === 'grid') {
      const span = Candles.SPAN[tf];
      rule = Candles.gridRule(0, span);
      ({ bars: base, ran } = await pull(sym, plan.base, to, want, (b) => Candles.fold(b, rule).length > n));
    } else if (plan.rule === 'month') {
      rule = Candles.monthRule();
      ({ bars: base, ran } = await pull(sym, plan.base, to, want * 2, (b) => Candles.fold(b, rule).length > n));
    } else {
      ({ bars: base, ran } = await pull(sym, plan.base, to, want, (b) => b.length >= want));
      if (!base.length) return [];
      const lo = base[0].time, parents = await pull(sym, plan.parent, to, 5000, (b) => b[0].time <= lo);
      if (!parents.bars.length) throw fail(`No ${plan.parent} bar to align ${tf} to`, 502);
      rule = Candles.nestRule(parents.bars, Candles.SPAN[tf]);
    }
    let out = Candles.fold(base, rule);
    if (!ran && out.length > 1) out = out.slice(1); // the first bucket may start before the bars we have
    return out.slice(-n);
  }

  p.native = [...native];
  p.tfs = order([...native, ...built]);
  p.built = built;
  p.bars = (sym, tf, to, count) => (native.has(tf) ? raw(sym, tf, to, count) : PLAN[tf] && built.includes(tf) ? build(sym, tf, to, count) : raw(sym, tf, to, count));
  return p;
}
