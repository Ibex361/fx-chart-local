/* Evaluates technical alerts (alerts with `conds`: see public/alert-rules.js) on the server, so they fire with the tab
   closed. Price-level alerts keep their own, older path in alerts.js; the two share the book, the log and the notifier.

   Three ways a condition is looked at, all with the same indicator maths as the chart (public/indicators.js):
   - live    Only once / Every time / Once per bar / Once per minute: on every tick, against the broker's bars of each
             timeframe with the newest bar extended by the tick (Candles.tick, the chart's own rule). One incremental
             step per indicator, so a tick costs microseconds. Nothing is read from the broker on the tick path.
   - close   Once per bar close: never on ticks. When a bar of the alert's interval has ended, the broker's own closed bars
             are read and every bar not judged yet is judged once, so a late look gives the same answer as a prompt one.
   - replay  What live ticks missed (server off, phone asleep, stream down or skipping prices): the broker's closed M1
             bars are replayed, each as four prices, with the bars of each timeframe rebuilt as they stood at that moment.

   State kept on the alert (persisted):
     armedAt  nothing before this may fire it: set when it is created, edited or restarted
     closed   close: every bar that ended at or before this (ms) has been judged
     rs       replay: { seen, prev } = M1 bars before seen have been replayed; prev = the last samples
     fires    times (ms) of the recent firings, for de-duplication and the too-often rule
     lastBar  Once per bar: start (s) of the bar that fired last
     dsig     alerts on drawings: what the drawings it follows looked like when it was armed (AlertDraw.signature)
   Live samples are in memory only.

   Alerts on drawings (public/alert-draw.js) are the same conditions with a drawing's line as an operand. The line is read from
   the saved drawing at every look, so it is where the drawing is now. When a drawing's points or extensions change the alert
   restarts from that moment, as TradingView's does; when the drawing is deleted the alert stops and says why (a.why). */
import './public/prices.js';
import './public/candles.js';
import './public/indicators.js';
import './public/drawings.js'; // alert-draw.js reads bar positions from it
import './public/alert-draw.js';
import './public/alert-rules.js';

const { Candles: C, Indicators: I, AlertRules: R, AlertDraw: D } = globalThis;
const MIN = 60000, FIXED = 14400;
export const SETTLE_MS = 30000;   // a closed M1 bar is final this long after it ended
export const CLOSE_GRACE_MS = 2500; // how long after a bar's end the broker is asked for it
export const BAR_SETTLE_MS = 20000;
export const SKEW_MS = 5000;
export const LATE_MS = 90000;     // a firing found this long after it happened says so
export const TOO_OFTEN = { n: 15, ms: 180000 }; // TradingView: more than 15 triggers in 3 minutes stops the alert
const MAX_BARS = 20000, PAGE = 2000, M1_BACK = 8 * 86400; // M1_BACK (s): replay never reaches further back than this
const RESYNC_MS = 30000, REPLAY_MS = 60000;

export const isTech = (a) => Array.isArray(a.conds);
/* The ids of the drawings an alert follows */
export const drawIdsOf = (a) => [...new Set((a.conds || []).flatMap(R.operandsOf).filter((o) => o.k === 'draw').map((o) => o.id))];
/* What the drawings an alert follows look like now ('' when one of them is gone): the alert restarts when this changes */
export const drawSig = (a, draws) => {
  const ids = drawIdsOf(a);
  return ids.every((id) => draws && draws.has(id)) ? ids.map((id) => D.signature(draws.get(id))).join('|') : '';
};
const endOf = (tf, t) => t + C.spanOf(tf, t);

