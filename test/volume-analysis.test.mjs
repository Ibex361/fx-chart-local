import test from 'node:test';
import assert from 'node:assert/strict';
import { median, describeVolumes, compareVolumes } from '../tools/volume-analysis.mjs';

const rows = (pairs) => pairs.map(([ticks, volume], i) => ({ minute: 60 * i, ticks, volume }));

test('median of odd, even and empty lists', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.ok(Number.isNaN(median([])));
});

test('describeVolumes: counts zeros, spots decimals, gives min / typical / max', () => {
  const d = describeVolumes([{ volume: 0 }, { volume: 10 }, { volume: 30 }]);
  assert.deepEqual(d, { n: 3, zeros: 1, allInteger: true, min: 0, median: 10, max: 30 });
  assert.equal(describeVolumes([{ volume: 1.5 }, { volume: 2 }]).allInteger, false);
});

test('compareVolumes: volume close to the tick count is case A (same)', () => {
  const r = compareVolumes(rows([[100, 96], [80, 85], [120, 118]]));
  assert.equal(r.verdict, 'same');
});

test('compareVolumes: clearly smaller than the tick count is case B', () => {
  const r = compareVolumes(rows([[100, 10], [80, 9], [120, 11]]));
  assert.equal(r.verdict, 'smaller');
  assert.ok(r.ratio < 0.8);
});

test('compareVolumes: clearly larger than the tick count is case C', () => {
  const r = compareVolumes(rows([[100, 2500], [80, 2100], [120, 3000]]));
  assert.equal(r.verdict, 'larger');
});

test('compareVolumes: a ratio that swings more than 2x is unrelated to the tick count', () => {
  assert.equal(compareVolumes(rows([[100, 100], [100, 400], [100, 150]])).verdict, 'unrelated');
});

test('compareVolumes: all-zero broker volume, and too little data', () => {
  assert.equal(compareVolumes(rows([[100, 0], [90, 0]])).verdict, 'none');
  assert.equal(compareVolumes(rows([[100, 100]])).verdict, 'unknown');
  assert.equal(compareVolumes(rows([[0, 50], [0, 60], [100, undefined]])).verdict, 'unknown');
  assert.equal(compareVolumes([]).verdict, 'unknown');
});
