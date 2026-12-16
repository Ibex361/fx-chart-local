import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import ctrader from '../providers/ctrader.js';

/* A fake cTrader JSON endpoint: answers the setup requests and then sends the spot events the test gives it.
   Per cTrader's documentation a spot event carries bid and ask only when that value changed. */
async function run(events, subs = [], x = {}) { // x.bars: collect live bars; x.want: how many to wait for; x.live: collect 2135 requests
  const wss = new WebSocketServer({ port: 0 });
  await new Promise((r) => wss.on('listening', r));
  const answer = { 2100: 2101, 2102: 2103, 2114: 2115, 2127: 2128, 2135: 2165 };
  wss.on('connection', (s) => s.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (!answer[m.payloadType]) return;
    const payload = m.payloadType === 2114 ? { symbol: [{ symbolId: 7, symbolName: 'BTCUSD', enabled: true }] } : {};
    s.send(JSON.stringify({ clientMsgId: m.clientMsgId, payloadType: answer[m.payloadType], payload }));
    if (m.payloadType === 2127) subs.push(m.payload);
    if (m.payloadType === 2135) x.live?.push(m.payload);
    if (m.payloadType === 2127) setTimeout(() => events.forEach((p) => s.send(JSON.stringify({ payloadType: 2131, payload: { symbolId: 7, timestamp: 1000, ...p } }))), 20);
  }));
  const got = [];
  const p = ctrader({
    env: { CT_CLIENT_ID: 'a', CT_CLIENT_SECRET: 'b', CT_ACCESS_TOKEN: 'c', CT_ACCOUNT_ID: '1', CT_WS_URL: `ws://127.0.0.1:${wss.address().port}` },
    emit: (...a) => got.push(a), ...(x.bars ? { emitBar: (...a) => x.bars.push(a) } : {}), status() {}, log() {},
  });
  p.watch('BTCUSD'); if (x.live) p.liveBars('BTCUSD', true); p.start(); // liveBars: as the server does for a chart
  for (let i = 0; i < 100 && (x.bars ? x.bars.length < (x.want ?? 1) : got.length < events.length); i++) await new Promise((r) => setTimeout(r, 20));
  if (x.live) await new Promise((r) => setTimeout(r, 100)); // let the 2135 requests arrive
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

const bar1 = (min, low, dOpen, dHigh, dClose, period = 1) => ({ period, utcTimestampInMinutes: min, low, deltaOpen: dOpen, deltaHigh: dHigh, deltaClose: dClose, volume: 9 });

test('cTrader: live trendbars are subscribed for every timeframe, but only when the chart can use them', async () => {
  const live = [];
  await run([{ bid: 4600000, ask: 4600100 }], [], { bars: [], want: 0, live });
  assert.deepEqual(live.map((p) => p.period).sort((a, b) => a - b), [1, 2, 3, 5, 7, 8, 9, 10, 12, 13, 14]);
  assert.ok(live.every((p) => p.symbolId === 7 && p.ctidTraderAccountId === 1));
  const none = [];
  await run([{ bid: 4600000, ask: 4600100 }], [], { live: none });
  assert.equal(none.length, 0, 'no live-bar subscriptions without a consumer');
});

test('cTrader: a trendbar on a spot event is passed on as the broker\'s bar, after the tick; a trendbar-only event too', async () => {
  const bars = [];
  const got = await run([
    { bid: 4600000, ask: 4600100, trendbar: [bar1(29000000, 4599900, 100, 250, 150), bar1(5800000, 4599000, 0, 2000, 1900, 5), { period: 99, utcTimestampInMinutes: 1, low: 1 }] },
    { trendbar: [bar1(29000000, 4599900, 100, 300, 200)] },
  ], [], { bars, want: 3 });
  assert.equal(got.length, 1, 'the trendbar-only event adds no tick');
  assert.deepEqual(bars.map((b) => b[1]), ['M1', 'M5', 'M1'], 'an unknown period is dropped');
  assert.equal(bars[0][0], 'BTCUSD');
  assert.deepEqual(bars[0][2], { time: 29000000 * 60, open: 46, high: 46.00150, low: 45.999, close: 46.0005, volume: 9 });
});
