import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';
const D = globalThis.Drawings;
const bar = (low, high, close = (low + high) / 2) => ({ time: 0, open: close, low, high, close });
const ctx = (bars) => ({ bars, tick: 0.01, prec: 2, idx: (t) => t, at: (i) => i });
const make = (type, e, t, s, end = 10, style = {}) => { const d = D.make(type, [{ t: 0, p: e }, { t: 0, p: t }, { t: 0, p: s }, { t: end, p: e }]); Object.assign(d.s, style); return d; };

test('quantity, amounts and reward:risk follow TradingView\'s formulas', () => {
  const r = D.positionStats(make('long', 70501.61, 73539.65, 69909.99, 10, { accountSize: 100, risk: 90 }), ctx([]));
  assert.equal(r.qty.toFixed(3), '0.152'); // the figures in the tutorial's stills
  assert.equal(Math.round(r.stopAmount), 10);
  assert.equal(r.rr.toFixed(2), '5.14');
  assert.equal(r.downTicks, 59162);
});
test('risk as money, and leverage caps the quantity', () => {
  assert.equal(D.positionStats(make('long', 100, 110, 90, 10, { riskMode: 'money', risk: 50 }), ctx([])).qty, 5);
  assert.equal(D.positionStats(make('long', 100, 110, 99.99, 10, { leverage: 5 }), ctx([])).qty, 50);
});
test('open until a level is reached, then closed; both in one bar counts as the stop', () => {
  const d = make('long', 100, 110, 95);
  const open = D.positionStats(d, ctx([bar(99, 101), bar(100, 104, 103)]));
  assert.deepEqual([open.closed, open.pnl], [null, 3]);
  assert.equal(D.positionStats(d, ctx([bar(99, 101), bar(105, 111)])).pnl, 10);
  assert.equal(D.positionStats(d, ctx([bar(99, 101), bar(94, 111)])).pnl, -5);
});
test('a target reached before the entry does not count; short mirrors long', () => {
  assert.equal(D.positionStats(make('long', 100, 110, 95), ctx([bar(108, 112, 109)])).closed, null);
  const r = D.positionStats(make('short', 100, 90, 105), ctx([bar(99, 101), bar(89, 95)]));
  assert.deepEqual([r.closed, r.pnl, r.rr], ['target', 10, 2]);
});
test('bars past the right edge are ignored', () => {
  assert.equal(D.positionStats(make('long', 100, 110, 95, 1), ctx([bar(99, 101), bar(100, 102, 101), bar(90, 120)])).closed, null);
});
test('levels cannot cross the entry, and a stored drawing survives', () => {
  const d = make('long', 100, 90, 110);
  D.settle(d);
  assert.deepEqual(d.pts.map((p) => p.p), [100, 100, 100, 100]);
  const back = D.sanitize(JSON.parse(JSON.stringify(make('short', 100, 90, 105))));
  assert.equal(back.type, 'short');
  assert.equal(back.s.leverage, 10000);
});
test('label wording, full and compact', () => {
  const d = make('long', 100, 110, 95), c = ctx([]);
  const t = D.positionText(d, D.positionStats(d, c), c);
  assert.equal(t.target, 'Target: 10.00 (10.00%) 1,000, Amount: 1500');
  assert.equal(t.middle[1], 'Risk/Reward Ratio: 2');
  d.s.compact = true;
  assert.equal(D.positionText(d, D.positionStats(d, c), c).stop, '5.00 (5.00%) 500, 750');
});
test('forex decimals are never split by thousands separators', () => {
  const d = make('long', 1.16718, 1.16839, 1.16597), c = { ...ctx([]), tick: 0.00001, prec: 5 };
  assert.match(D.positionText(d, D.positionStats(d, c), c).target, /^Target: 0\.00121 \(0\.10%\) 121,/);
});
test('stat labels stay inside the pane when the box runs past its edge', () => {
  const d = make('long', 100, 110, 95, 10, { always: true });
  const c = { ...ctx([]), W: 300, H: 500, tw: (t) => t.length * 7, X: (t) => 280 + t * 10, Y: (p) => 1000 - p * 5 };
  for (const t of D.TOOLS.long.shape(d, c).texts) {
    const half = Math.max(...t.text.map((line) => c.tw(line))) / 2;
    assert.ok(t.x - half >= 0 && t.x + half <= c.W, t.text[0]);
  }
});

