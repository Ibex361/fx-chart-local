import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertBook, fields, render } from '../alerts.js';
import { createWorld, evaluate, admit, closes, createTech, createHistory, rearm, replay, TOO_OFTEN } from '../alerts-tech.js';

const { AlertRules: R, Indicators: I } = globalThis;
const MIN = 60000, T0 = Date.UTC(2026, 11, 16, 8, 0), S0 = T0 / 1000;
const bars = (closesArr, span = 60, t0 = S0) => closesArr.map((c, i) => ({ time: t0 + i * span, open: c, high: c, low: c, close: c, volume: 1 }));
const price = { k: 'price' }, val = (v) => ({ k: 'value', v });
const sma = (len, extra = {}) => ({ k: 'ind', id: 'sma', p: { len, src: 'close' }, plot: 'ma', ...extra });
const cond = (op, right, o = {}) => ({ tf: 'M1', left: price, op, right, ...o });
const alert = (conds, trigger = 'once', o = {}) => ({ id: 'a', src: 'x', symbol: 'S', status: 'active', armedAt: T0, ...R.sanitize(conds, trigger), ...o });
/* feeds closing prices as consecutive live samples; returns which of them met the condition */
const hits = (c, values, close = false) => {
  let prev = null;
  return values.map((l) => { const cur = { l, ...(typeof c.right === 'object' && c.right.k === 'value' ? { r: c.right.v } : {}), ...(c.right2 ? { r2: c.right2.v } : {}) }; const h = R.met(c, prev, cur, close); prev = R.remember(cur); return h; });
};

test('the thirteen operators and five triggers are TradingView\'s', () => {
  assert.deepEqual(R.OPS.map((o) => o[1]), ['Crossing', 'Crossing Up', 'Crossing Down', 'Greater Than', 'Less Than', 'Entering Channel', 'Exiting Channel', 'Inside Channel', 'Outside Channel', 'Moving Up', 'Moving Down', 'Moving Up %', 'Moving Down %']);
  assert.deepEqual(R.TRIGGERS.map((t) => t[1]), ['Only once', 'Every time', 'Once per bar', 'Once per bar close', 'Once per minute']);
});

test('live crossings: reaching the level counts, direction is respected', () => {
  assert.deepEqual(hits(cond('up', val(10)), [9, 9.5, 10, 11, 9, 10.5]), [false, false, true, false, false, true]);
  assert.deepEqual(hits(cond('down', val(10)), [11, 10, 9, 11, 8]), [false, true, false, false, true]);
  assert.deepEqual(hits(cond('cross', val(10)), [9, 11, 9]), [false, true, true]);
});

test('live crossings: touching, resting on the level and leaving is one crossing', () => {
  assert.deepEqual(hits(cond('cross', val(10)), [9, 10, 10, 10, 11]), [false, true, false, false, false]);
  assert.deepEqual(hits(cond('cross', val(10)), [11, 10, 10, 9]), [false, true, false, false]);
});

test('bar-close crossings are ta.crossover / ta.crossunder', () => {
  assert.deepEqual(hits(cond('up', val(10)), [9, 10, 11], true), [false, false, true], 'closing on the level is not over it');
  assert.deepEqual(hits(cond('down', val(10)), [11, 10, 9], true), [false, false, true]);
});

test('an event needs a previous value: no crossing on the first sample, none out of NaN', () => {
  assert.deepEqual(hits(cond('up', val(10)), [12]), [false]);
  assert.deepEqual(hits(cond('up', val(10)), [NaN, 12]), [false, false]);
});

test('greater and less than are strict states', () => {
  assert.deepEqual(hits(cond('gt', val(10)), [10, 10.1, 11, 9]), [false, true, true, false]);
  assert.deepEqual(hits(cond('lt', val(10)), [10, 9.9]), [false, true]);
});

