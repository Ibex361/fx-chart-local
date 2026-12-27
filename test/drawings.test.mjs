import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';

const D = globalThis.Drawings;
const SPAN = 60;
const bars = Array.from({ length: 10 }, (_, i) => ({ time: 1000 + i * SPAN }));
/* a fake chart: 10 px per bar, price 1.0000 at y = 500, 1000 px per 1.0 of price (upwards) */
const ctx = (over = {}) => ({
  W: 400, H: 600, prec: 5, tick: 0.00001,
  idx: (t) => D.idxOf(bars, t, SPAN), at: (i) => D.timeAt(bars, i, SPAN),
  X(t) { return this.idx(t) * 10; }, Y: (p) => Math.round((500 - (p - 1) * 1000) * 1e6) / 1e6, fmt: (p) => p.toFixed(5), ...over,
});
const pts = (...a) => a.map(([i, p]) => ({ t: 1000 + i * SPAN, p }));
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('time <-> bar index: exact on bars, interpolated between, continued past both ends', () => {
  near(D.idxOf(bars, 1000 + 3 * SPAN, SPAN), 3);
  near(D.idxOf(bars, 1000 + 3.5 * SPAN, SPAN), 3.5);
  near(D.idxOf(bars, 1000 + 12 * SPAN, SPAN), 12); // future
  near(D.idxOf(bars, 1000 - 4 * SPAN, SPAN), -4); // before the first bar
  for (const i of [-3, 0, 2.25, 9, 15]) near(D.idxOf(bars, D.timeAt(bars, i, SPAN), SPAN), i);
});
test('time <-> bar index across a gap keeps whole bars whole', () => {
  const g = [{ time: 0 }, { time: 60 }, { time: 60 + 3 * 86400 }, { time: 120 + 3 * 86400 }];
  near(D.idxOf(g, 60 + 3 * 86400, 60), 2);
  near(D.idxOf(g, D.timeAt(g, 1.5, 60), 60), 1.5);
});

test('fib: level 0 on the second point, level 1 on the first; reverse swaps them', () => {
  near(D.fibPrice(1.1, 1.2, 0, false), 1.2);
  near(D.fibPrice(1.1, 1.2, 1, false), 1.1);
  near(D.fibPrice(1.1, 1.2, 0.618, false), 1.2 - 0.0618);
  near(D.fibPrice(1.1, 1.2, 0, true), 1.1);
  near(D.fibPrice(1.1, 1.2, 1.618, false), 1.2 - 0.1618); // beyond the first point
  near(D.fibPrice(1.2, 1.1, 0.5, false), 1.15); // a down move
});
test('fib: default levels are the 11 shown on TradingView, the rest hidden, 24 in all', () => {
  const lv = D.FIB_LEVELS();
  assert.equal(lv.length, 24);
  assert.deepEqual(lv.filter((l) => l.on).map((l) => l.c), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236]);
  assert.deepEqual([lv[0].col, lv[9].col, lv[10].col], ['#808080', '#9C27B0', '#E91E63']); // documented defaults
  assert.equal(lv.find((l) => l.c === 1.272).on, false);
});
test('fib shape: one line and one label per visible level, bands between them, handles on both points', () => {
  const d = D.make('fib', pts([2, 1.1], [6, 1.2]));
  const o = D.TOOLS.fib.shape(d, ctx());
  assert.equal(o.lines.length, 11 + 1); // levels + the trend line
  assert.equal(o.polys.length, 10);
  assert.equal(o.texts.length, 9); // 3.618 and 4.236 fall below the pane: no label for a level that is not on screen
  const t618 = o.texts.find((t) => t.text[0].startsWith('0.618'));
  assert.equal(t618.text[0], `0.618 (${(1.2 - 0.0618).toFixed(5)})`);
  assert.equal(t618.align, 'right'); // labels sit left of the levels
  const lvl0 = o.lines.find((l) => l.color === '#808080' && l.dash === 0);
  near(lvl0.y1, 500 - 0.2 * 1000); // level 0 on the second point
  assert.deepEqual(o.handles.map((h) => [h.k, h.x]), [[0, 20], [1, 60]]);
  near(lvl0.x1, 20); near(lvl0.x2, 60);
});
test('fib options: percents, prices off, extend, reverse', () => {
  const d = D.make('fib', pts([2, 1.1], [6, 1.2]));
  Object.assign(d.s, { pct: true, prices: false, ext: true, extL: true });
  const o = D.TOOLS.fib.shape(d, ctx());
  assert.ok(o.texts.some((t) => t.text[0] === '61.8%'));
  const l = o.lines.find((x) => x.dash === 0);
  assert.equal(l.x1, -10); assert.equal(l.x2, 410);
  d.s.rev = true; d.s.lv.forEach((v) => (v.on = v.c === 0));
  d.s.tl.on = false; d.s.fill = false;
  const r = D.TOOLS.fib.shape(d, ctx());
  near(r.lines[0].y1, 500 - 0.1 * 1000); // level 0 on the first point
});

test('measure: change, percent, ticks, bars and time', () => {
  const c = ctx();
  const s = D.measureStats(pts([1, 1.1])[0], pts([6, 1.1011])[0], c);
  near(s.diff, 0.0011); assert.equal(s.bars, 5); assert.equal(s.ticks, 110);
  assert.equal(s.lines[0], '+0.00110 (+0.10%) +110');
  assert.equal(s.lines[1], '5 bars, 5m');
  const down = D.measureStats(pts([6, 1.2])[0], pts([1, 1.1])[0], c);
  assert.ok(down.lines[0].startsWith('\u22120.10000 (\u22128.33%)'));
  assert.equal(down.lines[1], '\u22125 bars, 5m');
});
test('fmtDur uses the two largest units', () => {
  assert.equal(D.fmtDur(45), '45s'); assert.equal(D.fmtDur(5 * 60), '5m'); assert.equal(D.fmtDur(3700), '1h 1m');
  assert.equal(D.fmtDur(90000), '1d 1h'); assert.equal(D.fmtDur(86400 * 3 + 3600 * 5 + 60), '3d 5h');
});
test('measure shape: blue up, red down, a label, and no handles unless it is kept', () => {
  const up = D.make('measure', pts([1, 1.0], [5, 1.05])), dn = D.make('measure', pts([1, 1.05], [5, 1.0]));
  const a = D.TOOLS.measure.shape(up, ctx()), b = D.TOOLS.measure.shape(dn, ctx());
  assert.equal(a.texts[0].bg, '#2962FF'); assert.equal(b.texts[0].bg, '#F23645');
  assert.equal(a.texts[0].base, 'bottom'); assert.equal(b.texts[0].base, 'top');
  assert.equal(a.handles.length, 0);
  assert.equal(D.TOOLS.dpr.shape(D.make('dpr', pts([1, 1], [5, 1.05])), ctx()).handles.length, 2);
});

