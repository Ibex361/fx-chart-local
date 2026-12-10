import { createPrivateKey, createHash, sign as edSign } from 'node:crypto';
import { WebSocket } from 'ws';
import { norm, fail, backoff, tickMs, priority } from './util.js';
import { createLane } from './lane.js';

/* Exness Trading API (read-only use): signed REST for instruments + candles, signed WebSocket for ticks.
   Signing: EXN-DATA = base64url(JSON{api_key, idempotency_key, timestamp, sign_version, method, path, body_hash}),
   EXN-SIGN = base64url(Ed25519 signature of those JSON bytes). Signatures are only valid ~10 s, so every
   request and every WebSocket handshake is signed fresh. */

const TF = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
const EMPTY_BODY_HASH = createHash('sha256').update('').digest('base64url');

function parseKey(text) {
  const t = String(text || '').trim().replace(/\\n/g, '\n'); // .env keeps a PEM on one line as literal \n
  if (t.startsWith('-----BEGIN')) return createPrivateKey(t);
  let seed;
  if (/^[0-9a-fA-F]{64}$/.test(t)) seed = Buffer.from(t, 'hex');
  else if (/^[0-9a-fA-F]{128}$/.test(t)) seed = Buffer.from(t, 'hex').subarray(0, 32);
  else {
    const b = Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (b.length === 32) seed = b; else if (b.length === 64) seed = b.subarray(0, 32);
  }
  if (!seed) throw new Error('EXNESS_PRIVATE_KEY must be a PEM, a 64/128-char hex key or a base64 seed');
  // PKCS#8 wrapper around a raw 32-byte Ed25519 seed
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

const baseUrl = (u) => (u ? (/^https?:\/\//i.test(u) ? u : `https://${u}`).replace(/\/+$/, '') : '');
const qs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

/* One request queue and one result cache per Exness account, shared by every source built on it ("Exness" and
   "Exness + history"): the rate limit belongs to the account, not to the source, so two separate queues could
   together exceed it. */
const lanes = new Map();
const laneOf = (account, gap) => {
  if (!lanes.has(account)) lanes.set(account, { lane: createLane({ gap }), recent: new Map() });
  return lanes.get(account);
};

export default function exness({ env, emit, status, log }) {
  const { EXNESS_API_KEY: apiKey, EXNESS_PRIVATE_KEY, EXNESS_ACCOUNT_ID: account } = env;
  const gateway = baseUrl(env.EXNESS_GATEWAY_URL);
  const PAGE = Math.max(50, +env.EXNESS_MAX_CANDLES || 500); // candles requested per call
  const configured = !!(apiKey && EXNESS_PRIVATE_KEY && account && (gateway || env.EXNESS_ACCESS_POINT));
  let key, host = baseUrl(env.EXNESS_ACCESS_POINT), ready = false, ws, wsTimer, hb, lastSeen = 0, retry = 0;
  const map = new Map(), rev = new Map(), want = new Set();

  function headers(method, path) {
    const timestamp = Date.now();
    const data = Buffer.from(JSON.stringify({
      api_key: apiKey, idempotency_key: '', timestamp, sign_version: 1,
      method, path, body_hash: EMPTY_BODY_HASH,
    }));
    return {
      'EXN-API-KEY': apiKey, 'EXN-IDEMPOTENCY-KEY': '', 'EXN-TIMESTAMP': String(timestamp), 'EXN-SIGN-VERSION': '1',
      'EXN-DATA': data.toString('base64url'), 'EXN-SIGN': edSign(null, data, key).toString('base64url'),
    };
  }

  /* Exness rate-limits requests (HTTP 429), so candle calls go through one queue per account with a small gap (see
     lane.js: live syncs and first paints go before prefetch and older-bars pages), retry politely when told to
     wait, and identical recent requests are shared. */
  const GAP = +env.EXNESS_MIN_GAP_MS || 400;
  const { lane, recent } = laneOf(account, GAP); // recent: key -> { t, p, ticket } : shares identical bars() calls made within a few seconds
  async function getPaced(base, path, ticket) {
    for (let i = 0; ; i++) {
      try { return await lane.run(() => get(base, path), ticket); } catch (e) {
        if (e.status !== 429 || i >= 4) throw e.status === 429 ? Object.assign(e, { status: 503 }) : e; // 503 makes the page retry on its own
        const wait = Math.max(e.retryAfter || 0, 1000 * 2 ** i);
        log(`rate limited, waiting ${wait} ms`);
        lane.hold(wait);
      }
    }
  }

  async function get(base, path) {
    const r = await fetch(base + path, { headers: headers('GET', path), signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { /* non-JSON body */ }
    if (!r.ok || !j) {
      // An HTML page means we reached a website or firewall, not the API: show status + title, not the markup
      const title = text.match(/<title>([^<]*)/i)?.[1]?.trim();
      const body = title ? `got a web page ("${title}")` : (j?.error_message && j.error_message + (j.description ? ' - ' + j.description : '')) || text.replace(/\s+/g, ' ').slice(0, 160) || 'empty reply';
      const hint = r.status === 401 || j?.code === 1001 ? ' (check the key, and that the phone clock is correct)' : '';
      throw Object.assign(fail(`Exness: HTTP ${r.status} from ${new URL(base).host}${path.split('?')[0]}: ${body}${j?.code ? ' [' + j.code + ']' : ''}${hint}`, r.status === 429 ? 429 : 502), { retryAfter: (+r.headers.get('retry-after') || 0) * 1000 });
    }
    return j;
  }

  async function init() {
    try {
      key ||= parseKey(EXNESS_PRIVATE_KEY);
      // Discovery is rate limited: resolve the account's Access Point once and keep it
      host ||= baseUrl((await get(gateway, `/v1/trading/access-point?${qs({ account_id: account })}`)).access_point);
      if (!host) throw new Error('discovery returned no access_point');
      const list = (await get(host, `/v1/configuration/accounts/${account}/instruments`)).instruments || [];
      map.clear(); rev.clear();
      for (const n of list) { const k = norm(n); map.set(k, n); rev.set(n, k); }
      ready = true; retry = 0;
      log(`ready: ${map.size} instruments, account ${account}`);
      get(host, `/v1/configuration/accounts/${account}/limits`).then((l) => log('limits:', JSON.stringify(l).slice(0, 700))).catch(() => {});
      connect();
    } catch (e) {
      console.error('[exness] setup failed:', e.message);
      setTimeout(init, Math.max(5000, backoff(retry++)));
    }
  }

  const send = (type, names) => {
    if (ws?.readyState !== WebSocket.OPEN || !names.length) return;
    ws.send(JSON.stringify({ id: crypto.randomUUID(), [type]: { event: 'ticks', instruments: names } }));
  };
  const natives = () => [...want].map((s) => map.get(s)).filter(Boolean);

  function connect() {
    clearTimeout(wsTimer);
    const path = `/v1/server-events/accounts/${account}/ws/ticks`;
    const c = (ws = new WebSocket(host.replace(/^http/i, 'ws') + path, {
      headers: headers('GET', path),
      // Exness answers with a Sec-WebSocket-Protocol we never asked for, which ws rejects: drop it before ws checks
      finishRequest: (req) => { req.prependListener('upgrade', (res) => { delete res.headers['sec-websocket-protocol']; }); req.end(); },
    }));
    c.on('open', () => { lastSeen = Date.now(); retry = 0; status(true); send('subscribe', natives()); });
    c.on('message', (d) => {
      lastSeen = Date.now();
      let m; try { m = JSON.parse(d); } catch { return; }
      if (m.error_message) return log('ws:', m.error_message);
      const sym = rev.get(m.instrument), b = +m.bid;
      if (sym && b > 0) emit(sym, b, +m.ask > 0 ? +m.ask : b, tickMs(m.timestamp));
    });
    c.on('pong', () => { lastSeen = Date.now(); });
    c.on('error', (e) => log('ws:', e.message));
    c.on('close', () => {
      if (c !== ws) return;
      status(false);
      wsTimer = setTimeout(connect, Math.max(2000, backoff(retry++)));
      wsTimer.unref?.(); // like hb: never the reason a process (a test, a tool) cannot exit
    });
  }
  hb = setInterval(() => {
    if (ws?.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastSeen > 45000) return ws.terminate();
    ws.ping();
  }, 15000);
  hb.unref?.();

  let rawShown = 0;
  async function fetchBars(sym, tf, to, count, latest, ticket) {
    const name = map.get(sym), sec = TF[tf];
    if (!name || !sec) throw fail('Unknown symbol or timeframe', 400);
    // "to" is exclusive; for the latest bars nudge it past now so the forming candle is included
    let hi = latest ? Date.now() + sec * 1000 : to;
    const out = new Map();
    let empty = 0;
    // Page backwards in exact-size windows (from inclusive, to exclusive) so no call spans more than PAGE
    // candles. Weekends/holidays return empty windows, so keep going across ~4 days of them; a big
    // window (D1/W1/H4) that comes back empty means the start of history, so stop at once.
    for (let page = 0; page < 40 && out.size < count; page++) {
      const n = Math.max(50, Math.min(PAGE, count - out.size + 20)), lo = hi - n * sec * 1000;
      if (empty >= Math.ceil((4 * 86400) / (n * sec))) break;
      const q = qs({ instrument: name, timeframe: tf, price_type: 'bid', from: new Date(lo).toISOString(), to: new Date(hi).toISOString() });
      const { candles = [] } = await getPaced(host, `/v1/market-data/accounts/${account}/candles?${q}`, ticket);
      empty = candles.length ? 0 : empty + 1;
      if (env.EXNESS_RAW && candles.length && rawShown++ < 4) log(`raw ${tf} candle as sent: ${JSON.stringify(candles.at(-1))}`); // for tools/exness-raw.mjs
      for (const c of candles) {
        const t = Math.floor(Date.parse(c.time) / 1000), o = c.bid || c;
        if (Number.isFinite(t) && +o.open > 0) out.set(t, { time: t, open: +o.open, high: +o.high, low: +o.low, close: +o.close, volume: +c.volume || 0 });
      }
      hi = lo;
    }
    return [...out.values()].sort((a, b) => a.time - b.time).slice(-count);
  }

  const need = () => { if (!ready) throw fail('Connecting to Exness…', 503); };
  return {
    id: 'exness', label: 'Exness', volume: true, tickVolume: false, tfs: Object.keys(TF), // its volume is ~2x the ticks we receive
    configured,
    start: init,
    ready: () => ready,
    async symbols() { need(); return [...map.keys()].sort(); },
    bars(sym, tf, to, count) {
      need();
      const latest = to >= Date.now() - 5000, k = `${sym}|${tf}|${count}|${latest ? 'latest' : to}`, hit = recent.get(k);
      const prio = priority(); // 'low' for prefetch and older-bars pages, see util.js
      if (hit && Date.now() - hit.t < (latest ? 3000 : 60000)) {
        if (prio === 'high') hit.ticket.prio = 'high'; // someone is now waiting on a job that was started as background work
        return hit.p;
      }
      const ticket = { prio }, p = fetchBars(sym, tf, to, count, latest, ticket);
      recent.set(k, { t: Date.now(), p, ticket });
      p.catch(() => recent.delete(k));
      for (const [kk, v] of recent) if (Date.now() - v.t > 60000) recent.delete(kk);
      return p;
    },
    watch(sym) { want.add(sym); if (map.has(sym)) send('subscribe', [map.get(sym)]); },
    unwatch(sym) { want.delete(sym); if (map.has(sym)) send('unsubscribe', [map.get(sym)]); },
  };
}
