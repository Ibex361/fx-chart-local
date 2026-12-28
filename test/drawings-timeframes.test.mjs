/* A drawing made on a lower timeframe, looked at on a higher one. */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';
import '../public/alert-draw.js';

const D = globalThis.Drawings, A = globalThis.AlertDraw, H = 3600;
const t0 = Date.UTC(2026, 11, 28, 0) / 1000;
const hours = Array.from({ length: 12 }, (_, i) => ({ time: t0 + i * H, open: 100, high: 130, low: 70, close: 100 }));
const at = (h, m = 0) => t0 + h * H + m * 60;

test('a point between two bars belongs to the bar that contains it', () => {
  assert.equal(D.barAt(hours, at(7), H), 7);
  assert.equal(D.barAt(hours, at(7, 4), H), 7);
  assert.equal(D.barAt(hours, at(7, 58), H), 7);
});

test('a drawing alert reads the line the chart shows', () => {
  const d = { type: 'trend', pts: [{ t: at(2, 4), p: 100 }, { t: at(6, 50), p: 120 }], s: {} };
  assert.equal(A.value(d, 'line', hours, H).at(2), 100);
  assert.equal(A.value(d, 'line', hours, H).at(6), 120);
});

test('a position is judged on finer bars when the page has them', () => {
  const d = D.make('short', [{ t: at(7, 4), p: 100 }, { t: at(7, 4), p: 80 }, { t: at(7, 4), p: 120 }, { t: at(8, 30), p: 100 }]);
  const c = { bars: hours, tick: 0.01, idx: (t) => D.idxOf(hours, t, H) };
  assert.equal(D.positionStats(d, c).entry, 8); // the chart's bars alone skip the hour it was entered in
  const bar = (m, low, high, close) => ({ time: at(7, m), open: close, low, high, close });
  const fine = [bar(2, 70, 130, 100), bar(4, 99, 101, 100), bar(6, 79, 101, 80)];
  const r = D.positionStats(d, { ...c, fine: () => fine.slice(1) });
  assert.deepEqual([r.closed, r.entryT, r.exitT, r.pnl], ['target', at(7, 4), at(7, 6), 20]);
});
