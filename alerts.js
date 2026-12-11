/* The price alerts. Active ones are indexed by "src:symbol", so a price update for a symbol without alerts costs one
   Map lookup. Paused and triggered alerts stay in the list but out of the index.

   { id, src, symbol, price, cond: 'cross'|'up'|'down', repeat, note, status: 'active'|'paused'|'triggered',
     dir, armed, created, firedAt }
   dir: the direction being waited for (1 rising, -1 falling, 0 not known until a price arrives). armed: a price has
   been seen on the near side, so reaching the level now is a real crossing. */

export const COOLDOWN_MS = 60000; // a repeating alert notifies at most once a minute
const NONE = Object.freeze([]);
const reached = (a, bid) => (a.dir > 0 ? bid >= a.price : bid <= a.price);

/* Start (again) from the current price, if one is known */
export function arm(a, bid) {
  a.dir = a.cond === 'up' ? 1 : a.cond === 'down' ? -1 : bid && bid !== a.price ? (a.price > bid ? 1 : -1) : 0;
  a.armed = !!bid && !!a.dir && !reached(a, bid);
  return a;
}

/* Fills in alerts saved by older versions ({ id, src, symbol, price, dir }), which were armed one-shot alerts */
const upgrade = (a) => {
  a.cond ??= 'cross'; a.repeat ??= false; a.note ??= ''; a.status ??= 'active'; a.armed ??= !!a.dir;
  return a;
};

export function createAlertBook(initial = []) {
  const all = new Map(); // id -> alert, in the order added
  const by = new Map();  // "src:symbol" -> Set of its active alerts
  const keyOf = (a) => `${a.src}:${a.symbol}`;
  const unindex = (a) => {
    const s = by.get(keyOf(a));
    if (s?.delete(a) && !s.size) by.delete(keyOf(a));
  };
  const index = (a) => {
    if (a.status !== 'active') return unindex(a);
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
    /* The alerts this bid fires. One-shot ones become 'triggered'; repeating ones wait for the next crossing. */
    take(src, sym, bid, now = Date.now()) {
      const s = by.get(`${src}:${sym}`);
      if (!s) return NONE;
      let hit;
      for (const a of s) {
        if (!a.dir) { arm(a, bid); continue; }
        if (!a.armed) { a.armed = !reached(a, bid); continue; }
        if (!reached(a, bid)) continue;
        const quiet = a.repeat && a.firedAt && now - a.firedAt < COOLDOWN_MS;
        const dir = a.dir;
        if (a.repeat) { if (a.cond === 'cross') a.dir = -dir; a.armed = !reached(a, bid); }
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

/* Checks the editable fields of a request body; returns only those present */
export function fields(body) {
  const o = {};
  const bad = () => { throw Object.assign(new Error('Bad alert'), { status: 400 }); };
  if (body.price !== undefined) o.price = +body.price > 0 && Number.isFinite(+body.price) ? +body.price : bad();
  if (body.cond !== undefined) o.cond = ['cross', 'up', 'down'].includes(body.cond) ? body.cond : bad();
  if (body.repeat !== undefined) o.repeat = !!body.repeat;
  if (body.note !== undefined) o.note = String(body.note).slice(0, 140);
  if (body.status !== undefined) o.status = ['active', 'paused'].includes(body.status) ? body.status : bad();
  return o;
}
