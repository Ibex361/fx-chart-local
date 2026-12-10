import test from 'node:test';
import assert from 'node:assert/strict';
import { createThrottle } from '../backpressure.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* A pretend ws client: bufferedAmount is whatever the test sets; sent holds what went out */
const client = () => ({ bufferedAmount: 0, readyState: 1, sent: [], killed: false, send(t) { this.sent.push(JSON.parse(t)); }, terminate() { this.killed = true; this.readyState = 3; } });
const tk = (b, n, s = 'EURUSD', t = 1000) => { const m = { src: 'x', s, t, b, a: b + 0.0001, n }; return [m, JSON.stringify(m)]; };
const bar = (high, tf = 'M5', s = 'EURUSD') => { const m = { src: 'x', s, tf, bar: { time: 0, open: 1, high, low: 1 } }; return [m, JSON.stringify(m)]; };

test('a client that keeps up gets every message untouched', () => {
  const th = createThrottle(), c = client();
  th.tick(c, ...tk(1.1, 2)); th.tick(c, ...tk(1.2)); th.bar(c, ...bar(1.3));
  assert.deepEqual(c.sent.map((m) => m.b ?? m.bar.high), [1.1, 1.2, 1.3]);
  assert.equal(c.sent[0].n, 2); assert.equal('n' in c.sent[1], false, 'n stays absent when the source gave none');
  assert.equal(th.stats().held, 0);
});

test('a backed-up client gets one tick when it drains: the latest price, every count added up', async () => {
  const th = createThrottle({ high: 100, retry: 10 }), c = client();
  c.bufferedAmount = 500;
  th.tick(c, ...tk(1.10, 2, 'EURUSD', 1000)); th.tick(c, ...tk(1.12)); th.tick(c, ...tk(1.11, 2, 'EURUSD', 1003));
  assert.equal(c.sent.length, 0, 'nothing queued behind the stalled socket');
  c.bufferedAmount = 0;
  await sleep(40);
  assert.equal(c.sent.length, 1);
  assert.deepEqual(c.sent[0], { src: 'x', s: 'EURUSD', t: 1003, b: 1.11, a: 1.1101, n: 5 }); // 2 + 1 + 2
  assert.equal(th.stats().held, 3); assert.equal(th.stats().flushed, 1);
});

test('the next tick after the queue drains carries the held ones with it, and nothing is sent twice', async () => {
  const th = createThrottle({ high: 100, retry: 10 }), c = client();
  c.bufferedAmount = 500;
  th.tick(c, ...tk(1.10, 1)); th.tick(c, ...tk(1.11, 1));
  c.bufferedAmount = 0;
  th.tick(c, ...tk(1.12, 1));
  assert.equal(c.sent.length, 1); assert.equal(c.sent[0].n, 3); assert.equal(c.sent[0].b, 1.12);
  await sleep(40);
  assert.equal(c.sent.length, 1, 'the pending flush finds nothing left');
});

test('held counts of a source that gives no n still add up (each tick is 1)', async () => {
  const th = createThrottle({ high: 100, retry: 10 }), c = client();
  c.bufferedAmount = 500;
  for (let i = 0; i < 4; i++) th.tick(c, ...tk(1 + i / 100, undefined));
  c.bufferedAmount = 0; await sleep(40);
  assert.equal(c.sent[0].n, 4);
});

test('a tick held for the old symbol is not delivered after the client moved to another', async () => {
  const th = createThrottle({ high: 100, retry: 10 }), c = client();
  c.bufferedAmount = 500;
  th.tick(c, ...tk(1.1, 1, 'EURUSD'));
  th.tick(c, ...tk(150, 1, 'XAUUSD'));
  c.bufferedAmount = 0; await sleep(40);
  assert.deepEqual(c.sent.map((m) => [m.s, m.n]), [['XAUUSD', 1]]);
  c.bufferedAmount = 500; th.tick(c, ...tk(1.1, 1, 'EURUSD')); th.drop(c); c.bufferedAmount = 0; await sleep(40);
  assert.equal(c.sent.length, 1, 'drop forgets what was held');
});

test('live bars: only the newest per timeframe is kept while backed up', async () => {
  const th = createThrottle({ high: 100, retry: 10 }), c = client();
  c.bufferedAmount = 500;
  th.bar(c, ...bar(1.2, 'M5')); th.bar(c, ...bar(1.3, 'M5')); th.bar(c, ...bar(2.0, 'H1'));
  c.bufferedAmount = 0; await sleep(40);
  assert.deepEqual(c.sent.map((m) => [m.tf, m.bar.high]).sort(), [['H1', 2.0], ['M5', 1.3]]);
});

test('a client that stays backed up past the stall time is closed, once, and its memory released', async () => {
  let stalled = 0;
  const th = createThrottle({ high: 100, retry: 5, stall: 40, onStall: () => stalled++ }), c = client();
  c.bufferedAmount = 500;
  th.tick(c, ...tk(1.1, 1));
  await sleep(120);
  assert.equal(c.killed, true); assert.equal(stalled, 1); assert.equal(th.stats().stalled, 1);
  assert.equal(c.sent.length, 0);
});

test('a client that closes while a tick is held is left alone', async () => {
  const th = createThrottle({ high: 100, retry: 10 }), c = client();
  c.bufferedAmount = 500; th.tick(c, ...tk(1.1, 1));
  c.readyState = 3; c.bufferedAmount = 0; await sleep(40);
  assert.equal(c.sent.length, 0); assert.equal(c.killed, false);
  th.tick(c, ...tk(1.2, 1)); assert.equal(c.sent.length, 0, 'closed sockets get nothing');
});

test('every client is judged on its own queue', () => {
  const th = createThrottle({ high: 100 }), fast = client(), slow = client();
  slow.bufferedAmount = 500;
  const [m, text] = tk(1.1, 1);
  th.tick(fast, m, text); th.tick(slow, m, text);
  assert.equal(fast.sent.length, 1); assert.equal(slow.sent.length, 0);
});
