import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketMs, buildBars, compareEdges, continuity, openRule, timing, verdict } from '../tools/edge-analysis.mjs';

const M = Date.parse('2026-12-07T10:00:00Z'), S = M / 1000; // start of the first full minute
/* A fast fall across the 10:01 boundary. Each tick carries its broker time (ts) and arrives 1.5 s later (arr). */
const mk = (sec, b, lag = 1500) => ({ ts: M + sec * 1000, arr: M + sec * 1000 + lag, b });
const ticks = [mk(-3, 11), mk(5, 10), mk(30, 9), mk(58.5, 8), mk(59.5, 7), mk(60.4, 6), mk(75, 5), mk(119, 4), mk(121, 3)];
// what the broker stores: minute 10:00 = 10 .. 7, minute 10:01 = 6 .. 4
const broker = new Map([[S, { time: S, open: 10, high: 10, low: 7, close: 7 }], [S + 60, { time: S + 60, open: 6, high: 6, low: 4, close: 4 }]]);

test('bucketMs: chart uses the broker time when plausible, else arrival; arrival and broker are strict', () => {
  const k = { ts: 1000, arr: 5000 };
  assert.equal(bucketMs(k, 'chart'), 1000);
  assert.equal(bucketMs(k, 'arrival'), 5000);
  assert.equal(bucketMs(k, 'broker'), 1000);
  assert.equal(bucketMs({ ts: 0, arr: 500000 }, 'chart'), 500000, 'a time 2 minutes or more from now is not trusted');
  assert.equal(bucketMs({ arr: 5000 }, 'chart'), 5000);
  assert.equal(bucketMs({ arr: 5000 }, 'broker'), undefined);
});

test('placing ticks by the broker time reproduces the broker bars; placing them by a late arrival does not', () => {
  const byBroker = compareEdges([0, 1].map((i) => ({ minute: S + i * 60, broker: broker.get(S + i * 60), local: buildBars(ticks, 'broker', S).get(S + i * 60) })));
  assert.equal(byBroker.n, 2);
  assert.equal(byBroker.open + byBroker.close + byBroker.high + byBroker.low, 0);
  const late = buildBars(ticks, 'arrival', S);
  // arrival is 1.5 s late: 8 (58.5 s) and 7 (59.5 s) arrive after the boundary, so the first bar ends short at 9 and the second opens early at 8
  assert.equal(late.get(S).close, 9);
  assert.equal(late.get(S + 60).open, 8);
  const byArrival = compareEdges([0, 1].map((i) => ({ minute: S + i * 60, broker: broker.get(S + i * 60), local: late.get(S + i * 60) })));
  assert.equal(byArrival.close, 2); // both minutes end at the wrong price
  assert.equal(byArrival.open, 1);
});

test('a tick for a bar that already closed is ignored, as in the chart', () => {
  const t = [mk(10, 5, 0), mk(61, 6, 0), { ts: M + 59000, arr: M + 62000, b: 1 }];
  const bars = buildBars(t, 'broker', S);
  assert.equal(bars.get(S).low, 5);
  assert.equal(bars.get(S).close, 5);
});

test('compareEdges: missing bars are skipped and counted separately', () => {
  const r = compareEdges([{ minute: S, broker: broker.get(S), local: undefined }, { minute: S + 60, broker: broker.get(S + 60), local: broker.get(S + 60) }]);
  assert.equal(r.n, 1);
  assert.equal(r.rows[0].missing, true);
  assert.equal(r.any, 0);
});

test('continuity: counts bars that open at the previous close', () => {
  const bars = [{ time: 0, open: 1, high: 2, low: 1, close: 2 }, { time: 60, open: 2, high: 3, low: 2, close: 3 }, { time: 120, open: 3.5, high: 4, low: 3, close: 4 }, { time: 300, open: 4, high: 5, low: 4, close: 5 }];
  assert.deepEqual(continuity(bars), { pairs: 2, same: 1 });
});

test('openRule: tells whether the broker opens at the first price of the minute or the last price before it', () => {
  const r = openRule(ticks, new Map([[S + 60, { time: S + 60, open: 6 }]]), S + 60, 1);
  assert.equal(r.mode, 'broker');
  assert.equal(r.n, 1);
  assert.equal(r.isFirst, 1);   // 6 at 60.4 s is the first price of 10:01
  assert.equal(r.isPrevLast, 0);
  const r2 = openRule(ticks, new Map([[S + 60, { time: S + 60, open: 7 }]]), S + 60, 1);
  assert.equal(r2.isPrevLast, 1);
});

test('timing: lag of arrival behind the broker time; sources without times are reported', () => {
  const t = timing(ticks);
  assert.equal(t.withTime, ticks.length);
  assert.equal(t.median, 1500);
  const none = timing([{ arr: 1, b: 1 }]);
  assert.equal(none.withTime, 0);
  assert.ok(verdict({}, none, {}).join(' ').includes('sends no time'));
});

test('verdict: says plainly when the chart matches and when placement is the cause', () => {
  const ok = { n: 2, open: 0, close: 0, high: 0, low: 0, rows: [] };
  assert.match(verdict({ chart: ok, arrival: ok, broker: ok }, timing(ticks), { n: 1, isFirst: 1, isPrevLast: 0, neither: 0, mode: 'broker' }).join('\n'), /No gap should appear/);
  const bad = { n: 2, open: 1, close: 1, high: 0, low: 0, rows: [] };
  const text = verdict({ chart: bad, arrival: bad, broker: ok }, timing(ticks), { n: 0 }).join('\n');
  assert.match(text, /differs from the broker's in 1 of 2/);
  assert.match(text, /cause is tick placement/);
  assert.match(verdict({}, { total: 0 }, {}).join(' '), /No ticks arrived/);
});

test('trendbar mode: the broker\'s live bar corrects an open that the ticks got wrong; other modes ignore live bars', () => {
  // the first tick of 10:01 arrives late (a fast fall), so the tick-built open is 6 instead of the broker's 7
  const ev = [mk(5, 10, 0), mk(59.5, 7, 0), mk(61.9, 6, 0), { arr: M + 61900, bar: { time: S + 60, open: 7, high: 7, low: 6 } }, mk(75, 5, 0)]; // the bar rides on the same event as the tick, after it
  // as ticks only: 10:01 opens at 6 (the first tick it sees); with the live bar its open is the broker's 7
  const plain = buildBars(ev, 'chart', S), withBar = buildBars(ev, 'trendbar', S);
  assert.equal(plain.get(S).close, 7);
  assert.equal(plain.get(S + 60).open, 6);
  assert.equal(withBar.get(S + 60).open, 7);
  assert.equal(withBar.get(S + 60).high, 7);
  assert.equal(withBar.get(S + 60).close, 5, 'the close still follows the ticks');
  assert.equal(buildBars(ev, 'broker', S).get(S + 60).open, 6);
});

test('verdict mentions the live-bar result, or that none arrived', () => {
  const ok = { n: 2, open: 0, close: 0, high: 0, low: 0, rows: [] };
  const withBars = verdict({ chart: ok, trendbar: ok }, timing(ticks), { n: 0 }, 40).join('\n');
  assert.match(withBars, /live bar applied on top.*open 0 and close 0 mismatches out of 2 minutes \(40 live bar updates/);
  assert.match(verdict({ chart: ok, trendbar: ok }, timing(ticks), { n: 0 }, 0).join('\n'), /No live bars arrived/);
});
