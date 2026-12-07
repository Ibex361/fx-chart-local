import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import ctrader from '../providers/ctrader.js';

/* A fake cTrader JSON endpoint: answers the setup requests and then sends the spot events the test gives it.
   Per cTrader's documentation a spot event carries bid and ask only when that value changed. */
async function run(events, subs = []) {
  const wss = new WebSocketServer({ port: 0 });
  await new Promise((r) => wss.on('listening', r));
  const answer = { 2100: 2101, 2102: 2103, 2114: 2115, 2127: 2128 };
  wss.on('connection', (s) => s.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (!answer[m.payloadType]) return;
    const payload = m.payloadType === 2114 ? { symbol: [{ symbolId: 7, symbolName: 'BTCUSD', enabled: true }] } : {};
    s.send(JSON.stringify({ clientMsgId: m.clientMsgId, payloadType: answer[m.payloadType], payload }));
    if (m.payloadType === 2127) subs.push(m.payload);
    if (m.payloadType === 2127) setTimeout(() => events.forEach((p) => s.send(JSON.stringify({ payloadType: 2131, payload: { symbolId: 7, timestamp: 1000, ...p } }))), 20);
  }));
  const got = [];
  const p = ctrader({
    env: { CT_CLIENT_ID: 'a', CT_CLIENT_SECRET: 'b', CT_ACCESS_TOKEN: 'c', CT_ACCOUNT_ID: '1', CT_WS_URL: `ws://127.0.0.1:${wss.address().port}` },
    emit: (...a) => got.push(a), status() {}, log() {},
  });
  p.watch('BTCUSD'); p.start();
  for (let i = 0; i < 100 && got.length < events.length; i++) await new Promise((r) => setTimeout(r, 20));
  for (const c of wss.clients) c.terminate();
  wss.close();
  return got;
}

test('cTrader: every spot update is passed on, once per side that changed, with the other side filled in', async () => {
  const got = await run([
    { bid: 4600000, ask: 4600100 },  // the first event after subscribing carries both sides
    { ask: 4600200 },                // ask moved, bid did not
    { bid: 4600050 },                // bid moved, ask did not
    { bid: 4600060, ask: 4600210 },  // both moved
    { sessionClose: 4500000 },       // neither: nothing to pass on
  ].slice(0, 4));
  assert.equal(got.length, 4, 'ask-only updates must not be dropped');
  assert.deepEqual(got.map((g) => g.slice(1, 3)), [[46, 46.001], [46, 46.002], [46.0005, 46.002], [46.0006, 46.0021]]);
  assert.deepEqual(got.map((g) => g[4]), [2, 1, 1, 2]); // what each adds to the bar volume
  assert.deepEqual(got.map((g) => g[5]), ['ba', 'a', 'b', 'ba']);
  assert.equal(got.reduce((s, g) => s + g[4], 0), 6);
});

test('cTrader: an update with neither side, or an ask before any bid is known, is not passed on', async () => {
  const got = await run([{ sessionClose: 1 }, { ask: 4600100 }, { bid: 4600000, ask: 4600100 }]);
  assert.equal(got.length, 1);
  assert.equal(got[0][1], 46);
});

test('cTrader: the spot subscription asks for each update\'s timestamp, so ticks land in the candle they belong to', async () => {
  const subs = [];
  await run([{ bid: 4600000, ask: 4600100 }], subs);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].subscribeToSpotTimestamp, true);
  assert.deepEqual(subs[0].symbolId, [7]);
});
