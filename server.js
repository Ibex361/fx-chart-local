import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { norm, fail, withPriority } from './providers/util.js';
import ctrader from './providers/ctrader.js';
import deriv from './providers/deriv.js';
import oanda from './providers/oanda.js';
import capital from './providers/capital.js';
import exness from './providers/exness.js';
import { BORROW_FROM, exnessPlus, LEGACY_IDS } from './providers/exness-ext.js';
import { derive } from './providers/derive.js';
import { r2FromEnv } from './r2.js';
import { createBarCache } from './barcache.js';
import { createGate, createLast } from './startup.js';
import { createDigits } from './digits.js';
import { createNotifier } from './notify.js';
import { createThrottle } from './backpressure.js';
import { createAlertBook, createLog, arm, fields, render } from './alerts.js';
import './public/alert-draw.js';
import { createHours } from './market-hours.js';
import './public/drawings.js'; // boardId, shared with the page
import { createWatchFeed } from './watchfeed.js';
import { createRecovery, when } from './alert-recovery.js';
import { createTech, isTech, rearm as rearmTech } from './alerts-tech.js';
import { createStore, dataDir, validBoard } from './datastore.js';
import { createCalendar, FEED } from './calendar.js';
import './public/watchlist.js'; // the list model, shared with the page: what is saved is what it can read

const env = process.env;
const PORT = +env.PORT || 3000;
const here = (p) => new URL(p, import.meta.url);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* Everything the person creates lives in DATA_DIR (default ~/.fx-chart), outside the repo; see datastore.js.
   Files an older version kept next to the code are copied there once. */
const data = createStore(dataDir(env), { log });
data.migrate(fileURLToPath(here('./')), ['alerts.json', 'alerts-log.json', 'watchlists.json', 'warm.json']);
log(`data folder: ${data.dir}`);

/* ---------- Data sources ----------
   Every provider implements: id, label, tfs, volume, tickVolume (false when its volume is not our tick count), configured, start(), ready(),
   symbols(), bars(sym, tf, toMs, count), watch(sym), unwatch(sym); optional digits(sym): the symbol's own price decimals (a
   whole number, or null when unknown; may be a promise), sent with the bars so the page need not guess them.
   Providers are built up front (cheap) but only connect when first used. */
const providers = new Map();
const started = new Set();
const up = new Map(); // id -> boolean
const throttle = createThrottle({ onStall: () => log('closed a client whose socket stayed backed up for 30 s; the page reconnects') }); // keeps a slow client from queueing ticks in memory (see backpressure.js)
const gate = createGate(); // holds a request for a source that is still connecting (see startup.js)
const last = createLast(data.path('warm.json')); // source, symbol and timeframe last shown: connected again at the next start

/* Closed bars of every plain source are cached in Cloudflare R2 (optional: R2_* in .env), see barcache.js.
   The scope names the account the bars come from; the composite "Exness + <source>" providers are not wrapped,
   their parts are: the Exness bars inside them share the plain Exness entries, the borrowed part reads the source's. */
const barCache = (() => { const r2 = r2FromEnv(env); return r2 && createBarCache({ store: r2, log: (...a) => log('[cache]', ...a) }); })();
const SCOPE = {
  ctrader: () => `ctrader-${env.CT_ENV === 'live' ? 'live' : 'demo'}`,
  oanda: () => `oanda-${env.OANDA_ENV === 'live' ? 'live' : 'practice'}`,
  capital: () => `capital-${env.CAPITAL_ENV === 'live' ? 'live' : 'demo'}`,
  exness: () => `exness-${env.EXNESS_ACCOUNT_ID || 'account'}`,
  deriv: () => 'deriv',
};
const cacheOf = (id, p) => (barCache && SCOPE[id] ? barCache.wrap(SCOPE[id](), p) : p);
// Tells the page when saved borrowed bars no longer match feed-offsets.json
const offsetsRev = (() => { try { return createHash('sha1').update(readFileSync(here('./feed-offsets.json'))).digest('hex').slice(0, 8); } catch { return ''; } })();

