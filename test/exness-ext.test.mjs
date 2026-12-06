import test from 'node:test';
import assert from 'node:assert/strict';
import { makeExtended, loadOffsets, exnessPlus, extId, BORROW_FROM, LEGACY_IDS } from '../providers/exness-ext.js';

const H = 3600, D = 86400, T0 = Date.UTC(2019, 2, 25) / 1000; // 00:00 UTC Monday: Exness history starts here
const OFF = 0.065, cfg = { XAUUSD: { offset: OFF, sym: 'XAUUSD' } };

// Fake broker: bars(sym, tf, toMs, count) returns the newest `count` bars at or before toMs, ascending
const fake = (byTf, { err, log } = {}) => ({
  calls: 0,
  async bars(sym, tf, toMs, count) {
    this.calls++;
    if (err) throw err;
    log?.push([tf, toMs, count]);
    return (byTf[tf] || []).filter((b) => b.time * 1000 <= toMs).slice(-count);
  },
});
const mkBars = (t0, n, step, f = (i) => 2000 + i) => Array.from({ length: n }, (_, i) => {
  const p = f(i);
  return { time: t0 + i * step, open: p, high: p + 2, low: p - 1, close: p + 1, volume: 7 };
});
const asc = (bars) => bars.every((b, i) => !i || b.time > bars[i - 1].time);

test('H1: older bars are borrowed from cTrader, shifted by the offset, tagged x=1, and stop before Exness starts', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H) });
  const ct = fake({ H1: mkBars(T0 - 2000 * H, 2400, H, (i) => 1000 + i) });
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  const out = await p.bars('XAUUSD', 'H1', (T0 + 400 * H) * 1000, 1000);
  assert.equal(out.length, 1000);
  assert.ok(asc(out));
  const own = out.slice(-300), borrowed = out.slice(0, 700);
  assert.deepEqual(own, ex.bars ? await ex.bars('XAUUSD', 'H1', (T0 + 400 * H) * 1000, 300) : []); // Exness bars untouched, no x
  assert.ok(borrowed.every((b) => b.x === 1 && b.volume === 7 && b.time < T0)); // keeps cTrader's own volume
  assert.equal(borrowed.at(-1).time, T0 - H);
  const src = ct.calls && (await ct.bars('XAUUSD', 'H1', (T0 - H) * 1000, 1))[0];
  assert.ok(Math.abs(borrowed.at(-1).close - (src.close - OFF)) < 1e-9);
});

test('volume: Exness bars keep Exness\'s own volume; borrowed bars keep the source\'s own volume, summed when H4 is rebuilt', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H).map((b) => ({ ...b, volume: 99 })), H4: mkBars(T0, 10, 4 * H).map((b) => ({ ...b, volume: 99 })) });
  const ct = fake({ H1: mkBars(T0 - 2000 * H, 2400, H, (i) => 1000 + i) }); // mkBars volume = 7
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  const h1 = await p.bars('XAUUSD', 'H1', (T0 + 400 * H) * 1000, 1000);
  assert.ok(h1.filter((b) => !b.x).every((b) => b.volume === 99), 'real Exness H1 bars keep Exness volume');
  assert.ok(h1.filter((b) => b.x).every((b) => b.volume === 7), 'borrowed H1 bars keep cTrader\'s own volume, not 0');
  const h4 = await p.bars('XAUUSD', 'H4', (T0 + 100 * H) * 1000, 1000);
  assert.ok(h4.filter((b) => !b.x).every((b) => b.volume === 99), 'real Exness H4 bars keep Exness volume');
  assert.ok(h4.filter((b) => b.x).every((b) => b.volume === 28), 'rebuilt H4 buckets sum 4 cTrader H1 bars of volume 7 each');
});

test('no borrowing when Exness already has enough bars, for unlisted symbols, or for tiny live syncs', async () => {
  const ex = fake({ M5: mkBars(T0, 500, 300) }), ct = fake({ M5: mkBars(T0 - 5000 * 300, 5000, 300) });
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  assert.equal((await p.bars('XAUUSD', 'M5', (T0 + 500 * 300) * 1000, 400)).length, 400);
  assert.equal((await p.bars('EURUSD', 'M5', (T0 + 500 * 300) * 1000, 1000)).length, 500);
  assert.equal((await p.bars('XAUUSD', 'M5', (T0 + 500 * 300) * 1000, 10)).length, 10);
  assert.equal(ct.calls, 0);
});