test('channels: entering and exiting are events, inside and outside are states, bounds in either order', () => {
  const ch = (op) => cond(op, val(20), { right2: val(10) });
  assert.deepEqual(hits(ch('enter'), [5, 15, 16, 25, 18]), [false, true, false, false, true]);
  assert.deepEqual(hits(ch('exit'), [15, 25, 26, 15, 5]), [false, true, false, false, true]);
  assert.deepEqual(hits(ch('inside'), [5, 15, 20, 21]), [false, true, true, false]);
  assert.deepEqual(hits(ch('outside'), [5, 15, 21]), [true, false, true]);
  assert.deepEqual(hits(cond('inside', val(10), { right2: val(20) }), [15]), [true]);
});

test('moving: by an amount or a percentage, against any of the last N bars', () => {
  const run = (op, amount, n, closesArr) => {
    const w = createWorld(); w.set('M1', bars(closesArr));
    return evaluate(alert([cond(op, val(amount), { bars: n })]), w, null, null, S0, true).hit;
  };
  assert.equal(run('mup', 5, 3, [100, 101, 102, 105]), true);
  assert.equal(run('mup', 5, 2, [100, 101, 102, 105]), false, 'the low is older than 2 bars');
  assert.equal(run('mdown', 5, 3, [100, 99, 98, 95]), true);
  assert.equal(run('mdown', 5, 3, [100, 99, 98, 96]), false);
  assert.equal(run('mupp', 2, 1, [100, 102]), true);
  assert.equal(run('mdownp', 2, 1, [100, 98.5]), false);
});

test('validation: what a client may send', () => {
  const bad = (conds, trigger = 'once') => assert.throws(() => R.sanitize(conds, trigger), (e) => e.status === 400);
  bad([]); bad(Array(6).fill(cond('gt', val(1))), 'bar');
  bad([cond('nope', val(1))]); bad([cond('gt', val(1), { tf: 'M7' })]); bad([cond('gt', val(1))], 'sometimes');
  bad([cond('gt', { k: 'value', v: 'x' })]); bad([cond('gt', val(1), { left: val(2) })]);
  bad([cond('gt', { k: 'ind', id: 'nope', p: {}, plot: 'x' })]); bad([cond('gt', sma(5, { plot: 'zz' }))]);
  bad([cond('inside', val(1))]); bad([cond('mup', val(1))]); bad([cond('mup', val(-1), { bars: 3 })]);
  bad([cond('gt', val(1)), cond('lt', val(9))], 'once');
  assert.equal(R.sanitize([cond('gt', val(1)), cond('lt', val(9))], 'close').conds.length, 2);
  assert.throws(() => fields({ conds: [cond('gt', val(1))] }), (e) => e.status === 400, 'a trigger is required');
});

test('a snapshot keeps the inputs, and moves Calculation > Timeframe onto the operand', () => {
  const d = I.get('rsi'), inst = { type: 'rsi', def: d, p: { ...I.defaults(d).p, len: 7, tf: 'H4', wait: false } };
  const o = R.snapshot(inst, 'rsi');
  inst.p.len = 99;
  assert.equal(o.p.len, 7); assert.equal(o.p.tf, ''); assert.equal(o.tf, 'H4'); assert.equal(o.wait, false);
  assert.deepEqual(R.tfsOf([{ tf: 'M15', left: o, op: 'gt', right: val(70) }]), ['M15', 'H4']);
});

test('default text reads like TradingView\'s', () => {
  const a = alert([{ tf: 'H1', left: { k: 'ind', id: 'rsi', p: { len: 14 }, plot: 'rsi' }, op: 'up', right: val(70) }]);
  assert.equal(R.describe(a), 'S, 60 RSI 14 Crossing Up 70');
  assert.equal(R.conditionText(alert([cond('enter', val(20), { right2: val(10) })]).conds[0]), 'Price Entering Channel 10 – 20');
  assert.equal(R.conditionText(alert([cond('mupp', val(1.5), { bars: 3 })]).conds[0]), 'Price Moving Up % 1.5% within 3 bars');
});