/* The "Exness + <source>" providers are built last: they look at the plain sources made before them. */
const canon = (id) => LEGACY_IDS[id] || id; // ids saved by older versions (exness_ext is now exness_ctrader)
for (const make of [ctrader, deriv, oanda, capital, exness, ...BORROW_FROM.map((id) => exnessPlus(id))]) {
  let id;
  let p = make({
    env,
    cacheOf,
    log: (...a) => log(`[${id}]`, ...a),
    emit: (sym, b, a, ts, n) => onTick(id, sym, b, a, ts, n),
    emitBar: (sym, tf, bar) => onBar(id, sym, tf, bar),
    base: (other) => use(other), // lets a composite source borrow another source (started on demand)
    peek: (other) => providers.get(other), // reads another source without starting it
    status: (v) => { if (up.get(id) === v) return; up.set(id, v); if (v) { gate.poke(id); setTimeout(() => { recovery.run(id); tech.wake(id); }, 1000).unref(); } broadcast({ status: v ? 'up' : 'down', src: id }); },
  });
  id = p.id;
  p = derive(cacheOf(id, p)); // after the cache: the base bars of a timeframe built here are cached like any other
  providers.set(id, p);
}

function use(id) {
  id = canon(id);
  const p = providers.get(id);
  if (!p) throw fail('Unknown data source', 400);
  if (!p.configured) throw fail(`${p.label} is not set up. Add its keys to .env and restart.`, 400);
  if (!started.has(id)) { started.add(id); p.start(); }
  return p;
}
/* Same, but waits (up to the gate's hold) until the source is connected, so the first requests after a start are
   answered the moment the source is up instead of failing and being retried by the page. */
async function useReady(id) {
  const p = use(id);
  await gate.wait(p.id, () => p.ready(), p.label);
  return p;
}

/* ---------- Subscriptions (ref-counted per source+symbol) ---------- */
const subs = new Map(); // "src:SYM" -> refcount
const quotes = new Map(); // "src:SYM" -> { b, a }
const full = new Map(); // "src:SYM" -> holders that also show its chart
/* bars: a chart holds it, so a source that can also stream its live bars does (cTrader). Alerts and the watchlist
   need prices only. */
const retain = (src, sym, bars) => {
  const k = `${src}:${sym}`, c = (subs.get(k) || 0) + 1;
  subs.set(k, c);
  if (c === 1) providers.get(src).watch(sym);
  if (bars) { const n = (full.get(k) || 0) + 1; full.set(k, n); if (n === 1) providers.get(src).liveBars?.(sym, true); }
};
const release = (src, sym, bars) => {
  const k = `${src}:${sym}`, c = (subs.get(k) || 1) - 1;
  if (bars) {
    const n = (full.get(k) || 1) - 1;
    if (n > 0) full.set(k, n); else { full.delete(k); providers.get(src)?.liveBars?.(sym, false); }
  }
  if (c > 0) return void subs.set(k, c);
  subs.delete(k); quotes.delete(k);
  providers.get(src)?.unwatch(sym);
};

/* Candles are bucketed by the tick's own time, like the broker does, not by when it reached this phone.
   ts (epoch ms) is the broker's tick time when the source gives one; it is used only if it is plausibly
   "now" (within 2 minutes), otherwise the arrival time is.
   n = how many broker ticks this update counts for in the bar volume (default 1; cTrader counts a bid update and an
   ask update separately, so a spot event with both sides is 2). */
function onTick(src, sym, b, a, ts, n) {
  const k = `${src}:${sym}`, now = Date.now();
  quotes.set(k, { b, a });
  const m = { src, s: sym, t: Math.abs(ts - now) < 120000 ? ts : now, b, a, n }, text = JSON.stringify(m);
  for (const c of wss.clients) if (c.src === src && c.sym === sym) throttle.tick(c, m, text);
  feed.tick(src, sym, b);
  checkAlerts(src, sym, b, ts);
  tech.tick(src, sym, b, ts, providers.get(src).tickVolume === false ? 0 : n ?? 1);
}

/* The broker's own live bar for one timeframe (a source that has them). Only clients showing that symbol and
   timeframe get it; the page uses it to correct the forming bar's open, high and low (Candles.liveBar). */
function onBar(src, sym, tf, bar) {
  const m = { src, s: sym, tf, bar: { time: bar.time, open: bar.open, high: bar.high, low: bar.low } }, text = JSON.stringify(m);
  for (const c of wss.clients) if (c.src === src && c.sym === sym && c.tf === tf) throttle.bar(c, m, text);
}

