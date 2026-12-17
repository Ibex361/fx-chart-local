import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/multichart.js';

const M = globalThis.Multi;
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const cell = (r) => [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 1000) / 1000);

test('catalog: every documented layout id, with the documented chart count', () => {
  assert.equal(M.ids().length, 42);
  for (const [id, n] of Object.entries({ s: 1, '2h': 2, '2v': 2, '3h': 3, '3s': 3, '3r': 3, '2-1': 3, '1-2': 3, '3v': 3, 4: 4, '4h': 4, '1-3': 4, '3-1': 4, '4s': 4, '4s-l': 4, '2-2-l': 4, '2-2-r': 4, '2-2': 4, '4v': 4, '1-4': 5, '5h': 5, '4-1': 5, '2-3': 5, '3-2': 5, '5s': 5, '5s-l': 5, '2-3-l': 5, '2-3-r': 5, '5v': 5, 6: 6, '6h': 6, '6c': 6, '2-4': 6, '4-2': 6, '6v': 6, '4-3': 7, '7h': 7, '7s': 7, 8: 8, '8c': 8, '8h': 8, '8v': 8 })) {
    assert.ok(M.valid(id), id);
    assert.equal(M.count(id), n, id);
  }
  assert.ok(!M.valid('9h') && !M.valid('') && !M.valid(null));
  assert.equal(M.count('nonsense'), 1); // an unknown id falls back to a single chart
  assert.ok(M.ids().every((id) => M.count(id) <= M.MAX));
  assert.deepEqual(M.byCount(2), ['2h', '2v']);
});

test('every layout tiles the area exactly: no gaps, no overlaps, every index once', () => {
  for (const id of M.ids()) {
    const r = M.rects(id), n = M.count(id);
    assert.equal(r.length, n, id);
    let area = 0;
    r.forEach((c, i) => {
      assert.ok(c && c.w > 0 && c.h > 0, `${id} #${i}`);
      assert.ok(c.x >= -1e-9 && c.y >= -1e-9 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9, `${id} #${i} inside`);
      area += c.w * c.h;
      for (let j = i + 1; j < n; j++) {
        const d = r[j], ox = Math.min(c.x + c.w, d.x + d.w) - Math.max(c.x, d.x), oy = Math.min(c.y + c.h, d.y + d.h) - Math.max(c.y, d.y);
        assert.ok(!(ox > 1e-9 && oy > 1e-9), `${id}: ${i} overlaps ${j}`);
      }
    });
    near(area, 1);
  }
});

test('index placement follows the documented diagrams', () => {
  assert.deepEqual(M.rects('2h').map(cell), [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]]);
  assert.deepEqual(M.rects('2v').map(cell), [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]]);
  // 4: two rows filled column by column (0 2 / 1 3); 6c: two columns filled row by row (0 1 / 2 3 / 4 5)
  assert.deepEqual(M.rects('4').map(cell), [[0, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]);
  const c6 = M.rects('6c');
  assert.deepEqual([cell(c6[0]), cell(c6[1]), cell(c6[2])], [[0, 0, 0.5, 0.333], [0.5, 0, 0.5, 0.333], [0, 0.333, 0.5, 0.333]]);
  // 4s: one full-height chart then a column of three; 4s-l: the column first
  const s4 = M.rects('4s');
  assert.deepEqual(cell(s4[0]), [0, 0, 0.5, 1]);
  assert.deepEqual(cell(s4[1]), [0.5, 0, 0.5, 0.333]);
  assert.deepEqual(cell(M.rects('4s-l')[0]), [0.5, 0, 0.5, 1]);
  // 3r: a column of two, then one full-height chart
  assert.deepEqual(M.rects('3r').map(cell), [[0, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0, 0.5, 1]]);
  // a-b: a charts on top, b below
  const r23 = M.rects('2-3');
  assert.deepEqual([cell(r23[0]), cell(r23[1]), cell(r23[2]), cell(r23[4])], [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.333, 0.5], [0.667, 0.5, 0.333, 0.5]]);
  // a-b-l / a-b-r: a full-height charts and one column of b
  assert.deepEqual(M.rects('2-2-l').map(cell)[2], [0.667, 0, 0.333, 0.5]);
  assert.deepEqual(M.rects('2-3-r').map(cell), [[0, 0, 0.333, 0.333], [0, 0.333, 0.333, 0.333], [0, 0.667, 0.333, 0.333], [0.333, 0, 0.333, 1], [0.667, 0, 0.333, 1]]);
});