/* ---------- a world: bars per timeframe, and what the operands are worth on them ---------- */
export function createWorld(draws = null) {
  const tfs = new Map();   // tf -> { bars, rev }
  const calcs = new Map(); // tf|id|inputs -> { st, rev, n }
  const lines = new Map(); // tf|drawing|part -> the drawing's line on this timeframe's bars (AlertDraw.value)
  const at = (tf) => { let s = tfs.get(tf); if (!s) tfs.set(tf, (s = { bars: [], rev: 0 })); return s; };
  function outputs(o, tf, volume) {
    const s = at(tf), key = `${tf}|${o.id}|${JSON.stringify(o.p)}`;
    let c = calcs.get(key);
    if (!c) calcs.set(key, (c = { st: null, rev: -1 }));
    const full = !c.st || c.rev !== s.rev;
    // same rev: only the newest bar(s) can have changed, so only they are computed
    c.st = I.calc(I.get(o.id), o.p, s.bars, full ? null : c.st, full ? 0 : Math.max(0, c.st.n - 1), { span: C.SPAN[tf], tf, volume });
    c.rev = s.rev;
    return c.st.off ? null : c.st.o[o.plot];
  }
  /* A drawing's price at bar i. The line is worked out again only when the bars, or the drawing itself, changed. */
  function drawn(o, tf, bars, i) {
    const d = w.draws && w.draws.get(o.id);
    if (!d) return NaN;
    const s = at(tf), key = `${tf}|${o.id}|${o.part}`;
    let c = lines.get(key);
    if (!c || c.rev !== s.rev || c.n !== bars.length || c.d !== d || c.h !== w.hours?.()) { bars.hours = w.hours?.(); lines.set(key, (c = { h: bars.hours, rev: s.rev, n: bars.length, d, line: D.value(d, o.part, bars, C.SPAN[tf]) })); }
    return c.line ? c.line.at(i) : NaN;
  }
  const w = {
    draws, // Map: drawing id -> drawing, or null
    at,
    tfs: () => tfs,
    set(tf, bars) { const s = at(tf); s.bars = bars; s.rev++; },
    has: (tf) => at(tf).bars.length > 0,
    /* Index of the newest bar of tf that had ended by time T (s), or -1 */
    closedAt(tf, T) {
      const b = at(tf).bars;
      let lo = 0, hi = b.length - 1, r = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (endOf(tf, b[m].time) <= T) { r = m; lo = m + 1; } else hi = m - 1; }
      return r;
    },
    value(o, c, i, volume) {
      if (o.k === 'value') return o.v;
      const tf = R.tfOf(o, c), b = at(tf).bars;
      if (i < 0 || i >= b.length) return NaN;
      if (o.k === 'price') return b[i].close;
      if (o.k === 'draw') return drawn(o, tf, b, i);
      const out = outputs(o, tf, volume);
      return out ? out[i] : NaN;
    },
    /* One condition's operands now. T null: live (the newest, forming bar; an operand waiting for closes reads the last
       closed one by `now` s). T a number: as of that bar close. */
    sample(c, T, now, volume) {
      const idx = (o) => {
        const tf = R.tfOf(o, c);
        if (T !== null) return w.closedAt(tf, T);
        return o.tf && o.wait ? w.closedAt(tf, now) : at(tf).bars.length - 1;
      };
      const val = (o) => (o.k === 'value' ? o.v : w.value(o, c, idx(o), volume));
      const s = { l: val(c.left), r: val(c.right) };
      if (c.right2) s.r2 = val(c.right2);
      if (R.kindOf(c.op) === 'moving') {
        const i = idx(c.left);
        s.past = [];
        for (let j = Math.max(0, i - c.bars); j < i; j++) s.past.push(w.value(c.left, c, j, volume));
      }
      return s;
    },
  };
  return w;
}

/* One evaluation of an alert against a world. prev: the samples of the previous evaluation, or null.
   Returns { hit, prev }. */
export function evaluate(a, w, prev, T, now, volume) {
  const close = T !== null, next = [];
  let hit = true;
  a.conds.forEach((c, i) => {
    const cur = w.sample(c, T, now, volume), p = prev ? prev[i] : null;
    if (!R.met(c, p, cur, close)) hit = false;
    next.push(R.remember(cur));
  });
  return { hit, prev: next };
}

/* May a condition that holds at time t (ms) notify, given the alert's trigger? Records the firing when it may.
   bar: start (s) of the bar of the base interval that t is in. */
export function admit(a, t, bar) {
  if (a.status !== 'active') return false;
  const last = a.firedAt || 0;
  if (a.trigger === 'minute' && last && t - last < MIN) return false;
  if (a.trigger === 'bar') {
    if (a.lastBar !== undefined && bar <= a.lastBar) return false;
    a.lastBar = bar;
  }
  a.firedAt = t;
  const f = (a.fires || []).filter((x) => t - x < TOO_OFTEN.ms);
  f.push(t); a.fires = f;
  if (a.trigger === 'once') a.status = 'triggered';
  else if (f.length > TOO_OFTEN.n) a.status = 'throttled';
  return true;
}