test('H4 is rebuilt from cTrader H1 on the Exness grid, complete buckets only', async () => {
  const ex = fake({ H4: mkBars(T0, 10, 4 * H) });
  const ct = fake({ H1: mkBars(T0 - 400 * H, 400, H, (i) => 1000 + i) });
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  const out = await p.bars('XAUUSD', 'H4', (T0 + 100 * H) * 1000, 1000), older = out.filter((b) => b.x);
  assert.ok(older.length > 90 && asc(out));
  assert.ok(older.every((b) => (b.time - T0) % (4 * H) === 0 && b.time < T0 && b.x === 1));
  const b = older.at(-1), src = (await ct.bars('XAUUSD', 'H1', (T0 - H) * 1000, 4));
  assert.equal(b.time, T0 - 4 * H);
  assert.ok(Math.abs(b.open - (src[0].open - OFF)) < 1e-9 && Math.abs(b.close - (src[3].close - OFF)) < 1e-9);
  assert.ok(Math.abs(b.high - (Math.max(...src.map((s) => s.high)) - OFF)) < 1e-9);
});

test('D1: rebuilt from H1 where cTrader has it (x=1), from its own 17:00-NY daily bars before that (x=2), one bar per UTC day', async () => {
  const exD1 = mkBars(T0, 5, D);
  const rawD1 = mkBars(T0 - 60 * D - 2 * H, 60, D, (i) => 1500 + i); // cTrader day opens 22:00 UTC the evening before
  const ct = fake({ H1: mkBars(T0 - 10 * D, 240, H, (i) => 1900 + i), D1: rawD1 });
  const p = makeExtended({ ex: fake({ D1: exD1 }), getSrc: () => ct, offsets: cfg });
  const out = await p.bars('XAUUSD', 'D1', (T0 + 6 * D) * 1000, 1000), older = out.filter((b) => b.x);
  assert.ok(asc(out) && older.every((b) => b.time % D === 0 && b.time < T0));
  const xs = older.map((b) => b.x), firstOne = xs.indexOf(1);
  assert.ok(firstOne > 0 && xs.slice(0, firstOne).every((x) => x === 2) && xs.slice(firstOne).every((x) => x === 1));
  for (let i = 1; i < older.length; i++) assert.equal(older[i].time - older[i - 1].time, D, 'no missing or doubled day at the join');
  assert.equal(older.at(-1).time, T0 - D);
});

test('W1: built on the Exness weekly grid, before cTrader hourly data from its daily bars', async () => {
  const mon = T0 - 4 * 7 * D; // any Monday; Exness weeks open Sunday 00:00 UTC
  const sun = T0 - D;          // Sunday 00:00 before T0: a real Exness W1 bar time would be this + k*7d
  const exW1 = mkBars(sun + 7 * D, 3, 7 * D);
  const rawD1 = Array.from({ length: 200 }, (_, i) => ({ time: mon - 80 * D - 2 * H + i * D, open: 1500, high: 1510 + i, low: 1490, close: 1505, volume: 1 }));
  const ct = fake({ H1: [], D1: rawD1 });
  const p = makeExtended({ ex: fake({ W1: [{ time: sun + 7 * D, open: 1, high: 2, low: 0, close: 1, volume: 0 }, ...exW1.slice(1)] }), getSrc: () => ct, offsets: cfg });
  const out = await p.bars('XAUUSD', 'W1', (sun + 40 * D) * 1000, 1000), older = out.filter((b) => b.x);
  assert.ok(older.length > 10 && asc(out));
  assert.ok(older.every((b) => b.x === 2 && (b.time - (sun + 7 * D)) % (7 * D) === 0 && b.time < sun + 7 * D));
});

test('cTrader not ready (503) is rethrown so the page retries; an unknown symbol (400) falls back to Exness only', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H) });
  const down = makeExtended({ ex, getSrc: () => fake({}, { err: Object.assign(new Error('Connecting'), { status: 503 }) }), offsets: cfg });
  await assert.rejects(() => down.bars('XAUUSD', 'H1', (T0 + 400 * H) * 1000, 1000), /Connecting/);
  const logs = [], bad = makeExtended({ ex, getSrc: () => fake({}, { err: Object.assign(new Error('Unknown symbol'), { status: 400 }) }), offsets: cfg, log: (...a) => logs.push(a.join(' ')) });
  assert.equal((await bad.bars('XAUUSD', 'H1', (T0 + 400 * H) * 1000, 1000)).length, 300);
  assert.equal(logs.length, 1);
});

