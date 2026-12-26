import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';
import '../public/alert-draw.js';

const D = globalThis.Drawings, A = globalThis.AlertDraw, H = 3600;
const fri = Date.UTC(2026, 11, 18, 21) / 1000, mon = Date.UTC(2026, 11, 20, 22) / 1000;
const before = Array.from({ length: 100 }, (_, i) => ({ time: fri - (99 - i) * H }));
const after = [...before, ...Array.from({ length: 40 }, (_, i) => ({ time: mon + i * H }))];
const place = (n) => { const pts = [{ t: before[79].time, p: 100 }, { t: fri + n * H, p: 130 }]; D.anchor(pts, undefined, before, H); return pts; };
const ahead = (pts, bars) => D.idxOf(bars, D.resolve(pts, bars, H)[1].t, H) - 99;

test('a future point stays the same number of bars ahead across a weekend', () => {
  for (const n of [10, 30]) assert.equal(ahead(place(n), after), n);
});

test('it settles as bars arrive, survives rewinding and a hole in the bars', () => {
  const pts = place(10);
  assert.equal(ahead(pts, after.slice(0, 103)), 10);
  D.resolve(pts, [...before, after[130]], H); // a live bar before the gap is filled
  assert.equal(ahead(pts, after), 10);
  assert.equal(D.resolve(pts, before.slice(0, 50), H)[1].t, fri + 10 * H);
});

test('copies keep the anchor; moved and older points are handled', () => {
  const pts = place(10), prev = D.anchor(pts, undefined, before, H);
  const copy = pts.map((q) => ({ t: q.t, p: q.p + 1 }));
  D.anchor(copy, prev, after, H);
  assert.deepEqual(copy[1].f, pts[1].f);
  const old = [{ t: fri + 10 * H, p: 1 }], seen = D.anchor(old, undefined, [], H);
  D.anchor(old, seen, before, H);
  assert.equal(old[0].f, undefined);
  pts[1].t += H; // moved by writing t
  assert.equal(D.resolve(pts, after, H)[1].t, fri + 11 * H);
});

test('alerts read the same line, and settling does not count as moving the drawing', () => {
  const d = { type: 'trend', pts: place(10), s: { extR: true } }, sig = A.signature(d);
  assert.equal(A.value(d, 'line', after, H).at(109).toFixed(6), '130.000000');
  assert.equal(d.pts[1].t, fri + 10 * H);
  D.resolve(d.pts, after, H);
  assert.equal(A.signature(d), sig);
});
