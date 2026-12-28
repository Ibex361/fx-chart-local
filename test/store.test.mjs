import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// public/store.js is a browser file; with `module` defined it exports create() instead of touching the page
const m = { exports: {} };
new Function('module', readFileSync(new URL('../public/store.js', import.meta.url), 'utf8'))(m);
const { create, SYNC, isDr, fmt } = m.exports;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mem = (init = {}) => { const o = { ...init }; return { getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, o }; };
/* A fake server behind request(): remembers PUTs and answers the GETs. */
function server({ settings = {}, drawings = {}, fail = false } = {}) {
  const s = { settings: { ...settings }, drawings: { ...drawings }, puts: [], fail };
  s.request = async (url, o) => {
    if (s.fail) throw new Error('503');
    const u = new URL(url, 'http://x');
    if (o && o.method === 'PUT') {
      const b = JSON.parse(o.body); s.puts.push([u.pathname, b]);
      if (u.pathname.endsWith('/settings')) Object.assign(s.settings, b.set); else s.drawings[b.sym] = b.items;
      return { rev: 1 };
    }
    if (u.pathname.endsWith('/settings')) return { rev: 1, data: s.settings };
    const sym = u.searchParams.get('sym');
    return sym in s.drawings ? { rev: 1, items: s.drawings[sym] } : { items: null };
  };
  return s;
}
const mk = (ls, srv, extra = {}) => create({ ls, request: srv.request, boot: { rev: 1, data: srv.settings }, from: 'me', delay: 5, retry: 20, ...extra });

test('isDr and the synced keys', () => {
  assert.ok(!isDr('dr:EURUSD')); assert.ok(isDr('dr:OANDA.XAUUSD')); assert.ok(isDr('dr:EXNESS_CTRADER.XAUUSD'));
  assert.ok(!isDr('dr:eur')); assert.ok(!isDr('dr:')); assert.ok(!isDr('dbar')); assert.ok(!isDr('dr:OANDA.')); assert.ok(!isDr('dr:A.B.C'));
  assert.deepEqual(SYNC, ['ap', 'apt', 'ind', 'asc', 'dopt', 'dfav', 'ddef', 'favs', 'tree', 'scr']);
});

test('start: the server settings replace the cache', () => {
  const ls = mem({ ap: '{"old":1}', fx: '{"sym":"X"}' });
  mk(ls, server({ settings: { ap: { new: 1 }, asc: false } }));
  assert.equal(ls.o.ap, '{"new":1}');
  assert.equal(ls.o.asc, 'false');
  assert.equal(ls.o.fx, '{"sym":"X"}'); // not a synced key: untouched
});

test('start: a key the server has never seen is sent once (move from localStorage-only versions)', async () => {
  const ls = mem({ ind: '[{"t":"ema"}]', dbar: '{"x":1}' });
  const srv = server({ settings: { ap: { a: 1 } } });
  mk(ls, srv);
  await sleep(40);
  assert.deepEqual(srv.puts.map((p) => p[1].set), [{ ind: [{ t: 'ema' }] }]); // dbar is per device
  assert.equal(ls.o['sync.dirty'], '[]');
});

test('start: a change this browser could not send yet beats the server copy and is sent again', async () => {
  const ls = mem({ ap: '{"mine":1}', 'sync.dirty': '["ap"]' });
  const srv = server({ settings: { ap: { theirs: 1 } } });
  mk(ls, srv);
  assert.equal(ls.o.ap, '{"mine":1}');
  await sleep(40);
  assert.deepEqual(srv.settings.ap, { mine: 1 });
});

test('start: the server did not answer (no boot data): the cache is used, dirty keys are retried', async () => {
  const ls = mem({ ap: '{"mine":1}', 'sync.dirty': '["ap"]' });
  const srv = server();
  create({ ls, request: srv.request, boot: null, from: 'me', delay: 5 });
  assert.equal(ls.o.ap, '{"mine":1}');
  await sleep(40);
  assert.deepEqual(srv.settings.ap, { mine: 1 });
});