/* ---------- Price alerts (persisted, notify through Termux:API) ---------- */
const AFILE = data.path('alerts.json');
let saved = [];
try {
  if (existsSync(AFILE)) saved = JSON.parse(readFileSync(AFILE, 'utf8')).map((a) => ({ ...a, src: canon(a.src || 'ctrader') }));
} catch { log('alerts.json unreadable, starting empty'); }
const book = createAlertBook(saved); // indexed by src:symbol, see alerts.js
const saveAlerts = () => data.writeAtomic(AFILE, JSON.stringify(book.list()));
const LFILE = data.path('alerts-log.json'); // the Alerts log: what fired, 30 days and the latest 100 per alert (alerts.js)
let firedSaved = [];
try { if (existsSync(LFILE)) firedSaved = JSON.parse(readFileSync(LFILE, 'utf8')); } catch { log('alerts-log.json unreadable, starting empty'); }
const fired = createLog(Array.isArray(firedSaved) ? firedSaved : []);
const saveLog = () => data.writeAtomic(LFILE, JSON.stringify(fired.list()));

const notifier = createNotifier(); // see notify.js; creates the channel now

function checkAlerts(src, sym, bid, ts) {
  const hits = book.take(src, sym, bid);
  if (!hits.length) return;
  const age = ts ? `${Date.now() - ts} ms` : 'unknown';
  let logged = false;
  for (const { alert: a, dir, expired } of hits) {
    if (a.status !== 'active') release(src, sym);
    if (expired) { broadcast({ alerts: true }); continue; } // past its expiration: stopped, nothing to announce
    const text = render(a, { close: bid, exchange: providers.get(src).label });
    if (a.push !== false) notifier.send(text, (ms) => log(`alert ${sym} ${a.price}: tick age ${age}, phone notification ${ms} ms`), { title: a.name || 'Price alert' });
    broadcast({ alert: a, text });
    fired.add({ t: Date.now(), id: a.id, src, symbol: sym, price: a.price, cond: a.cond, dir, bid, name: a.name, text }); logged = true;
  }
  saveAlerts(); // after notifying: disk writes never delay an alert
  if (logged) saveLog();
}
/* Crossings the ticks never showed us, found in the broker's M1 bars (alert-recovery.js). Checked every minute, when a
   source comes up, and as soon as the process wakes after Android suspended it. */
const recovery = createRecovery({
  book, log, saved: saveAlerts,
  bars: async (src, sym, to, count) => {
    const p = await useReady(src);
    return withPriority('low', () => p.bars(sym, 'M1', to, count));
  },
  // Deriv's candles are of the mid price while its alerts watch the bid: take off half the spread
  shift: (src, sym) => { const q = src === 'deriv' && quotes.get(`${src}:${sym}`); return q && q.a > q.b ? (q.a - q.b) / 2 : 0; },
  found: (a, hit, wasActive) => {
    if (wasActive && a.status !== 'active') release(a.src, a.symbol); // a one-shot alert stops holding its price stream
    const text = `${render(a, { close: hit.price, now: hit.at, exchange: providers.get(a.src).label })} (late: reached ${when(hit.at)})`;
    log(`alert ${a.symbol} ${a.price}: missed live, found in the broker's bars`);
    if (a.push !== false) notifier.send(text, undefined, { title: `${a.name || 'Price alert'} (late)` });
    broadcast({ alert: a, text });
    fired.add({ t: Date.now(), at: hit.at, late: true, id: a.id, src: a.src, symbol: a.symbol, price: a.price, cond: a.cond, dir: hit.dir, bid: hit.price, name: a.name, text });
    saveLog();
  },
});
/* Indicator alerts and the other technical alerts (alerts-tech.js): same book, log and notifications. */
/* The saved drawings of a board as a Map by id, for the alerts that follow them (alert-draw.js). Cached until the board is saved. */
const boards = new Map();
function boardDrawings(src, sym) {
  const id = globalThis.Drawings.boardId(src, sym);
  if (!id) return null;
  if (!boards.has(id)) {
    let m = null;
    try { const b = validBoard(id) && data.getDrawings(id); if (b) m = new Map(b.items.filter((d) => d && typeof d.id === 'string').map((d) => [d.id, d])); } catch {}
    boards.set(id, m);
  }
  return boards.get(id);
}

