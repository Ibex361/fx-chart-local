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
  createNotifier({ run }).send('hello');
  return new Promise((ok) => setImmediate(() => ok(calls)));
};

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
