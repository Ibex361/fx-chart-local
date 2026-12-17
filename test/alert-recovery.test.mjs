import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertBook, arm } from '../alerts.js';
import { replay, createRecovery, when, SKEW_MS } from '../alert-recovery.js';

const MIN = 60000, T0 = Date.UTC(2026, 11, 16, 8, 0), NOW = T0 + 120 * MIN;
const bar = (m, low, high, open = (low + high) / 2, close = (low + high) / 2) => ({ time: (T0 + m * MIN) / 1000, open, high, low, close });
const al = (o = {}, bid = 9) => ({ ...arm({ id: 'a', src: 'x', symbol: 'S', price: 10, cond: o.cond || 'up', status: 'active', repeat: false }, bid, T0 - SKEW_MS), ...o });
const run = (a, bars, o = {}) => replay(a, bars, { now: NOW, ...o });

test('a spike that came and went is found, at the minute it happened', () => {
  const a = al(), hit = run(a, [bar(1, 8, 9), bar(2, 9, 10.8, 9.2, 9.3), bar(3, 9, 9.5)]);
  assert.deepEqual(hit, { at: T0 + 2 * MIN, dir: 1, price: 10.8 });
  assert.equal(a.status, 'triggered');
});

test('crossing down is found by the low', () => {
  const a = al({ cond: 'down' }, 11);
  assert.equal(run(a, [bar(1, 9.9, 12, 11, 11)]).price, 9.9);
});

test('no touch: nothing fires, and the closed bars are marked as checked', () => {
  const a = al();
  assert.equal(run(a, [bar(1, 8, 9.99), bar(2, 8, 9.99)]), null);
  assert.equal(a.status, 'active'); assert.equal(a.seen, T0 + 3 * MIN);
});

test('prices from before the alert was set never count', () => {
  assert.equal(run(al(), [bar(-30, 9, 15), bar(-2, 9, 15)]), null);
});

test('the minute the alert was set in counts only by its close', () => {
  const armedAt = T0 + 20000;
  assert.equal(run(al({ armedAt }), [bar(0, 9, 15, 9, 9.5)]), null, 'the high may be older than the alert');
  assert.equal(run(al({ armedAt }), [bar(0, 9, 15, 9, 10.2)]).price, 10.2);
});

test('a bar starting inside the clock-skew allowance is not trusted for its high', () => {
  assert.equal(run(al({ armedAt: T0 - 1000 }), [bar(0, 9, 15, 9, 9.5)]), null);
});

test('moving or restarting an alert forgets the history before it', () => {
  const a = al({ seen: T0 + MIN });
  arm(a, 9, T0 + 60 * MIN);
  assert.ok(!('seen' in a));
  assert.equal(run(a, [bar(10, 9, 15)]), null);
  assert.ok(run(a, [bar(62, 9, 15)]));
});

test('bars already checked are not checked again', () => {
  assert.equal(run(al({ seen: T0 + 5 * MIN }), [bar(3, 9, 15)]), null);
});

test('the forming bar can fire but is never marked as checked', () => {
  const now = T0 + 5 * MIN + 30000, a = al();
  assert.equal(replay(a, [bar(5, 9, 9.5)], { now }), null);
  assert.ok(!a.seen);
  assert.ok(replay(a, [bar(5, 9, 10.1)], { now }));
});

test('not armed (price was already above): staying above is not a crossing', () => {
  const a = al({}, 12);
  assert.equal(a.armed, false);
  assert.equal(run(a, [bar(1, 10.5, 13), bar(2, 11, 14)]), null);
});

test('not armed: back below and up again is a crossing', () => {
  assert.ok(run(al({}, 12), [bar(1, 9, 11, 11, 9.5), bar(2, 9.4, 10.3, 9.5, 10.1)]));
  assert.ok(run(al({}, 12), [bar(1, 9, 11, 11, 10.5)]), 'dipped under and closed above, within one bar');
});

test('not armed: a bar whose high may have come before its low does not fire', () => {
  const a = al({}, 12);
  assert.equal(run(a, [bar(1, 9, 13, 11, 9.2)]), null);
  assert.equal(a.armed, true, 'but it is armed for the bars after');
});

test('no price was known when it was set: the history gives the direction', () => {
  const a = al({ cond: 'cross' }, 0);
  assert.equal(a.dir, 0);
  assert.equal(run(a, [bar(1, 10.5, 12, 11, 11), bar(2, 9.8, 11, 11, 10.5)]).dir, -1);
});

