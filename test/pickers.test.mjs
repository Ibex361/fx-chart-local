import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// pickers.js is a browser file; with `module` defined it exports its pure helpers instead of touching the page
const m = { exports: {} };
new Function('module', readFileSync(new URL('../public/pickers.js', import.meta.url), 'utf8'))(m);
const { describe, entry, rank, TF_GROUPS } = m.exports;
const list = (...s) => s.map((x) => entry(x));
const names = (r) => r.map((e) => e.s);

test('describe names only certain pairs', () => {
  assert.equal(describe('EURUSD'), 'Euro / U.S. Dollar');
  assert.equal(describe('XAUUSD'), 'Gold / U.S. Dollar');
  assert.equal(describe('BTCUSD'), 'Bitcoin / U.S. Dollar');
  assert.equal(describe('USTEC'), '');
  assert.equal(describe('ABCDEF'), '');
  assert.equal(describe('BTCFOO'), '');
});

test('rank: exact, then prefix, then contains, then name; order kept inside a group', () => {
  const l = list('GBPUSD', 'USDJPY', 'USD', 'EURUSD', 'USDCHF', 'XAUEUR');
  assert.deepEqual(names(rank(l, 'usd')), ['USD', 'USDJPY', 'USDCHF', 'GBPUSD', 'EURUSD']);
  assert.deepEqual(names(rank(l, 'gold')), ['XAUEUR']); // matches the name "Gold / Euro"
});

test('rank: punctuation and case are ignored; empty text keeps the list as is', () => {
  const l = list('EURUSD', 'EURGBP');
  assert.deepEqual(names(rank(l, ' eur/usd ')), ['EURUSD']);
  assert.equal(rank(l, ''), l);
  assert.equal(rank(l, ' / '), l);
  assert.deepEqual(rank(l, 'nothing'), []);
});

test('interval groups list every timeframe once', () => {
  const all = TF_GROUPS.flatMap(([, k]) => k);
  assert.deepEqual(all, ['M1', 'M2', 'M3', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1', 'W1', 'MN1']);
});
