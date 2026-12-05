import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/candles.js';
import { tickMs } from '../providers/util.js';

const { Candles } = globalThis;
const bar = (time, o, h, l, c, volume = 0) => ({ time, open: o, high: h, low: l, close: c, volume });
const T = (iso) => Date.parse(iso) / 1000;

test('M1: ticks update the bar, the next minute opens a new bar at the tick price', () => {
  const cs = [bar(T('2026-12-04T10:00:00Z'), 1.1, 1.1, 1.1, 1.1, 1)];
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-04T10:00:20Z'), 1.2, true), Candles.UPDATE);
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-04T10:00:40Z'), 1.0, true), Candles.UPDATE);
  assert.deepEqual(cs[0], bar(T('2026-12-04T10:00:00Z'), 1.1, 1.2, 1.0, 1.0, 3));
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-04T10:01:00Z'), 1.05, true), Candles.NEW);
  assert.deepEqual(cs[1], bar(T('2026-12-04T10:01:00Z'), 1.05, 1.05, 1.05, 1.05, 1));
});

test('boundary is decided by the tick time: 10:00:59.9 stays, 10:01:00.0 opens the next bar', () => {
  const cs = [bar(T('2026-12-04T10:00:00Z'), 1, 1, 1, 1)];
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-04T10:00:00Z') + 59.9, 2, false), Candles.UPDATE);
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-04T10:00:00Z') + 60, 3, false), Candles.NEW);
});

test('H4 follows the broker alignment (OANDA: 17:00 New York = 22:00 UTC in winter), not the epoch', () => {
  const cs = [bar(T('2026-12-04T18:00:00Z'), 1, 1, 1, 1)]; // 22:00-02:00 bars exist on this grid
  assert.equal(Candles.tick(cs, 14400, true, T('2026-12-04T22:30:00Z'), 2, false), Candles.NEW);
  assert.equal(cs[1].time, T('2026-12-04T22:00:00Z')); // epoch maths would have said 20:00
  assert.equal(Candles.tick(cs, 14400, true, T('2026-12-05T02:00:01Z'), 3, false), Candles.NEW);
  assert.equal(cs[2].time, T('2026-12-05T02:00:00Z'));
});

test('a tick after a gap (weekend, missed minutes) lands on the right grid slot', () => {
  const cs = [bar(T('2026-12-04T21:59:00Z'), 1, 1, 1, 1)];
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-06T22:00:07Z'), 2, false), Candles.NEW);
  assert.equal(cs[1].time, T('2026-12-06T22:00:00Z'));
});

test('a late tick belongs to a closed bar and is ignored', () => {
  const cs = [bar(T('2026-12-04T10:00:00Z'), 1, 1, 1, 1), bar(T('2026-12-04T10:01:00Z'), 2, 2, 2, 2)];
  assert.equal(Candles.tick(cs, 60, true, T('2026-12-04T10:00:59Z'), 9, false), Candles.NONE);
  assert.deepEqual(cs[1], bar(T('2026-12-04T10:01:00Z'), 2, 2, 2, 2));
  assert.deepEqual(cs[0].high, 1);
});

test('D1/W1: ticks extend the newest bar; past its nominal end the engine only reports NEXT', () => {
  const cs = [bar(T('2026-12-04T22:00:00Z'), 1, 1, 1, 1)];
  assert.equal(Candles.tick(cs, 86400, false, T('2026-12-05T12:00:00Z'), 1.5, false), Candles.UPDATE);
  assert.equal(cs[0].high, 1.5);
  assert.equal(Candles.tick(cs, 86400, false, T('2026-12-05T22:00:00Z'), 2, false), Candles.NEXT);
  assert.equal(cs.length, 1);
  assert.equal(cs[0].high, 1.5);
});

test('bad input is ignored', () => {
  const cs = [bar(0, 1, 1, 1, 1)];
  assert.equal(Candles.tick(cs, 60, true, 10, NaN, false), Candles.NONE);
  assert.equal(Candles.tick(cs, 60, true, 10, 0, false), Candles.NONE);
  assert.equal(Candles.tick([], 60, true, 10, 1, false), Candles.NONE);
});

