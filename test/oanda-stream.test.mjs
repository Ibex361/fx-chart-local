import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import oanda from '../providers/oanda.js';

/* A pretend OANDA: the instrument list, and a pricing stream that sends a price for each requested instrument every
   20 ms. Every stream request is recorded (its instruments, when it came, whether it is still open). `plan` lets a
   test make the next streams slow to start (delay, ms) or fail (status). */
const conns = [], plan = [];
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/v3/accounts/A/instruments') return send({ instruments: ['EUR_USD', 'XAU_USD', 'GBP_USD', 'USD_JPY'].map((name) => ({ name })) });
  if (u.pathname === '/v3/accounts/A/pricing/stream') {
    const list = u.searchParams.get('instruments').split(','), c = { list, at: Date.now(), open: true, closedAt: 0 }, p = plan.shift() || {};
    conns.push(c);
    req.on('close', () => { c.open = false; c.closedAt = Date.now(); });
    return setTimeout(() => {
      if (!c.open) return;
      if (p.status) { res.writeHead(p.status); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      const tick = () => { for (const i of list) res.write(JSON.stringify({ type: 'PRICE', instrument: i, time: String(Date.now() / 1000), bids: [{ price: '1.1' }], asks: [{ price: '1.1002' }] }) + '\n'); };
      tick(); const iv = setInterval(() => (c.open ? tick() : clearInterval(iv)), 20);
      if (p.endAfter) setTimeout(() => { clearInterval(iv); res.end(); }, p.endAfter);
    }, p.delay || 0);
    return;
  }
  res.writeHead(404); res.end('{}');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.closeAllConnections(); srv.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 3000) => { for (let t = 0; t < ms; t += 10) { if (f()) return true; await sleep(10); } return false; };

async function make(extra = {}) {
  conns.length = 0; plan.length = 0;
  const ticks = [], states = [], logs = [];
  const p = oanda({ env: { OANDA_TOKEN: 't', OANDA_ACCOUNT_ID: 'A', OANDA_API_URL: base, OANDA_STREAM_URL: base, OANDA_MIN_GAP_MS: '100', OANDA_RETRY_MS: '150', ...extra },
    emit: (sym, b, a, ts) => ticks.push({ sym, at: Date.now() }), status: (v) => states.push(v), log: (...m) => logs.push(m.join(' ')) });
  p.start();
  assert.ok(await until(() => p.ready()), 'ready');
  return { p, ticks, states, logs, last: (sym) => ticks.filter((t) => t.sym === sym).at(-1)?.at };
}
const open = () => conns.filter((c) => c.open);

test('oanda: a switch of symbol is one new stream (release and watch in the same turn), with exactly the watched symbols', async () => {
  const { p, ticks } = await make();
  p.watch('EURUSD');
  assert.ok(await until(() => ticks.some((t) => t.sym === 'EURUSD')));
  p.unwatch('EURUSD'); p.watch('XAUUSD'); // what the server does on a switch
  assert.ok(await until(() => ticks.some((t) => t.sym === 'XAUUSD')));
  await sleep(100);
  assert.equal(conns.length, 2, 'one stream for the first symbol, one for the switch');
  assert.deepEqual(conns[1].list, ['XAU_USD'], 'no extras kept');
  assert.deepEqual(open().map((c) => c.list), [['XAU_USD']], 'the old stream is closed');
});

test('oanda: the old stream keeps delivering until the new one speaks, so a symbol that stays has no gap', async () => {
  const { p, ticks } = await make();
  p.watch('EURUSD');
  assert.ok(await until(() => ticks.some((t) => t.sym === 'EURUSD')));
  plan.push({ delay: 400 }); // the next stream is slow to answer
  p.watch('XAUUSD');
  assert.ok(await until(() => conns.length === 2));
  const t0 = Date.now();
  await sleep(300); // inside the slow start
  assert.equal(conns[0].open, true, 'old stream still open while the new one has not spoken');
  const during = ticks.filter((t) => t.sym === 'EURUSD' && t.at > t0).length;
  assert.ok(during >= 8, `EURUSD kept flowing during the handover (${during} ticks in 300 ms)`);
  assert.ok(await until(() => ticks.some((t) => t.sym === 'XAUUSD')));
  assert.ok(await until(() => !conns[0].open), 'old stream closed once the new one spoke');
  // and nothing arrives twice: for a while after the handover only one stream is open
  assert.equal(open().length, 1);
  assert.deepEqual(open()[0].list, ['EUR_USD', 'XAU_USD']);
});