export function rearm(a, now = Date.now()) {
  a.armedAt = now;
  for (const k of ['closed', 'rs', 'fires', 'lastBar', 'firedAt', 'unchecked', 'why']) delete a[k];
  return a;
}

/* What the message placeholders and the log need from the moment of a firing */
export function context(a, w, T, now, volume) {
  const tf = R.baseTf(a.conds), b = w.at(tf).bars, i = T !== null ? w.closedAt(tf, T) : b.length - 1, bar = b[i];
  const plots = [], ind = a.conds.flatMap(R.operandsOf).find((o) => o.k === 'ind');
  if (ind) {
    const c = a.conds.find((x) => R.operandsOf(x).includes(ind)), otf = R.tfOf(ind, c);
    const j = T !== null ? w.closedAt(otf, T) : ind.tf && ind.wait ? w.closedAt(otf, now) : w.at(otf).bars.length - 1;
    for (const pl of I.plotsOf(I.get(ind.id), ind.p)) plots.push([pl.label, w.value({ ...ind, plot: pl.k }, c, j, volume)]);
  }
  return { interval: R.tfShort(tf), bar: bar ? { ...bar } : null, plots };
}

/* ---------- history cache: the broker's bars per source, symbol and timeframe ---------- */
export function createHistory({ bars, now = Date.now }) {
  const map = new Map(), chain = new Map();
  async function load(src, sym, tf, count, since) {
    const key = `${src}|${sym}|${tf}`;
    let have = map.get(key);
    const t = now();
    if (have && have.length) {
      const n = Math.min(PAGE, Math.max(3, Math.ceil((t / 1000 - have[have.length - 1].time) / C.SPAN[tf]) + 3));
      const fresh = await bars(src, sym, tf, t, n);
      if (fresh.length) have = C.joins(have, fresh) ? C.merge(have, fresh, false).candles : null;
    }
    if (!have || !have.length) have = await bars(src, sym, tf, t, Math.min(PAGE, count));
    while (have.length && have.length < MAX_BARS && (have.length < count || have[0].time > since)) {
      const older = (await bars(src, sym, tf, have[0].time * 1000 - 1, PAGE)).filter((b) => b.time < have[0].time);
      if (!older.length) break;
      have = older.concat(have);
    }
    let keep = Math.max(0, have.length - count); // only what was asked for stays in memory
    if (since !== Infinity) { let k = 0; while (k < keep && have[k].time < since) k++; keep = k; }
    keep = Math.max(keep, have.length - MAX_BARS);
    if (keep) have = have.slice(keep);
    map.set(key, have);
    return have.map((b) => ({ ...b })); // callers extend their copy with ticks
  }
  return {
    /* one request chain per series: two callers never page the same history at once */
    get(src, sym, tf, count, since = Infinity) {
      const key = `${src}|${sym}|${tf}`, p = (chain.get(key) || Promise.resolve()).catch(() => {}).then(() => load(src, sym, tf, count, since));
      chain.set(key, p);
      p.catch(() => {}).then(() => { if (chain.get(key) === p) chain.delete(key); });
      return p;
    },
    keep(prefixes) { for (const k of map.keys()) if (!prefixes.has(k.slice(0, k.lastIndexOf('|')))) map.delete(k); },
  };
}

/* What a set of alerts needs: tf -> { count, since (s) } */
export function needs(alerts, nowSec, draws = null) {
  const out = new Map();
  const add = (tf, count, since) => {
    const o = out.get(tf) || { count: 0, since: Infinity };
    o.count = Math.max(o.count, count); o.since = Math.min(o.since, since); out.set(tf, o);
  };
  for (const a of alerts) {
    add(R.baseTf(a.conds), 5, Infinity);
    for (const c of a.conds) {
      for (const o of R.operandsOf(c)) {
        if (o.k === 'value') continue;
        // a drawing's line is placed by counting bars from its first point, so the bars must reach back to it
        const since = o.k === 'draw' ? D.startOf(draws && draws.get(o.id)) - 3 * C.SPAN[R.tfOf(o, c)] : R.historyStart(o, nowSec);
        add(R.tfOf(o, c), R.warmup(o) + (c.bars || 0), since);
      }
    }
  }
  return out;
}

