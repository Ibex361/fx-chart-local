/* Catches the alerts that live ticks missed: the server was off, the stream was down, the phone suspended Termux, or
   the broker never streamed the price (streams skip prices). The broker's own M1 bars are replayed against each alert.

   Each alert carries two times (epoch ms):
     armedAt  its dir / armed state holds from here: set when it is created, moved, restarted or armed by a tick
     seen     every closed bar before this has been checked
     gap      { dir, armed, from, seen, to }: the state before a tick changed it, for the bars up to `to` not yet checked
   Only prices that are provably later than both count. A whole bar after them is checked by its high and low; the bar
   they fall inside only by its close, because its high or low may be older than the alert. */

const MIN = 60000;
export const SETTLE_MS = 30000; // a closed bar is final, and may move `seen`, this long after it ended
export const SKEW_MS = 5000;    // allowance for the phone clock running behind the broker's

const reached = (a, p) => (a.dir > 0 ? p >= a.price : p <= a.price);
const dirFrom = (a, p) => (a.cond === 'up' ? 1 : a.cond === 'down' ? -1 : p < a.price ? 1 : p > a.price ? -1 : 0);

/* Runs one alert over ascending M1 bars, updating its state as take() would have. Returns the first crossing found
   ({ at, dir, price }) or null. A one-shot alert stops there and becomes 'triggered'; a repeating one follows the rest
   of the bars so its state ends up right, but is reported once. shift: subtracted from bar prices to get the bid. */
export function replay(a, bars, opts = {}) {
  const earlier = a.gap && (a.status === 'active' || a.unchecked) ? replayGap(a, bars, opts) : null;
  const later = walk(a, bars, opts);
  return earlier || later;
}

/* The bars from before a tick changed the state, run with the state as it was then */
function replayGap(a, bars, opts) {
  const g = a.gap;
  const old = { ...a, dir: g.dir, armed: g.armed, armedAt: g.from, seen: g.seen, gap: undefined };
  const hit = walk(old, bars.filter((b) => b.time * 1000 < g.to), opts);
  Object.assign(g, { dir: old.dir, armed: old.armed, seen: old.seen || 0 });
  if (hit) {
    a.firedAt = old.firedAt;
    if (!a.repeat) { a.status = old.status; delete a.unchecked; }
  }
  const { now = Date.now() } = opts, last = bars[bars.length - 1];
  if (hit || (last && last.time * 1000 + MIN >= g.to && now >= g.to + MIN + SETTLE_MS)) delete a.gap;
  return hit;
}

function walk(a, bars, { now = Date.now(), shift = 0 } = {}) {
  let first = null;
  for (const raw of bars) {
    if (a.status !== 'active' && !(a.status === 'expired' && a.unchecked)) break;
    if (raw.x) continue; // borrowed history: another broker's prices
    const start = raw.time * 1000, end = start + MIN;
    if (a.expires && end > a.expires) break;
    const from = Math.max((a.armedAt || 0) + SKEW_MS, a.seen || 0);
    if (end <= from) continue;
    const closed = end + SETTLE_MS <= now, whole = start >= from;
    if (!whole && !closed) continue; // its close is not known yet
    const close = raw.close - shift;
    const open = whole ? raw.open - shift : close, high = whole ? raw.high - shift : close, low = whole ? raw.low - shift : close;

    if (!a.dir) {
      const d = dirFrom(a, open);
      if (d && whole) { a.dir = d; a.armed = !reached(a, open); }
      else if (closed) { a.dir = dirFrom(a, close); a.armed = !!a.dir && !reached(a, close); }
      if (!a.dir) continue;
    }
    if (!a.armed && whole && !reached(a, open)) a.armed = true;
    let hit = false;
    if (a.armed) hit = reached(a, a.dir > 0 ? high : low);
    else if (closed && reached(a, close)) hit = whole && (a.dir > 0 ? low < a.price : high > a.price); // went back, then crossed
    else if (closed) a.armed = true;

    if (hit) {
      const told = a.repeat && a.firedAt && Math.abs(start - a.firedAt) < MIN; // once a minute, as live
      if (!told) { first ||= { at: start, dir: a.dir, price: a.dir > 0 ? high : low }; a.firedAt = now; }
      if (!a.repeat) { a.status = 'triggered'; delete a.unchecked; return first; }
      if (a.cond === 'cross') a.dir = -a.dir;
      a.armed = closed && !reached(a, close);
    }
    if (closed) a.seen = end;
  }
  return first;
}

