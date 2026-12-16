import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/candles.js';
import { derive, PLAN } from '../providers/derive.js';

const T = (iso) => Date.parse(iso) / 1000;
const bar = (time, o, h, l, c, volume = 1, x) => ({ time, open: o, high: h, low: l, close: c, volume, ...(x ? { x } : {}) });
const H = 3600, D = 86400;

/* A broker with the given series (ascending bars per timeframe). max caps the bars one call returns (a real broker has a
   limit); calls records what was asked. */
function fake(series, { max = 1000, tfs = Object.keys(series) } = {}) {
  const calls = [];
  return {
    id: 'fake', tfs, calls,
    async bars(sym, tf, to, count) {
      calls.push([tf, count]);
      if (!series[tf]) throw Object.assign(new Error('Unknown symbol or timeframe'), { status: 400 });
      return series[tf].filter((b) => b.time * 1000 <= to).slice(-Math.min(count, max));
    },
  };
}
/* n hourly bars from t0, close = index so a sum or last is easy to read */
const run = (t0, n, step, f = (i) => i) => Array.from({ length: n }, (_, i) => bar(t0 + i * step, f(i), f(i) + 1, f(i) - 1, f(i) + 0.5, 10));
const T0 = T('2026-12-01T00:00:00Z');

test('a source that serves a timeframe is read from the broker; one that does not gets it built', async () => {
  const p = derive(fake({ M1: run(T0, 600, 60), M2: [bar(T0, 99, 99, 99, 99)], H1: run(T0, 100, H), H4: run(T0, 30, 4 * H), D1: run(T0 - 90 * D, 100, D) }));
  assert.deepEqual(p.tfs, ['M1', 'M2', 'M3', 'H1', 'H2', 'H4', 'D1', 'MN1']);
  assert.deepEqual(p.built.sort(), ['H2', 'M3', 'MN1']);
  const two = await p.bars('X', 'M2', Date.now(), 5);
  assert.deepEqual(two, [bar(T0, 99, 99, 99, 99)]); // the broker's own M2, untouched
});

test('a timeframe whose base the source lacks is not offered', () => {
  assert.deepEqual(derive(fake({ M1: [], H1: [], H4: [] })).tfs, ['M1', 'M2', 'M3', 'H1', 'H2', 'H4']); // no D1: no monthly
  assert.deepEqual(derive(fake({ M1: [], D1: [] })).tfs, ['M1', 'M2', 'M3', 'D1', 'MN1']);                // no H1 / H4: no 2h
  assert.equal(derive(fake({ M1: [], M2: [], M3: [], H1: [], H2: [], H4: [], D1: [], MN1: [] })).built, undefined); // everything is native: nothing is built, the provider is untouched
});

test('3m bars are built from 1m bars: the newest count, ascending, on the 3-minute grid', async () => {
  const p = derive(fake({ M1: run(T0, 600, 60) }));
  const out = await p.bars('X', 'M3', (T0 + 599 * 60) * 1000, 10);
  assert.equal(out.length, 10);
  assert.equal(out.at(-1).time, T0 + 597 * 60);                   // 597 = 199 x 3: the grid starts on whole 3-minute marks
  assert.deepEqual(out.at(-1), bar(T0 + 597 * 60, 597, 600, 596, 599.5, 30));
  assert.ok(out.every((b, i) => i === 0 || b.time === out[i - 1].time + 180));
});

test('the newest bar is the forming one: it holds only the base bars there are so far', async () => {
  const p = derive(fake({ M1: run(T0, 100, 60) }));
  const out = await p.bars('X', 'M3', (T0 + 99 * 60) * 1000, 3); // 99 = 33 x 3: its bucket has a single minute so far
  assert.deepEqual(out.at(-1), bar(T0 + 99 * 60, 99, 100, 98, 99.5, 10));
});

test('a request larger than one call is paged back through the broker\'s limit', async () => {
  const p = derive(fake({ M1: run(T0, 3000, 60) }, { max: 400 }));
  const out = await p.bars('X', 'M3', (T0 + 2999 * 60) * 1000, 500);
  assert.equal(out.length, 500);
  assert.ok(p.native.length === 1 && out.every((b, i) => i === 0 || b.time === out[i - 1].time + 180)); // no hole where one call ended and the next began
});

test('older bars (the page\'s older-bars request) continue exactly where the newer ones start, with no bar twice or missing', async () => {
  const p = derive(fake({ M1: run(T0, 3000, 60) }, { max: 500 })), to = (T0 + 2999 * 60) * 1000;
  const a = await p.bars('X', 'M3', to, 100);
  const b = await p.bars('X', 'M3', a[0].time * 1000 - 1, 100);
  const all = await p.bars('X', 'M3', to, 200);
  assert.deepEqual([...b, ...a], all);
});

test('history that runs out: the oldest bucket is kept when it is the start of the history, dropped when it is only cut off', async () => {
  const short = derive(fake({ M1: run(T0 + 60, 9, 60) }));            // starts at minute 1: the 0-2 bucket is a stub of 2 minutes
  const all = await short.bars('X', 'M3', (T0 + 10 * 60) * 1000, 50);  // asks for more than exists: history ran out, nothing is cut off
  assert.equal(all[0].time, T0);
  const long = derive(fake({ M1: run(T0 + 60, 3000, 60) }));
  const part = await long.bars('X', 'M3', (T0 + 3000 * 60) * 1000, 20); // plenty of history: the first bucket of the window may be partial
  assert.equal(part.length, 20);
  assert.ok(part.every((b) => b.volume === 30 || b === part.at(-1)));
});

