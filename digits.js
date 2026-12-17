import { withPriority } from './providers/util.js';

/* A symbol's own price decimals, sent with /api/bars (decision price_decimals). Never makes the bars wait for long: the
   answer is null when the source does not say, fails, or is later than `ms`. The source keeps its answer (memo), so the
   next request has it, and the page reads decimals from the bars meanwhile.
   A source whose decimals share the paced request lane with its candles (digitsPaced: Exness) is asked after the bars,
   at low priority, and the bars do not wait for it at all: asked first, it took a lane slot (about 400 ms) in front of
   the bars' second page. A failure is logged once per symbol. */
export function createDigits({ log = () => {}, ms = 4000 } = {}) {
  const logged = new Set();
  function ask(p, sym, wait) {
    if (!p.digits) return Promise.resolve(null);
    let t;
    const late = new Promise((ok) => { t = setTimeout(() => ok(null), wait); });
    const got = Promise.resolve().then(() => p.digits(sym)).catch((e) => {
      if (!logged.has(`${p.id}:${sym}`)) { logged.add(`${p.id}:${sym}`); log(`[${p.id}] decimals of ${sym} unknown: ${e.message}`); }
      return null;
    });
    return Promise.race([got, late]).then((d) => { clearTimeout(t); return Number.isInteger(d) ? d : null; });
  }
  return {
    ask,
    /* { bars, digits } for loadBars() = the source's bars call */
    async withBars(p, sym, loadBars) {
      if (!p.digitsPaced) {
        const d = ask(p, sym, ms); // alongside the bars: nothing queues behind it
        const bars = await loadBars();
        return { bars, digits: await d };
      }
      const bars = await loadBars();
      return { bars, digits: await withPriority('low', () => ask(p, sym, 0)) }; // only an answer that is already there
    },
  };
}