/* ---------- replay of M1 bars ----------
   hist: tf -> the broker's bars of that timeframe (complete up to now). m1: ascending M1 bars.
   Runs the alerts' conditions over the closed M1 bars each alert has not seen. Returns [{ a, at, ctx }]: at most one
   firing per alert (the first). Mutates a.rs, and through admit() the alert's firing state. */
export function replay(alerts, hist, m1, { now = Date.now(), shift = 0, volume = true, draws = null, hours = null } = {}) {
  const found = [];
  const todo = alerts.filter((a) => a.trigger !== 'close' && (a.status === 'active' || (a.status === 'expired' && a.unchecked)));
  if (!todo.length || !m1.length) return found;
  const from = (a) => Math.max((a.armedAt || 0) + SKEW_MS, a.rs?.seen || 0);
  const start = Math.min(...todo.map(from));
  const w = Object.assign(createWorld(draws), { hours }), full = new Map(), next = new Map();
  for (const [tf, bars] of hist) { full.set(tf, bars); next.set(tf, 0); w.set(tf, []); }
  const first = m1[0].time;
  for (const [tf, bars] of full) { // everything that had closed before the first M1 bar is the broker's own
    let k = 0;
    while (k < bars.length && endOf(tf, bars[k].time) <= first) k++;
    w.set(tf, bars.slice(0, k).map((b) => ({ ...b }))); next.set(tf, k);
  }
  const step = (t, p, vol) => { // one price at time t (s): every timeframe's forming bar as it stood then
    for (const [tf, bars] of full) {
      const s = w.at(tf);
      let k = next.get(tf); // no rev bump when a bar opens: only the newest bars changed, which is what an incremental calc recomputes
      while (k < bars.length && bars[k].time <= t) {
        const b = bars[k], L = s.bars.length - 1;
        if (L >= 0 && k > 0 && s.bars[L].time === bars[k - 1].time) s.bars[L] = { ...bars[k - 1] }; // the previous one closed: exact again
        s.bars.push({ time: b.time, open: p, high: p, low: p, close: p, volume: 0 });
        k++;
      }
      next.set(tf, k);
      const f = s.bars[s.bars.length - 1];
      if (!f) continue;
      if (t >= endOf(tf, f.time)) continue;
      if (p > f.high) f.high = p;
      if (p < f.low) f.low = p;
      f.close = p; f.volume += vol;
    }
  };
  const done = new Set();
  for (const raw of m1) {
    const t0 = raw.time, ms = t0 * 1000, end = ms + MIN;
    if (end + SETTLE_MS > now) break; // not final yet
    const up = raw.close >= raw.open;
    const path = [raw.open, up ? raw.low : raw.high, up ? raw.high : raw.low, raw.close].map((x) => x - shift);
    const v = (raw.volume || 0) / 4;
    for (let j = 0; j < 4; j++) {
      const t = t0 + j * 19;
      step(t, path[j], v);
      if (end <= start || raw.x) continue;
      for (const a of todo) {
        if (done.has(a.id)) continue;
        const f = from(a);
        if (end <= f || (a.expires && end > a.expires)) continue;
        a.rs ||= {};
        const whole = ms >= f;
        if (!whole && j < 3) continue; // the minute it was armed in counts only by its close: the rest may be older
        const r = evaluate(a, w, a.rs.prev || null, null, t + 1, volume);
        a.rs.prev = r.prev;
        if (!r.hit) continue;
        const b = w.at(R.baseTf(a.conds)).bars, bar = b.length ? b[b.length - 1].time : t0;
        const told = (a.fires || []).some((x) => x > ms - MIN && x < end + MIN) || (a.trigger === 'bar' && a.lastBar !== undefined && bar <= a.lastBar);
        if (told) continue;
        const wasActive = a.status === 'active';
        if (!wasActive) a.status = 'active'; // expired since, but this happened in its lifetime
        if (admit(a, ms, bar)) { found.push({ a, at: ms, ctx: context(a, w, null, t + 1, volume) }); done.add(a.id); }
        if (!wasActive && a.status === 'active') a.status = 'expired';
      }
    }
    for (const a of todo) if (end > from(a) && !done.has(a.id)) (a.rs ||= {}).seen = end;
  }
  for (const a of todo) if (done.has(a.id)) { a.rs ||= {}; a.rs.seen = Math.floor((now - SETTLE_MS) / MIN) * MIN; delete a.rs.prev; } // one report per pass
  return found;
}

