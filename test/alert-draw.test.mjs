import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertBook } from '../alerts.js';
import { createTech, createWorld, closes, needs, drawSig, drawIdsOf, rearm } from '../alerts-tech.js';
import '../public/drawings.js';

const { AlertDraw: D, AlertRules: R, Drawings } = globalThis;
const MIN = 60000, T0 = Date.UTC(2026, 11, 16, 8, 0), S0 = T0 / 1000;
const bars = (closesArr, span = 60, t0 = S0) => closesArr.map((c, i) => ({ time: t0 + i * span, open: c, high: c, low: c, close: c, volume: 1 }));
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const B = bars(Array(30).fill(100)); // indexes 0..29, one a minute
const draw = (type, pts, s = {}, id = 'd1') => ({ id, type, pts: pts.map(([i, p]) => ({ t: S0 + i * 60, p })), s });
const line = (d, part, i) => D.value(d, part, B, 60).at(i);

test('a trend line is worth its straight line between its points, and nothing outside them', () => {
  const d = draw('trend', [[10, 100], [20, 110]], { extL: false, extR: false });
  near(line(d, 'line', 15), 105); near(line(d, 'line', 10), 100); near(line(d, 'line', 20), 110);
  assert.ok(Number.isNaN(line(d, 'line', 9)) && Number.isNaN(line(d, 'line', 21)));
});

test('rays and extended lines go on, in the direction the chart draws them', () => {
  const ray = draw('ray', [[10, 100], [20, 110]], { extL: false, extR: true });
  near(line(ray, 'line', 30), 120); assert.ok(Number.isNaN(line(ray, 'line', 5)));
  const rev = draw('ray', [[20, 110], [10, 100]], { extL: false, extR: true }); // drawn right to left: the ray goes left
  near(line(rev, 'line', 0), 90); assert.ok(Number.isNaN(line(rev, 'line', 25)));
  const ext = draw('extended', [[10, 100], [20, 110]], { extL: true, extR: true });
  near(line(ext, 'line', 0), 90); near(line(ext, 'line', 40), 130);
});

test('a vertical line is never a price; horizontal lines and rays are flat', () => {
  assert.equal(D.value(draw('trend', [[10, 100], [10, 110]]), 'line', B, 60), null);
  assert.equal(D.value(draw('vline', [[10, 100]]), 'line', B, 60), null);
  const h = draw('hline', [[10, 105]]); near(line(h, 'line', 0), 105); near(line(h, 'line', 99), 105);
  const r = draw('hray', [[10, 105]]); near(line(r, 'line', 12), 105); assert.ok(Number.isNaN(line(r, 'line', 5)));
});

test('the time axis is the chart\'s: bar numbers, so a gap in the bars does not bend a line', () => {
  const gap = [...bars([1, 1, 1], 60, S0), ...bars([1, 1, 1], 60, S0 + 3 * 60 + 2 * 86400)]; // a weekend between bar 2 and 3
  const d = { id: 'g', type: 'trend', pts: [{ t: gap[0].time, p: 100 }, { t: gap[5].time, p: 150 }], s: {} };
  near(D.value(d, 'line', gap, 60).at(3), 130); // bar 3 is the fourth bar: 3/5 of the way
});

test('a parallel channel: the first line, the second line through the third point, and the middle', () => {
  const d = draw('channel', [[10, 100], [20, 110], [15, 112]], { mid: true });
  near(line(d, 'a', 15), 105); near(line(d, 'b', 15), 112); near(line(d, 'mid', 15), 108.5); near(line(d, 'b', 20), 117);
});

test('a rectangle: top, bottom and middle between its time edges; extensions go on', () => {
  const d = draw('rect', [[10, 120], [20, 100]], {});
  near(line(d, 'top', 15), 120); near(line(d, 'bottom', 15), 100); near(line(d, 'mid', 15), 110);
  assert.ok(Number.isNaN(line(d, 'top', 25)));
  near(line(draw('rect', [[10, 120], [20, 100]], { extR: true }), 'top', 29), 120);
});

test('a Fibonacci level is the level\'s price, as the chart draws it, including a reversed one', () => {
  const lv = [0, 0.5, 1].map((c) => ({ c, on: true })).concat([{ c: 0.236, on: false }]);
  const d = draw('fib', [[10, 100], [20, 200]], { lv, rev: false, ext: true, extL: false });
  near(line(d, '0', 15), 200); near(line(d, '0.5', 15), 150); near(line(d, '1', 15), 100);
  assert.equal(D.value(d, '0.236', B, 60), null, 'a level that is switched off is not offered');
  assert.deepEqual(D.parts(d).map((p) => p.k), ['0', '0.5', '1']);
  near(line(d, '1', 29), 100, 1e-9); // extended right
  const rev = draw('fib', [[10, 100], [20, 200]], { lv, rev: true, ext: false });
  near(line(rev, '0', 15), 100); near(line(rev, '1', 15), 200); assert.ok(Number.isNaN(line(rev, '1', 25)));
  // the chart's own formula
  const c = 0.5, p = Drawings.TOOLS.fib; assert.ok(p, 'fib is a drawing tool');
});