test('splitters: right borders for a simple and for a nested layout', () => {
  assert.deepEqual(M.splitters('s'), []);
  const a = M.splitters('2h');
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].dir, a[0].pos, a[0].from, a[0].to], ['x', 0.5, 0, 1]);
  const b = M.splitters('3s'); // a vertical line, and a horizontal one on its right half only
  assert.equal(b.length, 2);
  const hz = b.find((s) => s.dir === 'y');
  assert.deepEqual([hz.pos, hz.from, hz.to], [0.5, 0.5, 1]);
  const g = M.splitters('4'); // a grid: one horizontal border across the whole width, one vertical border per row
  assert.equal(g.filter((s) => s.dir === 'y').length, 1);
  assert.equal(g.filter((s) => s.dir === 'x').length, 2);
  const [hz2] = g.filter((s) => s.dir === 'y');
  assert.deepEqual([hz2.pos, hz2.from, hz2.to], [0.5, 0, 1]);
});

test('dragging a border resizes its two neighbours and keeps the rest', () => {
  const s = M.drag('3h', null, '|0', 0.2);
  near(s[''][0], 0.2); near(s[''][1], 0.8 - 1 / 3); near(s[''][2], 1 / 3);
  const r = M.rects('3h', s);
  near(r[0].w, 0.2); near(r[2].x, 2 / 3);
  const before = { '': [0.5, 0.5] };
  M.drag('2h', before, '|0', 0.3);
  assert.deepEqual(before, { '': [0.5, 0.5] }); // the input is never changed
  // a border cannot squeeze a neighbour below the minimum
  near(M.drag('2h', null, '|0', 0.01)[''][0], 0.08);
  near(M.drag('2h', null, '|0', 0.999)[''][0], 0.92);
  assert.equal(M.drag('2h', null, 'nope|9', 0.3)['x0.'], undefined); // an unknown border changes nothing
});

test('dragging inside a nested split leaves the other column alone', () => {
  const s = M.drag('3s', null, 'x1.|0', 0.7); // the horizontal border of the right column, chart 1 | chart 2
  const r = M.rects('3s', s);
  near(r[0].w, 0.5); near(r[1].h, 0.7); near(r[2].y, 0.7);
});

test('shift moves every border on the same line; without it only one', () => {
  // in a 2-2 (two over two) grid, the two vertical borders sit on the same line until one is dragged
  const alone = M.drag('2-2', null, 'y0.|0', 0.3), r1 = M.rects('2-2', alone);
  near(r1[0].w, 0.3); near(r1[2].w, 0.5);
  const both = M.drag('2-2', null, 'y0.|0', 0.3, { shift: true }), r2 = M.rects('2-2', both);
  near(r2[0].w, 0.3); near(r2[2].w, 0.3); near(r2[2].x, 0);
  // borders that are not on the same line stay put
  const first = M.drag('2-2', null, 'y0.|0', 0.3), third = M.drag('2-2', first, 'y1.|0', 0.6, { shift: true });
  near(M.rects('2-2', third)[0].w, 0.3);
});

test('double click resets; saved sizes are validated and normalised', () => {
  assert.deepEqual(M.reset(), {});
  assert.deepEqual(M.sanitizeSizes('2h', { '': [3, 1] }), { '': [0.75, 0.25] });
  assert.deepEqual(M.sanitizeSizes('2h', { '': [1, 1, 1] }), {}); // wrong count
  assert.deepEqual(M.sanitizeSizes('2h', { '': [1, -1] }), {});
  assert.deepEqual(M.sanitizeSizes('2h', { '': [1, NaN] }), {});
  assert.deepEqual(M.sanitizeSizes('2h', { 'x9.': [1, 1] }), {}); // a split this layout does not have
  assert.deepEqual(M.sanitizeSizes('2h', 'junk'), {});
  assert.deepEqual(M.sanitizeSizes('2h', null), {});
});

test('maximise shows one chart and hides the rest; Tab cycles and wraps', () => {
  const v = M.view('4', null, 2);
  assert.deepEqual(v.map((c) => c && cell(c)), [null, null, [0, 0, 1, 1], null]);
  assert.deepEqual(M.view('4', null, null).map(cell), M.rects('4').map(cell));
  assert.deepEqual(M.view('4', null, 9).map(cell), M.rects('4').map(cell)); // a bad index is ignored
  assert.equal(M.cycle(4, 0), 1);
  assert.equal(M.cycle(4, 3), 0);
  assert.equal(M.cycle(4, 0, true), 3);
  assert.equal(M.cycle(1, 0), 0);
  assert.equal(M.clampActive(2, 5), 0);
  assert.equal(M.clampActive(4, 3), 3);
});

