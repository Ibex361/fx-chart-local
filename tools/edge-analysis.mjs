/* Pure helpers for tools/edge-check.mjs: build one-minute bars from live ticks the way the chart does, and compare
   their open / high / low / close with the bars the broker stores. No network, so the tests can import it.

   An event is a tick { arr, ts, b } or, for a source with live bars, { arr, bar } (the broker's own forming bar,
   bar = { time (s), open, high, low }). Events are given in the order they arrived. A tick is { arr, ts, b }: arr = when it reached this computer (ms), ts = the broker's own time for it (ms, or
   undefined when the source does not send one), b = the bid. Ticks are given in arrival order.

   Three ways of choosing the minute a tick belongs to:
     chart    what the server does: the broker's time if it is plausibly "now" (within 2 minutes), else arrival time
     arrival  always the arrival time (what the chart did for cTrader before it asked for tick times)
     broker   always the broker's time (ticks without one are left out)
     trendbar the chart's rule, and the broker's live bars applied on top (Candles.liveBar), as the page now does */
import '../public/candles.js';

const { Candles } = globalThis;
export const TOL = 1e-7;
export const MODES = ['chart', 'arrival', 'broker', 'trendbar'];

export function bucketMs(tick, mode) {
  if (mode === 'arrival') return tick.arr;
  if (mode === 'broker') return Number.isFinite(tick.ts) ? tick.ts : undefined;
  return Number.isFinite(tick.ts) && Math.abs(tick.ts - tick.arr) < 120000 ? tick.ts : tick.arr;
}

/* Run the ticks through the chart's own candle engine (public/candles.js), starting from an empty bar one minute
   before firstMinute (seconds). Returns Map(minute start in s -> bar). A tick that belongs to a bar that has already
   closed is ignored, exactly as in the chart. */
export function buildBars(ticks, mode, firstMinute) {
  const seed = firstMinute - 60, candles = [{ time: seed, open: 0, high: 0, low: 0, close: 0, volume: 0 }];
  for (const k of ticks) {
    if (k.bar) { if (mode === 'trendbar') Candles.liveBar(candles, k.bar); continue; }
    const ms = bucketMs(k, mode);
    if (ms === undefined) continue;
    const t = ms / 1000;
    Candles.tick(candles, 60, true, t, k.b, false);
  }
  return new Map(candles.filter((c) => c.time >= firstMinute).map((c) => [c.time, c]));
}

const off = (a, b) => !(Math.abs(a - b) < TOL);

/* rows: [{ minute, broker, local }] with broker / local = { open, high, low, close } (local may be missing).
   Returns the same rows with the differences (local - broker), and counts of the minutes that differ. */
export function compareEdges(rows) {
  const out = rows.map((r) => {
    if (!r.broker || !r.local) return { ...r, missing: true };
    const d = {};
    for (const f of ['open', 'high', 'low', 'close']) d[f] = r.local[f] - r.broker[f];
    return { ...r, diff: d, missing: false };
  });
  const used = out.filter((r) => !r.missing);
  const count = (f) => used.filter((r) => off(r.local[f], r.broker[f])).length;
  return {
    rows: out, n: used.length,
    open: count('open'), close: count('close'), high: count('high'), low: count('low'),
    any: used.filter((r) => ['open', 'high', 'low', 'close'].some((f) => off(r.local[f], r.broker[f]))).length,
  };
}

/* How often a broker bar opens exactly at the previous broker bar's close (consecutive bars only). */
export function continuity(bars) {
  let pairs = 0, same = 0;
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].time !== bars[i - 1].time + 60) continue;
    pairs++;
    if (!off(bars[i].open, bars[i - 1].close)) same++;
  }
  return { pairs, same };
}

/* Does the broker's open equal the first price of its minute, or the last price of the minute before it?
   Judged on the broker's own tick times when the source sends them, otherwise on arrival times. */