test('merge: the closed bar gets the broker\'s exact OHLC and volume, older bars are untouched', () => {
  const local = [bar(60, 1, 1, 1, 1, 5), bar(120, 1, 1.4, 1, 1.3, 7), bar(180, 1.3, 1.3, 1.3, 1.3, 1)];
  const fresh = [bar(120, 1, 1.5, 0.9, 1.3, 40), bar(180, 1.3, 1.31, 1.3, 1.31, 3)];
  const r = Candles.merge(local, fresh, false);
  assert.equal(r.changed, true);
  assert.equal(r.tailOnly, false);
  assert.deepEqual(r.candles[0], local[0]);
  assert.deepEqual(r.candles[1], bar(120, 1, 1.5, 0.9, 1.3, 40));
});

test('merge: bars missed while offline are filled in', () => {
  const local = [bar(60, 1, 1, 1, 1)];
  const fresh = [bar(60, 1, 1, 1, 1), bar(120, 1, 1.2, 1, 1.1), bar(180, 1.1, 1.3, 1.1, 1.2), bar(240, 1.2, 1.2, 1.2, 1.2)];
  const r = Candles.merge(local, fresh, false);
  assert.deepEqual(r.candles.map((c) => c.time), [60, 120, 180, 240]);
  assert.equal(r.tailOnly, false);
});

test('merge: forming bar keeps the extremes our ticks saw; close follows the stream only while it is live', () => {
  const local = [bar(60, 1, 1, 1, 1), bar(120, 1.1, 1.25, 1.05, 1.2, 9)];
  const fresh = [bar(60, 1, 1, 1, 1), bar(120, 1.1, 1.2, 1.1, 1.15, 4)]; // history call lags the stream
  const live = Candles.merge(local, fresh, true).candles[1];
  assert.deepEqual(live, bar(120, 1.1, 1.25, 1.05, 1.2, 9));
  const stale = Candles.merge(local, fresh, false).candles[1];
  assert.equal(stale.close, 1.15);
  assert.equal(stale.high, 1.25);
});

test('merge: identical data reports no change; a differing newest bar is tailOnly', () => {
  const local = [bar(60, 1, 1, 1, 1), bar(120, 1, 1, 1, 1)];
  assert.equal(Candles.merge(local, local.map((c) => ({ ...c })), false).changed, false);
  const r = Candles.merge(local, [bar(60, 1, 1, 1, 1), bar(120, 1, 1.1, 1, 1.1)], false);
  assert.equal(r.changed, true);
  assert.equal(r.tailOnly, true);
});

test('merge: a local bar the broker has not published yet is kept, and the broker\'s newest bar counts as closed', () => {
  const local = [bar(60, 1, 1.5, 1, 1.2), bar(120, 1.2, 1.2, 1.2, 1.2)];
  const fresh = [bar(60, 1, 1.4, 1, 1.3)];
  const r = Candles.merge(local, fresh, true);
  assert.deepEqual(r.candles[0], bar(60, 1, 1.4, 1, 1.3)); // not unioned with our 1.5: it is closed
  assert.equal(r.candles.length, 2);
  assert.equal(r.candles[1].time, 120);
});

test('merge: misaligned local bars inside the broker\'s window are replaced, not duplicated', () => {
  const local = [bar(60, 1, 1, 1, 1), bar(7200 + 60, 2, 2, 2, 2)]; // our guess was off
  const fresh = [bar(60, 1, 1, 1, 1), bar(3600 + 60, 2, 2.1, 2, 2.1), bar(10800 + 60, 3, 3, 3, 3)];
  assert.deepEqual(Candles.merge(local, fresh, false).candles.map((c) => c.time), [60, 3660, 10860]);
});

test('merge: empty broker reply changes nothing', () => {
  const local = [bar(60, 1, 1, 1, 1)];
  const r = Candles.merge(local, [], true);
  assert.equal(r.changed, false);
  assert.equal(r.candles, local);
});

test('tickMs: seconds, milliseconds, numeric strings and ISO strings; junk gives undefined', () => {
  assert.equal(tickMs(1767607200), 1767607200000);
  assert.equal(tickMs(1767607200123), 1767607200123);
  assert.equal(tickMs('1767607200.500000000'), 1767607200500);
  assert.equal(tickMs('2026-12-04T10:00:00.250Z'), Date.parse('2026-12-04T10:00:00.250Z'));
  for (const v of [undefined, null, '', 'abc', 0, -5, NaN]) assert.equal(tickMs(v), undefined);
});
