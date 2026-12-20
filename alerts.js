/* The price alerts. Active ones are indexed by "src:symbol", so a price update for a symbol without alerts costs one
   Map lookup. Paused and triggered alerts stay in the list but out of the index.

   { id, src, symbol, price, cond: 'cross'|'up'|'down', repeat, name, message, push, popup, sound, expires,
     status: 'active'|'paused'|'triggered'|'expired', dir, armed, created, firedAt }
   repeat = TradingView's trigger "Once per minute" (false = "Only once"). expires: ms timestamp, null = open-ended.
   name, message and the push / popup / sound switches are TradingView's Message and Notifications tabs.
   dir: the direction being waited for (1 rising, -1 falling, 0 not known until a price arrives). armed: a price has
   been seen on the near side, so reaching the level now is a real crossing. armedAt: since when dir and armed hold;
   seen, unchecked and gap belong to the check against the broker's bars (alert-recovery.js). */
import './public/prices.js'; // price text that never turns into 1e-7
import './public/candles.js';
import './public/indicators.js';
import './public/alert-rules.js'; // alerts with `conds` (indicator alerts ...): evaluated in alerts-tech.js
const { Prices: { plain }, AlertRules: R } = globalThis;

export const COOLDOWN_MS = 60000; // a repeating alert notifies at most once a minute
const NONE = Object.freeze([]);
const reached = (a, bid) => (a.dir > 0 ? bid >= a.price : bid <= a.price);

/* Start (again) from the current price, if one is known */
export function arm(a, bid, now = Date.now()) {
  a.armedAt = now;
  delete a.seen; delete a.unchecked; delete a.gap;
  a.dir = a.cond === 'up' ? 1 : a.cond === 'down' ? -1 : bid && bid !== a.price ? (a.price > bid ? 1 : -1) : 0;
  a.armed = !!bid && !!a.dir && !reached(a, bid);
  return a;
}

/* Fills in alerts saved by older versions ({ id, src, symbol, price, dir }), which were armed one-shot alerts */
const upgrade = (a) => {
  if (!a.conds) { a.cond ??= 'cross'; a.repeat ??= false; a.armed ??= !!a.dir; }
  a.status ??= 'active';
  a.armedAt ??= Date.now(); // saved by an older version: when it was last moved is unknown, so history counts from now
  a.name ??= ''; a.message ??= a.note ?? ''; delete a.note; // "note" was the one free-text field before name and message
  a.push ??= true; a.popup ??= true; a.sound ??= true; a.expires ??= null;
  return a;
};

