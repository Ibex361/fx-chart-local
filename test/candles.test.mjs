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

test('aggregate: hourly bars become daily bars on the target grid (00:00 UTC), first bucket dropped', () => {
  const day0 = T('2026-12-01T00:00:00Z'), H = 3600, hrs = [];
  for (let i = 0; i < 72; i++) hrs.push(bar(day0 + i * H, 100 + i, 101 + i, 99 + i, 100.5 + i, 10));
  const anchor = T('2026-11-20T00:00:00Z'); // any real bar of the target broker
  const d = Candles.aggregate(hrs, anchor, 86400, false);
  assert.equal(d.length, 3);
  assert.deepEqual(d[0], bar(day0, 100, 124, 99, 123.5, 240)); // 24 bars: open of first, high/low extremes, close of last
  assert.equal(d[1].time, day0 + 86400);
  assert.equal(Candles.aggregate(hrs, anchor, 86400).length, 2); // default drops the first (possibly partial) bucket
});

test('aggregate: a 22:00 UTC-opening feed is regrouped onto midnight days, and buckets before the anchor work', () => {
  const t0 = T('2026-12-01T22:00:00Z'), H = 3600, hrs = [];
  for (let i = 0; i < 48; i++) hrs.push(bar(t0 + i * H, 1, 1 + (i === 5 ? 5 : 0), 1 - (i === 30 ? 2 : 0), 1));
  const anchor = T('2026-12-10T00:00:00Z'); // anchor later than the data: negative bucket indexes
  const d = Candles.aggregate(hrs, anchor, 86400, false);
  assert.deepEqual(d.map((x) => x.time), [T('2026-12-01T00:00:00Z'), T('2026-12-02T00:00:00Z'), T('2026-12-03T00:00:00Z')]);
  assert.equal(d[0].high, 1); // only 22:00 and 23:00 fall on Dec 1
  assert.equal(d[1].high, 6); // the spike at 03:00 on Dec 2
  assert.equal(d[1].low, 1);  // the dip at 04:00 on Dec 3 does not leak into Dec 2
  assert.equal(d[2].low, -1); // it belongs to Dec 3
});

test('aggregate: W1 on a fixed 7-day span from a real Monday anchor; volume is summed', () => {
  const mon = T('2026-11-30T00:00:00Z'), hrs = [bar(mon + 3600, 5, 6, 4, 5.5, 1), bar(mon + 3 * 86400, 5.5, 9, 5, 8, 2), bar(mon + 7 * 86400 + 3600, 8, 8, 7, 7.5, 4)];
  const w = Candles.aggregate(hrs, mon - 14 * 86400, 7 * 86400, false);
  assert.deepEqual(w, [bar(mon, 5, 9, 4, 8, 3), bar(mon + 7 * 86400, 8, 8, 7, 7.5, 4)]);
});

test('shift moves all four prices and leaves the input alone', () => {
  const src = [bar(0, 10, 12, 9, 11, 3)], out = Candles.shift(src, -0.5);
  assert.deepEqual(out[0], bar(0, 9.5, 11.5, 8.5, 10.5, 3));
  assert.equal(src[0].open, 10);
});

test('counts=false (Exness): ticks never change the volume and a new bar starts at 0; the broker sync sets it', () => {
  const cs = [bar(60, 1, 1, 1, 1, 120)];
  assert.equal(Candles.tick(cs, 60, true, 70, 1.1, false), Candles.UPDATE);
  assert.equal(cs[0].volume, 120);
  assert.equal(Candles.tick(cs, 60, true, 125, 1.2, false), Candles.NEW);
  assert.equal(cs[1].volume, 0);
  const merged = Candles.merge(cs, [bar(60, 1, 1.1, 1, 1.1, 130), bar(120, 1.2, 1.2, 1.2, 1.2, 55)], true).candles;
  assert.equal(merged[0].volume, 130); // the closed bar takes the broker's final volume
  assert.equal(merged[1].volume, 55);  // the forming bar takes the broker's volume, not 0
});

test('tick weight: a number adds that many to the forming bar (cTrader counts bid and ask updates separately)', () => {
  const cs = [bar(60, 1, 1, 1, 1, 10)];
  Candles.tick(cs, 60, true, 70, 1.1, 2);
  assert.equal(cs[0].volume, 12);
  Candles.tick(cs, 60, true, 71, 1.1, true);
  assert.equal(cs[0].volume, 13);
  Candles.tick(cs, 60, true, 72, 1.1, 0);
  Candles.tick(cs, 60, true, 73, 1.1, false);
  Candles.tick(cs, 60, true, 74, 1.1, undefined);
  assert.equal(cs[0].volume, 13);
  Candles.tick(cs, 60, true, 125, 1.2, 2);
  assert.equal(cs[1].volume, 2); // a new bar starts at the weight of its first tick
});

