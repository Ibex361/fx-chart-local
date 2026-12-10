import test from 'node:test';
import assert from 'node:assert/strict';
import { createBarCache, encode, decode, CH } from '../barcache.js';

const T = (iso) => Date.parse(iso) / 1000;
const NOW = T('2026-12-09T12:34:30Z');
const START = T('2026-10-05T00:00:00Z'); // a Monday

/* A pretend broker: M1 bars every minute except the weekend (Fri 22:00 UTC to Sun 22:00 UTC), prices from the time.
   Like a real one it answers "the newest `count` bars up to `to`" and keeps a log of its calls. */
function broker(tf = 'M1', { start = START, batch } = {}) {
  const span = { M1: 60, H1: 3600 }[tf], series = [];
  for (let t = start; t <= NOW; t += span) {
    const d = new Date(t * 1000), dow = d.getUTCDay(), h = d.getUTCHours();
    if (dow === 6 || (dow === 5 && h >= 22) || (dow === 0 && h < 22)) continue;
    const p = 1 + (t % 9973) / 1e5;
    series.push({ time: t, open: p, high: p + 0.0002, low: p - 0.0002, close: p + 0.0001, volume: t % 17 });
  }
  const calls = [];
  const prov = {
    tfs: [tf], batch,
    async bars(sym, tfx, to, count) {
      calls.push({ sym, tf: tfx, to, count });
      let lo = 0, hi = series.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (series[m].time * 1000 <= to) lo = m + 1; else hi = m; }
      return series.slice(Math.max(0, lo - count), lo).map((b) => ({ ...b }));
    },
  };
  return { prov, calls, series };
}
const memStore = () => { const m = new Map(); return { m, async get(k) { return m.get(k) ?? null; }, async put(k, v) { m.set(k, v); } }; };
function setup(opts) {
  const b = broker(opts?.tf, opts);
  const raw = b.prov.bars.bind(b.prov);
  const store = opts?.store || memStore();
  const cache = createBarCache({ store, now: () => NOW * 1000 });
  cache.wrap('test', b.prov);
  return { ...b, raw, store, cache };
}
const same = async (s, tf, to, count) => assert.deepEqual(await s.prov.bars('EURUSD', tf, to, count), await s.raw('EURUSD', tf, to, count), `to=${to} count=${count}`);

test('chunk encoding round-trips and rejects junk', () => {
  const bars = [{ time: 60, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }];
  assert.deepEqual(decode(encode(bars)), bars);
  assert.throws(() => decode(Buffer.from('nope')));
});

test('live syncs (under 50 bars) go straight to the broker and touch no cache', async () => {
  const s = setup();
  await s.prov.bars('EURUSD', 'M1', NOW * 1000, 3);
  assert.equal(s.calls.length, 1);
  assert.equal(s.store.m.size, 0);
  assert.equal(s.cache.stats().bypass, 1);
});

test('answers equal the broker\'s, cold and warm, across chunk edges and the weekend', async () => {
  const s = setup();
  const tos = [NOW * 1000, T('2026-12-09T08:00:00Z') * 1000, T('2026-12-07T01:00:00Z') * 1000 - 1, T('2026-12-05T12:00:00Z') * 1000, T('2026-11-20T10:30:00Z') * 1000 - 1];
  for (const pass of [1, 2]) for (const to of tos) for (const count of [50, 333, 1000, 2600]) await same(s, 'M1', to, count);
  assert.ok(s.cache.stats().hit > 0);
});

test('a warm cache answers older history without calling the broker', async () => {
  const s = setup();
  const to = T('2026-11-30T12:00:00Z') * 1000;
  await s.prov.bars('EURUSD', 'M1', to, 1000);
  await s.cache.flush();
  const before = s.calls.length;
  const again = await s.prov.bars('EURUSD', 'M1', to, 1000);
  assert.equal(s.calls.length, before, 'no broker call the second time');
  assert.deepEqual(again, await s.raw('EURUSD', 'M1', to, 1000));
});

test('the newest bars always come from the broker and are never stored', async () => {
  const s = setup();
  await s.prov.bars('EURUSD', 'M1', NOW * 1000, 1000);
  await s.cache.flush();
  const W = 60 * CH, lastFinal = Math.floor((NOW - 120 - 30) / W) - 1;
  assert.ok(s.store.m.size > 0);
  for (const k of s.store.m.keys()) assert.ok(+k.match(/(\d+)\.gz$/)[1] <= lastFinal, `${k} is newer than the last final chunk`);
  assert.equal(s.calls[0].to, NOW * 1000); // the first call is the tail, ending now
});

test('weekend chunks (no bars) are stored as complete and read back', async () => {
  const s = setup();
  const to = T('2026-12-07T03:00:00Z') * 1000; // Monday morning: the weekend lies behind it
  await same(s, 'M1', to, 1500);
  await s.cache.flush();
  assert.ok([...s.store.m.values()].some((v) => decode(v).length === 0), 'an empty chunk was stored');
  const before = s.calls.length;
  await same(s, 'M1', to, 1500);
  assert.equal(s.calls.length - before, 1, 'only the comparison call to the raw broker is made');
});

test('start of history: the chunk holding it is used but not stored, the answer matches the broker', async () => {
  const start = T('2026-11-10T09:17:00Z');
  const s = setup({ start });
  await same(s, 'M1', T('2026-11-20T00:00:00Z') * 1000, 9000); // reaches far before the start
  await s.cache.flush();
  const first = Math.floor(start / (60 * CH));
  for (const k of s.store.m.keys()) assert.ok(+k.match(/(\d+)\.gz$/)[1] > first, 'the first chunk is never stored');
  await same(s, 'M1', T('2026-11-05T00:00:00Z') * 1000, 500); // entirely before the history: empty
});

