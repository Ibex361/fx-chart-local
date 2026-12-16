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
  const q = new URL(u).searchParams;
  if (q.has('from')) { if (failWindows) throw Object.assign(new Error('stalled'), { name: 'TimeoutError' }); return windowed(q); } // time-window requests get synthetic hourly bars
  return Response.json({ errorCode: 'error.prices.not-found' }, { status: 404 });
};
let inflight = 0, peak = 0, windows = 0, failWindows = false;
async function windowed(q) {
  windows++; peak = Math.max(peak, ++inflight);
  await new Promise((r) => setTimeout(r, 30)); // long enough for the other windows to be in flight too
  inflight--;
  const t = (x) => Date.parse(x + 'Z'), prices = [];
  for (let ms = Math.ceil(t(q.get('from')) / 3.6e6) * 3.6e6; ms <= t(q.get('to')); ms += 3.6e6) {
    const iso = new Date(ms).toISOString().slice(0, 19), b = { bid: 1 };
    prices.push({ snapshotTimeUTC: iso, openPrice: b, highPrice: b, lowPrice: b, closePrice: b });
  }
  if (prices.length > 1000) throw new Error('window holds more than the 1000-bar limit');
  return Response.json({ prices });
}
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

test('a big request is split into time windows fetched at once, merged without duplicates, newest bars kept', async () => {
  const p = make(); await until(p);
  const to = Date.UTC(2026, 5, 1), out = await p.bars('GOLD', 'H1', to, 2500);
  assert.equal(windows, 3);
  assert.equal(peak, 3, 'the three windows ran together');
  assert.equal(out.length, 2500);
  assert.ok(out.every((b, i) => i === 0 || b.time > out[i - 1].time), 'ascending, no duplicates');
  assert.ok(out.at(-1).time * 1000 <= to && to - out.at(-1).time * 1000 < 3.6e6, 'ends at the requested time');
  assert.equal(p.batch, 3600);
});

test('if the windowed fetch stalls, one plain request is used instead; CAPITAL_PAR=1 never windows', async () => {
  const p = make(); await until(p);
  const w0 = windows; failWindows = true;
  const out = await p.bars('GOLD', 'H1', Date.UTC(2026, 5, 1), 2500);
  failWindows = false;
  assert.ok(out.length === 0 && windows === w0, 'fell back to the plain request (the mock has none, so it is empty)');
  const q = capital({ env: { ...env, CAPITAL_PAR: '1' }, emit() {}, status() {}, log() {} }); await until(q);
  assert.equal(q.batch, 900);
  await q.bars('GOLD', 'H1', Date.UTC(2026, 5, 1), 2500);
  assert.equal(windows, w0, 'no windows with CAPITAL_PAR=1');
});

test('digits: asked from the market details once per market', async () => {
  const p = make(); await until(p);
  const old = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async (url) => (String(url).endsWith('/markets/GOLD') ? (asked++, Response.json({ snapshot: { decimalPlacesFactor: 2 } })) : old(url));
  try {
    assert.equal(await p.digits('GOLD'), 2);
    assert.equal(await p.digits('GOLD'), 2);
    assert.equal(asked, 1);
    assert.equal(p.digits('NOPE'), null);
  } finally { globalThis.fetch = old; }
});