/* TradingView's operator names and its default alert text ("EURUSD Crossing Up 1.10000") */
export const OP = Object.freeze({ cross: 'Crossing', up: 'Crossing Up', down: 'Crossing Down' });
export const describe = (a) => (a.conds ? R.describe(a) : `${a.symbol} ${OP[a.cond] || OP.cross} ${plain(a.price)}`);
/* The text of a firing: the message with its {{placeholders}} filled in, or the default text. Unknown ones stay as typed. */
export function render(a, ctx = {}) {
  const at = new Date(ctx.now ?? Date.now()).toISOString();
  const b = ctx.bar, iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const v = { ticker: a.symbol, exchange: ctx.exchange ?? a.src, close: ctx.close, price: a.price, time: at, timenow: at };
  if (a.conds) Object.assign(v, { price: b?.close, open: b?.open, high: b?.high, low: b?.low, close: b?.close, volume: b?.volume, interval: ctx.interval, time: b ? iso(b.time * 1000) : undefined, timenow: iso(Date.now()) });
  const plots = ctx.plots || [];
  plots.slice(0, 20).forEach(([, x], i) => { v[`plot_${i}`] = x; });
  const show = (m, x) => (x === undefined || x === null || x !== x ? m : typeof x === 'number' ? plain(+x.toPrecision(12)) : String(x));
  return (a.message || describe(a)).replace(/\{\{\s*(?:(\w+)|plot\(\s*(["'])(.*?)\2\s*\))\s*\}\}/g, (m, k, q, name) => show(m, k ? v[k] : plots.find(([n]) => n === name)?.[1]));
}

/* A tick is about to change what an alert is waiting for. The history up to now may not have been checked yet (ticks
   come back before the check does), so the old state is kept in a.gap until the broker's bars up to now are seen. */
const keepGap = (a, now) => (a.gap || { dir: a.dir, armed: a.armed, from: a.armedAt || 0, seen: a.seen || 0, to: now });

export function createAlertBook(initial = []) {
  const all = new Map(); // id -> alert, in the order added
  const by = new Map();  // "src:symbol" -> Set of its active alerts
  const keyOf = (a) => `${a.src}:${a.symbol}`;
  const unindex = (a) => {
    const s = by.get(keyOf(a));
    if (s?.delete(a) && !s.size) by.delete(keyOf(a));
  };
  const index = (a) => {
    if (a.status !== 'active' || a.conds) return unindex(a); // technical alerts are not price levels: take() never sees them
    if (!by.has(keyOf(a))) by.set(keyOf(a), new Set());
    by.get(keyOf(a)).add(a);
  };
  const add = (a) => { upgrade(a); all.set(a.id, a); index(a); return a; };
  initial.forEach(add);

  return {
    add,
    get: (id) => all.get(id),
    list: () => [...all.values()],
    reindex: index, // after a status change
    remove(id) {
      const a = all.get(id);
      if (a) { unindex(a); all.delete(id); }
      return a;
    },
    /* Active alerts whose expiration has passed become 'expired'; returns them. */
    sweep(now = Date.now()) {
      const out = [];
      for (const a of all.values()) if (a.status === 'active' && a.expires && now >= a.expires) { a.status = 'expired'; a.unchecked = true; index(a); out.push(a); }
      return out;
    },
    /* The alerts this bid fires. One-shot ones become 'triggered'; repeating ones wait for the next crossing.
       An alert past its expiration does not fire: it becomes 'expired' and comes back as { alert, expired: true }. */
    take(src, sym, bid, now = Date.now()) {
      const s = by.get(`${src}:${sym}`);
      if (!s) return NONE;
      let hit;
      for (const a of s) {
        if (a.expires && now >= a.expires) { a.status = 'expired'; a.unchecked = true; (hit ||= []).push({ alert: a, expired: true }); continue; }
        if (!a.dir) { const gap = keepGap(a, now); arm(a, bid, now); a.gap = gap; continue; }
        if (!a.armed) { if (!reached(a, bid)) { a.gap = keepGap(a, now); a.armed = true; a.armedAt = now; } continue; }
        if (!reached(a, bid)) continue;
        const quiet = a.repeat && a.firedAt && now - a.firedAt < COOLDOWN_MS;
        const dir = a.dir;
        if (a.repeat) { if (a.cond === 'cross') a.dir = -dir; a.armed = !reached(a, bid); a.armedAt = now; }
        else a.status = 'triggered';
        if (quiet) continue;
        a.firedAt = now;
        (hit ||= []).push({ alert: a, dir });
      }
      for (const h of hit || []) index(h.alert);
      return hit || NONE;
    },
  };
}

/* The record of firings (TradingView's Alerts log): the newest `cap`, oldest first */
/* The Alerts log. TradingView removes triggers older than 30 days and keeps the latest 100 of each alert (cleaned daily; here at
   every addition and when the file is read). `cap` is only a safety net for the whole log. */
export const LOG_DAYS = 30, LOG_PER_ALERT = 100;
export function createLog(initial = [], cap = 5000, { days = LOG_DAYS, per = LOG_PER_ALERT, now = Date.now } = {}) {
  let items = initial.slice();
  const tidy = () => {
    const oldest = now() - days * 86400000, seen = new Map(), keep = [];
    for (let i = items.length - 1; i >= 0; i--) { // newest first, so the first `per` of each alert are the latest
      const e = items[i], n = (seen.get(e.id) || 0) + 1;
      seen.set(e.id, n);
      if (!(e.t < oldest) && n <= per) keep.push(e);
    }
    items = keep.reverse();
    if (items.length > cap) items.splice(0, items.length - cap);
  };
  tidy();
  return {
    add(e) { items.push(e); tidy(); return e; },
    list: () => items.slice(),
    clear() { items.length = 0; },
  };
}

/* TradingView's limits: an alert's name 300 characters, its message 4,000 */
export const NAME_MAX = 300, MESSAGE_MAX = 4000;

/* Checks the editable fields of a request body; returns only those present */
export function fields(body, now = Date.now()) {
  const o = {};
  const bad = () => { throw Object.assign(new Error('Bad alert'), { status: 400 }); };
  if (body.price !== undefined) o.price = +body.price > 0 && Number.isFinite(+body.price) ? +body.price : bad();
  if (body.cond !== undefined) o.cond = ['cross', 'up', 'down'].includes(body.cond) ? body.cond : bad();
  if (body.repeat !== undefined) o.repeat = !!body.repeat;
  if (body.name !== undefined) o.name = String(body.name).trim().slice(0, NAME_MAX);
  if (body.message !== undefined) o.message = String(body.message).slice(0, MESSAGE_MAX);
  else if (body.note !== undefined) o.message = String(body.note).slice(0, MESSAGE_MAX); // older pages
  for (const k of ['push', 'popup', 'sound']) if (body[k] !== undefined) o[k] = !!body[k];
  if (body.expires !== undefined) o.expires = body.expires === null ? null : Number.isFinite(+body.expires) && +body.expires > now ? Math.round(+body.expires) : bad();
  if (body.conds !== undefined) Object.assign(o, R.sanitize(body.conds, body.trigger));
  if (body.status !== undefined) o.status = ['active', 'paused'].includes(body.status) ? body.status : bad();
  return o;
}
