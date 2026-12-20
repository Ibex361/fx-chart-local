import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertBook, createLog, arm, fields, render, describe, COOLDOWN_MS } from '../alerts.js';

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

test('an alert past its expiration never fires: it becomes expired and is reported once', () => {
  const b = createAlertBook([al({ expires: 5000 })]);
  assert.equal(fire(b, 10, 4999), 1, 'still valid');
  const c = createAlertBook([al({ expires: 5000 })]);
  const hit = c.take('x', 'S', 10, 5000);
  assert.equal(hit.length, 1); assert.equal(hit[0].expired, true);
  assert.equal(c.get('a').status, 'expired');
  assert.equal(c.take('x', 'S', 11, 6000).length, 0, 'out of the index');
});

test('sweep expires quiet markets and leaves open-ended and paused alerts alone', () => {
  const b = createAlertBook([al({ id: '1', expires: 100 }), al({ id: '2' }), al({ id: '3', expires: 100, status: 'paused' })]);
  assert.deepEqual(b.sweep(200).map((a) => a.id), ['1']);
  assert.equal(b.get('1').status, 'expired'); assert.equal(b.get('2').status, 'active'); assert.equal(b.get('3').status, 'paused');
  assert.equal(b.sweep(300).length, 0);
});

test('TradingView default text and {{placeholders}}', () => {
  const a = al({ symbol: 'EURUSD', cond: 'up', price: 1.1 });
  assert.equal(describe(a), 'EURUSD Crossing Up 1.1');
  assert.equal(render(a), 'EURUSD Crossing Up 1.1');
  a.message = '{{ticker}} hit {{close}} on {{exchange}} ({{ nope }})';
  assert.equal(render(a, { close: 1.1002, exchange: 'cTrader' }), 'EURUSD hit 1.1002 on cTrader ({{ nope }})');
  assert.match(render({ ...a, message: '{{time}}' }, { now: 0 }), /^1970-01-01T00:00:00/);
});

test('older alerts keep working: note becomes the message, switches default on', () => {
  const b = createAlertBook([{ id: 'old', src: 'x', symbol: 'S', price: 10, dir: 1, note: 'hello' }]);
  const a = b.get('old');
  assert.equal(a.message, 'hello'); assert.ok(!('note' in a));
  assert.deepEqual([a.name, a.push, a.popup, a.sound, a.expires], ['', true, true, true, null]);
});

test('name, message, switches and expiration are validated', () => {
  assert.deepEqual(fields({ name: '  Gold break  ', message: 'm', push: 0, popup: 1, sound: false }), { name: 'Gold break', message: 'm', push: false, popup: true, sound: false });
  assert.equal(fields({ note: 'legacy' }).message, 'legacy');
  assert.equal(fields({ expires: null }).expires, null);
  assert.equal(fields({ expires: 9000 }, 1000).expires, 9000);
  assert.throws(() => fields({ expires: 500 }, 1000), 'in the past');
  assert.throws(() => fields({ expires: 'soon' }));
  assert.equal(fields({ name: 'x'.repeat(400) }).name.length, 300);
  assert.equal(fields({ message: 'x'.repeat(5000) }).message.length, 4000);
});

test('the log keeps the newest entries only', () => {
  const l = createLog([], 3, { now: () => 10 });
  for (let i = 1; i <= 5; i++) l.add({ t: i });
  assert.deepEqual(l.list().map((e) => e.t), [3, 4, 5]);
  l.clear(); assert.equal(l.list().length, 0);
});

test('the log, as TradingView\'s: nothing older than 30 days, and the latest 100 of each alert', () => {
  const DAY = 86400000, now = 100 * DAY, l = createLog([{ t: now - 31 * DAY, id: 'a' }, { t: now - 29 * DAY, id: 'a' }], 5000, { now: () => now });
  assert.deepEqual(l.list().map((e) => e.t), [now - 29 * DAY], 'the old one goes when the log is read');
  for (let i = 0; i < 120; i++) l.add({ t: now + i, id: 'a' });
  l.add({ t: now + 500, id: 'b' });
  const a = l.list().filter((e) => e.id === 'a');
  assert.equal(a.length, 100); assert.equal(a[0].t, now + 20, 'the latest hundred');
  assert.equal(l.list().filter((e) => e.id === 'b').length, 1, 'another alert is not crowded out');
});