test('oanda: a symbol nobody watches is not delivered, even while its stream is still the active one', async () => {
  const { p, ticks } = await make();
  p.watch('EURUSD'); p.watch('XAUUSD');
  assert.ok(await until(() => ticks.some((t) => t.sym === 'XAUUSD')));
  plan.push({ delay: 300 });
  p.unwatch('XAUUSD'); // the old stream still carries it for 300 ms
  const t0 = Date.now();
  await sleep(250);
  assert.equal(ticks.filter((t) => t.sym === 'XAUUSD' && t.at > t0).length, 0);
  assert.ok(ticks.filter((t) => t.sym === 'EURUSD' && t.at > t0).length > 5);
});

test('oanda: a change while a stream is still opening replaces it; only the newest list ends up open', async () => {
  const { p, ticks } = await make();
  p.watch('EURUSD');
  assert.ok(await until(() => ticks.length > 0));
  plan.push({ delay: 500 });
  p.watch('XAUUSD');
  assert.ok(await until(() => conns.length === 2));
  p.watch('GBPUSD'); // while the XAUUSD stream is still opening
  assert.ok(await until(() => ticks.some((t) => t.sym === 'GBPUSD')));
  await sleep(150);
  assert.equal(conns[1].open, false, 'the superseded attempt was dropped');
  assert.deepEqual(open().map((c) => c.list), [['EUR_USD', 'GBP_USD', 'XAU_USD']]);
});

test('oanda: new streams start at least the minimum gap apart', async () => {
  const { p, ticks } = await make();
  p.watch('EURUSD');
  assert.ok(await until(() => ticks.length > 0));
  for (const s of ['XAUUSD', 'GBPUSD', 'USDJPY']) { p.watch(s); await sleep(5); }
  await sleep(500);
  for (let i = 1; i < conns.length; i++) assert.ok(conns[i].at - conns[i - 1].at >= 95, `streams ${i - 1} and ${i} were ${conns[i].at - conns[i - 1].at} ms apart`);
  assert.deepEqual(open().map((c) => c.list.length), [4]);
});

test('oanda: a new stream that fails leaves the working one alone and is tried again', async () => {
  const { p, ticks, states, logs } = await make({ OANDA_RETRY_MS: '600' }); // long enough to look at the old stream before the retry replaces it, even on a busy machine
  p.watch('EURUSD');
  assert.ok(await until(() => ticks.length > 0));
  plan.push({ status: 500 });
  p.watch('XAUUSD');
  assert.ok(await until(() => logs.some((l) => /HTTP 500/.test(l))));
  assert.equal(conns[0].open, true, 'the old stream was not closed because of the failure');
  assert.deepEqual(states.filter((v) => v === false), [], 'still connected, so no "down" status');
  assert.ok(await until(() => ticks.some((t) => t.sym === 'XAUUSD')), 'the retry worked');
  assert.ok(await until(() => open().length === 1), 'the old stream is closed once the retry took over');
  assert.deepEqual(open().map((c) => c.list), [['EUR_USD', 'XAU_USD']]);
});

test('oanda: when the stream in use ends by itself the source is down, then a stream with the same symbols comes back', async () => {
  const { p, ticks, states } = await make();
  plan.push({ endAfter: 200 });
  p.watch('EURUSD');
  assert.ok(await until(() => states.includes(false)), 'reported down');
  assert.ok(await until(() => conns.length === 2 && ticks.filter((t) => t.at > conns[1].at).length > 0));
  assert.deepEqual(conns[1].list, ['EUR_USD']);
  assert.equal(states.at(-1), true);
});

test('oanda: nothing watched means no stream', async () => {
  const { p, ticks } = await make();
  p.watch('EURUSD');
  assert.ok(await until(() => ticks.length > 0));
  p.unwatch('EURUSD');
  assert.ok(await until(() => open().length === 0));
});