test('documented defaults: horizontal line, horizontal ray, rectangle', () => {
  const h = D.defaults('hline'), r = D.defaults('hray'), q = D.defaults('rect');
  assert.deepEqual([h.color, h.width, h.dash, h.showPrice, h.ts, h.ha, h.va, h.tc], ['#2962FF', 2, 0, true, 12, 'center', 'middle', '#2962FF']);
  assert.deepEqual([r.color, r.width, r.showPrice, r.va], ['#2962FF', 2, true, 'top']);
  assert.deepEqual([q.color, q.bg, q.op, q.fill, q.extL, q.extR, q.tc], ['#9C27B0', '#9C27B0', 0.2, true, false, false, '#9C27B0']);
});
test('horizontal line / ray: line, price tag, handle', () => {
  const h = D.make('hline', pts([4, 1.05])), o = D.TOOLS.hline.shape(h, ctx());
  assert.equal(o.lines[0].y1, 450); assert.equal(o.lines[0].x2, 400);
  assert.deepEqual(o.axis, [{ y: 450, text: '1.05000', color: '#2962FF' }]);
  h.s.showPrice = false; assert.equal(D.TOOLS.hline.shape(h, ctx()).axis.length, 0);
  const r = D.make('hray', pts([4, 1.05])), p = D.TOOLS.hray.shape(r, ctx());
  assert.equal(p.lines[0].x1, 40); assert.ok(p.lines[0].x2 >= 400);
  h.s.text = 'Support'; h.s.ha = 'left'; h.s.va = 'top';
  const t = D.TOOLS.hline.shape(h, ctx()).texts[0];
  assert.deepEqual([t.text, t.x, t.align, t.base], [['Support'], 6, 'left', 'bottom']);
});
test('rectangle: fill and border from the style, extends, middle line, eight handles', () => {
  const d = D.make('rect', pts([2, 1.1], [6, 1.2]));
  let o = D.TOOLS.rect.shape(d, ctx());
  assert.equal(o.polys[0].fill, 'rgba(156,39,176,0.2)');
  assert.deepEqual(o.polys[0].pts[0], [20, 300]); assert.deepEqual(o.polys[0].pts[2], [60, 400]);
  assert.equal(o.handles.length, 8);
  Object.assign(d.s, { border: false, fill: false, extR: true, mid: true });
  o = D.TOOLS.rect.shape(d, ctx());
  assert.equal(o.polys[0].fill, null); assert.equal(o.polys[0].stroke, null);
  assert.equal(o.polys[0].pts[1][0], 410); assert.equal(o.lines.length, 1);
});
test('rectangle text: Top is above the shape, Bottom below it, Middle inside; left/right follow the edges', () => {
  const d = D.make('rect', pts([2, 1.1], [6, 1.2])); // x 20..60, y 300..400
  d.s.text = 'Zone';
  const t = (va, ha) => { d.s.va = va; d.s.ha = ha; return D.TOOLS.rect.shape(d, ctx()).texts[0]; };
  let a = t('top', 'left');
  assert.deepEqual([a.x, a.y, a.align, a.base], [20, 296, 'left', 'bottom']);
  a = t('bottom', 'right');
  assert.deepEqual([a.x, a.y, a.align, a.base], [60, 404, 'right', 'top']);
  a = t('middle', 'center');
  assert.deepEqual([a.x, a.y, a.align, a.base], [40, 350, 'center', 'middle']);
  a = t('middle', 'left'); assert.equal(a.x, 26);
  d.s.extR = true; d.s.extL = true; a = t('top', 'right'); assert.equal(a.x, 400); // stays on the pane when extended
  a = t('top', 'left'); assert.equal(a.x, 0);
  d.s.extR = false; d.s.extL = false;
  const tiny = D.make('rect', pts([2, 1.1], [2.2, 1.1004])); tiny.s.text = 'Zone'; tiny.s.va = 'top';
  assert.ok(D.TOOLS.rect.shape(tiny, ctx()).texts[0].y < 400 - 0.4 * 1); // above even a tiny rectangle
});

