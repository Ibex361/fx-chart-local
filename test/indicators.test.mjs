import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/candles.js';
import '../public/indicators.js';

const { Indicators: I } = globalThis;
const bar = (time, c, o = c, h = c, l = c, volume = 1) => ({ time, open: o, high: h, low: l, close: c, volume });
const closes = (a, t0 = 0, span = 60) => a.map((c, i) => bar(t0 + i * span, c));
const run = (id, bars, p = {}, ctx = {}) => { const d = I.get(id); return I.calc(d, I.sanitize(d, { p }).p, bars, null, 0, ctx); };
const near = (a, b, e = 0.005) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

/* Reference series published with the classic textbook worked examples (StockCharts ChartSchool). */
const EMA_SRC = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63, 23.82, 23.87, 23.65, 23.19, 23.1, 23.33, 22.68, 23.1, 22.4, 22.17];
const EMA10 = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8, 22.97, 23.13, 23.28, 23.34, 23.43, 23.51, 23.53, 23.47, 23.4, 23.39, 23.26, 23.23, 23.08, 22.92];
const RSI_SRC = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57, 43.42, 42.66, 43.13];
const RSI14 = [70.46, 66.25, 66.48, 69.35, 66.29, 57.92, 62.88, 63.21, 56.01, 62.34, 54.67, 50.39, 40.02, 41.49, 41.9, 45.5, 37.32, 33.09, 37.79]; // an independent Python implementation of Wilder's RSI
const RSI14_PUBLISHED = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87, 45.46, 37.3, 33.08, 37.77]; // the textbook sheet, which rounds its intermediate averages

test('SMA 10 matches the worked example and starts at bar 10', () => {
  const st = run('sma', closes(EMA_SRC), { len: 10 });
  assert.ok(Number.isNaN(st.o.ma[8]));
  near(st.o.ma[9], 22.221, 0.0005);
});

test('EMA 10 matches an independent calculation (SMA seed)', () => {
  const st = run('ema', closes(EMA_SRC), { len: 10 });
  assert.ok(Number.isNaN(st.o.ma[8]));
  EMA10.forEach((v, k) => near(st.o.ma[9 + k], v));
});

test('RSI 14 matches Wilder\'s worked example', () => {
  const st = run('rsi', closes(RSI_SRC), { len: 14 });
  assert.ok(Number.isNaN(st.o.rsi[13]));
  RSI14.forEach((v, k) => near(st.o.rsi[14 + k], v));
  RSI14_PUBLISHED.forEach((v, k) => near(st.o.rsi[14 + k], v, 0.1));
});

test('RSI is 100 with no losses, 0 with no gains, and stays inside 0..100', () => {
  assert.equal(run('rsi', closes(Array.from({ length: 30 }, (_, i) => 1 + i * 0.01)), { len: 14 }).o.rsi[29], 100);
  assert.equal(run('rsi', closes(Array.from({ length: 30 }, (_, i) => 3 - i * 0.01)), { len: 14 }).o.rsi[29], 0);
  const r = run('rsi', rnd(2000), { len: 14 }).o.rsi.filter((v) => !Number.isNaN(v));
  assert.ok(r.length === 2000 - 14 && r.every((v) => v >= 0 && v <= 100));
});

/* deterministic random walk with volume */
function rnd(n, seed = 7, t0 = 1700000000, span = 300) {
  let s = seed, p = 1.1; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  return Array.from({ length: n }, (_, i) => {
    const o = p, c = o + (r() - 0.5) * 0.004, h = Math.max(o, c) + r() * 0.001, l = Math.min(o, c) - r() * 0.001;
    p = c; return bar(t0 + i * span, c, o, h, l, 1 + Math.floor(r() * 500));
  });
}