test('write: cache at once, one request later, repeated writes coalesce', async () => {
  const ls = mem(), srv = server(), st = mk(ls, srv);
  st.write('ap', { a: 1 }); st.write('ap', { a: 2 }); st.write('ap', { a: 3 });
  assert.equal(ls.o.ap, '{"a":3}');
  assert.deepEqual(st.dirty(), ['ap']);
  await sleep(40);
  assert.equal(srv.puts.length, 1);
  assert.deepEqual(srv.puts[0], ['/api/store/settings', { set: { ap: { a: 3 } }, from: 'me' }]);
  assert.deepEqual(st.dirty(), []);
});

test('write: drawings go to their symbol; a key that is not synced never leaves the browser', async () => {
  const ls = mem(), srv = server(), st = mk(ls, srv);
  st.write('dr:OANDA.EURUSD', [{ type: 'hline' }]); st.write('dbar', { x: 1 }); st.write('wlui', 1);
  await sleep(40);
  assert.deepEqual(srv.puts.map((p) => p[0]), ['/api/store/drawings']);
  assert.deepEqual(srv.drawings['OANDA.EURUSD'], [{ type: 'hline' }]);
  assert.equal(ls.o.dbar, '{"x":1}');
});

test('write: a failing server keeps the key dirty, warns once, and retries until it works', async () => {
  const ls = mem(), srv = server({ fail: true }); let warned = 0;
  const st = mk(ls, srv, { onError: () => warned++ });
  st.write('ap', { a: 1 });
  await sleep(80);
  assert.deepEqual(st.dirty(), ['ap']);
  assert.equal(warned, 1);
  assert.equal(ls.o['sync.dirty'], '["ap"]'); // survives a reload
  srv.fail = false;
  await sleep(60);
  assert.deepEqual(srv.settings.ap, { a: 1 });
  assert.deepEqual(st.dirty(), []);
});

test('write: a value changed while its request was out is sent again', async () => {
  const ls = mem(); const srv = server();
  const slow = srv.request; srv.request = async (u, o) => { if (o) await sleep(15); return slow(u, o); };
  const st = mk(ls, srv);
  st.write('ap', { a: 1 });
  await sleep(10); // request is in flight
  st.write('ap', { a: 2 });
  await sleep(80);
  assert.deepEqual(srv.settings.ap, { a: 2 });
  assert.deepEqual(st.dirty(), []);
});

test('write: a full cache does not stop the server copy', async () => {
  const ls = mem(); const srv = server();
  const real = ls.setItem; ls.setItem = (k, v) => { if (k === 'ap') throw new Error('quota'); real(k, v); };
  const st = mk(ls, srv);
  st.write('ap', { a: 1 }); // the cache refuses it
  await sleep(40);
  // nothing in the cache to send: the key is dropped, not stuck forever
  assert.deepEqual(st.dirty(), []);
});

test('leave: sends what is pending with the beacon, and keeps it pending until a request succeeds', async () => {
  const ls = mem(), srv = server(), sent = [];
  const st = mk(ls, srv, { beacon: (u, t) => sent.push([u, JSON.parse(t)]), delay: 1000 });
  st.write('asc', false);
  st.leave();
  assert.deepEqual(sent, [['/api/store/settings', { set: { asc: false }, from: 'me' }]]);
  assert.deepEqual(st.pending(), ['asc']);
  await sleep(40); // the retry timer (20 ms) delivers it by request
  assert.deepEqual(st.dirty(), []);
});

test('write while the page is hidden goes out at once (the modules save in their own pagehide handlers)', () => {
  const ls = mem(), srv = server(), sent = [];
  const st = mk(ls, srv, { beacon: (u, t) => sent.push(JSON.parse(t)), hidden: () => true, delay: 1000 });
  st.write('dr:OANDA.EURUSD', [{ type: 'hline' }]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sym, 'OANDA.EURUSD');
});