test('2h bars are the halves of the broker\'s 4h bars (OANDA, 17:00 New York, before and after the clocks change)', async () => {
  const winter = T('2026-03-02T22:00:00Z'), summer = T('2026-03-10T21:00:00Z'); // US daylight saving time began on 8 March 2026
  const h4 = [...run(winter, 30, 4 * H).filter((b) => b.time < T('2026-03-08T00:00:00Z')), ...run(summer, 10, 4 * H)];
  const h1 = []; for (const b of h4) for (let k = 0; k < 4; k++) h1.push(bar(b.time + k * H, 1, 2, 0, 1, 10));
  const p = derive(fake({ M1: [], H1: h1, H4: h4 }));
  const out = await p.bars('X', 'H2', (h4.at(-1).time + 3 * H) * 1000, 400);
  const mod = (b) => ((b.time % 7200) + 7200) % 7200;
  const winterBars = out.filter((b) => b.time < T('2026-03-08T00:00:00Z')), summerBars = out.filter((b) => b.time >= summer);
  assert.ok(winterBars.length && summerBars.length);
  assert.ok(winterBars.every((b) => mod(b) === 0) && summerBars.every((b) => mod(b) === 3600)); // even UTC hours in winter, odd hours in summer
  assert.ok(out.every((b) => b.volume === 20));
});

test('2h: every 4h bar of the broker splits into exactly two, and the first of them opens where the 4h bar does', async () => {
  const h4 = run(T0, 12, 4 * H), h1 = []; for (const b of h4) for (let k = 0; k < 4; k++) h1.push(bar(b.time + k * H, b.open + k, 9, 0, b.open + k, 10));
  const p = derive(fake({ H1: h1, H4: h4 }));
  const out = await p.bars('X', 'H2', (T0 + 47 * H) * 1000, 20);
  assert.equal(out.length, 20);
  for (const b of out) assert.ok(h4.some((q) => q.time === b.time || q.time + 2 * H === b.time));
});

test('2h needs a 4h bar to align to', async () => {
  const p = derive(fake({ H1: run(T0, 50, H), H4: [] }));
  await assert.rejects(p.bars('X', 'H2', (T0 + 49 * H) * 1000, 5), /No H4 bar/);
});

test('monthly bars are built from daily bars, one per calendar month, first trading day to last', async () => {
  const d1 = run(T('2026-09-01T00:00:00Z'), 120, D).filter((b) => ![0, 6].includes(new Date(b.time * 1000).getUTCDay())); // weekdays
  const p = derive(fake({ D1: d1, M1: [] }));
  const out = await p.bars('X', 'MN1', T('2026-12-31T00:00:00Z') * 1000, 12);
  const iso = out.map((b) => new Date(b.time * 1000).toISOString().slice(0, 10));
  assert.deepEqual(iso.slice(-3), ['2026-10-01', '2026-11-02', '2026-12-01']); // 1 November 2026 is a Sunday: the first trading day is the 2nd
  const nov = out.find((b) => new Date(b.time * 1000).toISOString().startsWith('2026-11'));
  const novDays = d1.filter((b) => new Date(b.time * 1000).toISOString().startsWith('2026-11'));
  assert.equal(nov.open, novDays[0].open); assert.equal(nov.close, novDays.at(-1).close);
  assert.equal(nov.volume, novDays.length * 10);
  assert.equal(nov.high, Math.max(...novDays.map((b) => b.high))); assert.equal(nov.low, Math.min(...novDays.map((b) => b.low)));
});

test('monthly: at most 240 months a request, and a request for 1000 is answered with those, not an error', async () => {
  const d1 = run(T('1990-01-01T00:00:00Z'), 13000, D), p = derive(fake({ D1: d1, M1: [] }, { max: 1000 }));
  const out = await p.bars('X', 'MN1', T('2026-12-31T00:00:00Z') * 1000, 1000);
  assert.equal(out.length, 240);
  assert.ok(out.every((b, i) => i === 0 || b.time > out[i - 1].time));
});

test('a live sync (3 bars) asks the broker for little and agrees with the big request', async () => {
  const f = fake({ M1: run(T0, 3000, 60) }), p = derive(f), to = (T0 + 2999 * 60) * 1000;
  const small = await p.bars('X', 'M3', to, 3);
  assert.ok(f.calls.every(([, n]) => n <= 16), JSON.stringify(f.calls));
  const big = await p.bars('X', 'M3', to, 300);
  assert.deepEqual(small, big.slice(-3));
});

test('borrowed history keeps its mark and its own volume: a built bar is borrowed only when all of it is', async () => {
  const m1 = run(T0, 20, 60).map((b, i) => (i < 5 ? { ...b, x: 1, volume: 100 } : b));
  const out = await derive(fake({ M1: m1 })).bars('X', 'M2', (T0 + 19 * 60) * 1000, 50);
  const at = (i) => out.find((b) => b.time === T0 + i * 120);
  assert.equal(at(0).x, 1); assert.equal(at(0).volume, 200);   // minutes 0-1 borrowed
  assert.equal(at(2).x, undefined); assert.equal(at(2).volume, 10); // minutes 4-5: minute 4 is borrowed, 5 is the source's: the source's bar wins, with its own volume
  assert.equal(at(3).x, undefined); assert.equal(at(3).volume, 20);
});

test('a broker error passes through (the page retries a 503 by itself)', async () => {
  const p = derive({ id: 'f', tfs: ['M1', 'H1', 'H4', 'D1'], bars: async () => { throw Object.assign(new Error('Connecting…'), { status: 503 }); } });
  await assert.rejects(p.bars('X', 'M3', Date.now(), 5), (e) => e.status === 503);
});

test('the plan only names timeframes the page knows', () => {
  for (const tf of Object.keys(PLAN)) assert.ok(globalThis.Candles.SPAN[tf], tf);
});
