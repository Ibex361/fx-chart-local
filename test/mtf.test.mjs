import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/candles.js';
import '../public/mtf.js';

const { Mtf, Candles: C } = globalThis;
const T0 = 1700006400, H = 3600; // a whole hour (00:00 UTC)
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

/* hourly bars with a deterministic walk */
function hours(n, t0 = T0) {
  let p = 1.1, s = 5; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  return Array.from({ length: n }, (_, i) => { const o = p, c = o + (r() - 0.5) * 0.004; p = c; return { time: t0 + i * H, open: o, high: Math.max(o, c) + 0.0005, low: Math.min(o, c) - 0.0005, close: c, volume: 10 + i }; });
}
/* a fake page: a clock, the broker's bars (only those that have started by the clock), a queue of timers, a log */
function fake(ds, over = {}) {
  const f = { t: T0 + (ds.length - 1) * H + 1800, id: 'x|EURUSD|', urls: [], notes: [], timers: [], visible: true, ...over };
  f.deps = {
    id: () => f.id, q: (tf) => `src=x&symbol=EURUSD&tf=${tf}`, span: (tf) => ({ H1: H, M5: 300 }[tf]), tfs: () => ['M5', 'H1'],
    api: async (u) => {
      f.urls.push(u);
      if (f.fail) throw f.fail;
      const q = new URL(u, 'http://x').searchParams, to = +q.get('to') || f.t * 1000, count = +q.get('count');
      return { bars: ds.filter((b) => b.time * 1000 <= Math.min(to, f.t * 1000)).slice(-count).map((b) => ({ ...b })) };
    },
    saved: null, now: () => f.t * 1000, first: () => T0 + (ds.length - 50) * H, counts: () => 1, visible: () => f.visible,
    notify: (tf, from) => f.notes.push([tf, from]), later: (fn) => { const h = {}; f.timers.push(() => { fn(); }); return h; }, auto: false, ...over,
  };
  f.run = async () => { while (f.timers.length) { f.timers.shift()(); await settle(); } };
  return f;
}

test('a series loads the broker\'s newest bars at low priority and tells the indicators once', async () => {
  const f = fake(hours(200)), m = Mtf.create(f.deps), s = m.get('H1');
  assert.equal(m.get('H1'), s); assert.equal(m.get('D1'), null); // one series per timeframe; a timeframe the source lacks is null
  assert.equal(s.ready, false);
  await m.when('H1');
  assert.ok(s.ready && s.synced && s.bars.length === 200 && s.span === H);
  assert.deepEqual(f.notes, [['H1', 0]]);
  assert.match(f.urls[0], /tf=H1&count=500&pri=low$/);
  assert.equal(s.dirty, 0);
  m.clean(); assert.equal(s.dirty, Infinity);
});

test('ticks extend the forming bar; a new bar asks the broker for the exact one', async () => {
  const ds = hours(201), f = fake(ds.slice(0, 200)), m = Mtf.create(f.deps), s = m.get('H1');
  await m.when('H1'); m.clean();
  m.tick({ t: f.t * 1000, b: 1.5, n: 1 });
  const last = s.bars[199];
  assert.equal(last.close, 1.5); assert.ok(last.high >= 1.5); assert.equal(s.dirty, 199);
  m.tick({ t: (T0 + 200 * H + 5) * 1000, b: 1.6, n: 1 }); // the next hour begins
  assert.equal(s.bars.length, 201); assert.equal(s.bars[200].open, 1.6); assert.equal(s.dirty, 199);
  assert.equal(f.timers.length, 1); // the sync is scheduled, not sent
  f.t = T0 + 200 * H + 10; f.deps.api = ((api) => async (u) => api(u))(f.deps.api);
  const all = ds; // the broker now has the new hour too
  f.deps.api = async (u) => { f.urls.push(u); return { bars: all.slice(-+new URL(u, 'http://x').searchParams.get('count')).map((b) => ({ ...b })) }; };
  f.notes.length = 0; await f.run();
  assert.match(f.urls.at(-1), /count=3&pri=low$/);
  assert.equal(s.bars.length, 201); assert.equal(s.bars[199].close, ds[199].close); // the closed hour takes the broker's final bar
  assert.deepEqual(f.notes.at(-1), ['H1', 199]); // 198 is unchanged: the first changed bar is the one that just closed
});