test('merge recent: a bar that closed seconds ago keeps the larger volume (the history call lags the stream), older bars take the broker', () => {
  const local = [bar(0, 1, 1, 1, 1, 700), bar(60, 1, 1, 1, 1, 536), bar(120, 1, 1, 1, 1, 3)];
  const fresh = [bar(0, 1, 1, 1, 1, 650), bar(60, 1, 1, 1, 1, 529), bar(120, 1, 1, 1, 1, 9)];
  // 2 s after bar 120 opened: bar 60 closed 2 s ago, bar 0 long ago
  const r = Candles.merge(local, fresh, true, 60);
  assert.equal(r.candles[0].volume, 650); // settled: the broker's number wins, even though it is lower
  assert.equal(r.candles[1].volume, 536); // not dipping to 529
  assert.equal(r.candles[2].volume, 9);   // the forming bar takes the larger (broker's here)
  // 30 s later the same bar is no longer recent: the broker's final number is adopted
  const r2 = Candles.merge(r.candles, [bar(60, 1, 1, 1, 1, 534), bar(120, 1, 1, 1, 1, 40)], true, 120);
  assert.equal(r2.candles[1].volume, 534);
  // without `recent` nothing changes from before
  assert.equal(Candles.merge(local, fresh, true).candles[1].volume, 529);
});

test('liveBar: the broker\'s open replaces a tick-built open; high and low only widen; close and volume stay', () => {
  const t0 = T('2026-12-04T10:00:00Z');
  const cs = [bar(t0 - 60, 5, 6, 3, 4, 20), bar(t0, 3.5, 3.6, 3.4, 3.45, 7)]; // the new bar opened on a later price (3.5) after a fast fall
  assert.equal(Candles.liveBar(cs, { time: t0, open: 4, high: 4.1, low: 3.4 }), Candles.UPDATE);
  assert.deepEqual(cs[1], bar(t0, 4, 4.1, 3.4, 3.45, 7));
  assert.equal(Candles.liveBar(cs, { time: t0, open: 4, high: 4.1, low: 3.4 }), Candles.NONE, 'nothing changed');
  assert.equal(Candles.liveBar(cs, { time: t0, open: 4, high: 3.9, low: 3.5 }), Candles.NONE, 'a narrower broker range never shrinks ours');
  assert.deepEqual(cs[1], bar(t0, 4, 4.1, 3.4, 3.45, 7));
});

test('liveBar: also corrects the bar that just closed; any other bar or a bad bar is ignored', () => {
  const t0 = T('2026-12-04T10:00:00Z');
  const cs = [bar(t0 - 120, 1, 1, 1, 1), bar(t0 - 60, 5, 6, 3, 4), bar(t0, 4, 4, 4, 4)];
  assert.equal(Candles.liveBar(cs, { time: t0 - 60, open: 4.9, high: 6, low: 3 }), Candles.UPDATE);
  assert.equal(cs[1].open, 4.9);
  assert.equal(Candles.liveBar(cs, { time: t0 - 120, open: 2, high: 2, low: 2 }), Candles.NONE, 'older bars are the sync\'s job');
  assert.equal(Candles.liveBar(cs, { time: t0 + 60, open: 2, high: 2, low: 2 }), Candles.NONE, 'a bar we have not started is not invented');
  assert.equal(Candles.liveBar(cs, { time: t0, open: 0, high: 4, low: 4 }), Candles.NONE);
  assert.equal(Candles.liveBar([], { time: t0, open: 1, high: 1, low: 1 }), Candles.NONE);
  assert.equal(Candles.liveBar(cs, null), Candles.NONE);
});

test('liveBar keeps the open inside the high-low range', () => {
  const t0 = T('2026-12-04T10:00:00Z');
  const cs = [bar(t0, 3, 3, 3, 3)];
  Candles.liveBar(cs, { time: t0, open: 5, high: 4, low: 2 });
  assert.equal(cs[0].open, 5);
  assert.equal(cs[0].high, 5);
  assert.equal(cs[0].low, 2);
});

test('saved bars: pack/unpack round-trips, keeps the borrowed-history flag, and rejects anything doubtful', () => {
  const bars = [bar(60, 1, 2, 0.5, 1.5, 7), { ...bar(120, 1.5, 2, 1, 1.2, 0), x: 2 }, bar(180, 1.2, 1.3, 1.1, 1.25, 3)];
  const back = Candles.unpack(Candles.pack(bars));
  assert.deepEqual(back, bars);
  assert.equal(back[0].x, undefined); // real bars carry no x at all
  assert.equal(Candles.unpack(new Float64Array(0)), null);
  assert.equal(Candles.unpack(new Float64Array(10)), null);              // not a whole number of bars
  assert.equal(Candles.unpack(Candles.pack([bars[1], bars[0]])), null);  // not ascending
  const nan = Candles.pack(bars); nan[9] = NaN;
  assert.equal(Candles.unpack(nan), null);
  assert.equal(Candles.unpack(undefined), null);
});

test('saved bars: how many bars to ask for after painting them', () => {
  const t = 1_000_000;
  assert.equal(Candles.deltaCount(t, t + 10, 60), 20);              // never fewer than 20
  assert.equal(Candles.deltaCount(t, t + 60 * 100, 60), 105);       // the gap plus 5 bars of overlap
  assert.equal(Candles.deltaCount(t, t + 60 * 5000, 60), 1000);     // never more than 1000
  assert.equal(Candles.deltaCount(t, t + 86400 * 2, 86400), 20);
});