/* "14:32, 1 h ago"; with the date when it was another day */
export function when(at, now = Date.now()) {
  const d = new Date(at), p = (n) => String(n).padStart(2, '0'), m = Math.round((now - at) / MIN);
  const ago = m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`;
  const day = d.toDateString() === new Date(now).toDateString() ? '' : `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })} `;
  return `${day}${p(d.getHours())}:${p(d.getMinutes())}, ${ago}`;
}

const WINDOW = 900; // M1 bars per history request
const MAX_BACK = 120 * 86400000;

/* Runs the check for every alert that needs it.
   bars(src, sym, toMs, count): the broker's M1 bars. shift(src, sym): see replay. found(alert, hit): notify.
   found's third argument: it was still active (holding its price stream). saved(): alerts changed and should be written. */
export function createRecovery({ book, bars, found, saved, shift = () => 0, log = () => {}, now = Date.now }) {
  const due = (a) => !a.conds && (a.status === 'active' || (a.status === 'expired' && a.unchecked)); // technical alerts replay in alerts-tech.js
  const of = (src, sym) => book.list().filter((a) => a.src === src && a.symbol === sym && due(a));
  const busy = new Map(); // source -> promise: one pass per source at a time, so a slow broker holds up only itself
  const again = new Set(), failing = new Set();

  const feed = (src, sym, rows, told) => {
    let changed = false;
    for (const a of of(src, sym)) { // read after the request: an alert edited or deleted meanwhile is seen as it is now
      const before = JSON.stringify(a), wasActive = a.status === 'active';
      const hit = replay(a, rows, { now: now(), shift: shift(src, sym) });
      book.reindex(a);
      if (JSON.stringify(a) !== before) changed = true;
      if (hit && !told.has(a.id)) { told.add(a.id); found(a, hit, wasActive); } // one report per pass, however long the gap
    }
    if (changed) saved();
  };

  async function symbol(src, sym) {
    const t = now(), mine = of(src, sym), told = new Set();
    if (!mine.length) return;
    let cursor = Math.max(t - MAX_BACK, Math.min(...mine.map((a) => (a.gap ? Math.max(a.gap.from, a.gap.seen) : Math.max(a.armedAt || 0, a.seen || 0)))));
    const latest = await bars(src, sym, t, 5);
    if (!latest.length) return;
    if (cursor < latest[0].time * 1000) { // further back than the newest few bars: walk forward, oldest first
      cursor = Math.floor(cursor / MIN) * MIN;
      while (cursor < latest[0].time * 1000 && of(src, sym).length) {
        const end = cursor + WINDOW * MIN, rows = await bars(src, sym, end - 1, WINDOW);
        feed(src, sym, rows.filter((b) => b.time * 1000 >= cursor && b.time * 1000 < end), told);
        cursor = end;
      }
    }
    feed(src, sym, latest, told);
    let closedOut = false; // expired alerts have had their last look once their whole lifetime is in the past for good
    for (const a of of(src, sym)) if (a.status === 'expired' && a.expires + MIN + SETTLE_MS <= t) { delete a.unchecked; closedOut = true; }
    if (closedOut) saved();
  }

  async function source(src) {
    do {
      again.delete(src);
      const syms = [...new Set(book.list().filter((a) => a.src === src && due(a)).map((a) => a.symbol))];
      for (const sym of syms) {
        const k = `${src}:${sym}`;
        try {
          await symbol(src, sym);
          if (failing.delete(k)) log(`alert check ${k}: working again`);
        } catch (e) {
          if (!failing.has(k)) { failing.add(k); log(`alert check ${k}: ${e.message} (will keep trying)`); }
        }
      }
    } while (again.has(src));
  }

  /* Check one source now, or all of them. A call during a running pass makes that source go round once more. */
  function run(only) {
    const srcs = only ? [only] : [...new Set(book.list().filter(due).map((a) => a.src))];
    return Promise.all(srcs.map((src) => {
      if (busy.has(src)) { if (only) again.add(src); return busy.get(src); }
      const p = source(src).finally(() => busy.delete(src));
      busy.set(src, p);
      return p;
    }));
  }
  return { run };
}
