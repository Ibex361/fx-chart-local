import { WebSocket } from 'ws';
import { norm, fail, backoff, fetchJSON, tickMs } from './util.js';

const RES = { M1: 'MINUTE', M5: 'MINUTE_5', M15: 'MINUTE_15', M30: 'MINUTE_30', H1: 'HOUR', H4: 'HOUR_4', D1: 'DAY', W1: 'WEEK' };
const MAX_STREAM = 40; // documented limit of streamed instruments

export default function capital({ env, emit, status, log }) {
  const { CAPITAL_API_KEY: key, CAPITAL_EMAIL: email, CAPITAL_PASSWORD: password, CAPITAL_ENV } = env;
  const WS_URL = env.CAPITAL_WS_URL || 'wss://api-streaming-capital.backend-capital.com/connect';
  const BASE = env.CAPITAL_API_URL || (CAPITAL_ENV === 'live' ? 'https://api-capital.backend-capital.com' : 'https://demo-api-capital.backend-capital.com');
  let tok = null, loginP = null, ws, ready = false, wsRetry = 0, corr = 1;
  const map = new Map(), want = new Set();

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
      return (await fetchJSON(`${BASE}/api/v1${path}`, { headers: { CST: tok.cst, 'X-SECURITY-TOKEN': tok.sec } })).j;
    } catch (e) {
      if (e.status !== 401 || !again) throw e;
      tok = null; ws?.close(); // session expired: log in again and restart the stream with fresh tokens
      return api(path, false);
    }
  }

  const wsSend = (destination, payload) =>
    tok && ws?.readyState === WebSocket.OPEN &&
    ws.send(JSON.stringify({ destination, correlationId: String(corr++), cst: tok.cst, securityToken: tok.sec, ...(payload && { payload }) }));

  function connectWs() {
    ws = new WebSocket(WS_URL);
    ws.on('open', () => {
      wsRetry = 0;
      const epics = [...want].map((s) => map.get(s)).filter(Boolean);
      if (epics.length) wsSend('marketData.subscribe', { epics }); // an empty list makes Capital answer error.null.epic
    });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.destination === 'quote' && m.payload?.bid) emit(norm(m.payload.epic), m.payload.bid, m.payload.ofr, tickMs(m.payload.timestamp));
      else if (m.status && m.status !== 'OK') log('stream error:', JSON.stringify(m.payload || m));
    });
    ws.on('error', (e) => log('socket:', e.message));
    ws.on('close', () => {
      const wait = backoff(wsRetry++);
      log(`stream closed, reconnecting in ${wait / 1000}s`);
      setTimeout(async () => {
        try { tok ||= await login(); connectWs(); } catch (e) { log('stream login failed:', e.message); ws.emit('close'); }
      }, wait);
    });
  }

  async function init(retry = 0) {
    try {
      await login();
      const { markets = [] } = await api('/markets');
      map.clear();
      for (const m of markets) if (m.instrumentType !== 'SHARES') map.set(norm(m.epic), m.epic);
      for (const s of want) if (!map.has(s)) want.delete(s); // symbols asked for before the market list arrived that Capital.com does not have
      ready = true; status(true);
      log(`ready: ${map.size} markets`);
      connectWs();
      setInterval(() => { api('/ping').catch(() => {}); wsSend('ping'); }, 8 * 60 * 1000); // sessions expire after 10 min idle
    } catch (e) {
      console.error('[capital] setup failed:', e.message);
      setTimeout(() => init(retry + 1), backoff(retry));
    }
  }

  const need = () => { if (!ready) throw fail('Connecting to Capital.com…', 503); };
  return {
    id: 'capital', label: 'Capital.com', volume: true, tfs: Object.keys(RES),
    configured: !!(key && email && password),
    start: init,
    ready: () => ready,
    async symbols() { need(); return [...map.keys()].sort(); },
    async bars(sym, tf, to, count) {
      need();
      const epic = map.get(sym);
      if (!RES[tf]) throw fail(`Capital.com has no ${tf} timeframe`, 400);
      if (!epic) throw fail(`No Capital.com market named ${sym}`, 400);
      const q = new URLSearchParams({ resolution: RES[tf], max: Math.min(count, 1000) });
      if (to && to < Date.now() - 5000) q.set('to', new Date(to).toISOString().slice(0, 19));
      const { prices = [] } = await api(`/prices/${epic}?${q}`);
      return prices.map((p) => ({
        time: Math.floor(Date.parse(p.snapshotTimeUTC + 'Z') / 1000),
        open: p.openPrice.bid, high: p.highPrice.bid, low: p.lowPrice.bid, close: p.closePrice.bid,
        volume: p.lastTradedVolume || 0,
      })).sort((a, b) => a.time - b.time);
    },
    watch(sym) {
      const epic = map.get(sym);
      if (ready && !epic) return; // not a Capital.com market: nothing to stream
      if (want.size >= MAX_STREAM) return log(`stream limit (${MAX_STREAM}) reached, ignoring ${sym}`);
      want.add(sym);
      if (ready && epic) wsSend('marketData.subscribe', { epics: [epic] });
    },
    unwatch(sym) {
      if (!want.delete(sym)) return;
      const epic = map.get(sym);
      if (ready && epic) wsSend('marketData.unsubscribe', { epics: [epic] });
    },
  };
}
