import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGate, createLast } from '../startup.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- gate ---------- */
test('gate: a source that is already ready answers at once', async () => {
  const g = createGate();
  await g.wait('a', () => true);
  assert.equal(g.count(), 0);
});

test('gate: a held request is released the moment the source calls poke, not at the next check', async () => {
  const g = createGate({ tick: 5000 }); // the check is far away: only poke can release it in time
  let ready = false;
  const t0 = Date.now(), w = g.wait('a', () => ready);
  await sleep(30);
  assert.equal(g.count(), 1);
  ready = true; g.poke('a');
  await w;
  assert.ok(Date.now() - t0 < 500);
  assert.equal(g.count(), 0);
});

test('gate: a source that becomes ready without announcing it is still caught by the short check', async () => {
  const g = createGate({ tick: 10 });
  let ready = false;
  setTimeout(() => { ready = true; }, 40);
  await g.wait('a', () => ready);
  assert.equal(g.count(), 0);
});

test('gate: one poke releases every waiter of that source and none of another', async () => {
  const g = createGate({ tick: 5000, hold: 300 });
  let a = false;
  const w1 = g.wait('a', () => a), w2 = g.wait('a', () => a), other = g.wait('b', () => false, 'B');
  a = true; g.poke('a');
  await Promise.all([w1, w2]);
  await assert.rejects(other, (e) => e.status === 503 && /B is still connecting/.test(e.message));
  assert.equal(g.count(), 0);
});

test('gate: a source that stays down fails after the hold with a transient 503 and leaves nothing behind', async () => {
  const g = createGate({ hold: 60, tick: 10 });
  await assert.rejects(g.wait('a', () => false, 'cTrader'), (e) => e.status === 503 && /cTrader is still connecting/.test(e.message));
  assert.equal(g.count(), 0);
});

test('gate: poke for a source nobody waits on does nothing', () => {
  const g = createGate();
  g.poke('nobody');
  assert.equal(g.count(), 0);
});

/* ---------- last used ---------- */
const dir = () => mkdtempSync(join(tmpdir(), 'fxlast-'));

test('last: nothing saved, a damaged file or an incomplete one all start cold', () => {
  const d = dir(), f = join(d, 'warm.json');
  assert.equal(createLast(f).read(), null);
  writeFileSync(f, '{not json');
  assert.equal(createLast(f).read(), null);
  writeFileSync(f, JSON.stringify({ src: 'deriv' }));
  assert.equal(createLast(f).read(), null);
  writeFileSync(f, JSON.stringify({ src: 5, sym: 'EURUSD' }));
  assert.equal(createLast(f).read(), null);
});

test('last: what was shown is written once, after a short delay, and read back (path or file URL)', async () => {
  const d = dir(), f = join(d, 'warm.json');
  const a = createLast(f, { delay: 20 });
  a.set('exness', 'XAUUSD', 'M15');
  a.set('exness', 'XAUUSD', 'M15'); // unchanged: no extra work
  assert.equal(existsSync(f), false, 'not written before the delay');
  await sleep(80); await a.flush();
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { src: 'exness', sym: 'XAUUSD', tf: 'M15' });
  assert.deepEqual(createLast(pathToFileURL(f)).read(), { src: 'exness', sym: 'XAUUSD', tf: 'M15' });
  assert.deepEqual(readdirSync(d), ['warm.json'], 'no temporary file left behind');
});

test('last: quick changes (tapping through timeframes) end in one write holding the final choice', async () => {
  const d = dir(), f = join(d, 'warm.json');
  const a = createLast(f, { delay: 30 });
  for (const tf of ['M1', 'M5', 'H1']) a.set('ctrader', 'EURUSD', tf);
  await sleep(100); await a.flush();
  assert.equal(JSON.parse(readFileSync(f, 'utf8')).tf, 'H1');
});

test('last: a change that is identical to what is already on disk writes nothing', async () => {
  const d = dir(), f = join(d, 'warm.json');
  writeFileSync(f, JSON.stringify({ src: 'deriv', sym: 'EURUSD', tf: 'M5' }));
  const a = createLast(f, { delay: 10 });
  assert.deepEqual(a.read(), { src: 'deriv', sym: 'EURUSD', tf: 'M5' });
  a.set('deriv', 'EURUSD', 'M5');
  await sleep(40); await a.flush();
  assert.deepEqual(readdirSync(d), ['warm.json']);
});

test('last: flushSync saves the pending choice at shutdown', () => {
  const d = dir(), f = join(d, 'warm.json');
  const a = createLast(f, { delay: 60000 });
  a.set('oanda', 'GBPUSD', null);
  a.flushSync();
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { src: 'oanda', sym: 'GBPUSD', tf: null });
});