test('placeholders: bar values, interval, plot_N and plot("name")', () => {
  const a = { symbol: 'S', src: 'x', conds: [], message: '{{ticker}} {{interval}} o={{open}} c={{close}} {{time}} {{plot_0}} {{plot("Slow line")}} {{plot(\'Fast line\')}} {{plot("nope")}} {{huh}}' };
  const out = render(a, { interval: '60', bar: { time: S0, open: 1.1, high: 2, low: 1, close: 1.2, volume: 5 }, plots: [['Fast line', 1.15], ['Slow line', 1.05]] });
  assert.equal(out, 'S 60 o=1.1 c=1.2 2026-12-16T08:00:00Z 1.15 1.05 1.15 {{plot("nope")}} {{huh}}');
});

test('price alerts\' take() never touches a technical alert', () => {
  const book = createAlertBook([alert([cond('gt', val(1))])]);
  assert.equal(book.take('x', 'S', 5).length, 0);
  assert.equal(book.get('a').status, 'active');
  assert.ok(!('cond' in book.get('a')));
});

/* ---------- triggers ---------- */
test('admit: once stops the alert', () => {
  const a = alert([cond('gt', val(1))]);
  assert.ok(admit(a, T0, S0)); assert.equal(a.status, 'triggered'); assert.ok(!admit(a, T0 + 1, S0));
});
test('admit: once per minute', () => {
  const a = alert([cond('gt', val(1))], 'minute');
  assert.ok(admit(a, T0, S0)); assert.ok(!admit(a, T0 + 59999, S0)); assert.ok(admit(a, T0 + MIN, S0));
});
test('admit: once per bar', () => {
  const a = alert([cond('gt', val(1))], 'bar');
  assert.ok(admit(a, T0, S0)); assert.ok(!admit(a, T0 + 30000, S0)); assert.ok(admit(a, T0 + MIN, S0 + 60));
});
test('admit: more than 15 firings in 3 minutes stops the alert', () => {
  const a = alert([cond('gt', val(1))], 'every');
  for (let i = 0; i < TOO_OFTEN.n; i++) { assert.ok(admit(a, T0 + i * 1000, S0)); assert.equal(a.status, 'active'); }
  assert.ok(admit(a, T0 + 20000, S0)); assert.equal(a.status, 'throttled');
  const b = alert([cond('gt', val(1))], 'every');
  for (let i = 0; i < 60; i++) admit(b, T0 + i * 15000, S0);
  assert.equal(b.status, 'active', 'spread out, it keeps running');
});

/* ---------- the maths is the chart's ---------- */
test('a world\'s indicator values equal the chart\'s, incrementally and from scratch', () => {
  const data = bars(Array.from({ length: 400 }, (_, i) => 100 + Math.sin(i / 7) * 5 + (i % 5) * 0.3));
  const d = I.get('rsi'), p = R.sanitize([cond('gt', { k: 'ind', id: 'rsi', p: {}, plot: 'rsi' })], 'once').conds[0].right.p;
  const full = I.calc(d, p, data, null, 0, {}).o.rsi;
  const w = createWorld(), c = { tf: 'M1' }, o = { k: 'ind', id: 'rsi', p, plot: 'rsi' };
  w.set('M1', data.slice(0, 390).map((b) => ({ ...b })));
  w.value(o, c, 389, true);
  for (let i = 390; i < 400; i++) { w.at('M1').bars.push({ ...data[i], close: 1 }); w.value(o, c, i, true); w.at('M1').bars[i].close = data[i].close; assert.ok(Math.abs(w.value(o, c, i, true) - full[i]) < 1e-9, `bar ${i}`); }
});