const marketHours = createHours({ sessions: (sym) => providers.get('exness').sessions(sym), log: (...a) => console.log(...a) });
/* The sessions are always the plain Exness source's, so asking starts it (an "Exness + <source>" chart runs its own copy) */
function hoursOf(src, sym) {
  if (!/^exness/.test(src) || !providers.get('exness')?.configured) return null;
  const p = use('exness');
  return p.ready() ? marketHours.get(sym) : null;
}
const tech = createTech({
  hours: hoursOf,
  book, log, saved: saveAlerts,
  bars: async (src, sym, tf, to, count) => {
    const p = await useReady(src);
    if (!p.tfs.includes(tf)) throw fail(`${p.label} has no ${tf} timeframe`, 400);
    return withPriority('low', () => p.bars(sym, tf, to, count));
  },
  shift: (src, sym) => { const q = src === 'deriv' && quotes.get(`${src}:${sym}`); return q && q.a > q.b ? (q.a - q.b) / 2 : 0; },
  volume: (src) => providers.get(src)?.volume !== false,
  drawings: (src, sym) => boardDrawings(src, sym), // the drawings alerts may follow, read from the saved board
  changed: (a) => release(a.src, a.symbol), // it fired for the last time: stop holding its price stream
  fire: (a, hit) => {
    let text = render(a, { ...hit, now: hit.at, exchange: providers.get(a.src).label });
    if (hit.late) text += ` (late: ${when(hit.at)})`;
    if (a.status === 'throttled') text += ' — triggered too often and stopped';
    log(`alert ${a.symbol} ${a.id}: ${hit.late ? "missed live, found in the broker's bars" : 'fired'}`);
    if (a.push !== false) notifier.send(text, undefined, { title: `${a.name || 'Alert'}${hit.late ? ' (late)' : ''}` });
    broadcast({ alert: a, text });
    fired.add({ t: Date.now(), at: hit.at, late: hit.late || undefined, id: a.id, src: a.src, symbol: a.symbol, name: a.name, text });
    setImmediate(saveLog); // after notifying: disk writes never delay an alert
  },
});
setInterval(() => tech.pulse(), 1000).unref();

let beat = Date.now(), checked = 0;
setInterval(() => {
  const t = Date.now(), woke = t - beat > 30000;
  beat = t;
  if (woke) tech.wake();
  if (!woke && t - checked < 60000) return;
  checked = t;
  recovery.run();
}, 5000).unref();

/* Expiration also stops an alert on a quiet market, where no price arrives to notice it */
setInterval(() => {
  const gone = book.sweep();
  if (!gone.length) return;
  for (const a of gone) release(a.src, a.symbol);
  tech.refresh();
  saveAlerts(); broadcast({ alerts: true });
}, 30000).unref();

function checkTfs(p, conds) {
  for (const tf of globalThis.AlertRules.tfsOf(conds)) if (!p.tfs.includes(tf)) throw fail(`${p.label} has no ${globalThis.AlertRules.tfShort(tf)} interval`, 400);
  if (p.volume === false && conds.some((c) => globalThis.AlertRules.operandsOf(c).some((o) => o.id === 'vwap'))) throw fail(`${p.label} has no volume, so VWAP cannot be calculated`, 400);
}

/* ---------- Watchlists (saved here, so every browser on the phone sees the same lists) ---------- */
const WFILE = data.path('watchlists.json');
let lists = null; // null until the page saves some
try { if (existsSync(WFILE)) lists = globalThis.Watchlist.sanitize(JSON.parse(readFileSync(WFILE, 'utf8'))); } catch { log('watchlists.json unreadable, starting empty'); }
function saveLists(doc) {
  lists = globalThis.Watchlist.sanitize(doc);
  data.writeAtomic(WFILE, JSON.stringify(lists)); // never a half-written file
}
const feed = createWatchFeed({
  prepare: async (src, sym) => { const p = await useReady(src); return (await p.symbols()).includes(sym); },
  retain: (src, sym) => retain(canon(src), sym),
  release: (src, sym) => release(canon(src), sym),
  quote: (src, sym) => quotes.get(`${canon(src)}:${sym}`),
  send: (c, o) => c.readyState === WebSocket.OPEN && c.bufferedAmount < 16384 && (c.send(JSON.stringify(o)), true),
});