test('a text is shown only while its shape is on the pane (W 400, H 600)', () => {
  const shapes = (type, p0, over, c = ctx()) => { const d = D.make(type, p0); Object.assign(d.s, over); return D.TOOLS[type].shape(d, c); };
  const txt = { text: 'T' };
  for (const ha of ['left', 'center', 'right']) {
    // rectangle extended right, scrolled so its left edge is past the right side of the pane (x 500..): nothing of it is visible
    const far = (i) => pts([i, 1.1], [i + 4, 1.2]);
    assert.equal(shapes('rect', far(50), { ...txt, ha, va: 'top', extR: true }).texts.length, 0, `extR off right ${ha}`);
    assert.equal(shapes('rect', far(50), { ...txt, ha, va: 'middle' }).texts.length, 0, `off right ${ha}`);
    assert.equal(shapes('rect', far(-20), { ...txt, ha, va: 'middle' }).texts.length, 0, `off left ${ha}`);
    // above / below the pane
    assert.equal(shapes('rect', pts([2, 1.7], [6, 1.8]), { ...txt, ha, va: 'bottom' }).texts.length, 0, `above ${ha}`);
    assert.equal(shapes('rect', pts([2, 0.5], [6, 0.6]), { ...txt, ha, va: 'top' }).texts.length, 0, `below ${ha}`);
    // visible, or partly visible (extended right from a left edge that is on the pane or off to the left)
    assert.equal(shapes('rect', pts([2, 1.1], [6, 1.2]), { ...txt, ha }).texts.length, 1);
    assert.equal(shapes('rect', pts([-30, 1.1], [-20, 1.2]), { ...txt, ha, extR: true }).texts.length, 1, `extR from the left ${ha}`);
    // horizontal ray starting past the right edge, line off the top / bottom
    assert.equal(shapes('hray', pts([50, 1.1]), { ...txt, ha }).texts.length, 0, `hray off right ${ha}`);
    assert.equal(shapes('hray', pts([5, 1.1]), { ...txt, ha }).texts.length, 1);
    assert.equal(shapes('hline', pts([5, 1.6]), { ...txt, ha, va: 'bottom' }).texts.length, 0, `hline above ${ha}`);
    assert.equal(shapes('hline', pts([5, 0.4]), { ...txt, ha, va: 'top' }).texts.length, 0, `hline below ${ha}`);
    assert.equal(shapes('hline', pts([5, 1.1]), { ...txt, ha }).texts.length, 1);
  }
  const ff = (i, over) => shapes('fib', pts([i, 1.1], [i + 4, 1.2]), over);
  assert.equal(ff(50, { ha: 'right' }).texts.length, 0); assert.equal(ff(-30, { ha: 'right' }).texts.length, 0);
  assert.equal(ff(-30, { ha: 'right', ext: true }).texts.length > 0, true); // extended: the lines cross the pane
  assert.ok(ff(2, {}).texts.length > 0);
  assert.equal(shapes('measure', pts([50, 1.1], [54, 1.2]), {}).texts.length, 0);
  assert.equal(shapes('measure', pts([2, 1.1], [6, 1.2]), {}).texts.length, 1);
});

test('rectangle: middle handles stay on the visible part when the corners are scrolled away', () => {
  const at = (d, k) => D.TOOLS.rect.shape(d, ctx()).handles.find((h) => h.k === k); // pane 400 x 600
  const d = D.make('rect', pts([-30, 1.1], [-20, 1.2])); // x -300..-200, y 300..400
  d.s.extR = true;
  for (const k of ['ab', 'cd']) assert.equal(at(d, k).x, 200, `extended right: ${k} in the middle of the pane`);
  assert.equal(at(d, 'a').x, -300); // corners stay on their points
  assert.equal(at(d, 'da').x, -300); // and so do the sides
  d.pts = pts([50, 1.1], [60, 1.2]); d.s.extR = false; d.s.extL = true; // corners at x 500 and 600
  assert.equal(at(d, 'ab').x, 200, 'extended left');
  d.s.extL = false; d.pts = pts([20, 1.1], [100, 1.2]); // wide, x 200..1000
  assert.equal(at(d, 'ab').x, 300, 'middle of what is shown');
  d.pts = pts([2, 0.5], [6, 1.9]); // tall, y -400..1000
  for (const k of ['bc', 'da']) assert.equal(at(d, k).y, 300, `tall: ${k}`);
  d.pts = pts([100, 1.1], [120, 1.2]); // nothing on the pane
  assert.equal(at(d, 'ab').x, 1100);
});

test('rectangle handles move only what they should', () => {
  const mk = () => D.make('rect', pts([2, 1.1], [6, 1.2]));
  const pt = { t: 1000 + 8 * SPAN, p: 1.3 }, c = ctx();
  const run = (k) => { const d = mk(); D.drag(d, k, pt, c); return d.pts.map((p) => [(p.t - 1000) / SPAN, p.p]); };
  assert.deepEqual(run('c'), [[2, 1.1], [8, 1.3]]);
  assert.deepEqual(run('b'), [[2, 1.3], [8, 1.2]]); // top-right corner: right edge and top edge
  assert.deepEqual(run('da'), [[8, 1.1], [6, 1.2]]);
  assert.deepEqual(run('cd'), [[2, 1.1], [6, 1.3]]);
  assert.deepEqual(run('ab'), [[2, 1.3], [6, 1.2]]);
});
test('trend line extends only where asked; ray and extended line start extended', () => {
  const d = D.make('trend', pts([2, 1.1], [6, 1.2]));
  let l = D.TOOLS.trend.shape(d, ctx()).lines[0];
  assert.deepEqual([l.x1, l.x2], [20, 60]);
  l = D.TOOLS.ray.shape(D.make('ray', pts([2, 1.1], [6, 1.2])), ctx()).lines[0];
  assert.equal(l.x1, 20); assert.ok(l.x2 > 1000); assert.ok(l.y2 < -1000);
  l = D.TOOLS.extended.shape(D.make('extended', pts([2, 1.1], [6, 1.2])), ctx()).lines[0];
  assert.ok(l.x1 < -1000 && l.x2 > 1000);
});
test('parallel channel: the second line passes through the third point, parallel to the first', () => {
  const d = D.make('channel', pts([2, 1.1], [6, 1.2], [4, 1.05]));
  const o = D.TOOLS.channel.shape(d, ctx());
  const [a, b] = o.lines;
  const slope = (l) => (l.y2 - l.y1) / (l.x2 - l.x1);
  near(slope(a), slope(b), 1e-9);
  const yAt = (l, x) => l.y1 + (x - l.x1) * slope(l);
  near(yAt(b, 40), 500 - 0.05 * 1000, 1e-6); // through (bar 4, 1.05)
  assert.equal(o.handles.length, 3);
  const e = D.make('channel', pts([2, 1.1], [6, 1.2], [4, 1.05]));
  D.drag(e, 2, { t: 1000, p: 1.0 }, ctx());
  assert.equal(e.pts[2].t, 1000 + 4 * SPAN); // stays at the middle, only its height follows
  assert.equal(e.pts[2].p, 1.0);
});