test('after expiration nothing counts; before it, an expired alert gets its last look', () => {
  const exp = { status: 'expired', unchecked: true, expires: T0 + 30 * MIN };
  assert.equal(run(al(exp), [bar(31, 9, 15)]), null);
  const a = al(exp);
  assert.ok(run(a, [bar(10, 9, 15)]));
  assert.equal(a.status, 'triggered'); assert.ok(!a.unchecked);
});

test('paused, triggered and fully checked expired alerts are left alone', () => {
  for (const o of [{ status: 'paused' }, { status: 'triggered' }, { status: 'expired' }]) assert.equal(run(al(o), [bar(1, 9, 15)]), null);
});

test('repeating: many crossings in one gap are one report, and the state ends on the right side', () => {
  const a = al({ cond: 'cross', repeat: true });
  const hit = run(a, [bar(1, 9, 10.5, 9, 10.4), bar(2, 9.5, 10.4, 10.4, 9.6), bar(3, 9.6, 10.6, 9.6, 10.5)]);
  assert.equal(hit.at, T0 + MIN);
  assert.equal(a.status, 'active'); assert.equal(a.dir, -1); assert.equal(a.armed, true); assert.equal(a.firedAt, NOW);
  assert.equal(run(a, [bar(1, 9, 10.5, 9, 10.4)]), null, 'the same bars again report nothing');
});

test('borrowed bars from another broker are ignored', () => {
  assert.equal(run(al(), [{ ...bar(1, 9, 15), x: 1 }]), null);
});

test('mid-price bars are shifted to the bid', () => {
  assert.equal(run(al(), [bar(1, 9, 10.05)], { shift: 0.1 }), null);
  assert.ok(run(al(), [bar(1, 9, 10.15)], { shift: 0.1 }));
});

test('a tick that arms an alert records when', () => {
  const b = createAlertBook([al({}, 12)]);
  b.take('x', 'S', 9, T0 + 45 * MIN);
  assert.equal(b.get('a').armedAt, T0 + 45 * MIN);
});

test('alerts saved by the older version start counting from now, not from their creation', () => {
  const t = Date.now(), b = createAlertBook([{ id: 'old', src: 'x', symbol: 'S', price: 10, dir: 1, created: 5 }]);
  assert.ok(b.get('old').armedAt >= t);
});

test('expiring marks the alert for its last check, by sweep and by tick', () => {
  const b = createAlertBook([al({ expires: T0 }), al({ id: 'b', symbol: 'T', expires: T0 })]);
  b.take('x', 'T', 9, T0 + 1);
  b.sweep(T0 + 1);
  assert.deepEqual(b.list().map((a) => a.unchecked), [true, true]);
});

test('the time in the message', () => {
  assert.match(when(NOW - 62 * MIN, NOW), /\d\d:\d\d, 1 h ago$/);
  assert.match(when(NOW - 5 * MIN, NOW), /5 min ago$/);
  assert.match(when(NOW - 3 * 1440 * MIN, NOW), /^13 Dec .*3 days ago$/);
});

/* ---------- the runner, against a fake broker ---------- */
function rig({ alerts, history, now = NOW, fail = () => false }) {
  const book = createAlertBook(alerts), found = [], calls = [];
  let saves = 0;
  const rec = createRecovery({
    book, now: () => now, saved: () => saves++,
    found: (a, hit, wasActive) => found.push({ id: a.id, ...hit, wasActive }),
    bars: async (src, sym, to, count) => {
      calls.push({ src, sym, to, count });
      if (fail(src, sym)) throw new Error('broker down');
      return history.filter((b) => b.time * 1000 <= to).slice(-count);
    },
  });
  return { book, found, calls, rec, saves: () => saves };
}
const flat = (n, spikes = {}) => Array.from({ length: n }, (_, i) => bar(i - n + 120, 9, spikes[i - n + 120] ?? 9.5));

test('a gap longer than one history request is walked in full', async () => {
  const armedAt = NOW - 4000 * MIN, m = 120 - 3500;
  const r = rig({ alerts: [al({ armedAt })], history: flat(4100, { [m]: 11 }) });
  await r.rec.run();
  assert.deepEqual(r.found, [{ id: 'a', at: T0 + m * MIN, dir: 1, price: 11, wasActive: true }]);
  assert.ok(r.saves() > 0);
});

test('up to date: one small request and no walk', async () => {
  const r = rig({ alerts: [al({ seen: NOW - 2 * MIN })], history: flat(500) });
  await r.rec.run();
  assert.deepEqual(r.calls.map((c) => c.count), [5]);
});

test('no alerts, no requests', async () => {
  const r = rig({ alerts: [al({ status: 'paused' })], history: flat(500) });
  await r.rec.run();
  assert.equal(r.calls.length, 0);
});

