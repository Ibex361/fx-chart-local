import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// public/store.js is a browser file; with `module` defined it exports create() instead of touching the page
const m = { exports: {} };
new Function('module', readFileSync(new URL('../public/store.js', import.meta.url), 'utf8'))(m);
const { create, SYNC, isDr } = m.exports;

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
  assert.ok(isDr('dr:EURUSD')); assert.ok(!isDr('dr:eur')); assert.ok(!isDr('dr:')); assert.ok(!isDr('dbar'));
  assert.deepEqual(SYNC, ['ap', 'apt', 'ind', 'asc', 'dopt', 'dfav', 'ddef', 'favs']);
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
  st.write('dr:EURUSD', [{ type: 'hline' }]); st.write('dbar', { x: 1 }); st.write('wlui', 1);
  await sleep(40);
  assert.deepEqual(srv.puts.map((p) => p[0]), ['/api/store/drawings']);
  assert.deepEqual(srv.drawings.EURUSD, [{ type: 'hline' }]);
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
  st.write('dr:EURUSD', [{ type: 'hline' }]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sym, 'EURUSD');
});

test('pull: the server copy replaces the cache and says so; the same copy says nothing', async () => {
  const ls = mem({ 'dr:EURUSD': '[]' }), srv = server({ drawings: { EURUSD: [{ type: 'a' }] } }), st = mk(ls, srv);
  assert.deepEqual(await st.pull('dr:EURUSD'), { changed: true });
  assert.equal(ls.o['dr:EURUSD'], '[{"type":"a"}]');
  assert.deepEqual(await st.pull('dr:EURUSD'), { changed: false });
});

test('pull: never saved on the server -> our local drawings are sent (migration); nothing local -> nothing sent', async () => {
  const ls = mem({ 'dr:EURUSD': '[{"type":"a"}]' }), srv = server(), st = mk(ls, srv);
  assert.deepEqual(await st.pull('dr:EURUSD'), { changed: false });
  assert.deepEqual(await st.pull('dr:GBPUSD'), { changed: false });
  await sleep(40);
  assert.deepEqual(srv.drawings, { EURUSD: [{ type: 'a' }] });
});

test('pull: an unsent local edit is never overwritten', async () => {
  const ls = mem(), srv = server({ drawings: { EURUSD: [{ type: 'server' }] } }), st = mk(ls, srv, { delay: 1000 });
  st.write('dr:EURUSD', [{ type: 'mine' }]);
  assert.deepEqual(await st.pull('dr:EURUSD'), { changed: false });
  assert.equal(ls.o['dr:EURUSD'], '[{"type":"mine"}]');
});

test('pull: a server error changes nothing', async () => {
  const ls = mem({ 'dr:EURUSD': '[1]' }), srv = server({ fail: true }), st = mk(ls, srv);
  assert.deepEqual(await st.pull('dr:EURUSD'), { changed: false });
  assert.equal(ls.o['dr:EURUSD'], '[1]');
});

test('remote: another device saved drawings -> cache updated and the page told; our own echo is ignored', async () => {
  const ls = mem({ 'dr:EURUSD': '[]' }), srv = server({ drawings: { EURUSD: [{ type: 'a' }] } }), told = [];
  const st = mk(ls, srv, { onRemote: (w, x) => told.push([w, x]) });
  await st.remote({ store: 'drawings', sym: 'EURUSD', from: 'me' });
  assert.deepEqual(told, []);
  await st.remote({ store: 'drawings', sym: 'EURUSD', from: 'phone' });
  assert.deepEqual(told, [['drawings', 'EURUSD']]);
  assert.equal(ls.o['dr:EURUSD'], '[{"type":"a"}]');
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
