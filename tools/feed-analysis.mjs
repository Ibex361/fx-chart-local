/* Pure analysis functions for comparing two brokers' candle feeds (no network, no DOM).
   Bars are { time (s), open, high, low, close }. "a" is the feed to be transformed (cTrader/Pepperstone),
   "b" is the target feed (Exness). Differences are always a - b. */

export const median = (xs) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const mad = (xs, m = median(xs)) => median(xs.map((x) => Math.abs(x - m)));
export const quantile = (xs, q) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);

export const byTime = (bars) => new Map(bars.map((b) => [b.time, b]));

/* Pair bars of a and b where b is read `lagSec` later than a (b.time = a.time + lagSec). */
export function pair(a, b, lagSec = 0) {
  const mb = byTime(b), out = [];
  for (const x of a) {
    const y = mb.get(x.time + lagSec);
    if (y) out.push({ t: x.time, a: x, b: y });
  }
  return out;
}

/* Which time shift (in whole bars) makes the two feeds line up best? Uses the median absolute difference of
   close-to-close moves, so a constant price offset between the feeds cannot hide a timing offset.
   Returns { best (bars), bestLagSec, scores: {lag: score}, clear: best is clearly better than the runner-up }. */
export function bestLag(a, b, stepSec, maxBars = 3) {
  const scores = {};
  for (let k = -maxBars; k <= maxBars; k++) {
    const p = pair(a, b, k * stepSec), d = [];
    for (let i = 1; i < p.length; i++) {
      if (p[i].t - p[i - 1].t !== stepSec) continue;
      d.push(Math.abs((p[i].a.close - p[i - 1].a.close) - (p[i].b.close - p[i - 1].b.close)));
    }
    scores[k] = d.length >= 50 ? median(d) : Infinity;
  }
  const ranked = Object.entries(scores).sort((x, y) => x[1] - y[1]);
  const best = +ranked[0][0];
  return { best, bestLagSec: best * stepSec, scores, clear: ranked[1][1] > ranked[0][1] * 1.3 };
}

/* Robust summary of differences. */
export function summarize(d) {
  const m = median(d);
  return { n: d.length, median: m, mean: mean(d), mad: mad(d, m), p95abs: quantile(d.map(Math.abs), 0.95) };
}

const yearOf = (t) => new Date(t * 1000).getUTCFullYear();
const monthKey = (t) => new Date(t * 1000).toISOString().slice(0, 7);
const hourOf = (t) => new Date(t * 1000).getUTCHours();

export function groupBy(pairs, keyFn, valFn) {
  const g = new Map();
  for (const p of pairs) { const k = keyFn(p.t); if (!g.has(k)) g.set(k, []); g.get(k).push(valFn(p)); }
  return g;
}

/* Close difference per year, as price units and as a fraction of the typical bar range of that year. */
export function byYear(pairs) {
  const diffs = groupBy(pairs, yearOf, (p) => p.a.close - p.b.close);
  const ranges = groupBy(pairs, yearOf, (p) => p.b.high - p.b.low);
  return [...diffs.keys()].sort().map((y) => {
    const s = summarize(diffs.get(y)), r = median(ranges.get(y));
    return { year: y, ...s, medRange: r, noiseRatio: r > 0 ? s.mad / r : NaN, offsetRatio: r > 0 ? s.median / r : NaN };
  });
}

/* Close difference per calendar month, to tell a slide from steps at contract rolls. `step` is the change of the
   monthly median from the previous month; `stepByCalendarMonth` averages |step| for each calendar month (1-12).
   Rolls fall mid-month in March, June, September and December, so steps show as peaks in those months or the next one (3-4, 6-7, 9-10, 12-1); a smooth slide is roughly even. */
export function byMonth(pairs) {
  const g = groupBy(pairs, monthKey, (p) => p.a.close - p.b.close);
  let prev = null;
  const months = [...g.keys()].sort().map((k) => {
    const s = summarize(g.get(k)), step = prev === null ? null : s.median - prev;
    prev = s.median;
    return { month: k, n: s.n, median: s.median, mad: s.mad, step };
  });
  const sums = Array.from({ length: 12 }, () => []);
  for (const m of months) if (m.step !== null) sums[+m.month.slice(5) - 1].push(Math.abs(m.step));
  const stepByCalendarMonth = Object.fromEntries(sums.map((a, i) => [i + 1, a.length ? a.reduce((x, y) => x + y, 0) / a.length : null]));
  return { months, stepByCalendarMonth };
}