const digits = createDigits({ log }); // a symbol's own price decimals for /api/bars (digits.js)

/* Economic events for the chart (calendar.js). CALENDAR_URL replaces the feed, for testing. */
const calendar = createCalendar({ file: data.path('calendar.json'), write: data.writeAtomic, url: env.CALENDAR_URL || FEED, log });

/* ---------- HTTP + browser WebSocket ---------- */
const page = readFileSync(here('./public/index.html'));
const uiCss = readFileSync(here('./public/ui.css'));
const uiJs = readFileSync(here('./public/ui.js'));
const comparePage = readFileSync(here('./public/compare.html'));
const candlesJs = readFileSync(here('./public/candles.js'));
const alertsUi = readFileSync(here('./public/alerts-ui.js'));
const alertRulesJs = readFileSync(here('./public/alert-rules.js'));
const alertDrawJs = readFileSync(here('./public/alert-draw.js'));
const pickersJs = readFileSync(here('./public/pickers.js'));
const symbolMapJs = readFileSync(here('./public/symbol-map.js'));
const screenerJs = readFileSync(here('./public/screener.js'));
const gotoJs = readFileSync(here('./public/goto.js'));
const replayJs = readFileSync(here('./public/replay.js'));
const multiJs = Object.fromEntries(['/multicell.js', '/multichart.js', '/multichart-ui.js'].map((f) => [f, readFileSync(here(`./public${f}`))]));
const replayUi = readFileSync(here('./public/replay-ui.js'));
const indicatorsJs = readFileSync(here('./public/indicators.js'));
const indicatorsUi = readFileSync(here('./public/indicators-ui.js'));
const mtfJs = readFileSync(here('./public/mtf.js'));
const drawingsJs = readFileSync(here('./public/drawings.js'));
const drawingsUi = readFileSync(here('./public/drawings-ui.js'));
const colorPickerJs = readFileSync(here('./public/colorpicker.js'));
const appearanceJs = readFileSync(here('./public/appearance.js'));
const appearanceUi = readFileSync(here('./public/appearance-ui.js'));
const legendJs = readFileSync(here('./public/legend.js'));
const pricesJs = readFileSync(here('./public/prices.js'));
const watchlistJs = readFileSync(here('./public/watchlist.js'));
const watchlistUi = readFileSync(here('./public/watchlist-ui.js'));
const storeJs = readFileSync(here('./public/store.js'));
const eventsJs = readFileSync(here('./public/events.js'));
const eventsUi = readFileSync(here('./public/events-ui.js'));
const wheelJs = readFileSync(here('./public/wheel.js'));
const treeJs = Object.fromEntries(['/objtree.js', '/objtree-ui.js', '/drawfile.js'].map((f) => [f, readFileSync(here(`./public${f}`))]));
/* The page starts with the server's settings already in it (window.__SET), so it paints with them and needs no extra request. */
const MARK = '<script src="/store.js"></script>';
const pageHtml = page.toString();
if (!pageHtml.includes(MARK)) throw new Error('index.html must load /store.js');
const pageNow = () => pageHtml.replace(MARK, `<script>window.__SET=${JSON.stringify(data.getSettings()).replace(/</g, '\\u003c')}</script>${MARK}`);
const lib = readFileSync(here('./node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js'));
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const readBody = (req, max = 1e4) => new Promise((ok, no) => {
  let s = '';
  req.on('data', (d) => { s += d; if (s.length > max) { req.destroy(); no(fail('Body too large', 413)); } });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { no(fail('Bad JSON', 400)); } });
});
// Only accept requests addressed to localhost (blocks DNS-rebinding and cross-site abuse of the local API)
const LOCAL = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const allowed = (req) => {
  if (!LOCAL.has(req.headers.host)) return false;
  const o = req.headers.origin;
  if (!o) return true;
  try { return LOCAL.has(new URL(o).host); } catch { return false; }
};