test('sync defaults, validation and who follows whom', () => {
  assert.deepEqual(M.SYNC_DEFAULT, { symbol: false, interval: false, crosshair: true, time: false, range: false });
  assert.deepEqual(M.sanitizeSync({ symbol: true, crosshair: 'yes', bogus: 1 }), { symbol: true, interval: false, crosshair: true, time: false, range: false });
  assert.deepEqual(M.sanitizeSync(null), M.SYNC_DEFAULT);
  const on = M.sanitizeSync({ symbol: true, interval: true });
  assert.deepEqual(M.targets(on, [], 1, 'symbol', 4), [0, 2, 3]);
  assert.deepEqual(M.targets(M.SYNC_DEFAULT, [], 1, 'symbol', 4), []); // off: nobody follows
  assert.deepEqual(M.targets(M.SYNC_DEFAULT, [], 0, 'crosshair', 3), [1, 2]);
  // groups (the emoji in the status line): symbol and interval follow only the same group; no emoji is a group too
  const g = ['🔴', '🔴', '', '🟢'];
  assert.deepEqual(M.targets(on, g, 0, 'symbol', 4), [1]);
  assert.deepEqual(M.targets(on, g, 2, 'interval', 4), []);
  assert.deepEqual(M.targets(on, g, 3, 'symbol', 4), []);
  // crosshair, time and date range ignore groups
  assert.deepEqual(M.targets(M.sanitizeSync({ range: true }), g, 0, 'range', 4), [1, 2, 3]);
  assert.equal(M.groupOf(7), '');
  assert.equal(M.groupOf('x'.repeat(20)), '');
});

test('crosshair across timeframes lands on the bar that holds the time', () => {
  const h1 = [0, 3600, 7200, 10800], span = 3600;
  assert.equal(M.barAt(h1, 3599), 0);
  assert.equal(M.barAt(h1, 3600), 1);
  assert.equal(M.barAt(h1, -1), -1);
  assert.equal(M.barAt([], 5), -1);
  assert.equal(M.crosshairBar(h1, span, 5000), 1);
  assert.equal(M.crosshairBar(h1, span, 14399), 3);
  assert.equal(M.crosshairBar(h1, span, 14400), null); // past the newest bar's end
  assert.equal(M.crosshairBar(h1, span, -5), null); // before the first bar
});

test('time and logical position map both ways, also past the data', () => {
  const t = [1000, 1060, 1120, 1180], s = 60;
  near(M.toLogical(t, s, 1000), 0); near(M.toLogical(t, s, 1090), 1.5); near(M.toLogical(t, s, 1180), 3);
  near(M.toLogical(t, s, 1240), 4); // future whitespace continues at one bar per span
  near(M.toLogical(t, s, 940), -1);
  for (const x of [-2, -0.5, 0, 0.25, 1.5, 2.99, 3, 5.5]) near(M.toLogical(t, s, M.toTime(t, s, x)), x, 1e-9);
  assert.equal(M.toLogical([], 60, 5), null);
  assert.equal(M.toTime([], 60, 5), null);
  // a weekend gap collapses onto the next bar instead of stretching the scale
  const gap = M.toLogical([0, 60, 100000], 60, 5000);
  assert.ok(gap > 1 && gap <= 2, String(gap));
});

test('date range sync: the visible span of one chart becomes the same dates on another', () => {
  const m5 = Array.from({ length: 120 }, (_, i) => i * 300), h1 = Array.from({ length: 10 }, (_, i) => i * 3600);
  // the m5 chart shows bars 12..60: that is 3600 s .. 18000 s, so the h1 chart shows its bars 1..5
  const r = M.mapRange(m5, 300, h1, 3600, { from: 12, to: 60 });
  near(r.from, 1); near(r.to, 5);
  const back = M.mapRange(h1, 3600, m5, 300, r);
  near(back.from, 12); near(back.to, 60);
  assert.equal(M.mapRange([], 60, h1, 3600, { from: 0, to: 1 }), null);
  assert.equal(M.mapRange(m5, 300, [], 3600, { from: 0, to: 1 }), null);
});

test('time sync keeps the clicked time at the same share of the width', () => {
  const h1 = Array.from({ length: 100 }, (_, i) => i * 3600);
  const r = M.mapTime(h1, 3600, 50 * 3600, 0.25, 40);
  near(r.from, 40); near(r.to, 80);
  assert.equal(M.mapTime([], 3600, 0, 0.5, 10), null);
});

test('guard drops a change that echoes back, and recovers after an error', () => {
  const run = M.guard(), seen = [];
  run(() => { seen.push('a'); run(() => seen.push('echo')); });
  assert.deepEqual(seen, ['a']);
  assert.throws(() => run(() => { throw new Error('x'); }));
  assert.equal(run(() => seen.push('b')), true); // the lock was released
});

test('background: only a chart of a layout that is not the active one reads its data as background work', () => {
  assert.equal(M.background(true, false), true);
  assert.equal(M.background(true, true), false, 'the active chart is what the person is waiting on');
  assert.equal(M.background(false, false), false, 'a single chart is never in the background');
  assert.equal(M.background(false, true), false);
});