test('a broker error changes nothing and the next pass finds it', async () => {
  let down = true;
  const r = rig({ alerts: [al()], history: flat(120, { 50: 11 }), fail: () => down });
  await r.rec.run();
  assert.equal(r.found.length, 0); assert.ok(!r.book.get('a').seen);
  down = false;
  await r.rec.run();
  assert.equal(r.found.length, 1);
});

test('one failing symbol does not stop the others', async () => {
  const r = rig({ alerts: [al({ id: 'b', symbol: 'BAD' }), al()], history: flat(120, { 50: 11 }), fail: (_, s) => s === 'BAD' });
  await r.rec.run();
  assert.deepEqual(r.found.map((f) => f.id), ['a']);
});

test('overlapping passes report a crossing once', async () => {
  const r = rig({ alerts: [al()], history: flat(120, { 50: 11 }) });
  await Promise.all([r.rec.run(), r.rec.run(), r.rec.run('x')]);
  assert.equal(r.found.length, 1);
});

test('an expired alert with no crossing is closed out after its last check', async () => {
  const r = rig({ alerts: [al({ status: 'expired', unchecked: true, expires: T0 + 30 * MIN })], history: flat(120) });
  await r.rec.run();
  assert.equal(r.book.get('a').status, 'expired'); assert.ok(!r.book.get('a').unchecked);
});

test('an expired alert that did cross is reported as no longer holding its stream', async () => {
  const r = rig({ alerts: [al({ status: 'expired', unchecked: true, expires: T0 + 30 * MIN })], history: flat(120, { 10: 11 }) });
  await r.rec.run();
  assert.equal(r.found[0].wasActive, false);
});

test('a tick that arrives before the check does not erase the outage', async () => {
  for (const [o, bid] of [[{}, 12], [{ cond: 'cross' }, 0]]) {
    const r = rig({ alerts: [al(o, bid)], history: flat(120, { 50: 11 }) });
    r.book.take('x', 'S', 9, NOW);
    await r.rec.run();
    assert.equal(r.found.length, 1);
    assert.equal(r.book.get('a').status, 'triggered');
  }
});

test('the earlier state is dropped once its bars are checked', async () => {
  const r = rig({ alerts: [al({}, 12)], history: flat(125), now: NOW + 3 * MIN });
  r.book.take('x', 'S', 9, T0 + 119 * MIN);
  assert.ok(r.book.get('a').gap);
  await r.rec.run();
  assert.ok(!r.book.get('a').gap); assert.equal(r.found.length, 0);
});

test('repeating: crossings far apart in one long gap are still one report', async () => {
  const r = rig({ alerts: [al({ repeat: true, armedAt: NOW - 3000 * MIN })], history: flat(3200, { [-2400]: 11, 0: 11 }) });
  await r.rec.run();
  assert.equal(r.found.length, 1);
});

test('repeating: the minute that already fired live is not reported again', () => {
  const a = al({ repeat: true, firedAt: T0 + 5 * MIN + 10000 });
  assert.equal(run(a, [bar(5, 9, 11)]), null);
});

test('an alert that expired before the check still gets the bars from before the tick', async () => {
  const b = al({}, 12), r = rig({ alerts: [b], history: flat(120, { 50: 11 }) });
  r.book.take('x', 'S', 9, T0 + 100 * MIN);
  Object.assign(b, { status: 'expired', unchecked: true, expires: T0 + 110 * MIN });
  r.book.reindex(b);
  await r.rec.run();
  assert.equal(r.found.length, 1); assert.equal(r.book.get('a').status, 'triggered');
});

/* ---------- technical alerts (alerts-tech.js): the same promise, over indicator values ---------- */
const { replay: replayTech, closes } = await import('../alerts-tech.js');
const R = globalThis.AlertRules;
const smaOp = (len) => ({ k: 'ind', id: 'sma', p: { len }, plot: 'ma' });
const tech = (left, op, v, trigger = 'once', o = {}) => ({ id: 't', src: 'x', symbol: 'S', status: 'active', armedAt: T0 - SKEW_MS, ...R.sanitize([{ tf: 'M1', left, op, right: { k: 'value', v } }], trigger), ...o });
const still = (m, p) => ({ time: (T0 + m * MIN) / 1000, open: p, high: p, low: p, close: p, volume: 4 });
const history = (m1) => new Map([['M1', [...Array.from({ length: 30 }, (_, i) => still(i - 30, 10)), ...m1]]]);
const rt = (a, m1, o = {}) => replayTech([a], history(m1), m1, { now: NOW, ...o });

