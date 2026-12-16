import { WebSocket } from 'ws';
import { norm, fail, backoff, tickMs, Prices } from './util.js';

/* ticks_history granularity, seconds. It has no monthly candle: MN1 is built from D1 (providers/derive.js). */
const GRAN = { M1: 60, M2: 120, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400 };

export default function deriv({ env, emit, status, log }) {
  const URL_WS = env.DERIV_WS_URL || 'wss://api.derivws.com/trading/v1/options/ws/public'; // public market data, no auth
  let ws, ready = false, nextId = 1, retry = 0;
  const pending = new Map(), map = new Map(), rev = new Map(), want = new Set(), subIds = new Map(), dig = new Map(); // dig: symbol -> decimals

  const call = (msg) =>
    new Promise((res, rej) => {
      if (ws?.readyState !== WebSocket.OPEN) return rej(fail('Not connected to Deriv', 503));
      const req_id = nextId++;
      const t = setTimeout(() => { pending.delete(req_id); rej(fail('Deriv request timed out', 504)); }, 15000);
      pending.set(req_id, { res, rej, t });
      ws.send(JSON.stringify({ ...msg, req_id }));
    });

  function onMessage(raw) {
    const m = JSON.parse(raw);
    if (m.msg_type === 'tick' && m.tick) {
      const sym = rev.get(m.tick.symbol);
      if (sym) { subIds.set(sym, m.subscription?.id ?? m.tick.id); emit(sym, m.tick.bid ?? m.tick.quote, m.tick.ask, tickMs(m.tick.epoch)); }
    }
    const w = pending.get(m.req_id);
    if (!w) return;
    clearTimeout(w.t); pending.delete(m.req_id);
    m.error ? w.rej(fail(m.error.message || m.error.code, 400)) : w.res(m);
  }

  const sub = (sym) => call({ ticks: map.get(sym), subscribe: 1 }).catch((e) => log(e.message));

  function connect() {
    ready = false;
    ws = new WebSocket(URL_WS);
    let hb;
    ws.on('open', async () => {
      hb = setInterval(() => ws.readyState === WebSocket.OPEN && call({ ping: 1 }).catch(() => {}), 30000);
      try {
        const r = await call({ active_symbols: 'brief' });
        map.clear(); rev.clear(); dig.clear();
        for (const s of r.active_symbols || []) {
          const id = s.underlying_symbol || s.symbol; // current API name, with the legacy one as fallback
          if (!id || s.is_trading_suspended) continue;
          const k = norm(id.replace(/^frx/, ''));
          map.set(k, id); rev.set(id, k);
          const dg = Prices.fromStep(s.pip_size ?? s.pip); // the price step: 0.0001 -> 4 decimals
          if (dg !== null) dig.set(k, dg);
        }
        for (const s of want) if (map.has(s)) sub(s);
        ready = true; retry = 0; status(true);
        log(`ready: ${map.size} symbols`);
      } catch (e) { console.error('[deriv] setup failed:', e.message); ws.close(); }
    });
    ws.on('message', onMessage);
    ws.on('error', (e) => console.error('[deriv] socket:', e.message));
    ws.on('close', () => {
      clearInterval(hb); ready = false; status(false); subIds.clear();
      for (const w of pending.values()) { clearTimeout(w.t); w.rej(fail('Disconnected from Deriv', 503)); }
      pending.clear();
      setTimeout(connect, backoff(retry++));
    });
  }

  return {
    id: 'deriv', label: 'Deriv', volume: false, tfs: Object.keys(GRAN), configured: true,
    start: connect,
    ready: () => ready,
    async symbols() { if (!ready) throw fail('Connecting to Deriv…', 503); return [...map.keys()].sort(); },
    digits: (sym) => dig.get(sym) ?? null,
    async bars(sym, tf, to, count) {
      if (!ready) throw fail('Connecting to Deriv…', 503);
      const native = map.get(sym);
      if (!native || !GRAN[tf]) throw fail('Unknown symbol or timeframe', 400);
      const r = await call({
        ticks_history: native, style: 'candles', granularity: GRAN[tf], count: Math.min(count, 5000),
        end: to && to < Date.now() - 5000 ? String(Math.floor(to / 1000)) : 'latest', adjust_start_time: 1,
      });
      return (r.candles || []).map((c) => ({ time: c.epoch, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: 0 }));
    },
    watch(sym) { want.add(sym); if (ready && map.has(sym)) sub(sym); },
    unwatch(sym) {
      want.delete(sym);
      const id = subIds.get(sym);
      subIds.delete(sym);
      if (ready && id) call({ forget: id }).catch(() => {});
    },
  };
}