test('pull: the server copy replaces the cache and says so; the same copy says nothing', async () => {
  const ls = mem({ 'dr:OANDA.EURUSD': '[]' }), srv = server({ drawings: { 'OANDA.EURUSD': [{ type: 'a' }] } }), st = mk(ls, srv);
  assert.deepEqual(await st.pull('dr:OANDA.EURUSD'), { changed: true, found: true });
  assert.equal(ls.o['dr:OANDA.EURUSD'], '[{"type":"a"}]');
  assert.deepEqual(await st.pull('dr:OANDA.EURUSD'), { changed: false, found: true });
});

test('pull: never saved on the server -> our local drawings are sent (migration); nothing local -> nothing sent', async () => {
  const ls = mem({ 'dr:OANDA.EURUSD': '[{"type":"a"}]' }), srv = server(), st = mk(ls, srv);
  assert.deepEqual(await st.pull('dr:OANDA.EURUSD'), { changed: false, found: true }); // ours exists: it is sent
  assert.deepEqual(await st.pull('dr:OANDA.GBPUSD'), { changed: false, found: false }); // nowhere: a new board
  await sleep(40);
  assert.deepEqual(srv.drawings, { 'OANDA.EURUSD': [{ type: 'a' }] });
});

test('pull: an unsent local edit is never overwritten', async () => {
  const ls = mem(), srv = server({ drawings: { 'OANDA.EURUSD': [{ type: 'server' }] } }), st = mk(ls, srv, { delay: 1000 });
  st.write('dr:OANDA.EURUSD', [{ type: 'mine' }]);
  assert.deepEqual(await st.pull('dr:OANDA.EURUSD'), { changed: false, found: true });
  assert.equal(ls.o['dr:OANDA.EURUSD'], '[{"type":"mine"}]');
});

test('pull: a server error changes nothing', async () => {
  const ls = mem({ 'dr:OANDA.EURUSD': '[1]' }), srv = server({ fail: true }), st = mk(ls, srv);
  assert.deepEqual(await st.pull('dr:OANDA.EURUSD'), { changed: false, found: null }); // could not ask: nothing is concluded
  assert.equal(ls.o['dr:OANDA.EURUSD'], '[1]');
});

test('remote: another device saved drawings -> cache updated and the page told; our own echo is ignored', async () => {
  const ls = mem({ 'dr:OANDA.EURUSD': '[]' }), srv = server({ drawings: { 'OANDA.EURUSD': [{ type: 'a' }] } }), told = [];
  const st = mk(ls, srv, { onRemote: (w, x) => told.push([w, x]) });
  await st.remote({ store: 'drawings', sym: 'OANDA.EURUSD', from: 'me' });
  assert.deepEqual(told, []);
  await st.remote({ store: 'drawings', sym: 'OANDA.EURUSD', from: 'phone' });
  assert.deepEqual(told, [['drawings', 'OANDA.EURUSD']]);
  assert.equal(ls.o['dr:OANDA.EURUSD'], '[{"type":"a"}]');
});

test('remote: settings from another device update the cache except keys we have unsent changes for', async () => {
  const ls = mem({ ap: '{"mine":1}', ind: '[]' }), srv = server({ settings: { ap: { a: 1 }, ind: [{ t: 'x' }] } }), told = [];
  const st = mk(ls, srv, { onRemote: (w, x) => told.push([w, x]), delay: 1000 });
  st.write('ap', { mine: 2 });
  srv.settings.ap = { theirs: 1 }; srv.settings.ind = [{ t: 'y' }];
  await st.remote({ store: 'settings', from: 'phone' });
  assert.equal(ls.o.ap, '{"mine":2}');
  assert.equal(ls.o.ind, '[{"t":"y"}]');
  assert.deepEqual(told, [['settings', ['ind']]]);
});

