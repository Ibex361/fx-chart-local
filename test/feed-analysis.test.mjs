import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../tools/feed-analysis.mjs';

// deterministic pseudo-random so tests never flake
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
const H = 3600, START = Date.UTC(2020, 0, 6) / 1000;

function series(nBars, base = 1500) {
  const out = []; let p = base;
  for (let i = 0; i < nBars; i++) {
    const o = p, c = o + rnd() * 4, hi = Math.max(o, c) + Math.abs(rnd()), lo = Math.min(o, c) - Math.abs(rnd());
    out.push({ time: START + i * H, open: o, high: hi, low: lo, close: c }); p = c;
  }
  return out;
}
const N = 24 * 365 * 4; // four years of hourly bars

test('identical feeds: lag 0, zero difference, identity wins the holdout', () => {
  const b = series(N), a = b.map((x) => ({ ...x }));
  assert.equal(F.bestLag(a, b, H).best, 0);
  const pairs = F.pair(a, b);
  assert.equal(F.summarize(pairs.map((p) => p.a.close - p.b.close)).median, 0);
  const ho = F.backwardHoldout(pairs);
  const v = F.verdict({ lag: F.bestLag(a, b, H), holdout: ho, driftInfo: F.drift(pairs), medRange: F.extremes(pairs).medRange });
  assert.equal(v.model, 'identity');
});

test('a time shift of one hour is found even with a price offset on top', () => {
  const b = series(2000), a = b.map((x) => ({ time: x.time - H, open: x.open + 3, high: x.high + 3, low: x.low + 3, close: x.close + 3 }));
  // a bar of feed A at time t equals B's bar at t + 1 h
  const lag = F.bestLag(a, b, H);
  assert.equal(lag.best, 1);
  assert.equal(lag.bestLagSec, H);
  assert.ok(lag.clear);
});

test('a constant offset plus noise is recovered by the offset model and beats identity on an earlier year', () => {
  const b = series(N), a = b.map((x) => ({ ...x }));
  for (const x of a) { const n = rnd() * 0.2; x.open += 0.8 + n; x.high += 0.8 + n; x.low += 0.8 + n; x.close += 0.8 + n; }
  const pairs = F.pair(a, b), ho = F.backwardHoldout(pairs);
  assert.ok(ho.length >= 2);
  for (const r of ho) assert.ok(r.offset < r.identity * 0.5, `year ${r.year}: ${r.offset} vs ${r.identity}`);
  const v = F.verdict({ lag: F.bestLag(a, b, H), holdout: ho, driftInfo: F.drift(pairs), medRange: F.extremes(pairs).medRange });
  assert.equal(v.model, 'offset');
});

test('an offset that grows with time is flagged as drift', () => {
  const b = series(N), a = b.map((x, i) => { const o = (i / N) * 8; return { ...x, open: x.open + o, high: x.high + o, low: x.low + o, close: x.close + o }; });
  const pairs = F.pair(a, b), d = F.drift(pairs);
  assert.ok(d.slopePerYear > 1.5 && d.slopePerYear < 2.5, `slope ${d.slopePerYear}`);
  const v = F.verdict({ lag: { best: 0, clear: false }, holdout: [], driftInfo: d, medRange: F.extremes(pairs).medRange });
  assert.ok(v.notes.some((n) => n.startsWith('DRIFT')));
});

test('a scale error shows up in the level slope and the linear model wins', () => {
  const b = series(N), a = b.map((x) => ({ ...x, open: x.open * 1.002, high: x.high * 1.002, low: x.low * 1.002, close: x.close * 1.002 }));
  const pairs = F.pair(a, b);
  assert.ok(Math.abs(F.drift(pairs).scaleSlope - 0.002) < 0.0005);
  for (const r of F.backwardHoldout(pairs)) assert.ok(r.linear < r.identity * 0.5, `year ${r.year}`);
});