export function openRule(ticks, brokerBars, firstMinute, minutes) {
  const mode = ticks.some((k) => Number.isFinite(k.ts)) ? 'broker' : 'arrival';
  const first = new Map(), last = new Map();
  for (const k of ticks) {
    const ms = bucketMs(k, mode);
    if (ms === undefined) continue;
    const m = Math.floor(ms / 60000) * 60;
    if (!first.has(m)) first.set(m, k.b);
    last.set(m, k.b);
  }
  let n = 0, isFirst = 0, isPrevLast = 0, neither = 0;
  for (let i = 0; i < minutes; i++) {
    const m = firstMinute + i * 60, b = brokerBars.get(m);
    if (!b || !first.has(m) || !last.has(m - 60)) continue;
    n++;
    const f = !off(b.open, first.get(m)), p = !off(b.open, last.get(m - 60));
    if (f) isFirst++;
    if (p) isPrevLast++;
    if (!f && !p) neither++;
  }
  return { mode, n, isFirst, isPrevLast, neither };
}

const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n - 1 >> 1] + s[n >> 1]) / 2) : NaN; };

/* How the broker's tick time compares with the arrival time (arr - ts, ms). */
export function timing(ticks) {
  const lags = ticks.filter((k) => Number.isFinite(k.ts)).map((k) => k.arr - k.ts);
  return {
    total: ticks.length, withTime: lags.length,
    median: med(lags), min: lags.length ? Math.min(...lags) : NaN, max: lags.length ? Math.max(...lags) : NaN,
  };
}

/* The plain-words conclusion. cmp = { chart, arrival, broker, trendbar } results of compareEdges; tm = timing(); rule = openRule(); liveBars = how many live bar updates arrived. */
export function verdict(cmp, tm, rule, liveBars = 0) {
  const lines = [];
  if (!tm.total) return ['No ticks arrived, so nothing can be compared. Run it again while the market is open.'];
  if (!tm.withTime) {
    lines.push('The source sends no time with its ticks, so the chart can only place a tick by when it reaches this device.');
  } else {
    lines.push(`The source does send tick times (${tm.withTime} of ${tm.total} ticks). A tick reaches this device a median of ${Math.round(tm.median)} ms after its broker time (range ${Math.round(tm.min)} to ${Math.round(tm.max)} ms).`);
    if (tm.min < -1500) lines.push('Some ticks arrive BEFORE their broker time: this device\'s clock is behind the broker\'s by about that much.');
    else if (tm.median > 1500) lines.push('Ticks arrive well after their broker time, so placing them by arrival would put the last prices of a minute into the next bar.');
  }
  const c = cmp.chart;
  if (!c || !c.n) { lines.push('No complete minute could be compared.'); return lines; }
  if (c.open === 0 && c.close === 0) lines.push(`RESULT: as the chart builds bars now, the open and the close matched the broker's in all ${c.n} minutes. No gap should appear.`);
  else lines.push(`RESULT: as the chart builds bars now, the open differs from the broker's in ${c.open} of ${c.n} minutes and the close in ${c.close}. Those are the gaps you see for a few seconds, until the next broker sync repairs them.`);
  if (cmp.trendbar?.n && liveBars) {
    lines.push(`With the broker's own live bar applied on top (what the chart does with cTrader now): open ${cmp.trendbar.open} and close ${cmp.trendbar.close} mismatches out of ${cmp.trendbar.n} minutes (${liveBars} live bar updates received).`);
  } else if (cmp.trendbar) {
    lines.push('No live bars arrived from this source, so that way of building bars was not tested.');
  }
  if (cmp.arrival && cmp.broker?.n && tm.withTime) {
    lines.push(`For comparison: placing ticks by arrival time gives ${cmp.arrival.open} open / ${cmp.arrival.close} close mismatches, placing them by broker time gives ${cmp.broker.open} / ${cmp.broker.close}.`);
  }
  if (rule.n) {
    lines.push(`The broker's open equals the first price of its minute in ${rule.isFirst} of ${rule.n} minutes, and the last price of the minute before in ${rule.isPrevLast}${rule.neither ? `; neither in ${rule.neither} (a price we did not receive)` : ''} (judged on ${rule.mode} time).`);
  }
  if (c.open || c.close) {
    if (tm.withTime && cmp.broker?.n && cmp.broker.open + cmp.broker.close === 0) lines.push('Placing ticks by the broker\'s time removes every mismatch, so the cause is tick placement, not missing prices.');
    else if (tm.withTime && cmp.broker?.n && cmp.broker.open + cmp.broker.close > 0) lines.push('Even by the broker\'s time some opens or closes differ, so the stream itself skips or reorders some prices; only the broker sync can repair those.');
    else if (!tm.withTime) lines.push('Without tick times the cause may be tick placement or skipped prices; this source needs its tick times switched on to tell them apart.');
  }
  return lines;
}