test('loadOffsets: per-source entries, the old cTrader forms, names normalised, junk ignored', () => {
  const dir = new URL('./tmp-offsets.json', import.meta.url);
  return import('node:fs').then(({ writeFileSync, rmSync }) => {
    writeFileSync(dir, JSON.stringify({
      'xau/usd': 0.065, USTEC: { offset: 1.5, ct: 'US100' }, BAD: 'x', NAN: { offset: null },
      DE40: { oanda: { offset: 3, sym: 'DE30_EUR' }, Capital: 2, ctrader: { offset: 0 }, nope: 9, deriv: { offset: 'x' } },
    }));
    try {
      const o = loadOffsets(dir);
      assert.deepEqual(o.ctrader, { XAUUSD: { offset: 0.065, sym: 'XAUUSD' }, USTEC: { offset: 1.5, sym: 'US100' }, DE40: { offset: 0, sym: 'DE40' } });
      assert.deepEqual(o.oanda, { DE40: { offset: 3, sym: 'DE30EUR' } });
      assert.deepEqual(o.capital, { DE40: { offset: 2, sym: 'DE40' } });
      assert.deepEqual(o.deriv, {});
    } finally { rmSync(dir); }
    assert.deepEqual(loadOffsets(new URL('./does-not-exist.json', import.meta.url)), Object.fromEntries(BORROW_FROM.map((id) => [id, {}])));
  });
});

test('the source name decides everything: a different instrument name on the source, and no cTrader wording', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H) }), seen = [];
  const src = { ...fake({ H1: mkBars(T0 - 2000 * H, 2400, H, (i) => 1000 + i) }), async bars(sym, tf, toMs, count) { seen.push(sym); return fake({ H1: mkBars(T0 - 2000 * H, 2400, H, (i) => 1000 + i) }).bars(sym, tf, toMs, count); } };
  const p = makeExtended({ ex, getSrc: () => src, offsets: { USTEC: { offset: 5, sym: 'NAS100USD' } }, srcLabel: 'OANDA' });
  const out = await p.bars('USTEC', 'H1', (T0 + 400 * H) * 1000, 600);
  assert.ok(out.some((b) => b.x === 1) && seen.length && seen.every((s) => s === 'NAS100USD'));
  const down = makeExtended({ ex, getSrc: () => null, offsets: { USTEC: { offset: 5, sym: 'NAS100USD' } }, srcLabel: 'OANDA' });
  await assert.rejects(() => down.compare('USTEC', 'H1', T0 * 1000, 50), /OANDA is not available/);
});

test('a source without a timeframe (Deriv has no W1 and no D1 fallback needed) falls back to Exness only, without throwing', async () => {
  const ex = fake({ M5: mkBars(T0, 300, 300) }), logs = [];
  const src = { ...fake({ M5: mkBars(T0 - 5000 * 300, 5000, 300) }), tfs: ['H1'] }; // no M5
  const p = makeExtended({ ex, getSrc: () => src, offsets: cfg, srcLabel: 'Deriv', log: (...a) => logs.push(a.join(' ')) });
  assert.equal((await p.bars('XAUUSD', 'M5', (T0 + 300 * 300) * 1000, 600)).length, 300);
  assert.match(logs[0], /Deriv has no M5/);
  const noH1 = { ...fake({}), tfs: ['M5'] };
  const q = makeExtended({ ex: fake({ H4: mkBars(T0, 10, 4 * H) }), getSrc: () => noH1, offsets: cfg, srcLabel: 'Deriv', log: (...a) => logs.push(a.join(' ')) });
  assert.equal((await q.bars('XAUUSD', 'H4', (T0 + 100 * H) * 1000, 100)).length, 10);
  assert.match(logs[1], /no H1 bars/);
});