const server = http.createServer(async (req, res) => {
  if (!allowed(req)) return json(res, 403, { error: 'Forbidden' });
  const u = new URL(req.url, 'http://localhost'), q = u.searchParams;
  try {
    switch (u.pathname) {
      case '/':
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(pageNow());
      case '/ui.css':
        res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'no-cache' }); return res.end(uiCss);
      case '/ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(uiJs);
      case '/store.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(storeJs);
      case '/api/store/settings': {
        if (req.method === 'PUT') {
          const body = await readBody(req, 2e6), r = data.putSettings(body.set);
          broadcast({ store: 'settings', from: String(body.from || '') });
          return json(res, 200, { rev: r.rev });
        }
        return json(res, 200, data.getSettings());
      }
      case '/api/store/drawings': {
        if (req.method === 'PUT') {
          const body = await readBody(req, 2e6), r = data.putDrawings(body.sym, body.items);
          broadcast({ store: 'drawings', sym: body.sym, from: String(body.from || '') });
          boards.delete(body.sym); // alerts on drawings follow the saved drawings: moved ones restart, deleted ones stop
          if (tech.drawingsChanged()) broadcast({ alerts: true });
          return json(res, 200, r);
        }
        const sym = q.get('sym');
        if (!validBoard(sym)) throw fail('Bad symbol', 400);
        return json(res, 200, data.getDrawings(sym) || { items: null });
      }
      case '/api/store/drawings/list': // every board that holds drawings (any symbol, any source): the Import dialog's choices
        return json(res, 200, { boards: data.listDrawings() });
      case '/compare':
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(comparePage);
      case '/api/compare': {
        const p = await useReady(q.get('src') || 'exness_ctrader'), sym = norm(q.get('symbol')), tf = q.get('tf');
        if (!p.compare) throw fail('That source has no borrowed history to compare', 400);
        const count = Math.min(+q.get('count') || 500, 1000), to = +q.get('to') || Date.now();
        return json(res, 200, await p.compare(sym, tf, to, count));
      }
      case '/candles.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(candlesJs);
      case '/alerts-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(alertsUi);
      case '/alert-draw.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(alertDrawJs);
      case '/alert-rules.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(alertRulesJs);
      case '/symbol-map.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(symbolMapJs);
      case '/screener.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(screenerJs);
      case '/pickers.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(pickersJs);
      case '/multicell.js': case '/multichart.js': case '/multichart-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(multiJs[u.pathname]);
      case '/objtree.js': case '/objtree-ui.js': case '/drawfile.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(treeJs[u.pathname]);
      case '/goto.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(gotoJs);
      case '/replay.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(replayJs);
      case '/replay-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(replayUi);
      case '/indicators.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(indicatorsJs);
      case '/colorpicker.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(colorPickerJs);
      case '/mtf.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(mtfJs);
      case '/indicators-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(indicatorsUi);
      case '/drawings.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(drawingsJs);
      case '/drawings-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(drawingsUi);
      case '/appearance.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(appearanceJs);
      case '/appearance-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(appearanceUi);
      case '/prices.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(pricesJs);
      case '/legend.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(legendJs);
      case '/watchlist.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(watchlistJs);
      case '/watchlist-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(watchlistUi);
      case '/events.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(eventsJs);
      case '/wheel.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(wheelJs);
      case '/events-ui.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }); return res.end(eventsUi);
      case '/api/calendar':
        return json(res, 200, await calendar.events());
      case '/api/watchlists': {
        if (req.method === 'PUT') {
          const body = await readBody(req, 2e6);
          if (!Array.isArray(body.doc?.lists)) throw fail('Bad watchlists', 400);
          saveLists(body.doc);
          broadcast({ watchlists: String(body.from || '') }); // other open tabs re-read them
        }
        return json(res, 200, { doc: lists });
      }
      case '/lw.js':
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=86400' }); return res.end(lib);
      case '/api/sources':
        return json(res, 200, [...providers.values()].filter((p) => !p.hidden).map((p) => ({
          id: p.id, label: p.label, tfs: p.tfs, volume: p.volume, tickVolume: p.tickVolume !== false, configured: p.configured, up: !!up.get(p.id), borrow: p.borrow || null, rev: p.borrow ? offsetsRev : '',
        })));
      case '/api/cache':
        return json(res, 200, barCache ? { on: true, ...barCache.stats() } : { on: false });
      case '/api/symbols':
        return json(res, 200, await (await useReady(q.get('src'))).symbols(q.get('all') === '1'));
      case '/api/hours': // when this symbol trades (Exness sources only), for drawings past the last bar
      {
        const src = canon(q.get('src')), sym = norm(q.get('symbol'));
        let h = hoursOf(src, sym);
        if (!h && /^exness/.test(src) && providers.get('exness')?.configured) { // the first ask: wait for the answer
          await useReady('exness');
          await marketHours.refresh(sym);
          h = marketHours.get(sym);
        }
        return json(res, 200, h);
      }
      case '/api/contract': { // contract size for a position's lot (Simple mode): always Exness's, whatever source the chart shows
        const own = providers.get(canon(q.get('src'))), p = await useReady(own?.contract ? own.id : 'exness');
        return json(res, 200, await p.contract(norm(q.get('symbol'))));
      }
      case '/api/bars': {
        const p = await useReady(q.get('src')), sym = norm(q.get('symbol')), tf = q.get('tf');
        if (!p.tfs.includes(tf)) throw fail(`${p.label} has no ${tf} timeframe`, 400);
        const count = Math.min(+q.get('count') || 1000, 5000), to = +q.get('to') || Date.now();
        // pri=low (older bars) queues behind what the chart is waiting on, for sources that pace their requests
        return json(res, 200, await withPriority(q.get('pri'), async () => {
          return digits.withBars(p, sym, () => p.bars(sym, tf, to, count)); // decimals never make the bars wait (digits.js)
        }));
      }
      case '/api/alerts': {
        const quote = (a) => quotes.get(`${a.src}:${a.symbol}`)?.b;
        const found = () => { const a = book.get(q.get('id')); if (!a) throw fail('Alert no longer exists', 404); return a; };
        if (q.get('log')) { // the Alerts log
          if (req.method === 'DELETE') { fired.clear(); saveLog(); }
          return json(res, 200, fired.list().reverse());
        }
        let changed;
        if (req.method === 'POST') {
          const body = await readBody(req, 6e4), p = await useReady(body.src), n = norm(body.symbol), o = fields(body);
          if (!(o.conds || o.price) || !(await p.symbols()).includes(n)) throw fail('Bad alert', 400);
          if (o.conds) { checkTfs(p, o.conds); delete o.price; delete o.cond; delete o.repeat; }
          const base = { id: randomUUID().slice(0, 8), src: p.id, symbol: n, created: Date.now() };
          changed = book.add(o.conds ? rearmTech({ ...base, ...o, status: 'active' }) : arm({ ...base, cond: 'cross', ...o, status: 'active' }, quotes.get(`${p.id}:${n}`)?.b));
          retain(p.id, n);
        } else if (req.method === 'PATCH') {
          const o = fields(await readBody(req, 6e4)), a = found(), was = a.status === 'active';
          if (o.conds) checkTfs(providers.get(a.src), o.conds);
          const retyped = o.conds ? !isTech(a) : isTech(a) && o.price !== undefined; // a price alert became a technical one, or back
          if (retyped && o.conds) for (const k of ['price', 'cond', 'repeat', 'dir', 'armed', 'seen', 'gap']) delete a[k];
          if (retyped && !o.conds) for (const k of ['conds', 'trigger', 'closed', 'rs', 'fires', 'lastBar']) delete a[k];
          if (o.conds) { delete o.price; delete o.cond; delete o.repeat; }
          const rearmIt = retyped || (o.price !== undefined && o.price !== a.price) || (o.cond && o.cond !== a.cond)
            || (o.conds && JSON.stringify([o.conds, o.trigger]) !== JSON.stringify([a.conds, a.trigger])) || (o.status === 'active' && !was);
          const stopped = !['active', 'paused'].includes(a.status);
          const revive = o.status === 'active' ? !was : o.status === undefined && stopped && rearmIt; // moving a fired alert sets it again
          if (revive) use(a.src);
          Object.assign(a, o);
          if (revive) a.status = 'active';
          if (a.status === 'active' && a.expires && a.expires <= Date.now()) a.expires = null; // restarted after it expired: open-ended
          if (rearmIt || revive) {
            if (isTech(a)) { rearmTech(a); tech.reset(a.id); } else { arm(a, quote(a)); delete a.firedAt; }
          }
          book.reindex(a);
          if (!was && a.status === 'active') retain(a.src, a.symbol);
          if (was && a.status !== 'active') release(a.src, a.symbol);
          changed = a;
        } else if (req.method === 'DELETE') {
          changed = book.remove(found().id);
          if (changed.status === 'active') release(changed.src, changed.symbol);
        }
        if (changed) { tech.refresh(); saveAlerts(); broadcast({ alerts: true }); }
        return json(res, 200, book.list().map(({ rs, fires, ...a }) => ({ ...a, bid: quote(a) })));
      }
      default:
        return json(res, 404, { error: 'Not found' });
    }
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
});

