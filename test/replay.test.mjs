import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/candles.js';
import '../public/replay.js';

const R = globalThis.ReplayCore, SPAN = globalThis.Candles.SPAN;
const bar = (time, open, high, low, close, volume = 1) => ({ time, open, high, low, close, volume });
const end5 = (t) => t + 300;
const TFS = ['M1', 'M5', 'M15', 'H1', 'H4', 'D1', 'W1', 'MN1'];

test('update intervals: up to the chart timeframe; weekly and monthly play by the day', () => {
  assert.deepEqual(R.intervals('M15', TFS, SPAN), ['M1', 'M5', 'M15']);
  assert.deepEqual(R.intervals('M1', TFS, SPAN), ['M1']);
  assert.deepEqual(R.intervals('W1', TFS, SPAN), ['D1']);
  assert.deepEqual(R.intervals('MN1', TFS, SPAN), ['D1']);
  assert.equal(R.effective('', 'H1', TFS, SPAN), 'H1');
  assert.equal(R.effective('M5', 'H1', TFS, SPAN), 'M5');
  assert.equal(R.effective('H1', 'M5', TFS, SPAN), 'M5');
});

test('a whole-bar step reveals the broker bar unchanged', () => {
  const c = [bar(0, 1, 2, 0.5, 1.5)], f = [bar(300, 1.5, 3, 1, 2), bar(600, 2, 2.5, 1.8, 2.2)];
  assert.equal(R.step(c, f, 300, null, 300, end5), 600);
  assert.deepEqual(c[1], bar(300, 1.5, 3, 1, 2));
  assert.equal(f.length, 1);
  assert.equal(R.step(c, f, 600, null, 300, end5), 900);
  assert.equal(R.step(c, f, 900, null, 300, end5), null);
});

test('a smaller interval builds the bar up, then the broker bar replaces it', () => {
  const c = [bar(0, 1, 1, 1, 1)], b = bar(300, 10, 15, 8, 14, 99), f = [b, bar(600, 14, 14, 14, 14)];
  const subs = [bar(300, 10, 11, 9, 10.5), bar(360, 10.5, 15, 10, 12), bar(420, 12, 13, 8, 9), bar(480, 9, 12, 9, 11), bar(540, 11, 14, 11, 13.9)];
  let T = R.step(c, f, 300, subs, 60, end5);
  assert.equal(T, 360); assert.deepEqual(c[1], bar(300, 10, 11, 9, 10.5));
  T = R.step(c, f, T, subs, 60, end5);
  assert.equal(T, 420); assert.deepEqual(c[1], bar(300, 10, 15, 9, 12, 2));
  T = R.step(c, f, T, subs, 60, end5);
  T = R.step(c, f, T, subs, 60, end5);
  assert.equal(T, 540); assert.equal(c.length, 2); assert.equal(f[0], b);
  T = R.step(c, f, T, subs, 60, end5);
  assert.equal(T, 600); assert.deepEqual(c[1], b); assert.equal(f.length, 1);
});

test('holes in the smaller bars never stall or skip a chart bar', () => {
  const b = bar(300, 10, 15, 8, 14), c = [bar(0, 1, 1, 1, 1)], f = [b, bar(600, 1, 1, 1, 1)];
  assert.equal(R.step(c, f, 300, [], 60, end5), 600); // no intrabar data at all
  assert.deepEqual(c[1], b);
  const c2 = [bar(0, 1, 1, 1, 1)], f2 = [b, bar(600, 1, 1, 1, 1)], subs = [bar(300, 10, 11, 9, 10), bar(540, 11, 14, 11, 14)];
  assert.equal(R.step(c2, f2, 300, subs, 60, end5), 360);
  assert.equal(R.step(c2, f2, 360, subs, 60, end5), 600); // only the last one is left: the bar completes
});

test('a bar before a gap ends at its own end, not at the next open', () => {
  const c = [], f = [bar(300, 1, 1, 1, 1), bar(180000, 2, 2, 2, 2)];
  assert.equal(R.step(c, f, 300, null, 300, end5), 600);
});