test('moving a drawing: whole bars along time, price as given, only on the axes the tool uses', () => {
  const c = ctx(), base = pts([2, 1.1], [6, 1.2]);
  const r = D.make('rect', base);
  assert.deepEqual(D.moved(r, base, 3, 0.05, c).map((p) => [(p.t - 1000) / SPAN, +p.p.toFixed(4)]), [[5, 1.15], [9, 1.25]]);
  const h = D.make('hline', pts([2, 1.1])), v = D.make('vline', pts([2, 1.1]));
  assert.deepEqual(D.moved(h, h.pts, 3, 0.05, c).map((p) => [p.t, +p.p.toFixed(4)]), [[1000 + 2 * SPAN, 1.15]]);
  assert.deepEqual(D.moved(v, v.pts, 3, 0.05, c).map((p) => [p.t, p.p]), [[1000 + 5 * SPAN, 1.1]]);
  D.drag(h, 0, { t: 5, p: 1.3 }, c); assert.deepEqual(h.pts[0], { t: 1000 + 2 * SPAN, p: 1.3 });
  D.drag(v, 0, { t: 5000, p: 9 }, c); assert.deepEqual(v.pts[0], { t: 5000, p: 1.1 });
});

test('hit testing: handles first, then lines and fills; outline of an unfilled shape; misses', () => {
  const d = D.make('rect', pts([2, 1.1], [6, 1.2]));
  const o = D.TOOLS.rect.shape(d, ctx());
  assert.deepEqual(D.hit(o, 21, 399, 8, 12, true), { handle: true, k: 'a' });
  assert.deepEqual(D.hit(o, 40, 350, 8, 12, true), { body: true }); // inside the fill
  assert.equal(D.hit(o, 40, 350, 8, 12, false).body, true);
  assert.equal(D.hit(o, 200, 200, 8, 12, true), null);
  d.s.fill = false; const u = D.TOOLS.rect.shape(d, ctx());
  assert.equal(D.hit(u, 40, 350, 8, 12, false), null);
  assert.deepEqual(D.hit(u, 40, 303, 8, 12, false), { body: true }); // near the top edge
  const h = D.TOOLS.hline.shape(D.make('hline', pts([4, 1.05])), ctx());
  assert.ok(D.hit(h, 100, 455, 8, 12, false)); assert.equal(D.hit(h, 100, 480, 8, 12, false), null);
});

test('fib bands are drawn but never grabbed: only its lines select it, so a finger can pan across them', () => {
  const o = D.TOOLS.fib.shape(D.make('fib', pts([2, 1.1], [6, 1.2])), ctx());
  assert.equal(D.hit(o, 40, 330, 2, 12, false), null); // inside the bands, between two lines
  assert.ok(D.hit(o, 40, 300 - 0.0, 8, 12, false)); // on the level 0 line
});

test('sanitize: keeps a valid item, drops broken ones, and cleans style values', () => {
  const tfs = { M5: 300, H1: 3600 };
  const good = D.make('rect', pts([1, 1.1], [3, 1.2]));
  const back = D.sanitize(JSON.parse(JSON.stringify(good)), tfs);
  assert.deepEqual(back.pts, good.pts); assert.deepEqual(back.s, good.s);
  assert.equal(D.sanitize({ type: 'nope', pts: [] }, tfs), null);
  assert.equal(D.sanitize({ type: 'rect', pts: [{ t: 1, p: 1 }] }, tfs), null); // wrong number of points
  assert.equal(D.sanitize({ type: 'rect', pts: [{ t: 1, p: NaN }, { t: 1, p: 1 }] }, tfs), null);
  assert.equal(D.sanitize(null, tfs), null);
  const bad = D.sanitize({ type: 'rect', pts: pts([1, 1], [2, 2]), vis: ['H1', 'W9'], s: { color: 'javascript:1', width: 99, op: 7, fill: 'yes', text: 5, bg: '#00ff00' } }, tfs);
  assert.equal(bad.s.color, '#9C27B0'); assert.equal(bad.s.width, 8); assert.equal(bad.s.op, 1);
  assert.equal(bad.s.fill, true); assert.equal(bad.s.text, ''); assert.equal(bad.s.bg, '#00ff00');
  assert.equal(bad.vis.hours.on, true); assert.equal(bad.vis.minutes.on, false); // the old list of intervals becomes units
  const f = D.sanitize({ type: 'fib', pts: pts([1, 1], [2, 2]), s: { lv: [{ c: 0.5, col: '#112233', on: true }, { c: 'x', col: '#112233', on: true }, { c: 1, col: 'red', on: true }] } }, tfs);
  assert.deepEqual(f.s.lv, [{ c: 0.5, col: '#112233', on: true }]);
});
test('defaults saved by the user are applied to new drawings, validated the same way', () => {
  const d = D.make('hline', pts([1, 1]), { color: '#ff0000', width: 4, nope: 1 });
  assert.equal(d.s.color, '#ff0000'); assert.equal(d.s.width, 4); assert.equal(d.s.nope, undefined);
});
test('every tool is described fully: name, category, points, defaults, settings, shape', () => {
  for (const id of D.NAMES) {
    const t = D.TOOLS[id];
    assert.ok(t.name && D.CATS[t.cat] && t.n >= 1 && t.n <= (t.born ? 4 : 3), id); // a one-click tool may keep more anchors than it asks for
    assert.equal(typeof t.def, 'function'); assert.ok(Array.isArray(t.ui)); assert.equal(typeof t.shape, 'function');
    const d = D.make(id, Array.from({ length: t.n }, (_, i) => ({ t: 1000 + (i + 2) * SPAN, p: 1.05 + i * 0.02 })));
    const o = t.shape(d, ctx());
    assert.ok(o.lines && o.polys && o.texts && o.handles && o.axis, id);
    for (const l of o.lines) for (const k of ['x1', 'y1', 'x2', 'y2']) assert.ok(Number.isFinite(l[k]), `${id} ${k}`);
  }
});
test('a shape is null while the chart cannot place a point (no data yet)', () => {
  const c = ctx({ X: () => null });
  for (const id of ['trend', 'rect', 'fib', 'measure', 'channel', 'hray', 'vline']) {
    const t = D.TOOLS[id], d = D.make(id, Array.from({ length: t.n }, () => ({ t: 1000, p: 1 })));
    assert.equal(t.shape(d, c), null, id);
  }
});