test('boards: one symbol on two sources are two separate drawings keys, both synced', async () => {
  const ls = mem(), srv = server(), st = mk(ls, srv);
  st.write('dr:EXNESS.XAUUSD', [{ type: 'a' }]); st.write('dr:OANDA.XAUUSD', [{ type: 'b' }]);
  await sleep(40);
  assert.deepEqual(srv.puts.map((p) => p[1].sym).sort(), ['EXNESS.XAUUSD', 'OANDA.XAUUSD']);
  assert.deepEqual(srv.drawings['EXNESS.XAUUSD'], [{ type: 'a' }]);
  assert.deepEqual(srv.drawings['OANDA.XAUUSD'], [{ type: 'b' }]);
});

test('peek: reads any board without touching the cache; offline it falls back to this browser; none is null', async () => {
  const ls = mem({ 'dr:OANDA.XAUUSD': '[{"type":"cached"}]' }), srv = server({ drawings: { 'EXNESS.XAUUSD': [{ type: 'a' }] } }), st = mk(ls, srv);
  assert.deepEqual(await st.peek('EXNESS.XAUUSD'), [{ type: 'a' }]);
  assert.equal(ls.o['dr:EXNESS.XAUUSD'], undefined);
  assert.equal(await st.peek('GBPUSD'), null);
  srv.fail = true;
  assert.deepEqual(await st.peek('OANDA.XAUUSD'), [{ type: 'cached' }]);
  assert.equal(await st.peek('NOPE.XAUUSD'), null);
});

test('boards: asks the server; offline it lists every board this browser cached', async () => {
  const ls = mem({ 'dr:OANDA.XAUUSD': '[{"type":"hline"},{"type":"hline"},{"type":"rect"}]', 'dr:XAUUSD': '[{"type":"fib"}]', 'dr:OANDA.EURUSD': '[{"type":"x"}]', 'dr:DERIV.XAUUSD': '[]', dbar: '{}' });
  const srv = server(); srv.request = async (u) => { if (srv.fail) throw new Error('503'); return { boards: [{ id: 'EXNESS.XAUUSD', src: 'EXNESS', count: 2, types: {}, updated: 5 }] }; };
  const st = create({ ls, keys: () => Object.keys(ls.o), request: srv.request, boot: null, from: 'me' });
  assert.deepEqual((await st.boards()).map((b) => b.id), ['EXNESS.XAUUSD']);
  srv.fail = true;
  const off = await st.boards();
  assert.deepEqual(off.map((b) => [b.id, b.src, b.sym, b.count]).sort(), [['OANDA.EURUSD', 'OANDA', 'EURUSD', 1], ['OANDA.XAUUSD', 'OANDA', 'XAUUSD', 3]]); // empty boards left out
  assert.deepEqual(off.find((b) => b.id === 'OANDA.XAUUSD').types, { hline: 2, rect: 1 });
});

test('start: the old shared sets and their records are removed from this browser and never sent', async () => {
  const ls = mem({ 'dr:XAUUSD': '[{"type":"old"}]', drclaim: '{}', 'dr:OANDA.XAUUSD': '[{"type":"mine"}]', 'sync.dirty': '["dr:XAUUSD","drclaim"]' });
  ls.removeItem = (k) => { delete ls.o[k]; };
  const sent = [];
  create({ ls, keys: () => Object.keys(ls.o), request: async (u, o) => { sent.push(o?.body || u); return {}; }, boot: { rev: 1, data: {} }, from: 'me', delay: 5 });
  await sleep(30);
  assert.deepEqual(Object.keys(ls.o).sort(), ['dr:OANDA.XAUUSD', 'sync.dirty']);
  assert.equal(ls.o['sync.dirty'], '[]');
  assert.deepEqual(sent, []);
});