test('SMA and EMA agree with a plain recomputation over 5000 bars', () => {
  const b = rnd(5000), n = 21;
  const sma = run('sma', b, { len: n }).o.ma, ema = run('ema', b, { len: n }).o.ma, k = 2 / (n + 1);
  let e = b.slice(0, n).reduce((a, x) => a + x.close, 0) / n;
  for (let i = 0; i < b.length; i++) {
    if (i >= n - 1) { assert.ok(Math.abs(sma[i] - b.slice(i - n + 1, i + 1).reduce((a, x) => a + x.close, 0) / n) < 1e-9); }
    if (i > n - 1) e = b[i].close * k + e * (1 - k);
    if (i >= n - 1) assert.ok(Math.abs(ema[i] - e) < 1e-12);
  }
});

test('every price source is computed as documented', () => {
  const x = { open: 1, high: 4, low: 0, close: 2 };
  const S = I.SRC;
  assert.deepEqual([S.close(x), S.open(x), S.high(x), S.low(x), S.hl2(x), S.ohlc4(x), S.hlcc4(x)], [2, 1, 4, 0, 2, 1.75, 2]);
  near(S.hlc3(x), 2, 1e-12);
});

/* VWAP ---------------------------------------------------------------------------------------------------------- */
const DAYS = 86400, T0 = 1700006400; // 2023-11-15 00:00 UTC (a Wednesday)

test('VWAP is the volume-weighted mean of the source and restarts each day', () => {
  const b = [bar(T0, 1, 1, 1, 1, 10), bar(T0 + 3600, 2, 2, 2, 2, 30), bar(T0 + DAYS, 5, 5, 5, 5, 7), bar(T0 + DAYS + 60, 6, 6, 6, 6, 7)];
  const st = run('vwap', b, { src: 'close' });
  assert.equal(st.o.vwap[0], 1);
  near(st.o.vwap[1], (1 * 10 + 2 * 30) / 40, 1e-12);
  assert.equal(st.o.vwap[2], 5);
  near(st.o.vwap[3], 5.5, 1e-12);
  assert.deepEqual(st.x.brk, [0, 0, 1, 0]);
});

test('VWAP bands are the weighted standard deviation', () => {
  const b = rnd(200, 3, T0, 60).slice(0, 150); // 150 minutes: one session
  const st = run('vwap', b, { src: 'close', mult: 2 });
  const W = b.reduce((a, x) => a + x.volume, 0), m = b.reduce((a, x) => a + x.volume * x.close, 0) / W;
  const sd = Math.sqrt(b.reduce((a, x) => a + x.volume * (x.close - m) ** 2, 0) / W);
  const L = b.length - 1;
  near(st.o.vwap[L], m, 1e-12); near(st.o.upper[L], m + 2 * sd, 1e-10); near(st.o.lower[L], m - 2 * sd, 1e-10);
});

test('VWAP: the session start hour, week and month anchors, zero volume, no volume source, long intervals', () => {
  const b = (t, c, v) => bar(t, c, c, c, c, v);
  // session starting 22:00 UTC: 21:59 is the old session, 22:00 the new one
  const h = run('vwap', [b(T0 + 21 * 3600, 1, 1), b(T0 + 22 * 3600 - 60, 3, 1), b(T0 + 22 * 3600, 9, 1)], { src: 'close', hour: 22 });
  assert.deepEqual(h.o.vwap.map((v) => +v.toFixed(6)), [1, 2, 9]);
  // weeks start on Sunday: Sat 2023-11-18 and Sun 2023-11-19 are different weeks, Sun and Mon are the same
  const sat = T0 + 3 * DAYS, sun = sat + DAYS, mon = sun + DAYS;
  assert.deepEqual(run('vwap', [b(sat, 1, 1), b(sun, 5, 1), b(mon, 7, 1)], { src: 'close', anchor: 'week' }).o.vwap, [1, 5, 6]);
  assert.deepEqual(run('vwap', [b(Date.UTC(2023, 10, 30) / 1000, 1, 1), b(Date.UTC(2023, 11, 1) / 1000, 4, 1)], { src: 'close', anchor: 'month' }).o.vwap, [1, 4]);
  // a bar without volume adds nothing; before any volume there is no value
  const z = run('vwap', [b(T0, 1, 0), b(T0 + 60, 2, 4), b(T0 + 120, 99, 0)], { src: 'close' }).o.vwap;
  assert.ok(Number.isNaN(z[0])); assert.equal(z[1], 2); assert.equal(z[2], 2);
  // unavailable cases say why and plot nothing
  const nv = run('vwap', [b(T0, 1, 1)], {}, { volume: false });
  assert.equal(nv.off, 'No volume on this source'); assert.ok(Number.isNaN(nv.o.vwap[0]));
  assert.equal(run('vwap', [b(T0, 1, 1)], {}, { span: DAYS }).off, 'Not available on this interval');
  assert.equal(run('vwap', [b(T0, 1, 1)], { anchor: 'week' }, { span: DAYS }).off, '');
});