test('moveItem: reorders without touching the original, clamps, tolerates an empty list', () => {
  const l = ['rect', 'hline', 'fib', 'trend'];
  assert.deepEqual(D.moveItem(l, 0, 2), ['hline', 'fib', 'rect', 'trend']);
  assert.deepEqual(D.moveItem(l, 3, 0), ['trend', 'rect', 'hline', 'fib']);
  assert.deepEqual(D.moveItem(l, 1, 1), l);
  assert.deepEqual(D.moveItem(l, 0, 99), ['hline', 'fib', 'trend', 'rect']);
  assert.deepEqual(D.moveItem(l, -5, 1), ['hline', 'rect', 'fib', 'trend']);
  assert.deepEqual(l, ['rect', 'hline', 'fib', 'trend']);
  assert.deepEqual(D.moveItem([], 0, 1), []);
});

test('styleDelta: only what was tweaked, never the text, copies nested values', () => {
  const a = D.defaults('rect'), b = JSON.parse(JSON.stringify(a));
  assert.deepEqual(D.styleDelta(a, b), {});
  b.width = 4; b.fill = false; b.text = 'Zone';
  assert.deepEqual(D.styleDelta(a, b), { width: 4, fill: false });
  const f = D.defaults('fib'), g = JSON.parse(JSON.stringify(f));
  g.lv[3].on = false; g.tl.color = '#ff0000';
  const d = D.styleDelta(f, g);
  assert.deepEqual(Object.keys(d).sort(), ['lv', 'tl']);
  d.lv[0].c = 99; assert.equal(g.lv[0].c, 0); // a copy, not a reference
  assert.deepEqual(D.styleDelta(null, { a: 1 }), { a: 1 });
  // what is remembered becomes the start of the next drawing, and validated like any saved style
  const next = D.make('rect', pts([1, 1], [2, 2]), D.styleDelta(a, b));
  assert.equal(next.s.width, 4); assert.equal(next.s.fill, false); assert.equal(next.s.text, '');
});

test('rectangle: the settings of TradingView\'s dialog, in its order, with its own middle line and text size', () => {
  const r = D.TOOLS.rect, q = D.defaults('rect');
  assert.deepEqual(r.ui.map((u) => u.t), ['extend', 'line', 'line', 'fill']);
  assert.deepEqual([q.mc, q.mw, q.md, q.ts], ['#9C27B0', 1, 2, 14]);
  const d = D.make('rect', pts([2, 1.1], [6, 1.2]));
  Object.assign(d.s, { mid: true, mc: '#ff0000', mw: 3, md: 1 });
  const m = D.TOOLS.rect.shape(d, ctx()).lines[0];
  assert.deepEqual([m.color, m.width, m.dash], ['#ff0000', 3, 1]);
  assert.equal(D.mergeStyle(D.defaults('rect'), { mw: 99 }).mw, 8);
});
test('a text of several lines is drawn as several lines', () => {
  const d = D.make('rect', pts([2, 1.1], [6, 1.2])); d.s.text = 'Top\nSwing';
  assert.deepEqual(D.TOOLS.rect.shape(d, ctx()).texts[0].text, ['Top', 'Swing']);
});

test('visibleOn: a unit shows the drawing on the multiples inside its range', () => {
  assert.equal(D.visibleOn(null, 60), true);
  const v = D.visFull(); v.minutes = { on: true, min: 5, max: 15 }; v.hours.on = false; v.weeks.on = false;
  assert.equal(D.visibleOn(v, 60), false); // 1 minute: below 5
  assert.equal(D.visibleOn(v, 300), true); assert.equal(D.visibleOn(v, 900), true); assert.equal(D.visibleOn(v, 1800), false);
  assert.equal(D.visibleOn(v, 3600), false); assert.equal(D.visibleOn(v, 14400), false); // hours are off
  assert.equal(D.visibleOn(v, 86400), true); assert.equal(D.visibleOn(v, 604800), false);
});
test('cleanVis: ranges are fixed, everything shown becomes null, junk is ignored', () => {
  assert.equal(D.cleanVis(D.visFull()), null); assert.equal(D.cleanVis('x'), null); assert.equal(D.cleanVis(['H1']), null);
  const c = D.cleanVis({ hours: { on: true, min: 30, max: -4 }, days: { on: false, min: 1, max: 366 }, ticks: false, months: 'x' });
  assert.deepEqual(c.hours, { on: true, min: 1, max: 24 }); // 30 -> 24, -4 -> 1, then ordered
  assert.equal(c.days.on, false); assert.equal(c.ticks, false); assert.deepEqual(c.months, { on: true, min: 1, max: 12 });
});
test('the old list of intervals is migrated; all intervals listed means shown everywhere', () => {
  const spans = { M5: 300, H1: 3600, D1: 86400 };
  assert.equal(D.sanitize({ type: 'rect', pts: pts([1, 1], [2, 2]), vis: ['M5', 'H1', 'D1'] }, spans).vis, null);
  const m = D.sanitize({ type: 'rect', pts: pts([1, 1], [2, 2]), vis: ['D1'] }, spans).vis;
  assert.equal(D.visibleOn(m, 86400), true); assert.equal(D.visibleOn(m, 3600), false); assert.equal(D.visibleOn(m, 300), false);
});