/* ---------- a full browser quota ---------- */
/* A localStorage with a size limit (key + value characters, as browsers count) that can list its keys. */
function quota(limit, init = {}) {
  const o = { ...init };
  const self = { limit };
  const size = () => Object.entries(o).reduce((n, [k, v]) => n + k.length + v.length, 0);
  return Object.assign(self, {
    o, size, keys: () => Object.keys(o), getItem: (k) => (k in o ? o[k] : null), removeItem: (k) => { delete o[k]; },
    setItem: (k, v) => { if (size() - (k in o ? k.length + o[k].length : 0) + k.length + String(v).length > self.limit) throw new Error('QuotaExceededError'); o[k] = String(v); },
  });
}
const board = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: String(i), type: 'trend', pts: [] })));
const qk = (ls, srv, extra = {}) => mk(ls, srv, { keys: ls.keys, ...extra });
const stuck = () => ({ ...server(), request: () => new Promise(() => {}) }); // never answers: unsent changes stay unsent and nothing retries

test('quota: a new board that does not fit is still sent to the server and read back', async () => {
  const ls = quota(400, { junk: 'x'.repeat(380) }), srv = server(), warned = [];
  const st = qk(ls, srv, { onQuota: (w) => warned.push(w) });
  const items = [{ id: 'a', type: 'trend', pts: [], note: 'n'.repeat(100) }];
  st.write('dr:OANDA.XAUUSD', items);
  assert.equal(ls.o['dr:OANDA.XAUUSD'], undefined); // the browser refused it
  assert.deepEqual(st.read('dr:OANDA.XAUUSD', null), items); // but this visit still reads it
  assert.ok(st.held().includes('dr:OANDA.XAUUSD')); // (the unsent-keys list is held too: there is no room for it either)
  await sleep(40);
  assert.deepEqual(srv.drawings['OANDA.XAUUSD'], items); // this was silently dropped before
  assert.deepEqual(st.dirty(), []);
  assert.deepEqual(warned, ['full']);
  delete ls.o.junk; await st.flush(); // room appeared: the held value is stored again
  assert.equal(ls.o['dr:OANDA.XAUUSD'], JSON.stringify(items));
  assert.deepEqual(st.held(), []);
});

test('quota: an update that does not fit reaches the server with the new value, not the old one', async () => {
  const ls = quota(200, { ap: '{"v":1}' }), srv = server(), st = qk(ls, srv);
  ls.o.junk = 'x'.repeat(200 - ls.size() - 20);
  st.write('ap', { v: 2, pad: 'z'.repeat(60) });
  assert.equal(ls.o.ap, '{"v":1}');
  assert.equal(st.read('ap', null).v, 2);
  await sleep(40);
  assert.equal(srv.settings.ap.v, 2);
});

test('quota: room comes from the least recently used board the server holds, never from unsent or unconfirmed ones', () => {
  const val = JSON.stringify(['x'.repeat(296)]); // 300 characters of valid JSON (a board is sent as parsed JSON)
  const ls = quota(1e9, {
    'dr:X.A': val, 'dr:X.B': val, 'dr:X.C': val, 'dr:X.D': val,
    'dr.use': JSON.stringify({ 'X.A': [1, 1], 'X.B': [2, 1] }), // A, B: on the server; C: unknown; D: unsent
    'sync.dirty': '["dr:X.D"]',
  });
  ls.limit = ls.size() + 50; // full: only evicting a board makes room for the 250-character value
  const st = qk(ls, stuck(), { now: () => 1e9 });
  assert.equal(st.save('fx', JSON.stringify({ pad: 'p'.repeat(250) })), true);
  assert.deepEqual(Object.keys(ls.o).filter(isDr), ['dr:X.B', 'dr:X.C', 'dr:X.D']); // only A, the oldest confirmed one, went
});

test('quota: with nothing safe to drop the value is held and the person is told once', () => {
  const ls = quota(700, { 'dr:X.D': JSON.stringify(['x'.repeat(296)]), 'sync.dirty': '["dr:X.D"]', junk: 'j'.repeat(300) }), warned = [];
  const st = qk(ls, stuck(), { onQuota: (w) => warned.push(w) });
  assert.equal(st.save('fx', 'f'.repeat(200)), false);
  assert.equal(st.save('wlui', 'w'.repeat(200)), false);
  assert.ok(ls.o['dr:X.D']); // the unsent board is untouched
  assert.deepEqual(warned, ['full']);
});