/* The live path ----------------------------------------------------------------------------------------------- */
test('live updates (from = last bar) give exactly the numbers of a full pass, for every indicator', () => {
  const all = rnd(600, 11);
  const cfgs = [['ema', { len: 20 }], ['sma', { len: 20 }], ['emacloud', { fast: 9, slow: 21 }], ['rsi', { len: 14, ma: 'ema', maLen: 9 }], ['rsi', { len: 5, ma: 'sma', maLen: 3 }], ['vwap', { anchor: 'day', hour: 3 }]];
  for (const [id, raw] of cfgs) {
    const d = I.get(id), p = I.sanitize(d, { p: raw }).p, ctx = { volume: true, span: 300 };
    const bars = all.slice(0, 40).map((b) => ({ ...b }));
    let st = I.calc(d, p, bars, null, 0, ctx);
    for (let i = 40; i < all.length; i++) {
      bars.push({ ...all[i] });
      for (let k = 0; k < 3; k++) { // several ticks on the forming bar: close, high and volume move, then settle
        const b = bars[i]; b.close = all[i].close + (k - 2) * 0.0003; b.high = Math.max(b.high, b.close); b.volume += k;
        st = I.calc(d, p, bars, st, i, ctx);
      }
      bars[i] = { ...all[i] }; st = I.calc(d, p, bars, st, i, ctx);
    }
    const ref = I.calc(d, p, bars, null, 0, ctx);
    for (const k of d.outs) {
      assert.equal(st.o[k].length, ref.o[k].length);
      for (let i = 0; i < ref.o[k].length; i++) {
        const a = st.o[k][i], r = ref.o[k][i];
        assert.ok((Number.isNaN(a) && Number.isNaN(r)) || Math.abs(a - r) < 1e-12, `${id}.${k}[${i}] ${a} vs ${r}`);
      }
    }
  }
});

test('a state longer than the bars (older bars replaced) starts over', () => {
  const d = I.get('ema'), p = I.sanitize(d, { p: { len: 3 } }).p;
  const st = I.calc(d, p, closes([1, 2, 3, 4, 5]), null, 0);
  const again = I.calc(d, p, closes([1, 2, 3]), st, 2);
  assert.equal(again.o.ma.length, 3); assert.equal(again.o.ma[2], 2);
});

/* Registry and settings ---------------------------------------------------------------------------------------- */
test('the registry lists EMA, SMA, RSI, VWAP and the EMA cloud, each with inputs and plots', () => {
  assert.deepEqual(I.list().map((d) => d.id).sort(), ['ema', 'emacloud', 'rsi', 'sma', 'vwap']);
  for (const d of I.list()) assert.ok(d.name && d.group && d.desc && d.plots.length && d.outs.length && d.inputs.length);
  assert.equal(I.get('rsi').pane, 'own');
});