test('45 degrees and squares', () => {
  const [x, y] = D.angleSnap(100, 100, 190, 112); // nearly flat: snaps to horizontal, same length
  near(y, 100); near(x, 100 + Math.hypot(90, 12));
  const [dx, dy] = D.angleSnap(100, 100, 170, 140); // about 30°: nearest is 45°
  near(dx - 100, dy - 100);
  const [sx, sy] = D.squareSnap(100, 100, 40, 190); near(sx, 10); near(sy, 190); // the longer side wins, direction kept
  assert.deepEqual(D.angleSnap(5, 5, 5, 5), [5, 5]);
  assert.deepEqual(['trend', 'ray', 'extended', 'channel', 'rect'].map((k) => D.TOOLS[k].angle), ['line', 'line', 'line', 'line', 'box']);
});
test('a drawing keeps its name', () => {
  const d = D.make('rect', pts([1, 1], [2, 2])); assert.equal(d.name, '');
  assert.equal(D.sanitize({ ...d, name: 'Swing zone' }, {}).name, 'Swing zone');
  assert.equal(D.sanitize({ ...d, name: 5 }, {}).name, '');
});

/* ---------- boards and importing ---------- */
const saved = (d) => ({ id: d.id, type: d.type, pts: d.pts, s: d.s, vis: d.vis, lock: d.lock, name: d.name });

test('boardId: one symbol on one source; the source keeps its underscore; nothing without both', () => {
  assert.equal(D.boardId('oanda', 'XAUUSD'), 'OANDA.XAUUSD');
  assert.equal(D.boardId('exness_ctrader', 'xau/usd'), 'EXNESS_CTRADER.XAUUSD');
  assert.notEqual(D.boardId('exness', 'XAUUSD'), D.boardId('exness_ctrader', 'XAUUSD'));
  assert.equal(D.boardId('', 'XAUUSD'), ''); assert.equal(D.boardId('oanda', ''), ''); assert.equal(D.boardId(null, null), '');
});

test('parseBoard: source and symbol, both required', () => {
  assert.deepEqual(D.parseBoard('OANDA.XAUUSD'), { src: 'OANDA', sym: 'XAUUSD' });
  assert.deepEqual(D.parseBoard('EXNESS_CTRADER.EURUSD'), { src: 'EXNESS_CTRADER', sym: 'EURUSD' });
  for (const bad of ['XAUUSD', '', null, undefined, 'oanda.XAUUSD', 'A.B.C', 'OANDA.', '.X']) assert.equal(D.parseBoard(bad), null, String(bad));
});

test('mergeImport: copies with new ids after the current ones, nothing else changes', () => {
  const cur = [D.make('hline', pts([1, 1.1]), null)];
  const inc = [saved(D.make('hline', pts([2, 1.2]), null)), saved(D.make('trend', pts([1, 1.0], [5, 1.3]), null))];
  const r = D.mergeImport(cur, inc, {});
  assert.equal(r.added.length, 2); assert.equal(r.skipped, 0); assert.equal(r.dropped, 0);
  assert.deepEqual(r.added.map((d) => d.type), ['hline', 'trend']);
  for (const [i, d] of r.added.entries()) { assert.notEqual(d.id, inc[i].id); assert.deepEqual(d.pts, inc[i].pts); assert.deepEqual(d.s, inc[i].s); }
  assert.equal(cur.length, 1); // the caller's list is not touched
  assert.equal(new Set([cur[0].id, ...r.added.map((d) => d.id)]).size, 3);
});

test('mergeImport: importing twice adds nothing the second time (identical drawings are skipped)', () => {
  const inc = [saved(D.make('hline', pts([2, 1.2]), null)), saved(D.make('rect', pts([1, 1.0], [4, 1.2]), null))];
  const first = D.mergeImport([], inc, {});
  const second = D.mergeImport(first.added, inc, {});
  assert.equal(second.added.length, 0); assert.equal(second.skipped, 2);
  const dup = D.mergeImport([], [inc[0], inc[0]], {}); // twice in the source too
  assert.equal(dup.added.length, 1); assert.equal(dup.skipped, 1);
  const moved = D.mergeImport(first.added, [{ ...inc[0], pts: pts([2, 1.25]) }], {}); // same tool, different level: a different drawing
  assert.equal(moved.added.length, 1);
});

test('mergeImport: keeps lock, name, visibility and style; drops unknown or damaged entries and counts them', () => {
  const a = saved(D.make('hline', pts([2, 1.2]), null)); a.lock = true; a.name = 'Support'; a.s = { ...a.s, color: '#123456' };
  const r = D.mergeImport([], [a, { type: 'nope', pts: [] }, { type: 'hline', pts: [{ t: 'x', p: 1 }] }, null, 7], {});
  assert.equal(r.added.length, 1); assert.equal(r.dropped, 4);
  assert.equal(r.added[0].lock, true); assert.equal(r.added[0].name, 'Support'); assert.equal(r.added[0].s.color, '#123456');
  assert.deepEqual(D.mergeImport([], 'x', {}), { added: [], skipped: 0, dropped: 0 });
  assert.deepEqual(D.mergeImport([], null, {}), { added: [], skipped: 0, dropped: 0 });
});

test('mergeImport: never goes over the 300-per-board cap', () => {
  const many = (n, o = 0) => Array.from({ length: n }, (_, i) => saved(D.make('hline', pts([1, 1 + (i + o) / 1000]), null)));
  const cur = many(295).map((d) => ({ ...d }));
  const r = D.mergeImport(cur, many(10, 1000), {});
  assert.equal(r.added.length, 5); assert.equal(r.dropped, 5);
  assert.equal(D.mergeImport(many(300), many(3, 1000), {}).added.length, 0);
});

test('sameInstrument: broker names and decorations match; different instruments do not', () => {
  for (const [a, b] of [['USTEC', 'NAS100USD'], ['US100', 'OTCNDX'], ['XAUUSDM', 'GOLD'], ['EURUSDM', 'EURUSD'], ['CRYBTCUSD', 'BTCUSDT'], ['DE40', 'DE30EUR'], ['J225', 'JP225USD'], ['USTECM', 'NAS100'], ['OILCRUDE', 'WTICOUSD']]) assert.ok(D.sameInstrument(a, b), `${a} ${b}`);
  for (const [a, b] of [['USTEC', 'US500'], ['XAUUSD', 'XAGUSD'], ['EURUSD', 'GBPUSD'], ['USOIL', 'UKOIL'], ['ABC', 'ABCM'], ['', '']]) assert.ok(!D.sameInstrument(a, b), `${a} ${b}`);
});