/* One console line for stepByCalendarMonth: every calendar month with its average |change|, and the four largest. */
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function monthStepSummary(stepByCalendarMonth, fmt = (x) => x.toFixed(2)) {
  const rows = MONTH_NAMES.map((name, i) => ({ name, v: stepByCalendarMonth[i + 1] })).filter((r) => r.v !== null && r.v !== undefined);
  const top = [...rows].sort((a, b) => b.v - a.v).slice(0, 4).map((r) => r.name);
  return { line: rows.map((r) => `${r.name} ${fmt(r.v)}`).join('  '), top };
}

/* Console lines for stepByCalendarMonth: the twelve averages in two rows, then the four calendar months where the offset moves most. */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function monthStepLines(s) {
  const f = (v) => (v === null || v === undefined ? '-' : String(Number(v.toPrecision(3))));
  const cell = (i) => `${MON[i]} ${f(s[i + 1])}`.padEnd(11);
  const top = MON.map((m, i) => ({ m, v: s[i + 1] })).filter((x) => x.v != null).sort((a, b) => b.v - a.v).slice(0, 4).map((x) => x.m);
  return [
    '  ' + [0, 1, 2, 3, 4, 5].map(cell).join('').trimEnd(),
    '  ' + [6, 7, 8, 9, 10, 11].map(cell).join('').trimEnd(),
    top.length ? `  moves most in: ${top.join(', ')}` : '  not enough months',
  ];
}

/* Median absolute close difference per UTC hour (spread / rollover effects show up here). */
export function byHour(pairs) {
  const g = groupBy(pairs, hourOf, (p) => Math.abs(p.a.close - p.b.close));
  return [...g.keys()].sort((x, y) => x - y).map((h) => ({ hour: h, medAbs: median(g.get(h)), n: g.get(h).length }));
}

export function ols(xs, ys) {
  const n = xs.length;
  if (n < 3) return { a: NaN, b: NaN };
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const b = sxx ? sxy / sxx : 0;
  return { a: my - b * mx, b };
}

/* Does the offset drift? Monthly median difference regressed on time (per year), plus how far a month strays
   from the overall median, and the slope of difference vs price level (a scale error). */
export function drift(pairs) {
  const months = groupBy(pairs, monthKey, (p) => p.a.close - p.b.close);
  const keys = [...months.keys()].sort(), series = keys.map((k) => median(months.get(k)));
  const xs = keys.map((k) => { const [y, m] = k.split('-'); return +y + (+m - 1) / 12; });
  const overall = median(series), spread = mad(series, overall);
  const t = ols(xs, series);
  const px = pairs.map((p) => p.b.close), py = pairs.map((p) => p.a.close - p.b.close);
  const lvl = ols(px, py);
  return {
    months: keys.length, overallMedian: overall, monthlyMad: spread, slopePerYear: t.b,
    maxMonthDev: series.reduce((m, v) => Math.max(m, Math.abs(v - overall)), 0),
    scaleSlope: lvl.b, // d(diff)/d(price): 0.0001 = 0.01 % scale error
  };
}

/* High and low agreement: how far apart are the extremes of the same bar on the two feeds? */
export function extremes(pairs) {
  const dh = pairs.map((p) => Math.abs(p.a.high - p.b.high)), dl = pairs.map((p) => Math.abs(p.a.low - p.b.low));
  const rg = pairs.map((p) => p.b.high - p.b.low);
  const r = median(rg);
  return { medAbsHigh: median(dh), medAbsLow: median(dl), medRange: r, highRatio: median(dh) / r, lowRatio: median(dl) / r };
}

/* Candidate transforms, fitted on training pairs, predicting b.close from a.close. */
export const MODELS = {
  identity: () => (x) => x,
  offset: (train) => { const m = median(train.map((p) => p.a.close - p.b.close)); return (x) => x - m; },
  linear: (train) => {
    const f = ols(train.map((p) => p.a.close), train.map((p) => p.b.close));
    return (x) => f.a + f.b * x;
  },
};

/* The test that matters for the goal: train on the LATER years only and predict an EARLIER year, exactly the
   situation of reconstructing pre-Exness history. Error is reported in units of that year's typical bar range. */
