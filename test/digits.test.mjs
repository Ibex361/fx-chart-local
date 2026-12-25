import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { WebSocketServer } from 'ws';
import exness from '../providers/exness.js';
import { memo, priority } from '../providers/util.js';
import { createDigits } from '../digits.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('digits: a source that answers on its own is asked alongside the bars, and its answer comes with them', async () => {
  const order = [];
  const p = { id: 's', digits: async () => { order.push('digits'); return 5; } };
  const r = await createDigits().withBars(p, 'EURUSD', async () => { order.push('bars'); await sleep(5); return [1]; });
  assert.deepEqual(r, { bars: [1], digits: 5 });
  assert.deepEqual(order.sort(), ['bars', 'digits'], 'both were started, side by side');
});

test('digits: no answer, a failure, a non-number or a late one is null, and the bars still come', async () => {
  const lines = [];
  const d = createDigits({ ms: 20, log: (m) => lines.push(m) });
  const bars = async () => [1];
  assert.equal((await d.withBars({ id: 'a' }, 'X', bars)).digits, null);
  assert.equal((await d.withBars({ id: 'a', digits: () => null }, 'X', bars)).digits, null);
  assert.equal((await d.withBars({ id: 'a', digits: () => 'five' }, 'X', bars)).digits, null);
  const bad = { id: 'b', digits: async () => { throw new Error('boom'); } };
  assert.equal((await d.withBars(bad, 'X', bars)).digits, null);
  assert.equal((await d.withBars(bad, 'X', bars)).digits, null);
  assert.equal(lines.length, 1, 'a failure is logged once per symbol');
  const t0 = Date.now(), slow = await d.withBars({ id: 'c', digits: () => sleep(500).then(() => 5) }, 'X', bars);
  assert.equal(slow.digits, null);
  assert.ok(Date.now() - t0 < 300, 'a late answer does not hold the bars');
});

test('digits: a source whose decimals share the candles\' lane is asked after the bars, at low priority, and never waited for', async () => {
  const order = [], prio = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const p = { id: 'e', digitsPaced: true, digits: memo(async () => { order.push('digits'); prio.push(priority()); await gate; return 5; }) };
  const d = createDigits({ ms: 5000 });
  const t0 = Date.now();
  const r = await d.withBars(p, 'EURUSD', async () => { order.push('bars'); await sleep(10); return [1]; });
  assert.deepEqual(order, ['bars', 'digits']);
  assert.deepEqual(prio, ['low']);
  assert.deepEqual(r, { bars: [1], digits: null });
  assert.ok(Date.now() - t0 < 500, 'the bars did not wait for the slow answer');
  release(); await sleep(10);
  assert.deepEqual((await d.withBars(p, 'EURUSD', async () => [2])), { bars: [2], digits: 5 }, 'the next request has it');
  assert.deepEqual(order, ['bars', 'digits'], 'and it was asked only once');
});

/* The real Exness provider against a pretend API: where does the decimals request sit among the candle pages? */
const asked = [];
const wss = new WebSocketServer({ noServer: true });
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname.endsWith('/instruments')) return send({ instruments: ['EURUSD'] });
  if (u.pathname.endsWith('/limits')) return send({});
  if (u.pathname.endsWith('/conditions')) { asked.push('conditions'); return setTimeout(() => send({ point_digits: 5, contract_size: 100000, volume_min: 0.01, volume_max: 200 }), 10); }
  if (u.pathname.endsWith('/candles')) {
    const from = Date.parse(u.searchParams.get('from')), to = Date.parse(u.searchParams.get('to'));
    asked.push('candles');
    return setTimeout(() => {
      const candles = [];
      for (let t = from; t < to; t += 60000) candles.push({ time: new Date(t).toISOString(), bid: { open: 1, high: 1.1, low: 0.9, close: 1 }, volume: 1 });
      send({ candles });
    }, 10);
  }
  res.writeHead(404); res.end('{}');
});
srv.on('upgrade', (req, sock, head) => wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws)));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const env = {
  EXNESS_API_KEY: 'k', EXNESS_ACCOUNT_ID: 'ACC', EXNESS_MIN_GAP_MS: '60',
  EXNESS_PRIVATE_KEY: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
  EXNESS_ACCESS_POINT: `http://127.0.0.1:${srv.address().port}`,
};
const prov = exness({ env, emit() {}, status() {}, log() {} });
prov.start();
for (let i = 0; i < 100 && !prov.ready(); i++) await sleep(20);
test.after(() => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); srv.close(); });

test('exness: the decimals request comes after the candle pages, not between them, and the bars do not wait for it', async () => {
  assert.equal(prov.digitsPaced, true);
  asked.length = 0;
  const t0 = Date.now();
  const r = await createDigits().withBars(prov, 'EURUSD', () => prov.bars('EURUSD', 'M1', Date.now(), 1000)); // two pages of 500
  const took = Date.now() - t0;
  assert.equal(r.bars.length, 1000);
  assert.equal(r.digits, null, 'not known yet on the first open');
  assert.deepEqual(asked.slice(0, 2), ['candles', 'candles'], 'both candle pages first');
  await sleep(250);
  assert.deepEqual(asked, ['candles', 'candles', 'conditions']);
  assert.ok(took < 60 * 2 + 150, `took ${took} ms`);
  const again = await createDigits().withBars(prov, 'EURUSD', () => prov.bars('EURUSD', 'M1', Date.now() - 864e5, 100));
  assert.equal(again.digits, 5, 'the next request carries the decimals');
});

test('exness: the contract size comes from the same conditions answer as the decimals', async () => {
  asked.length = 0;
  assert.deepEqual(await prov.contract('EURUSD'), { symbol: 'EURUSD', contractSize: 100000, volumeMin: 0.01, volumeMax: 200 });
  assert.deepEqual(asked, [], 'no second request');
  await assert.rejects(prov.contract('NOPE'), (e) => e.status === 404);
});
