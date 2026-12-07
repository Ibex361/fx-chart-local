import { norm, fail, backoff, fetchJSON, tickMs } from './util.js';

const GRAN = { M1: 'M1', M5: 'M5', M15: 'M15', M30: 'M30', H1: 'H1', H4: 'H4', D1: 'D', W1: 'W' };

export default function oanda({ env, emit, status, log }) {
  const { OANDA_TOKEN: token, OANDA_ENV, OANDA_ACCOUNT_ID } = env;
  const live = OANDA_ENV === 'live';
  const API = env.OANDA_API_URL || (live ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com');
  const STREAM = env.OANDA_STREAM_URL || (live ? 'https://stream-fxtrade.oanda.com' : 'https://stream-fxpractice.oanda.com');
  const headers = { Authorization: `Bearer ${token}`, 'Accept-Datetime-Format': 'UNIX' };
  let account = OANDA_ACCOUNT_ID, ready = false, ctl = null, timer, lastSeen = 0;
  const map = new Map(), want = new Set();
  const get = async (path) => (await fetchJSON(API + path, { headers })).j;

  async function init(retry = 0) {
    try {
      account ||= (await get('/v3/accounts')).accounts?.[0]?.id;
      if (!account) throw new Error('No OANDA account found for this token');
      map.clear();
      for (const i of (await get(`/v3/accounts/${account}/instruments`)).instruments || []) map.set(norm(i.name), i.name);
      ready = true; status(true);
      log(`ready: ${map.size} instruments, account ${account}`);
      restart();
    } catch (e) {
      console.error('[oanda] setup failed:', e.message);
      setTimeout(() => init(retry + 1), backoff(retry));
    }
  }

  // The pricing stream takes a fixed instrument list, so (re)open it whenever the watch list changes
  function restart() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      ctl?.abort(); ctl = null;
      const list = [...want].map((s) => map.get(s)).filter(Boolean);
      if (!ready || !list.length) return;
      const c = (ctl = new AbortController());
      try {
        const res = await fetch(`${STREAM}/v3/accounts/${account}/pricing/stream?instruments=${list.join(',')}`, { headers, signal: c.signal });
        if (!res.ok) throw fail(`HTTP ${res.status}`);
        const dec = new TextDecoder();
        let buf = '', first = true;
        for await (const chunk of res.body) {
          lastSeen = Date.now();
          buf += dec.decode(chunk, { stream: true });
          for (let i; (i = buf.indexOf('\n')) >= 0; ) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line) continue;
            if (first) { first = false; status(true); } // stream is flowing
            const m = JSON.parse(line);
            if (m.type === 'PRICE' && m.bids?.[0] && m.asks?.[0]) emit(norm(m.instrument), +m.bids[0].price, +m.asks[0].price, tickMs(m.time));
          }
        }
        throw new Error('stream ended');
      } catch (e) {
        if (c.signal.aborted) return;
        log('stream:', e.message); status(false);
        timer = setTimeout(restart, 3000);
      }
    }, 150);
  }
  setInterval(() => { if (ctl && Date.now() - lastSeen > 15000) { ctl.abort(); restart(); } }, 5000); // heartbeats arrive every ~5s

  const need = () => { if (!ready) throw fail('Connecting to OANDA…', 503); };
  return {
    /* tickVolume false: OANDA's candle volume is "the number of prices created" in the bar, but its pricing stream
       "does not include every single price" (documented cap: 4 prices per second per instrument). Measured on XAUUSD
       (npm run volume-check): the stream delivered only about 80-100 prices a minute (~1.5 a second, well under the
       cap) while the stored volume was about 2.5-2.9 times that, so counting streamed prices undercounts. The
       forming bar shows OANDA's own synced volume instead. */
    id: 'oanda', label: 'OANDA', volume: true, tickVolume: false, tfs: Object.keys(GRAN),
    configured: !!token,
    start: init,
    ready: () => ready,
    async symbols() { need(); return [...map.keys()].sort(); },
    async bars(sym, tf, to, count) {
      need();
      const name = map.get(sym);
      if (!name || !GRAN[tf]) throw fail('Unknown symbol or timeframe', 400);
      const q = new URLSearchParams({ price: 'B', granularity: GRAN[tf], count: Math.min(count, 5000) });
      if (to && to < Date.now() - 5000) q.set('to', (to / 1000).toFixed(3));
      const { candles = [] } = await get(`/v3/instruments/${name}/candles?${q}`);
      return candles.filter((c) => c.bid).map((c) => ({
        time: Math.floor(+c.time), open: +c.bid.o, high: +c.bid.h, low: +c.bid.l, close: +c.bid.c, volume: c.volume,
      }));
    },
    watch(sym) { want.add(sym); restart(); },
    unwatch(sym) { want.delete(sym); restart(); },
  };
}