test('anything else, and anything damaged, is refused rather than guessed', () => {
  assert.equal(D.supports({ type: 'text', pts: [{ t: 1, p: 1 }] }), false);
  assert.equal(D.supports({ type: 'trend', pts: [{ t: 1, p: NaN }, { t: 2, p: 1 }] }), false);
  assert.equal(D.value({ type: 'trend', pts: [{ t: 1, p: 1 }], s: {} }, 'line', B, 60), null, 'one point is not a line');
  assert.equal(D.value(draw('channel', [[1, 1], [2, 2], [3, 3]]), 'nope', B, 60), null);
});

test('moving or re-extending changes the signature; recolouring does not', () => {
  const d = draw('trend', [[10, 100], [20, 110]], { color: '#fff', width: 1 });
  const same = JSON.parse(JSON.stringify(d)); same.s.color = '#000'; same.s.width = 4; same.name = 'x';
  assert.equal(D.signature(d), D.signature(same));
  const moved = JSON.parse(JSON.stringify(d)); moved.pts[1].p = 111; assert.notEqual(D.signature(d), D.signature(moved));
  const ext = JSON.parse(JSON.stringify(d)); ext.s.extR = true; assert.notEqual(D.signature(d), D.signature(ext));
});

test('suggest: zones for rectangles and channels, the nearest level for Fibonacci', () => {
  const s = D.suggest(draw('rect', [[10, 120], [20, 100]]), 0);
  assert.equal(s.op, 'enter'); assert.equal(s.right.part, 'top'); assert.equal(s.right2.part, 'bottom');
  const lv = [0, 0.5, 1].map((c) => ({ c, on: true }));
  const f = D.suggest(draw('fib', [[10, 100], [20, 200]], { lv }), 148);
  assert.equal(f.op, 'cross'); assert.equal(f.right.part, '0.5');
  assert.equal(D.suggest(draw('trend', [[1, 1], [2, 2]]), 0).right.part, 'line');
});

/* ---------- inside the alert rules ---------- */
const price = { k: 'price' };
const onLine = (op, right, extra = {}) => ({ tf: 'M1', left: price, op, right, ...extra });
const ref = (d, part = 'line') => ({ k: 'draw', id: d.id, part, tool: d.type, label: 'Trend line' });
const mk = (conds, trigger = 'once', o = {}) => ({ id: 'a', src: 'x', symbol: 'S', status: 'active', armedAt: T0, ...R.sanitize(conds, trigger), ...o });

test('rules: a drawing is a price operand only on the right; the price is the other side', () => {
  const d = draw('trend', [[10, 100], [20, 110]]);
  assert.equal(R.sanitize([onLine('up', ref(d))], 'once').conds[0].right.id, 'd1');
  assert.throws(() => R.sanitize([{ tf: 'M1', left: ref(d), op: 'up', right: { k: 'value', v: 1 } }], 'once'));
  assert.throws(() => R.sanitize([{ tf: 'M1', left: { k: 'ind', id: 'sma', p: { len: 2, src: 'close' }, plot: 'ma' }, op: 'up', right: ref(d) }], 'once'), /price/i);
  assert.throws(() => R.sanitize([onLine('up', { ...ref(d), tool: 'text' })], 'once'));
  assert.throws(() => R.sanitize([onLine('up', { ...ref(d), id: '../x' })], 'once'));
  assert.match(R.text(mk([onLine('up', { ...ref(d), label: 'Trend line' })])), /Trend line/);
});

test('rules: Greater / Less Than on the price needs a minimum tick past the level', () => {
  const c = R.sanitize([onLine('gt', { k: 'value', v: 100 }, { tick: 0.01 })], 'every').conds[0];
  assert.equal(c.tick, 0.01);
  const met = (l) => R.met(c, null, { l, r: 100 });
  assert.equal(met(100), false); assert.equal(met(100.005), false); assert.equal(met(100.01), true);
  const lt = R.sanitize([onLine('lt', { k: 'value', v: 100 }, { tick: 0.01 })], 'every').conds[0];
  assert.equal(R.met(lt, null, { l: 99.99, r: 100 }), true); assert.equal(R.met(lt, null, { l: 99.995, r: 100 }), false);
  assert.equal(R.sanitize([onLine('gt', { k: 'value', v: 100 }, { tick: -1 })], 'every').conds[0].tick, undefined);
});

