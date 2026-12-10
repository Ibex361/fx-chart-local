import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertBook } from '../alerts.js';

const al = (src, symbol, price, dir, id = `${src}${symbol}${price}${dir}`) => ({ id, src, symbol, price, dir });

test('an alert fires when the bid reaches its price in its direction, and only once', () => {
  const b = createAlertBook([al('x', 'EURUSD', 1.1, 1), al('x', 'EURUSD', 1.0, -1)]);
  assert.deepEqual(b.take('x', 'EURUSD', 1.05), [], 'between the two: nothing');
  assert.deepEqual(b.take('x', 'EURUSD', 1.1).map((a) => a.price), [1.1], 'rising: reaches exactly');
  assert.deepEqual(b.take('x', 'EURUSD', 1.2), [], 'already fired, gone');
  assert.deepEqual(b.take('x', 'EURUSD', 0.99).map((a) => a.price), [1.0], 'falling: below counts');
  assert.equal(b.size, 0);
});

test('alerts belong to their source and symbol', () => {
  const b = createAlertBook([al('x', 'EURUSD', 1.1, 1), al('y', 'EURUSD', 1.1, 1), al('x', 'XAUUSD', 1.1, 1)]);
  assert.equal(b.take('x', 'EURUSD', 5).length, 1);
  assert.equal(b.take('z', 'EURUSD', 5).length, 0);
  assert.deepEqual(b.list().map((a) => `${a.src}:${a.symbol}`), ['y:EURUSD', 'x:XAUUSD']);
});

test('several alerts hit by one price come back oldest first, and the others stay', () => {
  const b = createAlertBook();
  b.add(al('x', 'S', 3, 1, 'a')); b.add(al('x', 'S', 1, 1, 'b')); b.add(al('x', 'S', 9, 1, 'c')); b.add(al('x', 'S', 2, 1, 'd'));
  assert.deepEqual(b.take('x', 'S', 3).map((a) => a.id), ['a', 'b', 'd']);
  assert.deepEqual(b.list().map((a) => a.id), ['c']);
});

test('removeAll takes every alert of one symbol and nothing else; an empty symbol leaves no trace', () => {
  const b = createAlertBook([al('x', 'A', 1, 1), al('x', 'B', 1, 1), al('x', 'A', 2, -1)]);
  assert.equal(b.removeAll('x', 'A').length, 2);
  assert.equal(b.removeAll('x', 'A').length, 0);
  assert.deepEqual(b.list().map((a) => a.symbol), ['B']);
  assert.equal(b.take('x', 'A', 100).length, 0);
});

test('remove: one alert by identity; removing twice does no harm', () => {
  const a1 = al('x', 'A', 1, 1), a2 = al('x', 'A', 1, 1); // equal in content, different alerts
  const b = createAlertBook([a1, a2]);
  assert.equal(b.remove(a1), true);
  assert.equal(b.remove(a1), false);
  assert.deepEqual(b.list(), [a2]);
  assert.equal(b.take('x', 'A', 1).length, 1);
});

test('list() keeps the order alerts were added, whatever was removed in between', () => {
  const b = createAlertBook();
  const a = b.add(al('x', 'A', 1, 1, '1')), c = b.add(al('x', 'B', 1, 1, '2')); b.add(al('x', 'A', 5, 1, '3'));
  b.remove(c); b.add(al('x', 'B', 1, 1, '4'));
  assert.deepEqual(b.list().map((x) => x.id), ['1', '3', '4']);
  assert.ok(b.list()[0] === a);
});

test('a price update for another symbol never looks at an alert (the point of the index)', () => {
  let looked = 0;
  const spy = (symbol) => ({ id: symbol, src: 'x', symbol, dir: 1, get price() { looked++; return 1e9; } });
  const b = createAlertBook(Array.from({ length: 500 }, (_, i) => spy('S' + i)));
  for (let i = 0; i < 1000; i++) b.take('x', 'EURUSD', 1.1);
  assert.equal(looked, 0);
  b.take('x', 'S7', 1);
  assert.equal(looked, 1, 'only the alert of that symbol');
});

test('same answers as filtering the whole list, over many random alerts, prices and removals', () => {
  let seed = 12345;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const srcs = ['x', 'y'], syms = ['A', 'B', 'C', 'D'];
  const naive = []; const book = createAlertBook();
  for (let step = 0; step < 4000; step++) {
    const r = rnd(10), src = srcs[rnd(2)], sym = syms[rnd(4)];
    if (r < 3) { const a = al(src, sym, rnd(20), rnd(2) ? 1 : -1, String(step)); naive.push(a); book.add(a); }
    else if (r < 4) { const want = naive.filter((a) => a.src === src && a.symbol === sym); for (const a of want) naive.splice(naive.indexOf(a), 1); assert.deepEqual(book.removeAll(src, sym), want); }
    else {
      const bid = rnd(20), want = naive.filter((a) => a.src === src && a.symbol === sym && (a.dir > 0 ? bid >= a.price : bid <= a.price));
      for (const a of want) naive.splice(naive.indexOf(a), 1);
      assert.deepEqual([...book.take(src, sym, bid)], want, `step ${step}`);
    }
    if (step % 97 === 0) assert.deepEqual(book.list(), naive);
  }
  assert.deepEqual(book.list(), naive);
});
