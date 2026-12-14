import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/watchlist.js';

const W = globalThis.Watchlist;
const doc = () => W.sanitize({ lists: [{ id: 'a', name: 'FX', items: [{ s: 'EURUSD', src: 'exness' }, { h: 'Metals' }, { s: 'XAUUSD', src: 'exness' }, { s: 'XAGUSD', src: 'exness' }] }] });

test('anything becomes a usable document', () => {
  for (const bad of [null, 1, 'x', {}, { lists: 'no' }, { lists: [null] }]) {
    const d = W.sanitize(bad);
    assert.equal(d.lists.length, 1);
    assert.equal(d.active, d.lists[0].id);
  }
  const d = W.sanitize({ active: 'zz', lists: [{ id: '<x>', name: '', items: [{ s: 'eur/usd', src: 'exness' }, { s: 'EURUSD', src: 'exness' }, { s: 'A', src: '../x' }, 5] }], flags: { 'exness|EURUSD': 'red', 'exness|X': 'pink', bad: 'red' } });
  assert.deepEqual(d.lists[0].items, [{ s: 'EURUSD', src: 'exness' }]);
  assert.match(d.lists[0].id, /^[a-z0-9]+$/);
  assert.equal(d.lists[0].name, 'Watchlist');
  assert.deepEqual(d.flags, { 'exness|EURUSD': 'red' });
});

test('add refuses a duplicate, the same ticker from another source is its own row', () => {
  const l = doc().lists[0];
  assert.equal(W.add(l, 'exness', 'EURUSD'), false);
  assert.equal(W.add(l, 'oanda', 'EURUSD'), true);
  assert.equal(l.items.at(-1).src, 'oanda');
});

test('move places an item before the target', () => {
  const l = doc().lists[0], names = () => l.items.map((x) => x.s || `#${x.h}`).join(' ');
  W.move(l, 3, 0);
  assert.equal(names(), 'XAGUSD EURUSD #Metals XAUUSD');
  W.move(l, 0, 4);
  assert.equal(names(), 'EURUSD #Metals XAUUSD XAGUSD');
  assert.equal(W.move(l, 1, 2), false);
  assert.equal(W.move(l, 9, 0), false);
});

test('sorting stays inside sections, unknown values go last, collapsed sections hide rows', () => {
  const l = doc().lists[0], v = { EURUSD: 1, XAUUSD: null, XAGUSD: 3 };
  const rows = (sort, items = l.items) => W.view(items, sort, (r, col) => (col === 'sym' ? r.s : v[r.s])).map((r) => r.s || `#${r.name}`);
  assert.deepEqual(rows({ col: 'pct', dir: 'desc' }), ['EURUSD', '#Metals', 'XAGUSD', 'XAUUSD']);
  assert.deepEqual(rows({ col: 'pct', dir: 'asc' }), ['EURUSD', '#Metals', 'XAGUSD', 'XAUUSD']);
  assert.deepEqual(rows({ col: 'sym', dir: 'asc' }), ['EURUSD', '#Metals', 'XAGUSD', 'XAUUSD']);
  assert.deepEqual(rows(null), ['EURUSD', '#Metals', 'XAUUSD', 'XAGUSD']);
  assert.deepEqual(rows(null, [{ h: 'Metals', c: true }, ...l.items.slice(2)]), ['#Metals']);
});

test('a column cycles through both directions and back', () => {
  const a = W.cycle(null, 'pct'), b = W.cycle(a, 'pct');
  assert.deepEqual([a.dir, b.dir, W.cycle(b, 'pct')], ['desc', 'asc', null]);
  assert.equal(W.cycle(null, 'sym').dir, 'asc');
});

test('TradingView list files round trip', () => {
  const l = doc().lists[0];
  const text = W.exportText(l.items);
  assert.equal(text, 'EXNESS:EURUSD,###Metals,EXNESS:XAUUSD,EXNESS:XAGUSD');
  assert.deepEqual(W.parseText(text), [{ ex: 'EXNESS', s: 'EURUSD' }, { h: 'Metals' }, { ex: 'EXNESS', s: 'XAUUSD' }, { ex: 'EXNESS', s: 'XAGUSD' }]);
  assert.deepEqual(W.parseText('eurusd\nOANDA:XAU_USD'), [{ ex: '', s: 'EURUSD' }, { ex: 'OANDA', s: 'XAUUSD' }]);
  const ids = ['exness', 'exness_ctrader', 'capital'];
  assert.equal(W.sourceFor('EXNESS', ids, 'exness_ctrader'), 'exness_ctrader');
  assert.equal(W.sourceFor('EXNESS', ids, 'capital'), 'exness');
  assert.equal(W.sourceFor('CAPITALCOM', ids, 'exness'), 'capital');
  assert.equal(W.sourceFor('NASDAQ', ids, 'exness'), 'exness');
});

test('decimals are read from the broker\'s prices', () => {
  assert.equal(W.decimals([1.0855, 1.08551]), 5);
  assert.equal(W.decimals([26320.3, 26320.26]), 2);
  assert.equal(W.decimals([100, NaN]), 0);
});
