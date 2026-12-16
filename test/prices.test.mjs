import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { memo, Prices } from '../providers/util.js';
import oanda from '../providers/oanda.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bar = (v) => ({ open: v, high: v, low: v, close: v });

test('prices: tiny prices keep their decimals and are never written as exponents', () => {
  assert.equal(Prices.decimalsOf(0.00001234), 8);
  assert.equal(Prices.decimalsOf(0.0000087), 7);
  assert.equal(Prices.decimalsOf(1.1000000000000001), 1);
  assert.equal(Prices.plain(1e-7), '0.0000001');
  assert.equal(Prices.plain(0.00001234), '0.00001234');
  assert.equal(Prices.step(8), '0.00000001');
  assert.equal(Prices.step(0), '1');
});

test('prices: the broker value wins, else the bars decide', () => {
  assert.equal(Prices.fromStep('0.0001'), 4);
  assert.equal(Prices.fromStep(1e-8), 8);
  assert.equal(Prices.fromStep(0.5), null);
  assert.equal(Prices.fromStep(undefined), null);
  assert.equal(Prices.valid('5'), null);
  assert.equal(Prices.pick(3, [bar(0.00001234)]), 3);
  assert.equal(Prices.pick(null, [bar(0.00001234)]), 8);
  assert.equal(Prices.pick(null, [bar(150)]), 2);
});

test('memo: one request per key, an empty answer is asked again after a while', async () => {
  let t = 0, calls = 0;
  const f = memo(async (k) => { calls++; return k === 'none' ? null : 5; }, { ttl: 1000, bad: 10, now: () => t });
  assert.deepEqual(await Promise.all([f('a'), f('a')]), [5, 5]);
  assert.equal(calls, 1);
  await f('none'); t = 5; await f('none');
  assert.equal(calls, 2);
  t = 20; await f('none'); await f('a');
  assert.equal(calls, 3);
});

test('oanda: digits come from the instrument displayPrecision', async (t) => {
  const srv = http.createServer((req, res) => res.end(JSON.stringify({ instruments: [{ name: 'EUR_USD', displayPrecision: 5 }, { name: 'XAU_USD' }] })));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const p = oanda({ env: { OANDA_TOKEN: 't', OANDA_ACCOUNT_ID: 'A', OANDA_API_URL: base, OANDA_STREAM_URL: base }, emit() {}, status() {}, log() {} });
  p.start();
  for (let i = 0; i < 200 && !p.ready(); i++) await sleep(10);
  assert.equal(p.digits('EURUSD'), 5);
  assert.equal(p.digits('XAUUSD'), null);
});

test('server: /api/bars sends the source decimals with the bars, and serves /prices.js', async (t) => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.on('listening', r));
  wss.on('connection', (ws) => ws.on('message', (raw) => {
    const m = JSON.parse(raw), reply = (o) => ws.send(JSON.stringify({ req_id: m.req_id, ...o }));
    if (m.active_symbols) return reply({ msg_type: 'active_symbols', active_symbols: [{ underlying_symbol: 'frxSHIBUSD', pip_size: 1e-8 }] });
    if (m.ticks_history) return reply({ msg_type: 'candles', candles: [{ epoch: 60, open: '0.00001234', high: '0.00001234', low: '0.00001234', close: '0.00001234' }] });
    reply({});
  }));
  const free = http.createServer();
  await new Promise((r) => free.listen(0, '127.0.0.1', r));
  const port = free.address().port;
  free.close();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), 'dig-')), DERIV_WS_URL: `ws://127.0.0.1:${wss.address().port}` },
    stdio: 'ignore',
  });
  t.after(() => { child.kill(); for (const c of wss.clients) c.terminate(); wss.close(); });
  const base = `http://127.0.0.1:${port}`;
  let out;
  for (let i = 0; i < 100 && !out?.bars; i++) {
    await sleep(100);
    out = await fetch(`${base}/api/bars?src=deriv&symbol=SHIBUSD&tf=M1&count=3`).then((r) => r.json()).catch(() => null);
  }
  assert.equal(out?.digits, 8);
  assert.equal(out.bars[0].close, 0.00001234);
  assert.match(await (await fetch(`${base}/prices.js`)).text(), /globalThis\.Prices/);
});