test('borrowed bars keep their flag while forming', () => {
  const c = [], f = [{ ...bar(300, 10, 15, 8, 14), x: 1 }, bar(600, 1, 1, 1, 1)];
  R.step(c, f, 300, [bar(300, 10, 11, 9, 10), bar(360, 10, 11, 9, 10)], 60, end5);
  assert.equal(c[0].x, 1);
});

test('another timeframe as of the clock: closed bars plus the forming one from revealed candles only', () => {
  const h = [bar(0, 1, 5, 0, 2), bar(3600, 2, 99, 1, 50), bar(7200, 50, 60, 40, 55)], end = (t) => t + 3600;
  const candles = [bar(3300, 2, 2, 2, 2), bar(3600, 2, 4, 1.5, 3, 7), bar(3900, 3, 6, 2.5, 5, 3)];
  assert.deepEqual(R.asOf(h, 4200, end, candles), [h[0], bar(3600, 2, 6, 1.5, 5, 10)]);
  assert.deepEqual(R.asOf(h, 7200, end, candles), [h[0], h[1]]);
  assert.deepEqual(R.asOf(h, 3600, end, candles), [h[0]]);
  assert.deepEqual(R.asOf(h, 4200, end, []), [h[0]]); // nothing revealed inside it: no forming bar
  assert.deepEqual(R.asOf(h, 0, end, candles), []);
  assert.ok(!R.asOf(h, 4200, end, candles).some((b) => b.high === 99));
});

test('the time-axis tag', () => {
  assert.equal(R.tag({ y: 2026, m: 12, d: 17, h: 8, min: 48 }, true), "Re: Thu 17 Dec '26   08:48");
  assert.equal(R.tag({ y: 2026, m: 12, d: 7, h: 0, min: 0 }, false), "Re: Mon 07 Dec '26");
});

test('trading: long, add, partial close, flatten', () => {
  const a = R.account(1000, 0);
  R.fill(a, 1, 2, 100, 1); R.fill(a, 1, 2, 110, 2);
  assert.equal(a.qty, 4); assert.equal(a.avg, 105);
  assert.equal(R.openPnl(a, 115), 40);
  R.fill(a, -1, 1, 125, 3);
  assert.equal(a.qty, 3); assert.equal(a.closed[0].pnl, 20);
  R.flatten(a, 95, 4);
  assert.equal(a.qty, 0); assert.equal(a.closed[1].pnl, -30);
  assert.equal(R.flatten(a, 95, 5), false);
});

test('trading: reverse, short profit, commission on both sides', () => {
  const a = R.account(1000, 1);
  R.fill(a, 1, 1, 100, 1);
  R.reverse(a, 120, 2);
  assert.equal(a.qty, -1); assert.equal(a.avg, 120);
  assert.ok(Math.abs(a.closed[0].pnl - (20 - 1 - 1.2)) < 1e-9);
  R.flatten(a, 100, 3);
  assert.ok(Math.abs(a.closed[1].pnl - (20 - 1.2 - 1)) < 1e-9);
});

test('trading: results', () => {
  const a = R.account(1000, 0);
  for (const [i, o] of [[100, 130], [100, 80], [100, 90], [100, 160]].entries()) { R.fill(a, 1, 1, o[0], i); R.flatten(a, o[1], i); }
  const s = R.stats(a);
  assert.equal(s.net, 60); assert.equal(s.trades, 4); assert.equal(s.winRate, 50);
  assert.equal(s.factor, 3); assert.equal(s.maxDD, 30); assert.equal(s.pct, 6);
  assert.equal(R.stats(R.account()).factor, 0);
});

test('default quantity: 1000 for Forex, 1 otherwise', () => {
  for (const s of ['EURUSD', 'GBP_JPY', 'frxEURUSD', 'USDJPYm']) assert.equal(R.defaultQty(s), 1000);
  for (const s of ['XAUUSD', 'BTCUSD', 'USTEC', 'NAS100']) assert.equal(R.defaultQty(s), 1);
});