test('trim: keeps the latest boards, drops the oldest the server holds, never an unsent one', () => {
  const ls = quota(1e6, { 'dr.use': JSON.stringify({ 'X.A': [10, 1], 'X.B': [20, 1], 'X.C': [30, 1], 'X.D': [40, 1], 'X.E': [50, 1] }), 'sync.dirty': '["dr:X.F"]' });
  for (const id of 'ABCDEF') ls.o[`dr:X.${id}`] = '[]';
  const st = qk(ls, stuck(), { keepBoards: 3 });
  assert.equal(st.trim(), 3);
  assert.deepEqual(Object.keys(ls.o).filter(isDr).sort(), ['dr:X.D', 'dr:X.E', 'dr:X.F']);
  assert.equal(st.trim(), 0); // nothing else is allowed to go
});

test('housekeep: learns from the server which cached boards are safe to drop, then trims', async () => {
  const ls = quota(1e6, { 'dr:X.A': board(2), 'dr:X.B': board(2), 'dr:X.C': board(2), 'dr.use': JSON.stringify({ 'X.GONE': [5, 1] }) });
  const srv = server(), listed = [{ id: 'X.A', count: 2 }, { id: 'X.B', count: 3 }]; // B differs in size: not trusted; C is not listed
  const request = (url, o) => (url.endsWith('/drawings/list') ? Promise.resolve({ boards: listed }) : srv.request(url, o));
  const st = create({ ls, keys: ls.keys, request, boot: { rev: 1, data: {} }, from: 'me', delay: 5, keepBoards: 1 });
  await st.housekeep();
  assert.deepEqual(Object.keys(ls.o).filter(isDr).sort(), ['dr:X.B', 'dr:X.C']); // only A was provably on the server
  assert.ok(!('X.GONE' in JSON.parse(ls.o['dr.use']))); // the use index forgets boards that are no longer cached
});

test('housekeep: without an answer from the server nothing unknown is dropped', async () => {
  const ls = quota(1e6, { 'dr:X.A': board(1), 'dr:X.B': board(1) });
  const st = create({ ls, keys: ls.keys, request: async () => { throw new Error('503'); }, boot: null, from: 'me', keepBoards: 1 });
  await st.housekeep();
  assert.equal(Object.keys(ls.o).filter(isDr).length, 2);
});

test('housekeep: warns once the cache is over 80% full; usage counts keys and values', async () => {
  const ls = quota(1000, { a: 'x'.repeat(850) }), warned = [];
  const st = qk(ls, server(), { onQuota: (w) => warned.push(w), limit: 1000 });
  assert.deepEqual(st.usage(), { used: ls.size(), limit: 1000, boards: 0, held: 0 });
  assert.ok(ls.size() > 851); // the 'a' key and value, and the unsent-keys list
  await st.housekeep();
  assert.deepEqual(warned, ['near']);
});

test('a board read, written or pulled is marked as used; a flushed or pulled one as held by the server', async () => {
  const ls = quota(1e6), srv = server({ drawings: { 'X.P': [{ id: '1', type: 'trend' }] } });
  let t = 100; const st = qk(ls, srv, { now: () => (t += 100000) });
  st.write('dr:X.W', [{ id: '1', type: 'trend' }]);
  assert.deepEqual(JSON.parse(ls.o['dr.use'])['X.W'][1], 0); // unsent yet
  await sleep(40);
  assert.equal(JSON.parse(ls.o['dr.use'])['X.W'][1], 1);
  await st.pull('dr:X.P');
  assert.equal(JSON.parse(ls.o['dr.use'])['X.P'][1], 1);
});

test('fmt', () => {
  assert.equal(fmt(512), '512 B'); assert.equal(fmt(2048), '2.0 KB'); assert.equal(fmt(5 * 1048576), '5.0 MB'); assert.equal(fmt(50 * 1048576), '50 MB'); assert.equal(fmt(3 * 1073741824), '3.0 GB');
});
