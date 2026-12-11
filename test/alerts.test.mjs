import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertBook, arm, fields, COOLDOWN_MS } from '../alerts.js';

const al = (o = {}) => arm({ id: 'a', src: 'x', symbol: 'S', price: 10, cond: 'cross', status: 'active', ...o }, o.bid ?? 9);
const fire = (b, bid, now) => b.take('x', 'S', bid, now).length;

test('one-shot: fires once, then stays listed as triggered', () => {
  const b = createAlertBook([al()]);
  assert.equal(fire(b, 9.5), 0);
  assert.equal(fire(b, 10), 1);
  assert.equal(fire(b, 11), 0);
  assert.equal(b.get('a').status, 'triggered');
});

test('crossing up ignores a price already above until it has been below', () => {
  const b = createAlertBook([al({ cond: 'up', bid: 12 })]);
  assert.equal(fire(b, 11), 0);
  assert.equal(fire(b, 9), 0);
  assert.equal(fire(b, 10), 1);
});

test('repeating: both directions, quiet during the cooldown', () => {
  const b = createAlertBook([al({ repeat: true })]), t = 1e9;
  assert.equal(fire(b, 11, t), 1);
  assert.equal(fire(b, 9, t + 1), 0, 'cooldown');
  assert.equal(fire(b, 11, t + COOLDOWN_MS + 1), 1);
  assert.equal(fire(b, 9, t + 3 * COOLDOWN_MS), 1);
});

test('no price yet: the first one sets the direction', () => {
  const b = createAlertBook([al({ bid: 0 })]);
  assert.equal(fire(b, 12), 0);
  assert.equal(fire(b, 10), 1);
});

test('old saved alerts still work; paused and removed ones never fire', () => {
  const b = createAlertBook([{ id: 'old', src: 'x', symbol: 'S', price: 10, dir: 1 }]);
  b.get('old').status = 'paused'; b.reindex(b.get('old'));
  assert.equal(fire(b, 11), 0);
  b.get('old').status = 'active'; b.reindex(b.get('old'));
  assert.equal(fire(b, 11), 1);
  b.add(al()); b.remove('a');
  assert.equal(fire(b, 11), 0);
});

test('request fields are validated', () => {
  assert.deepEqual(fields({ price: '2', id: 'zz', src: 'q' }), { price: 2 });
  assert.throws(() => fields({ price: -1 }));
  assert.throws(() => fields({ status: 'triggered' }));
});
