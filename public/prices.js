/* How many decimals a price is shown with, and price text that never turns into "1e-7". Pure: loaded by the page, by
   the server (alert text) and by the tests.

   The broker knows a symbol's decimals (cTrader digits, OANDA displayPrecision, Deriv pip_size, Capital.com
   decimalPlacesFactor, Exness point_digits), exactly as TradingView's datafeed supplies pricescale (10^decimals). The
   page uses that number. Reading decimals from the bars is only the fallback for a source that does not say. */
(() => {
  const MAX = 12; // the most decimals anything here shows; a price has about 12 significant digits, so more is float noise

  /* Decimals needed to write v exactly, ignoring float noise: 1.1000000000000001 -> 1, 0.00001234 -> 8, 1e-7 -> 7 */
  function decimalsOf(v, max = MAX) {
    if (!Number.isFinite(v)) return 0;
    const [m, e = '0'] = Math.abs(v).toPrecision(12).split('e');
    const frac = (m.split('.')[1] || '').replace(/0+$/, '').length;
    return Math.max(0, Math.min(max, frac - +e));
  }

  /* A broker's decimals if it is a usable whole number, else null */
  const valid = (d) => (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= MAX ? d : null);

  /* A broker's price step (0.0001, 1e-8) -> decimals (4, 8). Null unless the step is a power of ten at most 1. */
  function fromStep(step) {
    const x = +step;
    if (!(x > 0 && x <= 1)) return null;
    const d = Math.round(-Math.log10(x));
    return Math.abs(x * 10 ** d - 1) < 1e-9 ? valid(d) : null;
  }

  /* Fallback: the decimals the bars themselves need (open, high, low and close of the newest bars). At least `min`, so
     a price that happens to end in zeros still shows its usual decimals; at most `max`. */
  function infer(bars, { min = 2, max = 10, tail = 200 } = {}) {
    let d = 0;
    for (const c of (bars || []).slice(-tail)) for (const v of [c.open, c.high, c.low, c.close]) d = Math.max(d, decimalsOf(v, max));
    return Math.min(max, Math.max(min, d));
  }

  /* The decimals to use: the broker's when it gave one, else read from the bars */
  const pick = (known, bars) => valid(known) ?? infer(bars);

  /* A price as plain decimal text, never in exponent form, with no more decimals than it has: 1e-7 -> "0.0000001" */
  function plain(v) {
    if (!Number.isFinite(v)) return String(v);
    return v.toFixed(Math.min(100, decimalsOf(v)));
  }

  /* An input's step for a price with d decimals: 8 -> "0.00000001" */
  const step = (d) => (d > 0 ? `0.${'0'.repeat(d - 1)}1` : '1');

  globalThis.Prices = { MAX, decimalsOf, valid, fromStep, infer, pick, plain, step };
})();