/* ---------- bar closes ----------
   Judges every bar of the alert's interval that ended after a.closed. The newest bar the broker returned is believed
   final only once a later bar exists or BAR_SETTLE_MS has passed (history can lag the stream right after a close).
   hist: tf -> the broker's bars. Returns
   [{ a, at, ctx }] (at most the newest firing) and moves a.closed. */
export function closes(a, hist, { now = Date.now(), volume = true, draws = null, hours = null } = {}) {
  const w = Object.assign(createWorld(draws), { hours });
  for (const [tf, bars] of hist) w.set(tf, bars);
  const tf = R.baseTf(a.conds), bars = w.at(tf).bars, cutoff = now - 1000;
  const since = Math.max(a.closed || 0, (a.armedAt || 0));
  let hit = null;
  for (let i = 0; i < bars.length; i++) {
    const T = endOf(tf, bars[i].time), ms = T * 1000;
    if (ms > cutoff || (i === bars.length - 1 && now < ms + BAR_SETTLE_MS)) break;
    if (ms <= since || bars[i].x) continue;
    if (a.expires && ms > a.expires) break;
    a.closed = ms;
    const before = i > 0 ? evaluate(a, w, null, endOf(tf, bars[i - 1].time), 0, volume).prev : null;
    if (!evaluate(a, w, before, T, 0, volume).hit) continue;
    const wasActive = a.status === 'active';
    if (!wasActive && !(a.status === 'expired' && a.unchecked)) break;
    hit = { a, at: ms, ctx: context(a, w, T, T, volume) };
    a.firedAt = ms; // one report per look, however many bars it covers
  }
  return hit ? [hit] : [];
}