const wss = new WebSocketServer({ server, path: '/ws', verifyClient: ({ req }) => allowed(req) });
const broadcast = (o) => { const s = JSON.stringify(o); for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(s); };
/* One subscribe message from the page: { sub: symbol, src, tf }. Only the newest message of a client counts (c.seq):
   one that had to wait for its source is dropped if another arrived meanwhile. */
async function onSub(c, d) {
  let m;
  try { m = JSON.parse(d); } catch { return; }
  if (!m || typeof m !== 'object') return;
  if (Array.isArray(m.watch)) return feed.set(c, m.watch.map((w) => [canon(w?.[0]), norm(w?.[1])]));
  const n = norm(m.sub), src = canon(m.src), seq = ++c.seq;
  if (!n || !providers.get(src)?.configured) return;
  const tf = providers.get(src).tfs.includes(m.tf) ? m.tf : null;
  if (n === c.sym && src === c.src) { c.tf = tf; last.set(src, n, tf); return; } // only the timeframe changed
  try {
    const p = use(src); // the page subscribes as soon as its socket opens, so this may be what first connects the source
    await gate.wait(p.id, () => p.ready(), p.label);
    if (seq !== c.seq || c.readyState !== WebSocket.OPEN) return;
    if (!(await p.symbols()).includes(n)) return; // not a symbol of this source: nothing to watch
  } catch { return; }
  if (seq !== c.seq || c.readyState !== WebSocket.OPEN) return;
  if (c.sym) release(c.src, c.sym, true);
  throttle.drop(c); // anything held belongs to the previous symbol
  c.src = src; c.sym = n; c.tf = tf; retain(src, n, true); last.set(src, n, tf);
}
wss.on('connection', (c) => {
  c.src = c.sym = c.tf = null; c.seq = 0;
  for (const [src, v] of up) c.send(JSON.stringify({ status: v ? 'up' : 'down', src }));
  c.on('message', (d) => onSub(c, d).catch((e) => log('subscribe failed:', e.message)));
  c.on('close', () => { c.seq++; throttle.drop(c); feed.drop(c); if (c.sym) release(c.src, c.sym, true); c.sym = null; });
});