/* ---------- annotation tools ---------- */
const ANN_IDS = ['text', 'textabs', 'note', 'noteabs', 'pin', 'callout', 'comment', 'balloon', 'pricelabel', 'pricenote', 'signpost', 'arrow', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'flag'];
const annPts = (id) => { const tl = D.TOOLS[id]; return tl.screen ? [{ t: 0.3, p: 0.3 }] : tl.n === 2 ? pts([3, 1.1], [6, 1.2]) : pts([4, 1.1]); };
const made = (id, text = 'Hello world') => { const d = D.make(id, annPts(id)); if ('text' in d.s) d.s.text = text; D.settle(d); return d; };

test('annotation tools: seventeen, in TradingView\'s order, under their own heading', () => {
  assert.equal(D.CATS[4], 'Annotation tools');
  assert.deepEqual(D.NAMES.filter((k) => D.TOOLS[k].cat === 4), ANN_IDS);
});
test('annotation tools: defaults are the documented ones (Advanced Charts LineToolOverrides)', () => {
  const s = (id) => D.TOOLS[id].def();
  assert.deepEqual([s('callout').bg, s('callout').op, s('callout').bc, s('callout').bw, s('callout').tc, s('callout').ts], ['#0097A7', 0.5, '#0097A7', 2, '#FFFFFF', 14]);
  assert.deepEqual([s('balloon').bg, s('balloon').op, s('balloon').ts, s('balloon').border], ['#9C27B0', 0.7, 14, false]);
  assert.deepEqual([s('comment').bg, s('comment').op, s('comment').ts, s('comment').bc], ['#2962FF', 1, 16, '#2962FF']);
  assert.deepEqual([s('pricelabel').bg, s('pricelabel').tb, s('pricelabel').ts, s('pricelabel').op], ['#2962FF', true, 14, 1]);
  assert.deepEqual([s('signpost').bg, s('signpost').ts, s('signpost').tb, s('signpost').showImage, s('signpost').emoji], ['#2962FF', 12, false, false, '\u{1F642}']);
  assert.deepEqual([s('arrow').color, s('arrow').ts, s('arrow').tb, s('arrow').showLabel], ['#1E53E5', 16, true, true]);
  assert.deepEqual(['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].map((k) => s(k).color), ['#089981', '#CC2F3C', '#2962FF', '#2962FF']);
  assert.equal(s('arrowup').ts, 14); assert.equal(s('flag').color, '#2962FF');
  assert.deepEqual([s('text').ts, s('text').fill, s('text').border, s('text').wrap, s('text').ww], [14, false, false, false, 200]);
});
test('annotation tools: every tool draws something with a handle on its point, on a fake chart', () => {
  for (const id of ANN_IDS) {
    const d = made(id); d.hot = true;
    const o = D.TOOLS[id].shape(d, ctx());
    assert.ok(o, id); assert.ok(o.polys.length + o.lines.length > 0, `${id} draws nothing`);
    assert.equal(o.handles.length, D.TOOLS[id].n, `${id} handles`);
    for (const h of o.handles) assert.ok(Number.isFinite(h.x) && Number.isFinite(h.y), `${id} handle`);
  }
});
test('annotation tools: tools with text show it; a price label shows its price, whatever its text says', () => {
  for (const id of ['text', 'textabs', 'callout', 'comment', 'balloon', 'signpost']) assert.deepEqual(D.TOOLS[id].shape(made(id, 'a\nb'), ctx()).texts[0].text, ['a', 'b'], id);
  const pl = made('pricelabel', 'ignored'); // no text of its own
  assert.deepEqual(D.TOOLS.pricelabel.shape(pl, ctx()).texts[0].text, ['1.10000']);
  assert.equal(D.TOOLS.pricelabel.text, false);
});
test('annotation tools: text being edited is not painted (the page\'s editor sits there), and its box is reported', () => {
  const d = made('callout'); const shown = D.TOOLS.callout.shape(d, ctx());
  assert.equal(shown.texts.length, 1); assert.ok(shown.edit && shown.edit.w > 0);
  d.editing = true; assert.equal(D.TOOLS.callout.shape(d, ctx()).texts.length, 0);
});
test('note and pin: the bubble shows only while selected or hovered and only with text; always while editing', () => {
  for (const id of ['note', 'noteabs', 'pin']) {
    const d = made(id, 'hi');
    assert.equal(D.TOOLS[id].shape(d, ctx()).texts.length, 0, `${id} idle`);
    d.hot = true; assert.equal(D.TOOLS[id].shape(d, ctx()).texts.length, 1, `${id} hot`);
    d.s.text = ''; assert.equal(D.TOOLS[id].shape(d, ctx()).texts.length, 0, `${id} hot but empty`);
    d.editing = true; assert.ok(D.TOOLS[id].shape(d, ctx()).edit, `${id} editing`);
  }
  assert.equal(D.TOOLS.pin.auto, false); assert.equal(D.TOOLS.note.auto, true); // a pin takes its note on a double-click
});
test('text: an empty box can still be picked, and a drawing far off the pane is not painted', () => {
  const d = made('text', ''), c = ctx();
  assert.equal(D.TOOLS.text.shape(d, c).texts.length, 0);
  const o = D.TOOLS.text.shape(d, c), [x, y] = [o.handles[0].x + 5, o.handles[0].y + 5];
  assert.ok(D.hit(o, x, y, 0, 0, false), 'hit on the empty box');
  const far = D.make('text', pts([4, 1.1])); far.s.text = 'x';
  assert.equal(D.TOOLS.text.shape(far, ctx({ X: () => -5000 })).polys.length, 0);
});
test('wrapText: breaks at spaces, keeps long words whole unless alone too wide, keeps blank lines', () => {
  const m = (s) => s.length * 10;
  assert.deepEqual(D.wrapText('aaa bbb ccc', 70, m), ['aaa bbb', 'ccc']);
  assert.deepEqual(D.wrapText('a\n\nb', 100, m), ['a', '', 'b']);
  assert.deepEqual(D.wrapText('abcdefghij', 40, m), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(D.wrapText('', 100, m), ['']);
  const d = made('text', 'aaa bbb ccc'); d.s.wrap = true; d.s.ww = 70; d.s.fill = true;
  const o = D.TOOLS.text.shape(d, ctx({ tw: (x) => x.length * 10 }));
  assert.deepEqual(o.texts[0].text, ['aaa bbb', 'ccc']);
});
test('bubble: a tail reaches the tip outside the box, none when the tip is inside', () => {
  const out = D.bubble(100, 100, 80, 40, 6, [300, 120]), inside = D.bubble(100, 100, 80, 40, 6, [120, 120]);
  assert.ok(out.some(([x, y]) => x === 300 && y === 120), 'tip is a vertex');
  assert.ok(!inside.some(([x, y]) => x === 120 && y === 120));
  for (const tip of [[140, 20], [140, 300], [-50, 120], [300, 120]]) assert.ok(D.bubble(100, 100, 80, 40, 6, tip).some(([x, y]) => x === tip[0] && y === tip[1]), String(tip));
  assert.ok(D.inPoly(140, 120, out));
});
test('toEdge: where a line from the box centre leaves the box', () => {
  assert.deepEqual(D.toEdge(100, 100, 40, 20, 300, 100), [120, 100]);
  assert.deepEqual(D.toEdge(100, 100, 40, 20, 100, -50), [100, 90]);
  assert.deepEqual(D.toEdge(100, 100, 40, 20, 105, 102), [105, 102]);
});
test('anchored tools keep fractions of the window: saved points are clamped to 0..1 and the tool ignores bars', () => {
  const r = D.sanitize({ type: 'textabs', pts: [{ t: 7, p: -3 }], s: { text: 'x' } });
  assert.deepEqual(r.pts, [{ t: 1, p: 0 }]);
  const d = D.make('textabs', [{ t: 0.5, p: 0.5 }]);
  const a = D.TOOLS.textabs.shape(d, ctx()).handles[0], b = D.TOOLS.textabs.shape(d, ctx({ X: (t) => t + 999, Y: () => 1 })).handles[0];
  assert.deepEqual([a.x, a.y], [200, 300]); assert.deepEqual([b.x, b.y], [200, 300]); // 0.5 of a 400 x 600 pane, wherever the bars are
  const m = D.moved(d, d.pts, 10, 5, ctx());
  near(m[0].t, 0.5 + 120 / 400); near(m[0].p, 0.5);
  assert.equal(D.moved(d, [{ t: 0.95, p: 0.5 }], 99, 0, ctx())[0].t, 1);
});
test('signpost: the plate stays on the anchor\'s time; dragging the anchor carries the plate, dragging the plate only moves it up or down', () => {
  const d = D.make('signpost', pts([3, 1.1], [5, 1.15]));
  D.settle(d); assert.equal(d.pts[1].t, d.pts[0].t);
  D.drag(d, 0, { t: 1000 + 6 * SPAN, p: 1.12 }, ctx());
  near(d.pts[0].p, 1.12); near(d.pts[1].p, 1.17); assert.equal(d.pts[1].t, d.pts[0].t);
  D.drag(d, 1, { t: 1000 + 9 * SPAN, p: 1.3 }, ctx());
  near(d.pts[1].p, 1.3); assert.equal(d.pts[1].t, d.pts[0].t);
  const s = D.sanitize({ type: 'signpost', pts: [{ t: 1000, p: 1 }, { t: 5000, p: 2 }] });
  assert.equal(s.pts[1].t, 1000);
  const up = D.TOOLS.signpost.shape(D.make('signpost', pts([3, 1.1], [3, 1.2])), ctx()), dn = D.TOOLS.signpost.shape(D.make('signpost', pts([3, 1.2], [3, 1.1])), ctx());
  assert.ok(up.polys[0].pts.every(([, y]) => y <= up.handles[1].y + 0.001), 'plate above its far end');
  assert.ok(dn.polys[0].pts.every(([, y]) => y >= dn.handles[1].y - 0.001), 'plate below its far end');
});
test('arrow marks: the tip is on the point and the arrow lies on the side its name says', () => {
  const tipOf = (id) => { const d = made(id), o = D.TOOLS[id].shape(d, ctx()), h = o.handles[0]; return { o, h, ys: o.polys[0].pts.map((p) => p[1]), xs: o.polys[0].pts.map((p) => p[0]) }; };
  const up = tipOf('arrowup'), dn = tipOf('arrowdown'), lf = tipOf('arrowleft'), rt = tipOf('arrowright');
  assert.ok(up.ys.every((y) => y >= up.h.y - 0.001) && up.ys.some((y) => Math.abs(y - up.h.y) < 0.001), 'up points up (body below the tip)');
  assert.ok(dn.ys.every((y) => y <= dn.h.y + 0.001));
  assert.ok(lf.xs.every((x) => x >= lf.h.x - 0.001)); assert.ok(rt.xs.every((x) => x <= rt.h.x + 0.001));
  const d = made('arrowup', 'Buy'); d.s.showLabel = false; assert.equal(D.TOOLS.arrowup.shape(d, ctx()).texts.length, 0);
});
test('annotation tools: a saved drawing loads back the same, and damaged style values are replaced by the defaults', () => {
  for (const id of ANN_IDS) {
    const d = made(id), back = D.sanitize(JSON.parse(JSON.stringify(d)));
    assert.deepEqual(back.s, d.s, id); assert.deepEqual(back.pts, d.pts, id);
  }
  const r = D.sanitize({ type: 'callout', pts: pts([1, 1], [2, 1]), s: { ts: 9999, bw: 99, ww: 1, op: 5, bg: 'red', text: 5, wrap: 'yes' } });
  assert.deepEqual([r.s.ts, r.s.bw, r.s.ww, r.s.op, r.s.bg, r.s.text, r.s.wrap], [80, 8, 40, 1, '#0097A7', '', false]);
});
