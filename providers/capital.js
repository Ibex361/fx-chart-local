import { WebSocket } from 'ws';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { norm, fail, backoff, fetchJSON, tickMs, memo, Prices } from './util.js';

const RES = { M1: 'MINUTE', M5: 'MINUTE_5', M15: 'MINUTE_15', M30: 'MINUTE_30', H1: 'HOUR', H4: 'HOUR_4', D1: 'DAY', W1: 'WEEK' };
const SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800 };
const WIN = 900, MAX_PAR = 4; // bars per request window, and windows fetched at once
const stamp = (ms) => new Date(ms).toISOString().slice(0, 19); // Capital.com takes UTC times without the Z
const MAX_STREAM = 40; // documented limit of streamed instruments
const LIST_MS = 24 * 3600e3; // how long the saved market list is reused (downloading it can take about a minute)

export default function capital({ env, emit, status, log }) {
  const { CAPITAL_API_KEY: key, CAPITAL_EMAIL: email, CAPITAL_PASSWORD: password, CAPITAL_ENV } = env;
  const PAR = Math.max(1, Math.min(MAX_PAR, +env.CAPITAL_PAR || MAX_PAR)); // CAPITAL_PAR=1 turns windowed fetching off
  const WS_URL = env.CAPITAL_WS_URL || 'wss://api-streaming-capital.backend-capital.com/connect';
  const BASE = env.CAPITAL_API_URL || (CAPITAL_ENV === 'live' ? 'https://api-capital.backend-capital.com' : 'https://demo-api-capital.backend-capital.com');
  let tok = null, loginP = null, ws, ready = false, wsRetry = 0, corr = 1;
  const map = new Map(), want = new Set();
  const listFile = join(tmpdir(), `fx-chart-capital-markets2-${CAPITAL_ENV === 'live' ? 'live' : 'demo'}.json`);
  const shareSet = new Set(); // readable (screener), but left out of the symbol picker
  const savedList = () => { try { const c = JSON.parse(readFileSync(listFile, 'utf8')); return Date.now() - c.at < LIST_MS && c.epics?.length && c.shares ? c : null; } catch { return null; } };

  // POST /session is limited to 1 request per second, so concurrent callers share one login
  const login = () =>
    (loginP ||= (async () => {
      try {
        const { headers } = await fetchJSON(`${BASE}/api/v1/session`, {
          method: 'POST',
          headers: { 'X-CAP-API-KEY': key, 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: email, password, encryptedPassword: false }),
        });
        tok = { cst: headers.get('cst'), sec: headers.get('x-security-token') };
        return tok;
      } finally { setTimeout(() => (loginP = null), 1100); }
    })());

  async function api(path, again = true) {
    tok ||= await login();
    try {
      const r = await fetchJSON(`${BASE}/api/v1${path}`, { headers: { CST: tok.cst, 'X-SECURITY-TOKEN': tok.sec } });
      if (env.CAPITAL_DEBUG) log(`GET ${path.split('?')[0]} ${(r.ms / 1000).toFixed(1)}s ${(r.bytes / 1024).toFixed(0)} KB`);
      return r.j;
    } catch (e) {
      if (e.status !== 401 || !again) throw e;
      tok = null; ws?.close(); // session expired: log in again and restart the stream with fresh tokens
      return api(path, false);
    }
  }

  const wsSend = (destination, payload) =>
    tok && ws?.readyState === WebSocket.OPEN &&
    ws.send(JSON.stringify({ destination, correlationId: String(corr++), cst: tok.cst, securityToken: tok.sec, ...(payload && { payload }) }));

  /* The stream is only open while something is watched: Capital.com drops an idle connection after about a
     minute, and the measuring tools never need it. */
  function connectWs() {
    const w = (ws = new WebSocket(WS_URL));
    w.on('open', () => {
      wsRetry = 0;
      const epics = [...want].map((s) => map.get(s)).filter(Boolean);
      if (epics.length) wsSend('marketData.subscribe', { epics }); // an empty list makes Capital answer error.null.epic
    });
    w.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.destination === 'quote' && m.payload?.bid) emit(norm(m.payload.epic), m.payload.bid, m.payload.ofr, tickMs(m.payload.timestamp));
      else if (m.status && m.status !== 'OK') log('stream error:', JSON.stringify(m.payload || m));
    });
    w.on('error', (e) => log('socket:', e.message));
    w.on('close', () => {
      if (ws !== w) return;
      if (!want.size) { ws = null; wsRetry = 0; return; } // nobody is watching: reconnect when someone does
      const wait = backoff(wsRetry++);
      log(`stream closed, reconnecting in ${wait / 1000}s`);
      setTimeout(async () => {
        try { tok ||= await login(); connectWs(); } catch (e) { log('stream login failed:', e.message); w.emit('close'); }
      }, wait);
    });
  }

  async function init(retry = 0) {
    try {
      let { epics, shares } = savedList() || {};
      if (epics) login().catch((e) => log('login failed:', e.message)); // list is saved: ready now, log in meanwhile
      else {
        const t0 = Date.now();
        await login();
        const t1 = Date.now();
        const { markets = [] } = await api('/markets');
        const pick = (share) => markets.filter((m) => (m.instrumentType === 'SHARES') === share).map((m) => m.epic);
        epics = pick(false); shares = pick(true);
        try { writeFileSync(listFile, JSON.stringify({ at: Date.now(), epics, shares })); } catch { /* the list is just not saved */ }
        log(`market list: login ${((t1 - t0) / 1000).toFixed(1)}s, download ${((Date.now() - t1) / 1000).toFixed(1)}s`);
      }
      map.clear(); shareSet.clear();
      for (const e of shares) { map.set(norm(e), e); shareSet.add(norm(e)); }
      for (const e of epics) shareSet.delete(norm(e)); // a non-share with the same name wins
      for (const e of epics) map.set(norm(e), e);
      for (const s of want) if (!map.has(s)) want.delete(s); // asked for before the list arrived, but not a Capital.com market
      ready = true; status(true);
      log(`ready: ${map.size} markets`);
      if (want.size) connectWs();
      setInterval(() => { api('/ping').catch(() => {}); wsSend('ping'); }, 8 * 60 * 1000).unref(); // sessions expire after 10 min idle
    } catch (e) {
      console.error('[capital] setup failed:', e.message);
      setTimeout(() => init(retry + 1), backoff(retry));
    }
  }

  async function prices(epic, tf, params) {
    const q = new URLSearchParams({ resolution: RES[tf], ...params });
    let list = [];
    try { ({ prices: list = [] } = await api(`/prices/${epic}?${q}`)); } catch (e) {
      if (e.message !== 'error.prices.not-found') throw e; // before the first bar, Capital.com errors instead of returning an empty list
    }
    return list.map((p) => ({
      time: Math.floor(Date.parse(p.snapshotTimeUTC + 'Z') / 1000),
      open: p.openPrice.bid, high: p.highPrice.bid, low: p.lowPrice.bid, close: p.closePrice.bid,
      volume: p.lastTradedVolume || 0,
    })).sort((a, b) => a.time - b.time);
  }

  const need = () => { if (!ready) throw fail('Connecting to Capital.com…', 503); };
  /* The market list has no decimals; one market's details do: snapshot.decimalPlacesFactor, "number of decimal
     positions for market levels". Asked once per market. */
  const digitsOf = memo(async (epic) => Prices.valid((await api(`/markets/${encodeURIComponent(epic)}`)).snapshot?.decimalPlacesFactor));
  return {
    id: 'capital', label: 'Capital.com', volume: true, tickVolume: true, tfs: Object.keys(RES),
    configured: !!(key && email && password),
    start: init,
    ready: () => ready,
    async symbols(all) { need(); return [...map.keys()].filter((k) => all || !shareSet.has(k)).sort(); },
    digits: (sym) => (ready && map.has(sym) ? digitsOf(map.get(sym)) : null),
    batch: WIN * PAR, // bars the tools and the borrowing code ask for per call
    async bars(sym, tf, to, count) {
      need();
      const epic = map.get(sym);
      if (!RES[tf]) throw fail(`Capital.com has no ${tf} timeframe`, 400);
      if (!epic) throw fail(`No Capital.com market named ${sym}`, 400);
      const past = to && to < Date.now() - 5000;
      const one = () => prices(epic, tf, { max: Math.min(count, 1000), ...(past && { to: stamp(to) }) });
      if (count <= WIN || PAR < 2) return one();
      /* A long download over one connection can be slow (a lossy international path caps each connection), so a big
         request is split into time windows fetched at the same time. A window of WIN bar-lengths of calendar time can
         never hold more than WIN bars, so none is cut off by the 1000-bar limit. */
      const n = Math.min(count, WIN * PAR), hi = past ? to : Date.now(), span = WIN * SEC[tf] * 1000;
      let parts;
      try {
        parts = await Promise.all(Array.from({ length: Math.ceil(n / WIN) }, (_, i) =>
          prices(epic, tf, { max: 1000, from: stamp(hi - (i + 1) * span), to: stamp(hi - i * span) })));
      } catch (e) {
        if (e.status && e.status !== 504) throw e;
        log(`windowed fetch failed (${e.message}); using one request`); // fewer bars than asked is fine: callers page back
        return one();
      }
      const all = new Map();
      for (const part of parts) for (const b of part) all.set(b.time, b);
      return [...all.values()].sort((x, y) => x.time - y.time).slice(-n);
    },
    watch(sym) {
      const epic = map.get(sym);
      if (ready && !epic) return; // not a Capital.com market: nothing to stream
      if (want.size >= MAX_STREAM) return log(`stream limit (${MAX_STREAM}) reached, ignoring ${sym}`);
      want.add(sym);
      if (!ready) return; // init connects the stream once the market list is known
      if (!ws) connectWs();
      else if (epic) wsSend('marketData.subscribe', { epics: [epic] });
    },
    unwatch(sym) {
      if (!want.delete(sym)) return;
      const epic = map.get(sym);
      if (ready && epic) wsSend('marketData.unsubscribe', { epics: [epic] });
      if (!want.size) ws?.close();
    },
  };
}