/* Resume watching the symbols that still have alerts (those that expired while the server was off stop first) */
book.sweep();
for (const a of book.list()) {
  if (a.status !== 'active') continue;
  try { use(a.src); retain(a.src, a.symbol); } catch (e) { log(`pausing alert: ${e.message}`); a.status = 'paused'; book.reindex(a); }
}

/* Warm start: connect the source shown last time right away, and once it is up watch that symbol, so the first page
   load finds the connection made and the price stream already running. The symbol is held only for a short while
   (until the page has taken its own hold); a different source or symbol is simply started on demand as before.
   WARM_START=off in .env turns it off. */
const WARM_HOLD_MS = 60000;
async function warmStart() {
  if (env.WARM_START === 'off') return;
  const w = last.read();
  if (!w) return;
  try {
    const p = use(w.src);
    log(`warm start: connecting ${p.label}`);
    await gate.wait(p.id, () => p.ready(), p.label);
    if (!(await p.symbols()).includes(w.sym)) return;
    retain(p.id, w.sym, true);
    setTimeout(() => release(p.id, w.sym, true), WARM_HOLD_MS).unref();
    log(`warm start: ${p.label} ready, watching ${w.sym}`);
  } catch (e) { log(`warm start skipped: ${e.message}`); }
}

server.listen(PORT, '127.0.0.1', () => {
  const on = [...providers.values()].filter((p) => p.configured && !p.hidden).map((p) => p.label);
  log(`Chart: http://localhost:${PORT}  (sources: ${on.join(', ')}; R2 bar cache ${barCache ? 'on' : 'off'})`);
  warmStart();
});
const bye = () => { last.flushSync(); return Promise.race([barCache ? barCache.flush() : null, new Promise((r) => setTimeout(r, 1500))]).then(() => process.exit(0)); };
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
