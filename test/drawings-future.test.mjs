import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';
import '../public/alert-draw.js';

const D = globalThis.Drawings, A = globalThis.AlertDraw, H = 3600;
const fri = Date.UTC(2026, 11, 18, 21) / 1000, mon = Date.UTC(2026, 11, 20, 22) / 1000;
const before = Array.from({ length: 100 }, (_, i) => ({ time: fri - (99 - i) * H }));
const after = [...before, ...Array.from({ length: 40 }, (_, i) => ({ time: mon + i * H }))];
const place = (n) => { const pts = [{ t: before[79].time, p: 100 }, { t: D.timeAt(before, 99 + n, H), p: 130 }]; D.anchor(pts, undefined, before, H); return pts; };
const ahead = (pts, bars) => D.idxOf(bars, D.resolve(pts, bars, H)[1].t, H) - 99;

test('a future point stays the same number of bars ahead across a weekend', () => {
  for (const n of [10, 30]) assert.equal(ahead(place(n), after), n);
});

test('it settles as bars arrive, survives rewinding and a hole in the bars', () => {
  const pts = place(10);
  assert.equal(ahead(pts, after.slice(0, 103)), 10);
  D.resolve(pts, [...before, after[130]], H); // a live bar before the gap is filled
  assert.equal(ahead(pts, after), 10);
  assert.equal(D.resolve(pts, before.slice(0, 50), H)[1].t, pts[1].t);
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
  const moved = pts[1].t;
  assert.equal(D.resolve(pts, after, H)[1].t, moved);
});

test('alerts read the same line, and settling does not count as moving the drawing', () => {
  const d = { type: 'trend', pts: place(10), s: { extR: true } }, sig = A.signature(d);
  assert.equal(A.value(d, 'line', after, H).at(109).toFixed(6), '130.000000');
  assert.equal(d.pts[1].t, place(10)[1].t);
  D.resolve(d.pts, after, H);
  assert.equal(A.signature(d), sig);
});

test('higher timeframes agree without a visit to the placement timeframe', () => {
  const t = place(10)[1].t, h4 = after.filter((b, i) => i % 4 === 0);
  const at = D.idxOf(h4, t, 4 * H) - D.idxOf(h4, fri, 4 * H);
  assert.ok(at > 2 && at < 3.5, String(at));
});

test('future bars skip the weekend and convert both ways, in winter and summer', () => {
  for (const [last, open] of [[fri, mon], [Date.UTC(2026, 6, 17, 20) / 1000, Date.UTC(2026, 6, 19, 21) / 1000]]) {
    const bars = Array.from({ length: 100 }, (_, i) => ({ time: last - (99 - i) * H }));
    assert.equal(D.timeAt(bars, 100, H), open);
    assert.equal(D.idxOf(bars, D.timeAt(bars, 130.5, H), H), 130.5);
  }
});

test('a daily break is learned from the bars; a market open at weekends never closes', () => {
  const mk = (from, to, ok) => { const l = []; for (let t = from; t <= to; t += H) if (ok(t)) l.push({ time: t }); return l; };
  const thu = Date.UTC(2026, 11, 17, 21) / 1000, gold = mk(thu - 7 * 86400, thu, (t) => { const d = new Date(t * 1000), w = d.getUTCDay(), h = d.getUTCHours(); return h !== 22 && w !== 6 && !(w === 5 && h > 21) && !(w === 0 && h < 22); });
  assert.equal(D.timeAt(gold, gold.length, H), thu + 2 * H);
  const btc = mk(fri - 8 * 86400, fri, () => true);
  assert.equal(D.timeAt(btc, btc.length, H), fri + H);
});
