import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import ctrader from '../providers/ctrader.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('a watched symbol gets prices only; live bars are added and removed for the chart', async () => {
  const got = [];
  const srv = new WebSocketServer({ port: 0 });
  srv.on('connection', (c) => c.on('message', (d) => {
    const m = JSON.parse(d);
    got.push(m.payloadType);
    const payload = m.payloadType === 2114 ? { symbol: [{ symbolId: 1, symbolName: 'EURUSD', enabled: true }] } : {};
    c.send(JSON.stringify({ clientMsgId: m.clientMsgId, payloadType: m.payloadType + 1, payload }));
  }));
  await new Promise((r) => srv.on('listening', r));
  const p = ctrader({ env: { CT_WS_URL: `ws://127.0.0.1:${srv.address().port}`, CT_CLIENT_ID: 'a', CT_CLIENT_SECRET: 'b', CT_ACCESS_TOKEN: 'c', CT_ACCOUNT_ID: '5' }, emit() {}, emitBar() {}, status() {}, log() {} });
  p.start();
  for (let i = 0; i < 100 && !p.ready(); i++) await wait(20);
  const count = (t) => got.filter((x) => x === t).length;
  const until = async (ok) => { for (let i = 0; i < 250 && !ok(); i++) await wait(20); };
  p.watch('EURUSD'); await until(() => count(2127)); await wait(80);
  assert.equal(count(2127), 1);
  assert.equal(count(2135), 0);
  p.liveBars('EURUSD', true); await until(() => count(2135)); await wait(150);
  assert.ok(count(2135) > 0);
  p.liveBars('EURUSD', false); await until(() => count(2136) === count(2135));
  assert.equal(count(2136), count(2135));
  p.unwatch('EURUSD'); await until(() => count(2129)); await wait(80);
  assert.equal(count(2129), 1);
  assert.equal(count(2136), count(2135));
  for (const c of srv.clients) c.terminate();
  srv.close();
});