test('sanitize clamps numbers, rejects unknown options and colours, keeps valid ones', () => {
  const d = I.get('rsi');
  const r = I.sanitize(d, { p: { len: '9.6', src: 'nope', ma: 'ema', maLen: 99999, ob: 'x' }, s: { rsi: { color: 'red', width: 9, dash: 5 }, bg: { op: 3 }, tag: 1 } });
  assert.equal(r.p.len, 10); assert.equal(r.p.src, 'close'); assert.equal(r.p.ma, 'ema'); assert.equal(r.p.maLen, 500); assert.equal(r.p.ob, 70);
  assert.equal(r.s.rsi.color, '#7e57c2'); assert.equal(r.s.rsi.width, 4); assert.equal(r.s.rsi.dash, 0); assert.equal(r.s.bg.op, 1); assert.equal(r.s.tag, true);
  assert.equal(I.sanitize(d, { s: { rsi: { color: '#112233' } } }).s.rsi.color, '#112233');
  assert.deepEqual(I.sanitize(d, null), I.defaults(d));
});

test('new moving averages take the next palette colour; titles reflect the inputs', () => {
  const e = I.get('ema');
  assert.notEqual(I.defaults(e, 0).s.ma.color, I.defaults(e, 1).s.ma.color);
  assert.equal(I.titleOf(e, { len: 50, src: 'close' }), 'EMA 50');
  assert.equal(I.titleOf(e, { len: 50, src: 'hl2' }), 'EMA 50 hl2');
  assert.equal(I.titleOf(I.get('rsi'), { len: 14, src: 'close', ma: 'sma', maLen: 9 }), 'RSI 14 SMA 9');
  assert.deepEqual(I.plotsOf(I.get('rsi'), { ma: 'none' }).map((x) => x.k), ['rsi']);
  assert.deepEqual(I.fillsOf(I.get('vwap'), { bands: false }), []);
});

/* Another timeframe (Calculation > Timeframe) ------------------------------------------------------------------- */
const C = globalThis.Candles, TFS_ALL = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];
const same = (a, b, m) => assert.ok((Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) < 1e-12, `${m}: ${a} vs ${b}`);
const mctx = (span, tf, hb, hspan, extra = {}) => ({ span, tf, tfs: TFS_ALL, volume: true, live: false, now: 0, mtf: { bars: hb, span: hspan, ready: true, from: 0 }, ...extra });
const mp = (id, raw) => { const d = I.get(id); return [d, I.sanitize(d, { p: raw }).p]; };

test('higher timeframe: a chart bar shows the newest bar that has closed, so a value lands on the last bar of the period', () => {
  const bars = rnd(12 * 30, 5, T0, 300), hb = C.aggregate(bars, T0, 3600, false), ref = run('ema', hb, { len: 5 }).o.ma;
  const [d, p] = mp('ema', { len: 5, tf: 'H1', wait: false });
  const st = I.calc(d, p, bars, null, 0, mctx(300, 'M5', hb, 3600));
  for (let i = 0; i < bars.length; i++) { const k = Math.floor(i / 12), j = i % 12 === 11 ? k : k - 1; same(st.o.ma[i], j >= 0 ? ref[j] : NaN, `bar ${i}`); }
});

test('wait for timeframe closes: only the bar where a higher-timeframe bar confirms has a value', () => {
  const bars = rnd(12 * 30, 5, T0, 300), hb = C.aggregate(bars, T0, 3600, false), ref = run('ema', hb, { len: 5 }).o.ma;
  const [d, p] = mp('ema', { len: 5, tf: 'H1', wait: true });
  const st = I.calc(d, p, bars, null, 0, mctx(300, 'M5', hb, 3600));
  for (let i = 0; i < bars.length; i++) same(st.o.ma[i], i % 12 === 11 ? ref[Math.floor(i / 12)] : NaN, `bar ${i}`);
});

test('lower timeframe: each chart bar shows the last value inside it, with or without waiting', () => {
  const m5 = rnd(12 * 30, 9, T0, 300), h1 = C.aggregate(m5, T0, 3600, false), ref = run('sma', m5, { len: 7 }).o.ma;
  for (const wait of [true, false]) {
    const [d, p] = mp('sma', { len: 7, tf: 'M5', wait });
    const st = I.calc(d, p, h1, null, 0, mctx(3600, 'H1', m5, 300));
    h1.forEach((_, i) => same(st.o.ma[i], ref[12 * i + 11], `wait ${wait} bar ${i}`));
  }
});

