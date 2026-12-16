import { norm, fail, backoff, fetchJSON, tickMs, Prices } from './util.js';

/* CandlestickGranularity. It has no 3-minute granularity: M3 is built from M1 (providers/derive.js). */
const GRAN = { M1: 'M1', M2: 'M2', M5: 'M5', M15: 'M15', M30: 'M30', H1: 'H1', H2: 'H2', H4: 'H4', D1: 'D', W1: 'W', MN1: 'M' };

export default function oanda({ env, emit, status, log }) {
  const { OANDA_TOKEN: token, OANDA_ENV, OANDA_ACCOUNT_ID } = env;
  const live = OANDA_ENV === 'live';
  const API = env.OANDA_API_URL || (live ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com');
  const STREAM = env.OANDA_STREAM_URL || (live ? 'https://stream-fxtrade.oanda.com' : 'https://stream-fxpractice.oanda.com');
  const headers = { Authorization: `Bearer ${token}`, 'Accept-Datetime-Format': 'UNIX' };
  let account = OANDA_ACCOUNT_ID, ready = false, timer;
  const map = new Map(), want = new Set(), dig = new Map(); // dig: symbol -> decimals (the instrument's displayPrecision)
  const get = async (path) => (await fetchJSON(API + path, { headers })).j;

  async function init(retry = 0) {
    try {
      account ||= (await get('/v3/accounts')).accounts?.[0]?.id;
      if (!account) throw new Error('No OANDA account found for this token');
      map.clear(); dig.clear();
      for (const i of (await get(`/v3/accounts/${account}/instruments`)).instruments || []) {
        map.set(norm(i.name), i.name);
        const d = Prices.valid(i.displayPrecision);
        if (d !== null) dig.set(norm(i.name), d);
      }
      ready = true; status(true);
      log(`ready: ${map.size} instruments, account ${account}`);
      restart();
    } catch (e) {
      console.error('[oanda] setup failed:', e.message);
      setTimeout(() => init(retry + 1), backoff(retry));
    }
  }

  /* The pricing stream takes a fixed instrument list, so a change of the watch list needs a new stream. The new one
     is opened before the old one is closed (make before break): the old stream keeps delivering until the new one's
     first line arrives, so a symbol that stays watched (one with an alert) has no gap, and a failed attempt leaves
     the working stream alone. Only the active stream's prices are used, so nothing is delivered twice.
     - A change is acted on in the next turn of the event loop, so the page's "release the old symbol, watch the new
       one" is one new stream, not two. It carries exactly the watched symbols (no extras are kept).
     - OANDA allows about 2 new stream connections a second, so one starts at least MIN_GAP ms after the last.
     - A symbol nobody watches any more is ignored at once, even while its stream is still the active one. */
  const MIN_GAP = +env.OANDA_MIN_GAP_MS || 500, RETRY = +env.OANDA_RETRY_MS || 3000;
  let active = null, next = null, startedAt = 0; // { ctl, key, seen }: the stream in use, and the one being opened
  const listOf = () => [...want].map((s) => map.get(s)).filter(Boolean).sort().join(',');

  function restart() {
    clearTimeout(timer);
    timer = setTimeout(reconcile, Math.max(0, startedAt + MIN_GAP - Date.now()));
    timer.unref?.();
  }
  function reconcile() {
    timer = 0;
    if (!ready) return;
    const key = listOf();
    if (!key) { // nothing is watched: no stream
      next?.ctl.abort(); active?.ctl.abort(); next = active = null;
      return;
    }
    if (next) { if (next.key === key) return; next.ctl.abort(); next = null; } // superseded before it opened
    if (active?.key === key) return;
    open(key);
  }
  function lost(s, why) { // a stream ended or failed on its own
    if (s.ctl.signal.aborted) return;
    log('stream:', why);
    if (active === s) active = null;
    if (next === s) next = null;
    if (!active) status(false);
    timer = setTimeout(reconcile, RETRY); // an earlier change of the watch list does not wait for this
    timer.unref?.();
  }
  async function open(key) {
    const s = { ctl: new AbortController(), key, seen: Date.now() };
    next = s; startedAt = Date.now();
    try {
      const res = await fetch(`${STREAM}/v3/accounts/${account}/pricing/stream?instruments=${key}`, { headers, signal: s.ctl.signal });
      if (!res.ok) throw fail(`HTTP ${res.status}`);
      const dec = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        s.seen = Date.now();
        buf += dec.decode(chunk, { stream: true });
        for (let i; (i = buf.indexOf('\n')) >= 0; ) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          if (active !== s) { // its first line: it takes over from the stream it replaces
            if (next !== s) return; // superseded meanwhile
            const old = active;
            active = s; next = null;
            old?.ctl.abort();
            status(true);
          }
          const m = JSON.parse(line), sym = norm(m.instrument);
          if (m.type === 'PRICE' && m.bids?.[0] && m.asks?.[0] && want.has(sym)) emit(sym, +m.bids[0].price, +m.asks[0].price, tickMs(m.time));
        }
      }
      throw new Error('stream ended');
    } catch (e) { lost(s, e.message); }
  }
  setInterval(() => { // heartbeats arrive every ~5s
    const t = Date.now();
    if (active && t - active.seen > 15000) { active.ctl.abort(); active = null; restart(); }
    if (next && t - next.seen > 15000) { next.ctl.abort(); next = null; restart(); }
  }, 5000).unref?.();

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
    digits: (sym) => dig.get(sym) ?? null,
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