test('saved bars may be merged only when they overlap the broker\'s window', () => {
  const local = [bar(60, 1, 1, 1, 1), bar(120, 1, 1, 1, 1)];
  assert.equal(Candles.joins(local, [bar(120, 1, 1, 1, 2), bar(180, 1, 1, 1, 1)]), true);
  assert.equal(Candles.joins(local, [bar(60, 1, 1, 1, 1)]), true);
  assert.equal(Candles.joins(local, [bar(180, 1, 1, 1, 1)]), false);  // bars 120-180 could be missing
  assert.equal(Candles.joins(local, []), false);
  assert.equal(Candles.joins([], [bar(60, 1, 1, 1, 1)]), false);
});

test('saved bars + the broker\'s newest bars: the broker wins inside its window, saved bars stay before it', () => {
  const saved = [bar(60, 1, 1, 1, 1, 1), bar(120, 1, 2, 1, 1.5, 5), bar(180, 1.5, 1.6, 1.4, 1.5, 4)]; // 180 was still forming when saved
  const fresh = [bar(120, 1, 2, 1, 1.6, 9), bar(180, 1.5, 1.7, 1.4, 1.65, 8), bar(240, 1.65, 1.7, 1.6, 1.62, 1)];
  assert.equal(Candles.joins(saved, fresh), true);
  const r = Candles.merge(saved, fresh, false);
  assert.deepEqual(r.candles, [saved[0], fresh[0], fresh[1], fresh[2]]);
  assert.equal(r.changed, true);
});

test('a tick held back for a slow client and sent as one (latest price, counts added up) leaves the bar\'s close and volume exactly as if every tick had arrived; the broker sync repairs a skipped extreme', () => {
  const t0 = T('2026-12-04T10:00:00Z'), ticks = [[1.10, 2], [1.14, 1], [1.09, 2], [1.12, 1]]; // [bid, volume count]: 1.14 and 1.09 are extremes
  const all = [bar(t0, 1.1, 1.1, 1.1, 1.1, 1)], held = [bar(t0, 1.1, 1.1, 1.1, 1.1, 1)];
  ticks.forEach(([p, n], i) => Candles.tick(all, 60, true, t0 + 5 + i, p, n));
  Candles.tick(held, 60, true, t0 + 8, 1.12, ticks.reduce((s, [, n]) => s + n, 0));
  assert.equal(held[0].close, all[0].close);
  assert.equal(held[0].volume, all[0].volume);
  assert.equal(all[0].high, 1.14); assert.equal(held[0].high, 1.12, 'the skipped high is missing until the broker sync');
  const synced = Candles.merge(held, [bar(t0, 1.1, 1.14, 1.09, 1.12, 7)], true, Infinity);
  assert.deepEqual(synced.candles[0], bar(t0, 1.1, 1.14, 1.09, 1.12, 7));
});

test('bar clock: seconds to the close follow the broker\'s own bar start, and read as a clock', () => {
  const cs = [bar(T('2026-12-04T18:00:00Z'), 1, 1, 1, 1)]; // OANDA H4 grid, not the epoch grid
  assert.equal(Candles.closesIn(cs, 14400, T('2026-12-04T21:59:00Z')), 60);
  assert.equal(Candles.closesIn(cs, 14400, T('2026-12-04T22:00:05Z')), -5, 'negative once the bar is past its end');
  assert.equal(Candles.closesIn([], 60, 0), null);
  assert.equal(Candles.clock(59), '00:59'); assert.equal(Candles.clock(0.2), '00:01'); assert.equal(Candles.clock(0), '00:00');
  assert.equal(Candles.clock(3725), '1:02:05'); assert.equal(Candles.clock(-4), '00:00');
  assert.equal(Candles.clock(3 * 86400 + 4 * 3600 + 12 * 60 + 9), '3d 04:12'); assert.equal(Candles.clock(NaN), '');
});

test('daily change: against the previous daily close from the broker\'s D1 bars', () => {
  const ref = Candles.dayRef([bar(T('2026-12-02T00:00:00Z'), 1, 1, 1, 1.0), bar(T('2026-12-03T00:00:00Z'), 1, 1, 1, 1.1), bar(T('2026-12-04T00:00:00Z'), 1.1, 1.2, 1.1, 1.15)]);
  assert.deepEqual(ref, { start: T('2026-12-04T00:00:00Z'), close: 1.1 });
  const ch = Candles.dayChange(ref.close, 1.21);
  assert.ok(Math.abs(ch.abs - 0.11) < 1e-9 && Math.abs(ch.pct - 10) < 1e-9);
  assert.ok(Candles.dayChange(1.1, 1.0).pct < 0);
  assert.equal(Candles.dayRef([bar(1, 1, 1, 1, 1)]), null); assert.equal(Candles.dayChange(0, 1), null); assert.equal(Candles.dayChange(1, NaN), null);
});
