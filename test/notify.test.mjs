import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createNotifier, CHANNEL } from '../notify.js';

const sent = (channelCode) => {
  const calls = [];
  const run = (cmd, args) => {
    const p = new EventEmitter();
    calls.push([cmd, args]);
    queueMicrotask(() => p.emit('close', cmd.endsWith('channel') ? channelCode : 0));
    return p;
  };
  const n = createNotifier({ run });
  n.send('hello'); n.send('again');
  return new Promise((ok) => setImmediate(() => ok(calls)));
};

test('the channel is created once, not per alert', async () => {
  const calls = await sent(0);
  assert.deepEqual(calls.map((c) => c[0]), ['termux-notification-channel', 'termux-notification', 'termux-notification']);
});

test('creates the channel, then notifies on it with sound', async () => {
  const [first, [cmd, args]] = await sent(0);
  assert.equal(first[0], 'termux-notification-channel');
  assert.equal(cmd, 'termux-notification');
  assert.ok(args.includes('--sound') && args.includes(CHANNEL));
});

test('still notifies when the channel cannot be created', async () => {
  const [, [cmd, args]] = await sent(1);
  assert.equal(cmd, 'termux-notification');
  assert.ok(!args.includes('--channel'));
});

test('the title is the alert name, "Price alert" when it has none', async () => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, args]); const p = new EventEmitter(); queueMicrotask(() => p.emit('close', 0)); return p; };
  const n = createNotifier({ run });
  n.send('a'); n.send('b', () => {}, { title: 'Gold break' });
  await new Promise((ok) => setImmediate(ok));
  const titles = calls.filter((c) => c[0] === 'termux-notification').map((c) => c[1][c[1].indexOf('--title') + 1]);
  assert.deepEqual(titles, ['Price alert', 'Gold break']);
});