test('simple mode: the lot is risk / stop distance / contract size, cut to 0.01 and never rounded up', () => {
  assert.equal(D.lotsFor(200, 3631.627 - 3628.917, 100), 0.73); // 0.738...
  assert.equal(D.lotsFor(200, 2, 100), 1);
  assert.equal(D.lotsFor(29, 1, 100), 0.29); // 0.29 * 100 is 28.999999999999996 in floating point
  assert.equal(D.lotsFor(200, 1.1001 - 1.0981, 100000), 1); // 0.999999999999... from the subtraction
  assert.equal(D.lotsFor(1, 10, 100), 0);
  assert.equal(D.lotsFor(200, 0, 100), null);
  assert.equal(D.lotsFor(200, 5, undefined), null);
});
const gold = (style = {}, k = { status: 'ok', size: 100, min: 0.01, max: 200 }, bars = [bar(3630, 3633, 3632)]) => {
  const d = make('long', 3631.627, 3637.047, 3628.917, 10, { simple: true, accountSize: 2000, risk: 10, leverage: 1, lotSize: 7, ...style });
  const c = { ...ctx(bars), tick: 0.001, prec: 3, contract: () => k };
  return D.positionText(d, D.positionStats(d, c), c);
};
test('simple mode: lot, risk, target, open P&L and RR in money; leverage and lot size play no part', () => {
  const t = gold();
  assert.deepEqual([t.stop, t.target, t.lots], ['Risk: 197.83', 'Target: 395.66', 0.73]);
  assert.deepEqual(t.middle, ['Lot: 0.73', 'Open P&L: +27.23, RR: 2']);
  assert.deepEqual(gold({ compact: true }).middle, ['Lot: 0.73', '+27.23, 2']);
  assert.equal(gold({ riskMode: 'money', risk: 200 }).lots, 0.73);
});
test('simple mode: says what it cannot work out, and warns outside the broker\'s lot limits', () => {
  assert.equal(gold({}, { status: 'loading' }).middle[0], 'Lot: \u2026');
  assert.equal(gold({}, { status: 'error', missing: true }).middle[0], 'Lot: \u2014 (not on Exness)');
  assert.equal(gold({}, { status: 'error' }).target, 'Target: \u2014');
  assert.equal(gold({ risk: 0.01 }).middle[0], 'Lot: below 0.01');
  assert.equal(gold({ risk: 0.01 }).stop, 'Risk: \u2014'); // no lot, no trade to risk anything on
  assert.equal(gold({}, { status: 'ok', size: 100, min: 1, max: 200 }).middle[0], 'Lot: 0.73 (below min 1)');
  assert.equal(gold({}, undefined, [bar(3600, 3610)]).middle[1], 'Open P&L: not filled, RR: 2');
});

test('handles as on TradingView: a circle at the entry, squares elsewhere; labels stay clear of them', () => {
  const d = make('long', 100, 110, 95, 10, { always: true });
  const c = { ...ctx([]), W: 400, H: 800, hr: 13, ts: 12, tw: (t) => t.length * 7, X: (t) => 100 + t * 10, Y: (p) => 1000 - p * 6 };
  d.hot = true;
  const o = D.TOOLS.long.shape(d, c);
  assert.deepEqual(o.handles.map((h) => !!h.sq), [false, true, true, true]);
  const [target, stop, middle] = o.texts, yT = 340, yE = 400, yS = 430, h = (n) => n * 12 * 1.3 + 10;
  assert.ok(target.y - 5 + h(1) <= yT - c.hr, 'target label above its handle');
  assert.ok(stop.y - 5 >= yS + c.hr, 'stop label below its handle');
  assert.ok(middle.y - 5 + h(2) <= yE - c.hr, 'a narrow box lifts the middle label above the entry handles');
});
test('Auto-lock leaves positions alone', () => {
  assert.deepEqual([D.TOOLS.long.autoLock, D.TOOLS.short.autoLock, D.TOOLS.rect.autoLock], [false, false, undefined]);
});