/* ---------- the engine ---------- */
test('bars reach back to the first point of a drawing, so its line can be placed', () => {
  const d = draw('trend', [[0, 100], [20, 110]]);
  const a = mk([onLine('up', ref(d))]);
  const n = needs([a], S0 + 40 * 60, new Map([[d.id, d]])).get('M1');
  assert.ok(n.since <= S0 - 3 * 60 + 1, 'since the drawing began');
});

test('a close over a drawn line fires; a close short of it does not', () => {
  const d = draw('ray', [[0, 100], [10, 110]], { extR: true });
  const draws = new Map([[d.id, d]]);
  const a = mk([onLine('up', ref(d))], 'once');
  // the line is at 100 + i, bars climb past it between bar 14 and 15
  const series = bars(Array.from({ length: 20 }, (_, i) => (i < 15 ? 90 + i * 0.5 : 120)));
  const out = closes(a, new Map([['M1', series]]), { now: T0 + 20 * MIN, draws });
  assert.equal(out.length, 1);
  assert.equal(out[0].at, T0 + 16 * MIN, 'at the close of the first bar over the line (bar 15)');
  const short = bars(Array.from({ length: 20 }, (_, i) => 90 + i * 0.5)); // never reaches it
  assert.equal(closes(mk([onLine('up', ref(d))], 'once'), new Map([['M1', short]]), { now: T0 + 20 * MIN, draws }).length, 0);
  assert.equal(closes(mk([onLine('up', ref(d))], 'once'), new Map([['M1', series]]), { now: T0 + 20 * MIN, draws: new Map() }).length, 0, 'a missing drawing is no line');
});

/* live: moved drawing restarts the alert, deleted drawing stops it */
function rig(alerts, series, boards, clock = { t: T0 + 30 * MIN + 10000 }) {
  const book = createAlertBook(alerts), out = [], released = [];
  const tech = createTech({
    book, saved() {}, now: () => clock.t,
    bars: async (src, sym, tf, to, count) => series[tf].filter((b) => b.time * 1000 <= to).slice(-count).map((b) => ({ ...b })),
    drawings: (src, sym) => boards.get(`${src}.${sym}`) || null,
    fire: (a, hit) => out.push({ id: a.id, ...hit }), changed: (a) => released.push(a.id),
  });
  return { book, tech, out, released, clock };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('live: a tick across a drawn line fires the alert', async () => {
  const d = draw('extended', [[0, 100], [30, 100]], { extL: true, extR: true });
  const boards = new Map([['x.S', new Map([[d.id, d]])]]);
  const a = mk([onLine('up', ref(d))], 'once', { armedAt: T0 + 30 * MIN });
  const r = rig([a], { M1: bars(Array(31).fill(90)) }, boards);
  r.tech.refresh(); r.tech.pulse(); await settle();
  r.tech.tick('x', 'S', 95, r.clock.t); assert.equal(r.out.length, 0);
  r.clock.t += 1000; r.tech.tick('x', 'S', 101, r.clock.t);
  assert.equal(r.out.length, 1); assert.equal(a.status, 'triggered');
});

test('live: moving the drawing restarts the alert from that moment; styling it does not', async () => {
  const d = draw('hline', [[0, 100]]);
  const draws = new Map([[d.id, d]]), boards = new Map([['x.S', draws]]);
  const a = mk([onLine('up', ref(d))], 'every', { armedAt: T0 });
  const r = rig([a], { M1: bars(Array(31).fill(90)) }, boards);
  r.tech.refresh(); const sig = a.dsig; assert.ok(sig);
  draws.set(d.id, { ...d, s: { ...d.s, color: '#f00' } }); r.tech.drawingsChanged();
  assert.equal(a.dsig, sig, 'colour is not a move');
  const armed = a.armedAt;
  r.clock.t += 5 * MIN;
  draws.set(d.id, { ...d, pts: [{ t: S0, p: 95 }] }); r.tech.drawingsChanged();
  assert.notEqual(a.dsig, sig); assert.ok(a.armedAt > armed, 'armed again from the move');
});

test('live: deleting the drawing stops the alert and says why', async () => {
  const d = draw('hline', [[0, 100]]);
  const draws = new Map([[d.id, d]]), boards = new Map([['x.S', draws]]);
  const a = mk([onLine('up', ref(d))], 'every');
  const r = rig([a], { M1: bars(Array(31).fill(90)) }, boards);
  r.tech.refresh();
  draws.delete(d.id); assert.equal(r.tech.drawingsChanged(), true);
  assert.equal(a.status, 'paused'); assert.match(a.why, /deleted/); assert.deepEqual(r.released, ['a']);
  assert.deepEqual(drawIdsOf(a), ['d1']); assert.equal(drawSig(a, draws), '');
});