export function backwardHoldout(pairs, minTrain = 200) {
  const years = [...new Set(pairs.map((p) => yearOf(p.t)))].sort();
  const rows = [];
  for (const y of years) {
    const train = pairs.filter((p) => yearOf(p.t) > y), test = pairs.filter((p) => yearOf(p.t) === y);
    if (train.length < minTrain || test.length < 50) continue;
    const range = median(test.map((p) => p.b.high - p.b.low)), row = { year: y, medRange: range, trainN: train.length, testN: test.length };
    for (const [name, fit] of Object.entries(MODELS)) {
      const f = fit(train);
      row[name] = median(test.map((p) => Math.abs(f(p.a.close) - p.b.close))) / range;
    }
    rows.push(row);
  }
  return rows;
}

/* Modal D1 bar-open time (UTC "HH:MM") in northern winter months vs summer months. If they differ the feed
   follows a DST-based day (e.g. 17:00 New York); if two feeds differ, D1/W1 bars cannot be used as they are. */
export function dayOpen(d1) {
  const modal = (months) => {
    const c = new Map();
    for (const b of d1) {
      const dt = new Date(b.time * 1000);
      if (!months.includes(dt.getUTCMonth() + 1)) continue;
      const k = dt.toISOString().slice(11, 16);
      c.set(k, (c.get(k) || 0) + 1);
    }
    return [...c.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
  };
  return { winter: modal([12, 1, 2]), summer: modal([6, 7, 8]) };
}

/* Plain-language verdict from the numbers above. Thresholds are deliberately conservative and printed with the
   report so they can be argued with. */
export const THRESHOLDS = { noiseOk: 0.05, offsetOk: 0.05, improve: 0.9, driftPerYearOk: 0.05 };

export function verdict({ lag, dayA, dayB, holdout, driftInfo, medRange }) {
  const notes = [];
  if (lag.best !== 0 && lag.clear) notes.push(`TIME: feeds are shifted by ${lag.bestLagSec / 3600} h - fix alignment before anything else`);
  if (dayA && dayB && (dayA.winter !== dayB.winter || dayA.summer !== dayB.summer)) {
    notes.push(`D1/W1: day opens differ (A ${dayA.winter}/${dayA.summer} vs B ${dayB.winter}/${dayB.summer} UTC winter/summer) - rebuild daily bars from intraday on B's grid`);
  }
  const usable = holdout.filter((r) => Number.isFinite(r.identity));
  let model = 'identity';
  if (usable.length) {
    const avg = (k) => mean(usable.map((r) => r[k]));
    const id = avg('identity'), off = avg('offset'), lin = avg('linear');
    if (off < id * THRESHOLDS.improve && off <= lin * 1.05) model = 'offset';
    else if (lin < id * THRESHOLDS.improve && lin < off * THRESHOLDS.improve) model = 'linear';
    notes.push(`HOLDOUT (mean error / bar range): identity ${id.toFixed(3)}, offset ${off.toFixed(3)}, linear ${lin.toFixed(3)} -> ${model}`);
  } else notes.push('HOLDOUT: not enough overlap years to test backwards');
  if (driftInfo && medRange > 0) {
    const perYear = Math.abs(driftInfo.slopePerYear) / medRange;
    if (perYear > THRESHOLDS.driftPerYearOk) notes.push(`DRIFT: offset moves ${perYear.toFixed(2)} bar-ranges per year - a single constant is not enough; use a piecewise/back-adjusted offset (typical of futures-based CFDs)`);
  }
  return { model, notes };
}

/* Quality of one sample window of bars (ascending): how many bars, how many are flat (open=high=low=close, a
   sign of filled/interpolated data), the typical range as a % of price, and the longest gap inside the window.
   Gaps over a weekend are expected, so the sample should be a mid-week window. */
export function windowStats(bars, stepSec) {
  if (!bars.length) return { n: 0 };
  let flat = 0, maxGap = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.open === b.high && b.high === b.low && b.low === b.close) flat++;
    if (i) maxGap = Math.max(maxGap, bars[i].time - bars[i - 1].time - stepSec);
  }
  return {
    n: bars.length, flatFrac: flat / bars.length,
    medRangePct: median(bars.map((b) => (b.high - b.low) / b.close)) * 100,
    maxGapSteps: maxGap / stepSec,
  };
}
