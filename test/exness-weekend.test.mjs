import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import exness from '../providers/exness.js';

test('the newest bars are found over a closed weekend, in few calls', async (t) => {
  const MIN = 60000, close = Date.UTC(2026, 11, 11, 21, 0), now = Date.UTC(2026, 11, 13, 20, 0);
  let calls = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (u) => {
    const q = new URL(u).searchParams, candles = [];
    if (u.includes('/candles')) {
      calls++;
      for (let at = Math.ceil(Date.parse(q.get('from')) / MIN) * MIN; at < Math.min(Date.parse(q.get('to')), close); at += MIN) {
        candles.push({ time: new Date(at).toISOString(), open: 1, high: 1, low: 1, close: 1 });
      }
    }
    const body = u.includes('/candles') ? { candles } : { instruments: ['EURUSD'] };
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
  });
  class Quiet { on() {} }
  const prov = exness({
    env: {
      EXNESS_API_KEY: 'k', EXNESS_ACCOUNT_ID: 'WEEKEND', EXNESS_MIN_GAP_MS: '1', EXNESS_ACCESS_POINT: 'http://127.0.0.1:1',
      EXNESS_PRIVATE_KEY: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
    },
    emit() {}, status() {}, log() {},
  });
  await prov.start();
  const bars = await prov.bars('EURUSD', 'M1', now, 5);
  assert.equal(bars.length, 5);
  assert.equal(bars[4].time * 1000, close - MIN);
  assert.ok(calls <= 8, `${calls} calls`);
});