test('the realtime bar: developing value without waiting, nothing until a bar confirms with waiting', () => {
  const all = rnd(12 * 30, 5, T0, 300), part = all.slice(0, 12 * 29 + 6), full = all, [d] = mp('ema', {});
  const at = (bars, now, wait) => { const hb = C.aggregate(bars, T0, 3600, false), [, p] = mp('ema', { len: 5, tf: 'H1', wait }); return { st: I.calc(d, p, bars, null, 0, mctx(300, 'M5', hb, 3600, { live: true, now })), ref: run('ema', hb, { len: 5 }).o.ma }; };
  const L = part.length - 1, now = part[L].time + 100;
  let r = at(part, now, false);
  same(r.st.o.ma[L], r.ref[r.ref.length - 1], 'developing'); // the open hour's own value
  same(r.st.o.ma[L - 1], r.ref[r.ref.length - 2], 'the bar before is historical: the last closed hour');
  assert.ok(Number.isNaN(at(part, now, true).st.o.ma[L]));
  // the last bar of the hour, not yet closed: still the previous hour's confirmed value when waiting, the developing one when not
  const F = full.length - 1, early = full[F].time + 100;
  r = at(full, early, true); assert.ok(Number.isNaN(r.st.o.ma[F]));
  r = at(full, early, false); same(r.st.o.ma[F], r.ref[29], 'developing, last hour');
  // once its close time has passed it is confirmed, and a waiting indicator shows the value
  r = at(full, full[F].time + 301, true); same(r.st.o.ma[F], r.ref[29], 'confirmed');
});

test('live ticks and new bars across an hour boundary give exactly the numbers of a full pass', () => {
  const all = rnd(12 * 14, 21, T0, 300);
  for (const [id, raw] of [['ema', { len: 5, tf: 'H1', wait: false }], ['ema', { len: 5, tf: 'H1', wait: true }], ['emacloud', { fast: 3, slow: 6, tf: 'H1', wait: false }], ['rsi', { len: 4, tf: 'H1', wait: false }], ['vwap', { tf: 'H1', wait: false }]]) {
    const [d, p] = mp(id, raw), bars = all.slice(0, 12 * 8 + 9).map((b) => ({ ...b }));
    const ctxFor = (now, from) => { const hb = C.aggregate(bars, T0, 3600, false); return mctx(300, 'M5', hb, 3600, { live: true, now, mtf: { bars: hb, span: 3600, ready: true, from } }); };
    let st = I.calc(d, p, bars, null, 0, ctxFor(bars[bars.length - 1].time + 100, 0));
    for (let i = bars.length; i < all.length; i++) {
      bars.push({ ...all[i] });
      for (let k = 0; k < 3; k++) {
        const b = bars[i]; b.close = all[i].close + (k - 2) * 0.0003; b.high = Math.max(b.high, b.close); b.volume += k;
        const c = ctxFor(b.time + 60 * (k + 1), Math.floor(i / 12));
        st = I.calc(d, p, bars, st, i - 1, c);
        const ref = I.calc(d, p, bars, null, 0, { ...c, mtf: { ...c.mtf, from: 0 } });
        for (const o of d.outs) for (let x = 0; x < bars.length; x++) same(st.o[o][x], ref.o[o][x], `${id} ${o}[${x}] step ${i}.${k}`);
      }
    }
  }
});

test('VWAP on another timeframe breaks its line where a new session begins', () => {
  const bars = rnd(288 * 2, 4, T0, 300), hb = C.aggregate(bars, T0, 3600, false), [d, p] = mp('vwap', { tf: 'H1', wait: false });
  const st = I.calc(d, p, bars, null, 0, mctx(300, 'M5', hb, 3600));
  assert.deepEqual(st.x.brk.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [288 + 11]); // the first H1 bar of day 2 confirms on its last M5 bar
  assert.equal(I.calc(d, mp('vwap', { tf: 'D1' })[1], bars, null, 0, mctx(300, 'M5', hb, 86400)).off, 'Not available on this interval');
});

