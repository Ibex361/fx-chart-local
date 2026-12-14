import test from 'node:test';
import assert from 'node:assert/strict';
import { createWatchFeed } from '../watchfeed.js';

const setup = (over = {}) => {
  const held = [], sent = [];
  const feed = createWatchFeed({
    prepare: async (src, sym) => sym !== 'NOPE',
    retain: (src, sym) => held.push(`${src}:${sym}`),
    release: (src, sym) => held.splice(held.indexOf(`${src}:${sym}`), 1),
    quote: (src, sym) => (sym === 'EURUSD' ? { b: 1.1 } : undefined),
    send: (c, o) => (sent.push(o), true),
    every: 1e6, ...over,
  });
  return { feed, held, sent, c: {} };
};

test('holds what the page wants, releases what it drops, and everything when it leaves', async () => {
  const { feed, held, sent, c } = setup();
  await feed.set(c, [['exness', 'EURUSD'], ['exness', 'XAUUSD'], ['exness', 'NOPE'], ['exness', 'EURUSD']]);
  assert.deepEqual(held, ['exness:EURUSD', 'exness:XAUUSD']);
  assert.deepEqual(sent[0], { watching: [['exness', 'EURUSD'], ['exness', 'XAUUSD']] });
  assert.deepEqual(sent[1], { q: [['exness', 'EURUSD', 1.1]] });
  await feed.set(c, [['exness', 'XAUUSD']]);
  assert.deepEqual(held, ['exness:XAUUSD']);
  feed.drop(c);
  assert.deepEqual(held, []);
});

test('only the newest price of each symbol is sent', async () => {
  const { feed, sent, c } = setup();
  await feed.set(c, [['exness', 'XAUUSD']]);
  sent.length = 0;
  feed.tick('exness', 'XAUUSD', 1); feed.tick('exness', 'XAUUSD', 2); feed.tick('exness', 'OTHER', 9);
  feed.flush();
  assert.deepEqual(sent, [{ q: [['exness', 'XAUUSD', 2]] }]);
  feed.drop(c);
});

test('each source is capped, so the chart and alerts keep room', async () => {
  const { feed, held, c } = setup({ perSource: 2 });
  await feed.set(c, [['capital', 'A'], ['capital', 'B'], ['capital', 'C'], ['deriv', 'A']]);
  assert.deepEqual([...held].sort(), ['capital:A', 'capital:B', 'deriv:A']); // sources are prepared side by side
  feed.drop(c);
});

test('a newer set wins over one still waiting for its source', async () => {
  let open;
  const gate = new Promise((r) => (open = r));
  const { feed, held, c } = setup({ prepare: async (src) => (src === 'slow' ? gate.then(() => true) : true) });
  const first = feed.set(c, [['slow', 'A']]);
  await feed.set(c, [['fast', 'B']]);
  open(); await first;
  assert.deepEqual(held, ['fast:B']);
  feed.drop(c);
  assert.deepEqual(held, []);
});
