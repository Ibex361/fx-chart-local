import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/appearance.js';

const m = { exports: {} };
new Function('module', readFileSync(new URL('../public/goto.js', import.meta.url), 'utf8'))(m);
const G = m.exports;
const T = (s) => Date.parse(s) / 1000, { parts } = globalThis.Appearance;

test('dates and times: only real ones are read', () => {
  assert.deepEqual(G.parseDate('2024-2-29'), [2024, 2, 29]);
  for (const s of ['2025-02-29', '2025-13-01', '25-01-01', '']) assert.equal(G.parseDate(s), null);
  assert.deepEqual(G.parseTime('9:05'), [9, 5]);
  assert.equal(G.parseTime('24:00'), null);
});

test('the typed time is the chart time zone\'s clock, across daylight saving', () => {
  assert.equal(G.zoned([2026, 1, 15], [9, 30], 'America/New_York', parts), T('2026-01-15T14:30:00Z'));
  assert.equal(G.zoned([2026, 7, 15], [9, 30], 'America/New_York', parts), T('2026-07-15T13:30:00Z'));
  assert.equal(G.zoned([2026, 7, 15], [0, 0], 'UTC', parts), T('2026-07-15T00:00:00Z'));
});

test('locate: the bar holding the time, else the next one to the right', () => {
  const bars = ['2026-03-06T20:00:00Z', '2026-03-06T21:00:00Z', '2026-03-08T21:00:00Z'].map((s) => ({ time: T(s) }));
  const at = (s) => G.locate(bars, T(s), 3600, () => 3600);
  assert.equal(at('2026-03-06T20:59:00Z'), 0);
  assert.equal(at('2026-03-07T12:00:00Z'), 2); // weekend
  assert.equal(at('2020-01-01T00:00:00Z'), 0);
  assert.equal(at('2030-01-01T00:00:00Z'), 2);
});

test('locate on daily and monthly bars goes by trading date', () => {
  const days = ['2026-03-01T22:00:00Z', '2026-03-02T22:00:00Z'].map((s) => ({ time: T(s) })); // trading days 2 and 3 March
  assert.equal(G.locate(days, T('2026-03-02T00:00:00Z'), 86400, () => 86400), 0);
  const months = ['2026-02-01T00:00:00Z', '2026-03-02T00:00:00Z'].map((s) => ({ time: T(s) }));
  assert.equal(G.locate(months, T('2026-02-20T00:00:00Z'), 2592000, () => 28 * 86400), 0);
});

test('calendar page: 42 days, weeks start on Monday', () => {
  const g = G.monthGrid(2026, 12);
  assert.equal(g.length, 42);
  assert.deepEqual(g[0], [2026, 11, 30, false]);
  assert.deepEqual(g[1], [2026, 12, 1, true]);
});
