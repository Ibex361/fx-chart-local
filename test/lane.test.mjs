import test from 'node:test';
import assert from 'node:assert/strict';
import { createLane } from '../providers/lane.js';
import { priority, withPriority } from '../providers/util.js';

/* A virtual clock: sleeping just moves time forward, so nothing here waits for real */
function clock() {
  const c = { t: 0, hook: null };
  c.now = () => c.t;
  c.sleep = async (ms) => { c.hook?.(); c.hook = null; c.t += ms; };
  return c;
}
/* A task that records when it started and what it was */
const job = (c, log, name, dur = 0) => async () => { log.push([name, c.t]); c.t += dur; return name; };
const names = (log) => log.map((x) => x[0]);

test('same priority: first come, first served', async () => {
  const c = clock(), lane = createLane({ now: c.now, sleep: c.sleep }), log = [];
  await Promise.all(['a', 'b', 'c'].map((n) => lane.run(job(c, log, n))));
  assert.deepEqual(names(log), ['a', 'b', 'c']);
});

test('the gap between two requests is kept, whatever their priority', async () => {
  const c = clock(), lane = createLane({ gap: 400, now: c.now, sleep: c.sleep }), log = [];
  await Promise.all([lane.run(job(c, log, 'a'), { prio: 'low' }), lane.run(job(c, log, 'b')), lane.run(job(c, log, 'c'), { prio: 'low' })]);
  assert.deepEqual(log.map((x) => x[1]), [0, 400, 800]);
});

test('a high request goes ahead of queued low ones, but never interrupts the one running', async () => {
  const c = clock(), lane = createLane({ now: c.now, sleep: c.sleep }), log = [], low = { prio: 'low' };
  const all = [lane.run(job(c, log, 'running-low'), low), lane.run(job(c, log, 'low1'), low), lane.run(job(c, log, 'low2'), low), lane.run(job(c, log, 'live'))];
  await Promise.all(all);
  assert.deepEqual(names(log), ['running-low', 'live', 'low1', 'low2']);
});

test('a high request that arrives while the lane waits out the gap still wins the next turn', async () => {
  const c = clock(), lane = createLane({ now: c.now, sleep: c.sleep }), log = [], low = { prio: 'low' };
  const all = [lane.run(job(c, log, 'a'), low), lane.run(job(c, log, 'low'), low)];
  c.hook = () => all.push(lane.run(job(c, log, 'live'))); // arrives during the first sleep
  await Promise.all(all);
  await Promise.all(all);
  assert.deepEqual(names(log), ['a', 'live', 'low']);
});

test('a low request that has waited long enough goes before high ones', async () => {
  const c = clock(), lane = createLane({ gap: 400, age: 1000, streak: Infinity, now: c.now, sleep: c.sleep }), log = [];
  const all = [lane.run(job(c, log, 'a'), { prio: 'low' }), lane.run(job(c, log, 'old-low'), { prio: 'low' })];
  for (const n of ['h1', 'h2', 'h3', 'h4']) all.push(lane.run(job(c, log, n)));
  await Promise.all(all);
  // old-low was queued at 0; it is first aged at t >= 1000, so it runs at 1200 (after h1 at 400, h2 at 800)
  assert.deepEqual(names(log), ['a', 'h1', 'h2', 'old-low', 'h3', 'h4']);
  assert.equal(lane.stats().aged, 1);
});

test('a low request gets a turn after a run of high ones even before it is old', async () => {
  const c = clock(), lane = createLane({ age: 1e9, streak: 3, now: c.now, sleep: c.sleep }), log = [];
  const all = [lane.run(job(c, log, 'a'), { prio: 'low' }), lane.run(job(c, log, 'low'), { prio: 'low' })];
  for (const n of ['h1', 'h2', 'h3', 'h4', 'h5']) all.push(lane.run(job(c, log, n)));
  await Promise.all(all);
  assert.deepEqual(names(log), ['a', 'h1', 'h2', 'h3', 'low', 'h4', 'h5']);
});

test('a queued job is promoted by changing its ticket', async () => {
  const c = clock(), lane = createLane({ now: c.now, sleep: c.sleep }), log = [];
  const t1 = { prio: 'low' }, t2 = { prio: 'low' };
  const all = [lane.run(job(c, log, 'running'), { prio: 'low' }), lane.run(job(c, log, 'first'), t1), lane.run(job(c, log, 'second'), t2)];
  t2.prio = 'high'; // someone is now waiting on the second job
  await Promise.all(all);
  assert.deepEqual(names(log), ['running', 'second', 'first']);
});

test('hold(): nothing starts before the broker said it may', async () => {
  const c = clock(), lane = createLane({ gap: 100, now: c.now, sleep: c.sleep }), log = [];
  lane.hold(3000);
  await lane.run(job(c, log, 'a'));
  assert.equal(log[0][1], 3000);
  lane.hold(10); // a shorter hold never shortens a longer wait already in place
  await lane.run(job(c, log, 'b'));
  assert.equal(log[1][1], 3100);
});

test('a failing request rejects only itself; the lane carries on', async () => {
  const c = clock(), lane = createLane({ now: c.now, sleep: c.sleep }), log = [];
  const bad = lane.run(async () => { throw Object.assign(new Error('boom'), { status: 502 }); });
  const good = lane.run(job(c, log, 'next'));
  await assert.rejects(bad, /boom/);
  assert.equal(await good, 'next');
  assert.equal(lane.stats().queued, 0);
});

test('priority(): high unless a request says low; it survives awaits and nested calls', async () => {
  assert.equal(priority(), 'high');
  const seen = await withPriority('low', async () => {
    await new Promise((r) => setTimeout(r, 5));
    const inner = await Promise.resolve().then(() => priority());
    return [priority(), inner];
  });
  assert.deepEqual(seen, ['low', 'low']);
  assert.equal(await withPriority('anything else', async () => priority()), 'high');
  assert.equal(await withPriority(null, async () => priority()), 'high');
  assert.equal(priority(), 'high');
});

test('a multi-page job keeps its turn when a request outlasts the gap', async () => {
  const c = clock(), lane = createLane({ gap: 30, now: c.now, sleep: c.sleep }), log = [];
  // like fetchBars: the next page is queued only after the previous one has answered
  const pages = async (name, ticket) => { for (let i = 1; i <= 3; i++) await lane.run(job(c, log, name + i, 100), ticket); };
  await Promise.all([pages('bg', { prio: 'low' }), pages('live', { prio: 'high' })]);
  assert.deepEqual(names(log), ['bg1', 'live1', 'live2', 'live3', 'bg2', 'bg3']);
});
