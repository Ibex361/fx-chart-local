import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createNotifier, CHANNEL } from '../notify.js';
import { chime } from '../chime.js';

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

test('ring plays the sound at once, without waiting for the channel', () => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, args]); return new EventEmitter(); }; // nothing ever finishes
  createNotifier({ run, sound: '/s.wav' }).ring();
  assert.deepEqual(calls[1], ['play-audio', ['-s', 'notification', '/s.wav']]);
});

test('the chime is a valid, short WAV', () => {
  const w = chime();
  assert.equal(w.toString('ascii', 0, 4), 'RIFF');
  assert.equal(w.readUInt32LE(40), w.length - 44);
  assert.ok(w.length < 150000);
});