test('H1 works the same way', async () => {
  const s = setup({ tf: 'H1' });
  for (const to of [NOW * 1000, T('2026-11-15T10:00:00Z') * 1000]) for (const count of [60, 700, 1500]) await same(s, 'H1', to, count);
});

test('a provider that caps a call (batch) is never asked for more than that when refilling', async () => {
  const s = setup({ batch: 900 });
  await s.prov.bars('EURUSD', 'M1', T('2026-11-25T00:00:00Z') * 1000, 1800);
  const fills = s.calls.filter((c) => c.to % 60000 === 59999);
  assert.ok(fills.length >= 3 && fills.every((c) => c.count <= 900), 'each refill is one chunk, within the cap');
});

test('identical requests at the same moment share one broker refill', async () => {
  const s = setup();
  const to = T('2026-11-30T12:00:00Z') * 1000;
  await Promise.all([s.prov.bars('EURUSD', 'M1', to, 1000), s.prov.bars('EURUSD', 'M1', to, 1000)]);
  const calls = s.calls.length;
  s.store.m.clear();
  const b2 = setup();
  await b2.prov.bars('EURUSD', 'M1', to, 1000);
  assert.equal(calls, b2.calls.length, 'two at once cost the same as one');
});

test('a corrupt or foreign chunk is treated as missing and overwritten', async () => {
  const s = setup();
  const to = T('2026-11-30T12:00:00Z') * 1000;
  await s.prov.bars('EURUSD', 'M1', to, 1000);
  await s.cache.flush();
  const k = [...s.store.m.keys()][0];
  s.store.m.set(k, Buffer.from('garbage'));
  await same(s, 'M1', to, 1000);
  await s.cache.flush();
  assert.doesNotThrow(() => decode(s.store.m.get(k)));
  assert.ok(s.cache.stats().corrupt >= 1);
  const foreign = encode([{ time: 5, open: 1, high: 1, low: 1, close: 1, volume: 0 }]); // a bar outside the chunk's window
  s.store.m.set(k, foreign);
  await same(s, 'M1', to, 1000);
});

test('a failing store never breaks a request, and pauses itself after repeated errors', async () => {
  let t = NOW * 1000;
  const store = { async get() { throw new Error('R2 down'); }, async put() { throw new Error('R2 down'); } };
  const b = broker();
  const cache = createBarCache({ store, now: () => t });
  cache.wrap('test', b.prov);
  const raw = (to, n) => b.series.filter((x) => x.time * 1000 <= to).slice(-n);
  for (let i = 0; i < 3; i++) assert.deepEqual(await b.prov.bars('EURUSD', 'M1', T('2026-11-20T00:00:00Z') * 1000 + i, 800), raw(T('2026-11-20T00:00:00Z') * 1000 + i, 800));
  await cache.flush();
  assert.equal(cache.stats().paused, true);
  t += 61000; // the pause ends
  assert.equal(cache.stats().paused, false);
});

test('scopes keep accounts apart', async () => {
  const store = memStore(), a = setup({ store }), b2 = broker(), c2 = createBarCache({ store, now: () => NOW * 1000 });
  c2.wrap('other', b2.prov);
  await a.prov.bars('EURUSD', 'M1', T('2026-11-30T12:00:00Z') * 1000, 600);
  await c2.flush(); await a.cache.flush();
  const keys = [...store.m.keys()];
  assert.ok(keys.every((k) => k.includes('/test/')));
  await b2.prov.bars('EURUSD', 'M1', T('2026-11-30T12:00:00Z') * 1000, 600);
  assert.ok(b2.calls.length > 0, 'the other scope found nothing stored and went to its broker');
});

test('a provider that silently caps long calls: result stays contiguous and the broker is asked for what is left (just before the oldest bar)', async () => {
  const b = broker(), cap = 700, inner = b.prov.bars.bind(b.prov);
  b.prov.bars = (sym, tf, to, count) => inner(sym, tf, to, Math.min(count, cap)); // like Capital.com with CAPITAL_PAR=1
  const cache = createBarCache({ store: memStore(), now: () => NOW * 1000 });
  cache.wrap('test', b.prov);
  const to = T('2026-11-25T00:00:00Z') * 1000;
  const got = await b.prov.bars('EURUSD', 'M1', to, 1500);
  const upTo = b.series.filter((x) => x.time * 1000 <= to);
  assert.ok(got.length > cap, 'more than one capped call was combined');
  assert.deepEqual(got, upTo.slice(-got.length), 'contiguous, no duplicates, no gaps');
  assert.equal(b.calls.at(-1).to % 1000, 999, 'the fallback call ends just before the oldest bar already held');
});

test('"Exness + <source>" wraps its inner Exness with the same cache scope as plain Exness', async () => {
  const { exnessPlus } = await import('../providers/exness-ext.js');
  const asked = [];
  const cacheOf = (id, p) => { asked.push(id); p.bars = async () => [{ time: 60, open: 1, high: 1, low: 1, close: 1, volume: 0 }]; return p; };
  const prov = exnessPlus('ctrader')({ env: {}, emit() {}, status() {}, log() {}, base() {}, peek: () => ({ label: 'cTrader', configured: false }), cacheOf });
  assert.deepEqual(asked, ['exness']);
  assert.equal((await prov.bars('NOSUCHSYMBOL', 'M1', NOW * 1000, 100)).length, 1, 'its Exness half goes through the cache wrapper');
});
