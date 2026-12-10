import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { WebSocketServer } from 'ws';
import exness from '../providers/exness.js';
import { withPriority } from '../providers/util.js';

/* A pretend Exness API: instruments, a ticks socket that stays open, and candles that answer after a short delay.
   Every candle request is logged in the order it arrives: its window's size in bars and where it ends. */
const asked = [];
const wss = new WebSocketServer({ noServer: true });
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname.endsWith('/instruments')) return send({ instruments: ['EURUSD'] });
  if (u.pathname.endsWith('/limits')) return send({});
  if (u.pathname.endsWith('/candles')) {
    const from = Date.parse(u.searchParams.get('from')), to = Date.parse(u.searchParams.get('to'));
    asked.push({ bars: Math.round((to - from) / 60000), to });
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
  EXNESS_API_KEY: 'k', EXNESS_ACCOUNT_ID: 'ACC', EXNESS_MIN_GAP_MS: '30',
  EXNESS_PRIVATE_KEY: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
  EXNESS_ACCESS_POINT: `http://127.0.0.1:${srv.address().port}`,
};
const prov = exness({ env, emit() {}, status() {}, log() {} });
prov.start();
for (let i = 0; i < 100 && !prov.ready(); i++) await new Promise((r) => setTimeout(r, 20));
test.after(() => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); srv.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 864e5, now = Date.now();
const low = (to, count = 1500) => withPriority('low', () => prov.bars('EURUSD', 'M1', to, count));

test('exness: a live sync is served before the queued pages of three background reads, and they all still finish', async () => {
  asked.length = 0;
  const lows = [low(now - 10 * DAY), low(now - 20 * DAY), low(now - 30 * DAY)]; // 1500 bars = 3 pages of 500 each
  await sleep(70); // all three are under way, each with a page queued
  const seen = asked.length;
  const live = await prov.bars('EURUSD', 'M1', Date.now(), 3); // the 3 newest bars: a 50-bar window
  const at = asked.findIndex((a, i) => i >= seen && a.bars === 50);
  assert.ok(live.length >= 3);
  assert.ok(at >= 0 && at - seen <= 1, `served after ${at - seen} other requests that were already queued (FIFO would be about 3)`);
  const done = await Promise.all(lows);
  for (const b of done) assert.equal(b.length, 1500);
});

test('exness: asking at high priority for a job that was started as background work moves its pages forward', async () => {
  asked.length = 0;
  const X = now - 40 * DAY, Y = now - 50 * DAY, near = (a, t) => Math.abs(a.to - t) < 2 * DAY;
  const x = low(X, 2500), y = low(Y, 2500), z = low(now - 60 * DAY, 2500); // 5 pages each
  await sleep(70);
  const seen = asked.length;
  const wanted = prov.bars('EURUSD', 'M1', X, 2500); // same request, now at high priority: shares the job and promotes it
  await wanted;
  const after = asked.slice(seen);
  const lastX = after.map((a, i) => (near(a, X) ? i : -1)).reduce((m, i) => Math.max(m, i), -1);
  const yLeft = after.slice(0, lastX + 1).filter((a) => near(a, Y) || near(a, now - 60 * DAY)).length;
  assert.ok(yLeft <= 2, `${yLeft} pages of the other background reads went first (they should only be the ones already running or due to age)`);
  assert.equal((await x).length, 2500);
  await Promise.all([y, z]);
});