test('technical: a spike inside a minute that came and went is found', () => {
  const m1 = [still(0, 10), { ...still(1, 10), high: 40 }, still(2, 10)];
  const a = tech(smaOp(2), 'up', 20), found = rt(a, m1);
  assert.equal(found.length, 1); assert.equal(found[0].at, T0 + MIN);
  assert.equal(a.status, 'triggered');
});

test('technical: the indicator is judged, not the price', () => {
  const m1 = [still(0, 10), { ...still(1, 10), high: 25 }, still(2, 10)]; // price passed 20, the 2-bar mean only reached 17.5
  assert.equal(rt(tech(smaOp(2), 'up', 20), m1).length, 0);
});

test('technical: nothing from before the alert was set counts', () => {
  const m1 = [{ ...still(0, 10), high: 90 }, still(1, 10)];
  assert.equal(rt(tech({ k: 'price' }, 'gt', 50, 'once', { armedAt: T0 + 90000 }), m1).length, 0);
});

test('technical: closed bars are marked as replayed, and are not replayed again', () => {
  const m1 = [still(0, 10), still(1, 10), still(2, 10)], a = tech({ k: 'price' }, 'gt', 50);
  assert.equal(rt(a, m1).length, 0);
  assert.equal(a.rs.seen, T0 + 3 * MIN);
  assert.equal(rt(a, [{ ...still(1, 10), high: 90 }]).length, 0);
});

test('technical: a crossing across two passes is still one crossing', () => {
  const a = tech({ k: 'price' }, 'up', 20);
  assert.equal(rt(a, [still(0, 10), still(1, 19)]).length, 0);
  assert.equal(rt(a, [still(0, 10), still(1, 19), still(2, 21)]).length, 1);
});

test('technical: a minute that is not final yet is left for later', () => {
  const a = tech({ k: 'price' }, 'gt', 50);
  assert.equal(rt(a, [{ ...still(0, 10), high: 90 }], { now: T0 + MIN + 5000 }).length, 0);
  assert.ok(!a.rs?.seen);
});

test('technical: a firing the live ticks already reported is not reported again', () => {
  const m1 = [{ ...still(0, 10), high: 90 }], a = tech({ k: 'price' }, 'gt', 50, 'minute', { firedAt: T0 + 20000, fires: [T0 + 20000] });
  assert.equal(rt(a, m1).length, 0);
});

test('technical: a repeating alert is reported once per pass', () => {
  const m1 = Array.from({ length: 30 }, (_, i) => still(i, 90)), a = tech({ k: 'price' }, 'gt', 50, 'minute');
  assert.equal(rt(a, m1).length, 1);
  assert.equal(a.status, 'active');
  assert.equal(rt(a, m1).length, 0);
});

test('technical: an alert that expired while the server was off still reports what happened before that', () => {
  const m1 = [{ ...still(0, 10), high: 90 }], a = tech({ k: 'price' }, 'gt', 50, 'once', { status: 'expired', unchecked: true, expires: T0 + 10 * MIN });
  assert.equal(rt(a, m1).length, 1);
  const b = tech({ k: 'price' }, 'gt', 50, 'once', { status: 'expired', unchecked: true, expires: T0 + 10 * MIN });
  assert.equal(rt(b, [{ ...still(20, 10), high: 90 }]).length, 0);
});

test('technical: larger bars are rebuilt as they stood at that minute, never read from the finished bar', () => {
  const m1 = [still(0, 10), still(1, 10), still(2, 10), still(3, 90), still(4, 90)];
  const h = new Map([['M5', [{ time: (T0 - 5 * MIN) / 1000, open: 10, high: 10, low: 10, close: 10 }, { time: T0 / 1000, open: 10, high: 90, low: 10, close: 90 }]]]);
  const a = { id: 't', src: 'x', symbol: 'S', status: 'active', armedAt: T0 - SKEW_MS, ...R.sanitize([{ tf: 'M5', left: { k: 'price' }, op: 'gt', right: { k: 'value', v: 50 } }], 'once') };
  const found = replayTech([a], h, m1, { now: NOW });
  assert.equal(found[0].at, T0 + 3 * MIN, 'not minute 0, although the finished M5 bar closed at 90');
});

test('technical: bar closes missed while the server was off are judged when it is back', () => {
  const a = tech({ k: 'price' }, 'up', 20, 'close');
  const found = closes(a, history([still(0, 10), still(1, 25), still(2, 25), still(3, 25)]), { now: NOW });
  assert.equal(found.length, 1); assert.equal(found[0].at, T0 + 2 * MIN);
});
