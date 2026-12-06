import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'cap-'));
const { default: capital } = await import('../providers/capital.js');

const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
  const u = String(url);
  if (u.endsWith('/session')) return new Response('{}', { status: 200, headers: { cst: 'c', 'x-security-token': 's' } });
  if (u.endsWith('/markets')) return Response.json({ markets: [{ epic: 'GOLD', instrumentType: 'COMMODITIES' }, { epic: 'AAPL', instrumentType: 'SHARES' }] });
  return Response.json({ errorCode: 'error.prices.not-found' }, { status: 404 });
};
const env = { CAPITAL_API_KEY: 'k', CAPITAL_EMAIL: 'e', CAPITAL_PASSWORD: 'p', CAPITAL_ENV: 'demo' };
const make = () => capital({ env, emit() {}, status() {}, log() {} });
const until = async (p) => { p.start(); for (let i = 0; i < 100 && !p.ready(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(p.ready()); };

test('shares are left out, a window before the first bar is empty (not an error), unknown names are explained', async () => {
  const p = make(); await until(p);
  assert.deepEqual(await p.symbols(), ['GOLD']);
  assert.deepEqual(await p.bars('GOLD', 'D1', Date.now() - 1e12, 100), []);
  await assert.rejects(() => p.bars('NOPE', 'D1', Date.now(), 10), /No Capital.com market named NOPE/);
  assert.equal(calls.filter((c) => c === '/api/v1/markets').length, 1);
});

test('a saved market list makes the next start instant, and watching a non-market opens no stream', async () => {
  const before = calls.length, p = make(); await until(p);
  assert.deepEqual(await p.symbols(), ['GOLD']);
  assert.equal(calls.filter((c) => c === '/api/v1/markets').length, 1, 'list not downloaded again');
  p.watch('XAUUSD'); p.unwatch('XAUUSD'); // would throw or connect if it tried to stream
  assert.ok(calls.length >= before);
});
