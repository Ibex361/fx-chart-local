import test from 'node:test';
import assert from 'node:assert/strict';
await import('../public/screener.js');
const { rate, label, category } = globalThis.Screener;
test('ratings and categories', () => {
  const bars = Array.from({ length: 260 }, (_, i) => ({ time: i, open: i + 100, high: i + 101, low: i + 99, close: i + 100.5, volume: 1 }));
  assert.ok(rate(bars).ma > 0.9); // Hull MA equals price on a straight line
  assert.equal(label(0.1), 'Neutral');
  assert.deepEqual(['XAUUSD', 'USTEC', 'EURUSDm', 'BTCUSD'].map(category), ['Metals', 'Indices', 'Forex', 'Crypto']);
});