test('exnessPlus: one provider per source with its own id, label and offsets; hidden until a symbol is listed', async () => {
  const { writeFileSync, rmSync } = await import('node:fs');
  const url = new URL('./tmp-offsets2.json', import.meta.url);
  writeFileSync(url, JSON.stringify({ XAUUSD: { ctrader: 0.065 }, USTEC: { oanda: { offset: 1, sym: 'NAS100USD' } } }));
  try {
    const peek = (id) => ({ label: { ctrader: 'cTrader', oanda: 'OANDA', capital: 'Capital.com' }[id], configured: id !== 'capital' });
    const mk = (id) => exnessPlus(id, url)({ env: {}, emit() {}, status() {}, log() {}, base: peek, peek });
    const [c, o, k] = ['ctrader', 'oanda', 'capital'].map(mk);
    assert.deepEqual([c.id, o.id, k.id], ['exness_ctrader', 'exness_oanda', 'exness_capital']);
    assert.deepEqual([c.label, o.label, k.label], ['Exness + cTrader', 'Exness + OANDA', 'Exness + Capital.com']);
    assert.deepEqual([c.borrow, o.borrow], ['cTrader', 'OANDA']);
    assert.deepEqual([c.hidden, o.hidden, k.hidden], [false, false, true]);
    assert.equal(c.configured, false, 'Exness itself is not set up in this test env');
    assert.equal(extId('deriv'), 'exness_deriv');
    assert.equal(LEGACY_IDS.exness_ext, 'exness_ctrader');
  } finally { rmSync(url); }
});

test('once Exness\'s start is known, scrolling further back never calls Exness again', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H), M1: mkBars(T0, 3000, 60) });
  const ct = fake({ H1: mkBars(T0 - 5000 * H, 5000, H, (i) => 1000 + i), M1: mkBars(T0 - 5000 * 60, 5000, 60, (i) => 1000 + i) });
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  const first = await p.bars('XAUUSD', 'H1', (T0 + 100 * H) * 1000, 400); // straddles the start: learns it
  assert.ok(first.some((b) => b.x) && first.some((b) => !b.x));
  const calls = ex.calls, older = first.find((b) => !b.x).time - 1;
  const back = await p.bars('XAUUSD', 'H1', first[0].time * 1000, 400);   // entirely before Exness
  assert.equal(ex.calls, calls, 'Exness was not asked again');
  assert.equal(back.length, 400);
  assert.ok(back.every((b) => b.x === 1 && b.time < first[0].time) && asc(back));
  // a different timeframe has not been learned yet, so it still asks Exness once
  await p.bars('XAUUSD', 'M1', (T0 + 100 * 60) * 1000, 400);
  assert.equal(ex.calls, calls + 1);
  assert.ok(older < T0);
});

test('a request before the known start still works when Exness is rate limited', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H) });
  const ct = fake({ H1: mkBars(T0 - 5000 * H, 5000, H, (i) => 1000 + i) });
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  await p.bars('XAUUSD', 'H1', (T0 + 100 * H) * 1000, 400);
  ex.bars = async () => { throw Object.assign(new Error('rate limited'), { status: 503 }); };
  const out = await p.bars('XAUUSD', 'H1', (T0 - 400 * H) * 1000, 400);
  assert.equal(out.length, 400);
  assert.ok(out.every((b) => b.x === 1));
});

test('compare: derived bars cover the same window as Exness and equal them when cTrader = Exness + offset', async () => {
  const ex = fake({ H1: mkBars(T0, 300, H), H4: mkBars(T0, 80, 4 * H) });
  const ct = fake({ H1: mkBars(T0 - 100 * H, 600, H, (i) => 2000 + (i - 100) + OFF) });
  const p = makeExtended({ ex, getSrc: () => ct, offsets: cfg });
  const r = await p.compare('XAUUSD', 'H1', (T0 + 300 * H) * 1000, 200);
  assert.equal(r.exness.length, 200);
  assert.deepEqual(r.derived.map((b) => b.time), r.exness.map((b) => b.time));
  for (let i = 0; i < 200; i++) assert.ok(Math.abs(r.derived[i].close - r.exness[i].close) < 1e-9 && Math.abs(r.derived[i].low - r.exness[i].low) < 1e-9);
  assert.ok(r.derived.every((b) => b.x === 1));
  const h4 = await p.compare('XAUUSD', 'H4', (T0 + 300 * H) * 1000, 40);
  assert.ok(h4.derived.length > 0 && h4.derived.every((b) => (b.time - T0) % (4 * H) === 0));
  await assert.rejects(() => p.compare('EURUSD', 'H1', T0 * 1000, 50), { status: 400 });
});