/* ---------- once per bar close ---------- */
const hist = (arr, tf = 'M1', span = 60) => new Map([[tf, bars(arr, span)]]);
test('closes: fires on the bar whose close crossed, not on a forming bar', () => {
  const a = alert([cond('up', val(10))], 'close');
  assert.deepEqual(closes(a, hist([9, 9, 11]), { now: T0 + 2 * MIN + 30000 }), [], 'bar 2 is still forming');
  assert.equal(a.closed, T0 + 2 * MIN);
  const h = closes(a, hist([9, 9, 11]), { now: T0 + 3 * MIN + 25000 });
  assert.equal(h.length, 1); assert.equal(h[0].at, T0 + 3 * MIN); assert.equal(h[0].ctx.bar.close, 11);
});
test('closes: the newest bar is not believed until it settles or a later bar exists', () => {
  const a = alert([cond('up', val(10))], 'close');
  assert.equal(closes(a, hist([9, 9, 11]), { now: T0 + 3 * MIN + 5000 }).length, 0);
  assert.equal(closes(a, hist([9, 9, 11, 11]), { now: T0 + 3 * MIN + 5000 }).length, 1);
});
test('closes: a bar is judged once', () => {
  const a = alert([cond('gt', val(10))], 'close');
  assert.equal(closes(a, hist([11]), { now: T0 + 2 * MIN }).length, 1);
  assert.equal(closes(a, hist([11]), { now: T0 + 2 * MIN }).length, 0);
});
test('closes: bars that ended before the alert was set never count', () => {
  const a = alert([cond('gt', val(10))], 'close', { armedAt: T0 + 10 * MIN });
  assert.equal(closes(a, hist([11, 11, 11]), { now: T0 + 20 * MIN }).length, 0);
});
test('closes: an indicator against an indicator', () => {
  const a = alert([{ tf: 'M1', left: sma(2), op: 'up', right: sma(5) }], 'close', { armedAt: T0 + 6 * MIN });
  const h = closes(a, hist([10, 9, 8, 7, 6, 5, 4, 20, 20]), { now: T0 + 20 * MIN });
  assert.equal(h.length, 1); assert.equal(h[0].at, T0 + 8 * MIN);
  assert.deepEqual(h[0].ctx.plots, [['SMA', 12]]);
});
test('closes: several conditions must hold on the same close', () => {
  const two = (lim) => alert([cond('up', val(10)), cond('lt', val(lim))], 'close');
  assert.equal(closes(two(11.5), hist([9, 12, 12]), { now: T0 + 20 * MIN }).length, 0);
  assert.equal(closes(two(13), hist([9, 12, 12]), { now: T0 + 20 * MIN }).length, 1);
});
test('closes: a condition on a larger interval reads only that interval\'s closed bars', () => {
  const h = new Map([['M1', bars(Array(12).fill(1))], ['M5', bars([50, 99], 300)]]);
  const c = [cond('gt', val(0)), { tf: 'M5', left: price, op: 'gt', right: val(60) }];
  assert.equal(closes(alert(c, 'close'), h, { now: T0 + 9 * MIN + 30000 }).length, 0, 'the second M5 bar has not closed');
  assert.equal(closes(alert(c, 'close'), h, { now: T0 + 12 * MIN }).length, 1);
});