test('no sync while the page is hidden; a ticking series needs the broker\'s bars first', async () => {
  const f = fake(hours(200)), m = Mtf.create(f.deps), s = m.get('H1');
  f.visible = false;
  m.tick({ t: f.t * 1000, b: 9, n: 1 }); // not loaded yet: ignored
  await m.when('H1'); assert.notEqual(s.bars[199].close, 9);
  m.syncAll(); const n = f.urls.length; await f.run(); assert.equal(f.urls.length, n);
});

test('older bars are read until the series reaches the time asked for, then the broker has no more', async () => {
  const f = fake(hours(1200)), m = Mtf.create(f.deps), s = m.get('H1');
  await m.when('H1'); assert.equal(s.bars.length, 500);
  f.notes.length = 0;
  await m.cover(T0 + 300 * H);
  assert.equal(s.bars.length, 1200); assert.equal(s.bars[0].time, T0); assert.deepEqual(f.notes, [['H1', 0]]);
  assert.match(f.urls.at(-1), /count=2000&to=\d+&pri=low$/);
  await m.cover(T0 - 1000 * H); // older than the broker's history
  assert.equal(s.exhausted, true); const n = f.urls.length; await m.cover(T0 - 1000 * H); assert.equal(f.urls.length, n); // and it is not asked again
});

test('another symbol or feed drops every series; want() keeps only the timeframes in use', async () => {
  const f = fake(hours(200)), m = Mtf.create(f.deps), a = m.get('H1');
  await m.when('H1'); m.get('M5');
  m.want(['H1']); assert.deepEqual(m.tfs(), ['H1']);
  f.id = 'x|GBPUSD|'; const b = m.get('H1');
  assert.ok(a.dead && b !== a && !b.dead);
  await m.when('H1');
});

test('saved bars paint first and only the bars since the newest are requested', async () => {
  const store = new Map(), saved = { get: async (k) => store.get(k) || null, put: async (k, v) => { store.set(k, v); } };
  const ds = hours(200), f1 = fake(ds, { saved }), m1 = Mtf.create(f1.deps);
  m1.get('H1'); await m1.when('H1'); await settle();
  assert.deepEqual([...store.keys()], ['m|x|EURUSD||H1']);
  const f2 = fake(ds, { saved }), m2 = Mtf.create(f2.deps), s = m2.get('H1');
  await m2.when('H1');
  assert.deepEqual(f2.notes, [['H1', 0], ['H1', 0]]); // the saved bars, then the merged ones
  assert.match(f2.urls[0], /count=20&pri=low$/);
  assert.equal(s.bars.length, 200); assert.equal(s.bars[0].time, T0);
  store.get('m|x|EURUSD||H1').born = 1; // a week old: dropped, everything is read again
  const f3 = fake(ds, { saved }), m3 = Mtf.create(f3.deps); m3.get('H1'); await m3.when('H1');
  assert.match(f3.urls[0], /count=500&pri=low$/);
});

test('a missing timeframe is reported; a flaky connection is retried, a 4xx is not', async () => {
  const f = fake(hours(200), { }), m = Mtf.create(f.deps);
  f.fail = Object.assign(new Error('XAUUSD has no H1'), { status: 400 });
  const s = m.get('H1'); await m.when('H1');
  assert.equal(s.err, 'XAUUSD has no H1'); assert.equal(s.ready, false); assert.equal(f.timers.length, 0);
  assert.deepEqual(f.notes.at(-1), ['H1', 0]);
  f.fail = new Error('network'); f.id = 'x|USDJPY|'; const s2 = m.get('H1'); await m.when('H1');
  assert.equal(s2.err, 'network'); assert.equal(f.timers.length, 1);
  f.fail = null; await f.run(); await m.when('H1');
  assert.ok(s2.ready && s2.err === '' && s2.bars.length === 200);
});

test('a re-read that changes nothing is silent; a change in the forming bar reports only that bar; clean(tf) clears one series', async () => {
  const ds = hours(200), f = fake(ds), m = Mtf.create(f.deps), s = m.get('H1'), s5 = m.get('M5');
  await m.when('H1'); await m.when('M5');
  f.notes.length = 0; m.syncAll(); await f.run();
  assert.deepEqual(f.notes.filter((n) => n[0] === 'H1'), []); // identical bars: no notification, nothing recomputed
  ds[199].close += 0.01; ds[199].high += 0.01; // the broker's forming bar moves
  f.t += 10; m.syncAll(); await f.run();
  assert.deepEqual(f.notes.filter((n) => n[0] === 'H1'), [['H1', 199]]); // only the forming bar is reported
  m.clean('H1'); assert.equal(s.dirty, Infinity); assert.equal(s5.dirty, 0); m.clean(); assert.equal(s5.dirty, Infinity);
});
