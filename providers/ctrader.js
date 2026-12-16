import { WebSocket } from 'ws';
import { norm, fail, backoff, tickMs, memo, Prices } from './util.js';

const SCALE = 1e5;
/* ProtoOATrendbarPeriod. It has no 2-hour period: 2h is built from H1 (providers/derive.js). */
const PERIOD = { M1: 1, M2: 2, M3: 3, M5: 5, M15: 7, M30: 8, H1: 9, H4: 10, D1: 12, W1: 13, MN1: 14 };

const PERIOD_NAME = Object.fromEntries(Object.entries(PERIOD).map(([k, v]) => [v, k]));
const periodName = (p) => PERIOD_NAME[typeof p === 'string' && PERIOD[p] ? PERIOD[p] : +p];
/* A cTrader trendbar (prices as a low plus deltas, scaled by 1e5) as { time (s), open, high, low, close, volume } */
const toBar = (b) => {
  const lo = +b.low;
  return {
    time: b.utcTimestampInMinutes * 60,
    open: (lo + +(b.deltaOpen || 0)) / SCALE, high: (lo + +(b.deltaHigh || 0)) / SCALE,
    low: lo / SCALE, close: (lo + +(b.deltaClose || 0)) / SCALE, volume: +b.volume,
  };
};

export default function ctrader({ env, emit, emitBar, status, log }) {
  const { CT_CLIENT_ID, CT_CLIENT_SECRET, CT_ACCESS_TOKEN, CT_ENV } = env;
  const LIVE = CT_ENV === 'live';
  const URL_WS = env.CT_WS_URL || `wss://${LIVE ? 'live' : 'demo'}.ctraderapi.com:5036`; // JSON endpoint (CT_WS_URL: for tests)
  let ct, ready = false, accountId = +env.CT_ACCOUNT_ID || 0, nextId = 1, retry = 0;
  const pending = new Map(), symbols = new Map(), names = new Map(), want = new Set();
  const barsWant = new Set(), spots = new Map(); // symbols whose live bars are wanted; symbolId -> its spot subscription

  const send = (payloadType, payload = {}) =>
    new Promise((res, rej) => {
      if (ct?.readyState !== WebSocket.OPEN) return rej(fail('Not connected to cTrader', 503));
      const id = String(nextId++);
      const t = setTimeout(() => { pending.delete(id); rej(fail('cTrader request timed out', 504)); }, 15000);
      pending.set(id, { res, rej, t });
      ct.send(JSON.stringify({ clientMsgId: id, payloadType, payload }));
    });

  function onMessage(raw) {
    const m = JSON.parse(raw), p = m.payload || {}, isErr = m.payloadType === 2142 || m.payloadType === 50;
    const w = pending.get(m.clientMsgId);
    if (w) {
      clearTimeout(w.t); pending.delete(m.clientMsgId);
      return isErr ? w.rej(fail(p.description || p.errorCode || 'cTrader error')) : w.res(p);
    }
    if (m.payloadType === 2131) onSpot(p);
    else if (isErr) log('error:', p.errorCode, p.description);
    else if (m.payloadType === 2148 || m.payloadType === 2164) ct.close();
  }

  /* cTrader's bar volume counts a bid update and an ask update separately. Measured on BTCUSD (npm run volume-check):
     every spot event carried both sides and the stored volume was 2 per event (ratio 1.00 when each side is counted),
     so the chart must add 2 per event, not 1. The documentation also allows an event to hold just one side ("only
     if the value changed"), so each event is passed on with the other side's latest value filled in and counted once
     per side present (n); the chart adds n to the forming bar. */
  const last = new Map(); // symbolId -> latest { b, a }
  function onSpot(p) {
    const id = +p.symbolId, n = names.get(id);
    if (!n) return;
    const hasB = +p.bid > 0, hasA = +p.ask > 0;
    if (hasB || hasA) {
      const q = last.get(id) || {};
      if (hasB) q.b = p.bid / SCALE;
      if (hasA) q.a = p.ask / SCALE;
      last.set(id, q);
      if (q.b > 0) emit(n, q.b, q.a, tickMs(p.timestamp), (hasB ? 1 : 0) + (hasA ? 1 : 0), hasB && hasA ? 'ba' : hasB ? 'b' : 'a');
    }
    /* The live bars the broker keeps for the subscribed timeframes ride on the same events (after the tick, so the
       tick has already reached the page). */
    if (emitBar) for (const b of p.trendbar || []) { const tf = periodName(b.period); if (tf && b.utcTimestampInMinutes) emitBar(n, tf, toBar(b)); }
  }

  /* subscribeToSpotTimestamp: cTrader sends the time of each price update only when asked ("If TRUE you will also
     receive the timestamp in ProtoOASpotEvent"). Without it every tick was placed in a candle by the moment it
     reached this phone, so the last prices of a minute that arrived a moment late opened the next candle and the
     closed one looked like it ended short of them, until the broker sync repaired it. */
  /* Live trendbars (2135) need the spot subscription first. They give the broker's own forming bar (its true open)
     for each timeframe the chart offers; if a subscription is refused the ticks still work on their own. */
  const bars = (symbolId, on) => {
    if (!emitBar) return;
    for (const period of Object.values(PERIOD)) {
      send(on ? 2135 : 2136, { ctidTraderAccountId: accountId, symbolId, period }).catch((e) => on && log(`live bars ${PERIOD_NAME[period]}: ${e.message}`));
    }
  };
  /* Prices only (alerts and the watchlist need no more); live bars are added for symbols a chart shows. */
  const subscribe = (ids) => {
    const p = send(2127, { ctidTraderAccountId: accountId, symbolId: ids, subscribeToSpotTimestamp: true }).then(() => true, (e) => (log(e.message), false));
    for (const id of ids) spots.set(id, p);
    return p;
  };
  const liveBarsFor = async (sym) => {
    const id = symbols.get(sym);
    if (!ready || !id) return;
    if ((await spots.get(id)) && barsWant.has(sym)) bars(id, true); // live bars need the spot subscription first
  };

  function connect() {
    ready = false;
    ct = new WebSocket(URL_WS);
    let hb, step = 'connect';
    ct.on('open', async () => {
      hb = setInterval(() => ct.readyState === WebSocket.OPEN && ct.send('{"payloadType":51,"payload":{}}'), 10000);
      try {
        step = 'application auth';
        await send(2100, { clientId: CT_CLIENT_ID, clientSecret: CT_CLIENT_SECRET });
        if (!accountId) {
          step = 'account list';
          const r = await send(2149, { accessToken: CT_ACCESS_TOKEN });
          const list = r.ctidTraderAccount || [];
          accountId = (list.find((a) => !!a.isLive === LIVE) || list[0] || {}).ctidTraderAccountId;
          if (!accountId) throw new Error('No trading account found for this token');
        }
        step = `account auth (account ${accountId}, ${LIVE ? 'live' : 'demo'} host)`;
        await send(2102, { ctidTraderAccountId: accountId, accessToken: CT_ACCESS_TOKEN });
        step = 'symbol list';
        const r = await send(2114, { ctidTraderAccountId: accountId });
        symbols.clear(); names.clear(); last.clear();
        for (const s of r.symbol || []) {
          if (s.enabled === false || !s.symbolName) continue;
          const n = norm(s.symbolName);
          symbols.set(n, +s.symbolId); names.set(+s.symbolId, n);
        }
        spots.clear();
        const ids = [...want].map((n) => symbols.get(n)).filter(Boolean);
        if (ids.length) await subscribe(ids);
        ready = true; retry = 0; status(true);
        for (const n of barsWant) liveBarsFor(n);
        log(`ready: ${symbols.size} symbols, account ${accountId}`);
      } catch (e) { console.error(`[ctrader] setup failed at ${step}:`, e.message); ct.close(); }
    });
    ct.on('message', onMessage);
    ct.on('error', (e) => console.error('[ctrader] socket:', e.message));
    ct.on('close', () => {
      clearInterval(hb); ready = false; status(false);
      for (const w of pending.values()) { clearTimeout(w.t); w.rej(fail('Disconnected from cTrader', 503)); }
      pending.clear();
      setTimeout(connect, backoff(retry++)).unref(); // never the only thing keeping a process alive
    });
  }

  /* The symbol list (2114) is the light form without decimals; the symbol's own record (2116 -> 2117) has `digits`,
     "number of price digits to be displayed". Asked once per symbol. */
  const digitsOf = memo(async (symbolId) => {
    const r = await send(2116, { ctidTraderAccountId: accountId, symbolId: [symbolId] });
    const s = (r.symbol || []).find((x) => +x.symbolId === symbolId) || r.symbol?.[0];
    return Prices.valid(s?.digits);
  });

  return {
    id: 'ctrader', label: 'cTrader', volume: true, tickVolume: true, tfs: Object.keys(PERIOD),
    configured: !!(CT_CLIENT_ID && CT_CLIENT_SECRET && CT_ACCESS_TOKEN),
    start: connect,
    ready: () => ready,
    async symbols() { if (!ready) throw fail('Connecting to cTrader…', 503); return [...symbols.keys()].sort(); },
    digits: (sym) => (ready && symbols.has(sym) ? digitsOf(symbols.get(sym)) : null),
    async bars(sym, tf, to, count) {
      if (!ready) throw fail('Connecting to cTrader…', 503);
      const symbolId = symbols.get(sym);
      if (!symbolId || !PERIOD[tf]) throw fail('Unknown symbol or timeframe', 400);
      const r = await send(2137, { ctidTraderAccountId: accountId, period: PERIOD[tf], symbolId, toTimestamp: to, count });
      return (r.trendbar || []).map(toBar).sort((x, y) => x.time - y.time);
    },
    watch(sym) { want.add(sym); const id = symbols.get(sym); if (ready && id) subscribe([id]); },
    liveBars(sym, on) {
      if (on) { barsWant.add(sym); liveBarsFor(sym); return; }
      const id = symbols.get(sym);
      if (barsWant.delete(sym) && ready && id) bars(id, false);
    },
    unwatch(sym) {
      want.delete(sym);
      const id = symbols.get(sym);
      last.delete(id); spots.delete(id);
      if (ready && id) send(2129, { ctidTraderAccountId: accountId, symbolId: [id] }).catch(() => {});
    },
  };
}