/* ---------- live runner ---------- */
function rig(alerts, series, clock = { t: T0 + 30 * MIN + 10000 }) {
  const book = createAlertBook(alerts), out = [], released = [], calls = [];
  const tech = createTech({
    book, saved() {}, now: () => clock.t,
    bars: async (src, sym, tf, to, count) => { calls.push([tf, count]); return series[tf].filter((b) => b.time * 1000 <= to).slice(-count).map((b) => ({ ...b })); },
    fire: (a, hit) => out.push({ id: a.id, ...hit }), changed: (a) => released.push(a.id),
  });
  return { book, tech, out, released, calls, clock };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('live: a tick fires an indicator alert against the forming bar', async () => {
  const series = { M1: bars(Array(31).fill(10)) };
  const a = alert([{ tf: 'M1', left: sma(2), op: 'up', right: val(15) }], 'once', { armedAt: T0 + 30 * MIN });
  const r = rig([a], series);
  r.tech.pulse(); await settle();
  assert.ok(r.tech.ready('x', 'S'));
  r.tech.tick('x', 'S', 12, r.clock.t); assert.equal(r.out.length, 0, 'SMA 11');
  r.clock.t += 1000; r.tech.tick('x', 'S', 21, r.clock.t);
  assert.equal(r.out.length, 1, 'SMA 15.5');
  assert.deepEqual(r.out[0].plots, [['SMA', 15.5]]); assert.equal(r.out[0].interval, '1');
  assert.equal(a.status, 'triggered'); assert.deepEqual(r.released, ['a']);
});

test('live: an operand that waits for its timeframe to close does not move with ticks', async () => {
  const series = { M1: bars(Array(31).fill(10)), M15: bars([10, 10, 10], 900) };
  const a = alert([{ tf: 'M1', left: { k: 'ind', id: 'sma', p: { len: 1 }, plot: 'ma', tf: 'M15', wait: true }, op: 'gt', right: val(15) }], 'once');
  const r = rig([a], series);
  r.tech.pulse(); await settle();
  r.tech.tick('x', 'S', 99, r.clock.t);
  assert.equal(r.out.length, 0);
  const b = alert([{ tf: 'M1', left: { k: 'ind', id: 'sma', p: { len: 1 }, plot: 'ma', tf: 'M15', wait: false }, op: 'gt', right: val(15) }], 'once', { id: 'b' });
  r.book.add(b); r.tech.refresh(); r.tech.pulse(); r.clock.t += 31000; await settle(); r.tech.pulse(); await settle();
  r.tech.tick('x', 'S', 99, r.clock.t);
  assert.deepEqual(r.out.map((x) => x.id), ['b']);
});

test('live: paused and close-only alerts never fire on a tick', async () => {
  const series = { M1: bars(Array(31).fill(10)) };
  const r = rig([alert([cond('gt', val(1))], 'once', { status: 'paused' }), alert([cond('gt', val(1))], 'close', { id: 'c', armedAt: T0 + 31 * MIN })], series);
  r.tech.pulse(); await settle();
  r.tech.tick('x', 'S', 50, r.clock.t);
  assert.equal(r.out.length, 0);
});

test('live: a symbol without technical alerts costs nothing and asks the broker for nothing', async () => {
  const r = rig([], {});
  r.tech.pulse(); r.tech.tick('x', 'S', 1, r.clock.t); await settle();
  assert.equal(r.calls.length, 0);
});

test('history: after the first read only the newest bars are asked for', async () => {
  const series = bars(Array(3000).fill(1)), calls = [];
  let t = (S0 + 3000 * 60) * 1000;
  const h = createHistory({ now: () => t, bars: async (s, y, tf, to, count) => { calls.push(count); return series.filter((b) => b.time * 1000 <= to).slice(-count); } });
  assert.equal((await h.get('x', 'S', 'M1', 1000)).length, 1000);
  assert.deepEqual(calls, [1000]);
  calls.length = 0; t += MIN;
  assert.equal((await h.get('x', 'S', 'M1', 1000)).length, 1000);
  assert.equal(calls.length, 1); assert.ok(calls[0] < 10);
});

test('rearm forgets everything about the past', () => {
  const a = rearm({ closed: 1, rs: {}, fires: [1], lastBar: 1, firedAt: 1, unchecked: true }, T0);
  assert.deepEqual(a, { armedAt: T0 });
});

test('replay: a bar opening does not recalculate the indicator from the start (catch-up stays linear)', () => {
  const fullPasses = (n) => {
    const all = bars(Array.from({ length: n + 100 }, (_, i) => 100 + Math.sin(i)));
    const a = alert([{ tf: 'M1', left: sma(20), op: 'gt', right: val(1e9) }], 'once', { armedAt: T0 });
    const calc = I.calc;
    let full = 0;
    I.calc = (d, p, b, st, from, ctx) => { if (!st || from <= 0) full++; return calc(d, p, b, st, from, ctx); };
    try { replay([a], new Map([['M1', all]]), all.slice(100), { now: T0 + (n + 200) * MIN }); } finally { I.calc = calc; }
    return full;
  };
  const short = fullPasses(50);
  assert.ok(short > 0, 'the indicator was evaluated');
  assert.equal(fullPasses(500), short);
});