test('day-open times: DST-following vs fixed-UTC feeds are told apart', () => {
  const mk = (winterHour, summerHour) => {
    const out = [];
    for (let d = Date.UTC(2023, 0, 1); d < Date.UTC(2023, 12, 1); d += 86400000) {
      const m = new Date(d).getUTCMonth() + 1, h = [6, 7, 8].includes(m) ? summerHour : [12, 1, 2].includes(m) ? winterHour : 0;
      out.push({ time: d / 1000 + h * 3600 });
    }
    return out;
  };
  assert.deepEqual(F.dayOpen(mk(22, 21)), { winter: '22:00', summer: '21:00' }); // 17:00 New York
  assert.deepEqual(F.dayOpen(mk(0, 0)), { winter: '00:00', summer: '00:00' });  // fixed UTC midnight
  const v = F.verdict({ lag: { best: 0, clear: false }, dayA: F.dayOpen(mk(22, 21)), dayB: F.dayOpen(mk(0, 0)), holdout: [], driftInfo: null, medRange: 1 });
  assert.ok(v.notes.some((n) => n.startsWith('D1/W1')));
});

test('windowStats counts flat bars, gaps and range percentage', () => {
  const bars = [
    { time: 0, open: 100, high: 101, low: 99, close: 100 },
    { time: 3600, open: 100, high: 100, low: 100, close: 100 },   // flat
    { time: 3600 * 5, open: 100, high: 102, low: 100, close: 101 }, // 3 bars missing before it
  ];
  const s = F.windowStats(bars, 3600);
  assert.equal(s.n, 3);
  assert.ok(Math.abs(s.flatFrac - 1 / 3) < 1e-9);
  assert.equal(s.maxGapSteps, 3);
  assert.ok(Math.abs(s.medRangePct - 2) < 0.05);
  assert.deepEqual(F.windowStats([], 60), { n: 0 });
});

test('monthly offsets: steps at quarter boundaries show up only in the calendar months where they happen', () => {
  const b = series(N); // 2020-01-06 onward
  const a = b.map((x) => {
    const d = new Date(x.time * 1000), q = Math.floor(d.getUTCMonth() / 3) + (d.getUTCFullYear() - 2020) * 4, o = q * 3; // +3 at each quarter start
    return { ...x, open: x.open + o, high: x.high + o, low: x.low + o, close: x.close + o };
  });
  const r = F.byMonth(F.pair(a, b)), s = r.stepByCalendarMonth;
  assert.ok(r.months.length >= 40 && r.months[0].step === null);
  for (const m of [4, 7, 10, 1]) assert.ok(s[m] > 2.5, `month ${m}: ${s[m]}`); // the first month after each roll is where the median moves
  for (const m of [2, 3, 5, 6, 8, 9, 11, 12]) assert.ok(s[m] < 0.8, `month ${m}: ${s[m]}`);
});

test('monthly offsets: a smooth slide spreads the movement over every calendar month', () => {
  const b = series(N), a = b.map((x, i) => { const o = (i / N) * 8; return { ...x, open: x.open + o, high: x.high + o, low: x.low + o, close: x.close + o }; });
  const s = F.byMonth(F.pair(a, b)).stepByCalendarMonth, v = Object.values(s).filter((x) => x !== null);
  assert.ok(Math.max(...v) < 3 * Math.min(...v), JSON.stringify(s));
});

test('month step summary lists every month present and names the four largest', () => {
  const s = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, i === 3 ? 9 : i === 6 ? 8 : i === 9 ? 7 : i === 0 ? 6 : 1]));
  s[5] = null; // a month with no data is left out
  const r = F.monthStepSummary(s, (x) => String(x));
  assert.deepEqual(r.top, ['Apr', 'Jul', 'Oct', 'Jan']);
  assert.ok(r.line.startsWith('Jan 6  Feb 1') && !r.line.includes('May'));
});

test('monthStepLines prints twelve months in two rows and names the four busiest', () => {
  const s = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, [1, 4, 6, 9].includes(i + 1) ? 5 : 0.5]));
  const l = F.monthStepLines(s);
  assert.equal(l.length, 3);
  assert.match(l[0], /^ {2}Jan 5\s+Feb 0\.5\s+Mar 0\.5\s+Apr 5\s+May 0\.5\s+Jun 5$/);
  assert.match(l[2], /moves most in: Jan, Apr, Jun, Sep$/);
  assert.match(F.monthStepLines(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, null])))[2], /not enough months/);
});