/* ---------- the runner: owns the live worlds and the timers ---------- */
export function createTech({ book, bars, fire, saved, changed = () => {}, shift = () => 0, volume = () => true, drawings = () => null, hours = () => null, log = () => {}, now = Date.now }) {
  const history = createHistory({ bars, now });
  const live = new Map();   // "src|sym" -> { src, sym, world, alerts, ready, loading, syncAt, nextClose, replayAt, prev: Map }
  const failing = new Set();
  const due = (a) => isTech(a) && (a.status === 'active' || (a.status === 'expired' && a.unchecked));
  const fail = (k, e) => { if (!failing.has(k)) { failing.add(k); log(`alert check ${k}: ${e.message} (will keep trying)`); } };
  const fine = (k) => { if (failing.delete(k)) log(`alert check ${k}: working again`); };

  /* Alerts on drawings follow them: a moved drawing restarts the alert, a deleted one stops it. Returns whether any alert changed. */
  function follow() {
    let any = false;
    for (const a of book.list()) {
      if (!isTech(a) || a.status !== 'active') continue;
      const ids = drawIdsOf(a);
      if (!ids.length) continue;
      const draws = drawings(a.src, a.symbol), sig = drawSig(a, draws);
      if (!sig && a.dsig === undefined && now() - (a.created || 0) < 30000) continue; // just made: its drawing may still be on its way to the server
      if (!sig) { a.status = 'paused'; a.why = 'A drawing it follows was deleted'; delete a.dsig; changed(a); any = true; continue; }
      if (a.dsig === sig) continue;
      const first = a.dsig === undefined;
      a.dsig = sig; any = true;
      if (!first) { rearm(a, now()); reset(a.id); }
    }
    return any;
  }

  /* Re-reads the book: which symbols need a world. Call after any change to the alerts. */
  function refresh() {
    follow();
    const by = new Map();
    for (const a of book.list()) {
      if (!due(a)) continue;
      const k = `${a.src}|${a.symbol}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(a);
    }
    for (const k of live.keys()) if (!by.has(k)) live.delete(k);
    for (const [k, alerts] of by) {
      let s = live.get(k);
      if (!s) { const [src, sym] = k.split('|'); live.set(k, (s = { k, src, sym, world: Object.assign(createWorld(), { hours: () => hours(src, sym) }), alerts: [], tfs: '', ready: false, loading: null, syncAt: 0, replayAt: 0, closeAt: 0, prev: new Map() })); }
      s.alerts = alerts;
      s.draws = drawings(s.src, s.sym);
      s.world.draws = s.draws;
      const dids = new Set(alerts.flatMap(drawIdsOf));
      const sig = [...needs(alerts, now() / 1000, s.draws)].map(([tf, n]) => `${tf}:${n.count}`).join() + [...dids].map((id) => `|${D.signature(s.draws && s.draws.get(id))}`).join('');
      if (sig !== s.tfs) { s.tfs = sig; s.ready = false; s.syncAt = 0; }
      for (const id of s.prev.keys()) if (!alerts.some((a) => a.id === id)) s.prev.delete(id);
    }
    history.keep(new Set(by.keys()));
  }
  function reset(id) { for (const s of live.values()) s.prev.delete(id); }

  async function read(s, alerts = s.alerts) {
    const hist = new Map();
    for (const [tf, n] of needs(alerts, now() / 1000, s.draws)) hist.set(tf, await history.get(s.src, s.sym, tf, n.count, n.since));
    return hist;
  }
  function sync(s) {
    s.loading ||= (async () => {
      const t = now(), hist = await read(s);
      for (const [tf, b] of hist) {
        const old = s.world.at(tf).bars;
        s.world.set(tf, old.length && C.joins(old, b) && s.ready ? C.merge(old, b, true).candles.slice(-b.length - 5) : b);
      }
      s.ready = true; s.syncAt = t; fine(s.k);
    })().catch((e) => { s.syncAt = now() - RESYNC_MS + 5000; fail(s.k, e); }).finally(() => { s.loading = null; });
    return s.loading;
  }

  function announce(a, at, ctx, late) {
    fire(a, { at, late, ...ctx });
    if (a.status !== 'active') changed(a);
  }

  /* A live price (ts: the broker's tick time in ms, or anything implausible). */
  function tick(src, sym, bid, ts, n = 0) {
    const s = live.get(`${src}|${sym}`);
    if (!s || !s.ready) return;
    const clock = now(), t = Math.abs(ts - clock) < 120000 ? ts : clock, sec = t / 1000;
    for (const [tf, x] of s.world.tfs()) {
      const b = x.bars, len = b.length;
      if (!len) continue;
      const r = C.tick(b, C.spanOf(tf, b[len - 1].time), C.SPAN[tf] <= FIXED, sec, bid, n);
      if (r === C.NEW || r === C.NEXT) s.syncAt = Math.min(s.syncAt, clock - RESYNC_MS + 1500); // the closed bar gets the broker's own prices
    }
    let dirty = false;
    for (const a of s.alerts) {
      if (a.status !== 'active' || a.trigger === 'close') continue;
      if (a.expires && clock >= a.expires) continue;
      const r = evaluate(a, s.world, s.prev.get(a.id) || null, null, sec, volume(src));
      s.prev.set(a.id, r.prev);
      if (!r.hit) continue;
      const bb = s.world.at(R.baseTf(a.conds)).bars;
      if (!admit(a, t, bb.length ? bb[bb.length - 1].time : sec)) continue;
      dirty = true;
      announce(a, t, context(a, s.world, null, sec, volume(src)), false);
    }
    if (dirty) saved();
  }

  async function judgeCloses(s) {
    const list = s.alerts.filter((a) => a.trigger === 'close' && due(a));
    if (!list.length) return;
    const hist = await read(s, list);
    let dirty = false;
    for (const a of list) {
      if (!due(a) || book.get(a.id) !== a) continue; // edited or deleted while the bars were on their way
      const was = a.closed, t = now();
      for (const h of closes(a, hist, { now: t, volume: volume(s.src), draws: s.draws, hours: s.world.hours })) {
        const wasActive = a.status === 'active';
        if (!wasActive) a.status = 'active';
        a.firedAt = 0;
        const okd = admit(a, h.at, 0);
        if (!wasActive && a.status === 'active') a.status = 'expired';
        if (okd) announce(a, h.at, h.ctx, t - h.at > LATE_MS);
        dirty = true;
      }
      if (a.closed !== was) dirty = true;
    }
    if (dirty) saved();
  }

  async function replayMissed(s) {
    const list = s.alerts.filter((a) => a.trigger !== 'close' && due(a));
    if (!list.length) return;
    const t = now(), sec = t / 1000;
    let from = Math.min(...list.map((a) => Math.max(a.armedAt || 0, a.rs?.seen || 0))) / 1000;
    from = Math.max(from, sec - M1_BACK);
    const hist = await read(s, list);
    /* M1 bars from the start of the oldest bar still forming at `from`, so forming highs, lows and volumes are right */
    let since = from;
    for (const [tf, b] of hist) for (let i = b.length - 1; i >= 0; i--) if (b[i].time <= from) { if (C.SPAN[tf] <= 86400) since = Math.min(since, b[i].time); break; }
    since = Math.max(since, sec - M1_BACK);
    const m1 = (await history.get(s.src, s.sym, 'M1', 5, since)).filter((b) => b.time >= since);
    const mine = list.filter((a) => due(a) && book.get(a.id) === a);
    const before = JSON.stringify(mine.map((a) => [a.status, a.rs]));
    for (const h of replay(mine, hist, m1, { now: t, shift: shift(s.src, s.sym), volume: volume(s.src), draws: s.draws, hours: s.world.hours })) announce(h.a, h.at, h.ctx, t - h.at > LATE_MS);
    let dirty = JSON.stringify(mine.map((a) => [a.status, a.rs])) !== before;
    for (const a of mine) if (a.status === 'expired' && a.expires + MIN + SETTLE_MS <= t) { delete a.unchecked; dirty = true; }
    if (dirty) saved();
  }

  const running = new Map();
  function run(s, what) {
    const k = `${s.k}|${what.name}`;
    if (running.has(k)) return running.get(k);
    const p = what(s).then(() => fine(s.k), (e) => fail(s.k, e)).finally(() => running.delete(k));
    running.set(k, p);
    return p;
  }

  /* Call about once a second. */
  function pulse() {
    const t = now(), jobs = [];
    for (const s of live.values()) {
      const intrabar = s.alerts.some((a) => a.trigger !== 'close' && a.status === 'active');
      if (intrabar && t - s.syncAt >= RESYNC_MS && !s.loading) jobs.push(sync(s));
      if (s.alerts.some((a) => a.trigger !== 'close') && t - s.replayAt >= REPLAY_MS) { s.replayAt = t; jobs.push(run(s, replayMissed)); }
      if (t >= s.closeAt && s.alerts.some((a) => a.trigger === 'close')) {
        /* look again just after the next bar of any close alert ends; at least once a minute (D1 ends, weekends, gaps) */
        let next = t + REPLAY_MS;
        for (const a of s.alerts) {
          if (a.trigger !== 'close') continue;
          const span = C.SPAN[R.baseTf(a.conds)] * 1000;
          if (span > FIXED * 1000) continue;
          const g = Math.ceil((t - CLOSE_GRACE_MS + 1) / MIN) * MIN + CLOSE_GRACE_MS; // bar ends fall on whole minutes
          next = Math.min(next, g);
        }
        s.closeAt = next;
        jobs.push(run(s, judgeCloses).then(() => { // a bar has ended but the broker has not shown it as closed yet: ask again shortly
          const n = now();
          const waiting = s.alerts.some((a) => {
            if (a.trigger !== 'close' || a.status !== 'active') return false;
            const span = C.SPAN[R.baseTf(a.conds)] * 1000;
            return span <= FIXED * 1000 && n % span < BAR_SETTLE_MS + 5000 && (a.closed || a.armedAt || 0) < n - (n % span);
          });
          if (waiting) s.closeAt = Math.min(s.closeAt, n + 4000);
        }));
      }
    }
    return Promise.all(jobs);
  }
  function wake(src) { for (const s of live.values()) if (!src || s.src === src) { s.replayAt = 0; s.closeAt = 0; s.syncAt = 0; s.prev.clear(); } }

  /* A board's drawings were saved: restart or stop the alerts that follow them, and read the bars the new lines need. */
  function drawingsChanged() {
    const any = follow();
    refresh();
    if (any) saved();
    return any;
  }

  refresh();
  return { refresh, reset, tick, pulse, wake, drawingsChanged, ready: (src, sym) => !!live.get(`${src}|${sym}`)?.ready };
}