test('the chart\'s own timeframe is computed as usual; unavailable or missing data says why', () => {
  const bars = rnd(200, 2, T0, 300), [d, p] = mp('ema', { len: 9, tf: 'M5' });
  const st = I.calc(d, p, bars, null, 0, { span: 300, tf: 'M5', tfs: TFS_ALL });
  run('ema', bars, { len: 9 }).o.ma.forEach((v, i) => same(st.o.ma[i], v, `bar ${i}`));
  const dd = mp('ema', { len: 9, tf: 'D1' })[1];
  assert.equal(I.calc(d, dd, bars, null, 0, { span: 300, tf: 'M5', tfs: ['M1', 'M5'] }).off, 'Not on this source');
  assert.equal(I.calc(d, dd, bars, null, 0, mctx(300, 'M5', [], 86400, { mtf: { bars: [], span: 86400, ready: false, from: 0 } })).off, 'Loading\u2026');
  const e = I.calc(d, dd, bars, null, 0, mctx(300, 'M5', [], 86400, { mtf: { bars: [], span: 86400, ready: false, err: 'x', from: 0 } }));
  assert.equal(e.off, 'No data for this timeframe'); assert.ok(e.o.ma.every(Number.isNaN));
});

test('timeframe inputs: valid keys kept, junk dropped, waiting on by default, legend tag as TradingView writes it', () => {
  const d = I.get('ema');
  assert.equal(I.sanitize(d, { p: { tf: 'H1' } }).p.tf, 'H1'); assert.equal(I.sanitize(d, { p: { tf: 'H9' } }).p.tf, ''); assert.equal(I.sanitize(d, { p: {} }).p.wait, true);
  assert.equal(I.titleOf(d, { len: 20, src: 'close', tf: 'H1' }), 'EMA \u00b7 60 20');
  assert.deepEqual(['M5', 'H4', 'D1', 'W1'].map((tf) => I.tfTag({ tf })), [' \u00b7 5', ' \u00b7 240', ' \u00b7 1D', ' \u00b7 1W']);
  for (const x of I.list()) assert.deepEqual(x.inputs.slice(-2).map((i) => i.k), ['tf', 'wait']);
});

test('waiting for closes: the first loaded chart bar shows a value only if a bar of that timeframe closes during it', () => {
  const bars = rnd(12 * 30, 5, T0 + 600, 300), hb = C.aggregate(rnd(12 * 40, 5, T0 - 3600 * 5, 300), T0 - 3600 * 5, 3600, false); // chart starts 10 minutes into an hour
  const [d, p] = mp('ema', { len: 3, tf: 'H1', wait: true });
  const st = I.calc(d, p, bars, null, 0, mctx(300, 'M5', hb, 3600));
  assert.ok(Number.isNaN(st.o.ma[0]), 'a stray point at the left edge');
  const j = st.o.ma.findIndex((v) => !Number.isNaN(v)); assert.equal(bars[j].time % 3600, 3300); // the first value is on the last bar of an hour
});

test('monthly timeframe: a month closes by its real length, so there is no lookahead in a 31-day month', () => {
  const T0M = Date.parse('2026-01-01T00:00:00Z') / 1000, days = rnd(120, 7, T0M, 86400);
  const months = C.fold(days, C.monthRule()), ref = run('sma', months, { len: 1 }).o.ma;
  const [d, p] = mp('sma', { len: 1, tf: 'MN1', wait: true });
  const end = (t) => t + C.spanOf('MN1', t);
  const st = I.calc(d, p, days, null, 0, { span: 86400, tf: 'D1', tfs: ['D1', 'MN1'], volume: true, live: false, now: 0, mtf: { bars: months, span: C.SPAN.MN1, end, ready: true, from: 0 } });
  const lastDays = [30, 58, 89, 119]; // 31 Jan, 28 Feb, 31 Mar, 30 Apr
  days.forEach((_, i) => same(st.o.ma[i], lastDays.includes(i) ? ref[lastDays.indexOf(i)] : NaN, `day ${i}`));
});
