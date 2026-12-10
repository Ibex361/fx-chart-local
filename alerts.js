/* The price alerts, indexed by source and symbol.

   Every price update calls take(src, sym, bid). Looking the alerts up by "src:sym" means an update for a symbol
   without alerts (nearly all of them) costs one Map lookup, and an update for a symbol with alerts only looks at
   that symbol's alerts, however many alerts there are in all.

   An alert is { id, src, symbol, price, dir }: dir 1 fires when the bid reaches the price from below, -1 from above.
   Alerts are never changed after they are added (src and symbol are what they are indexed by). list() keeps the
   order in which alerts were added, which is the order of the persisted file and of the page's list. */

const NONE = Object.freeze([]);

export function createAlertBook(initial = []) {
  const all = new Set();   // every alert, in the order added
  const by = new Map();    // "src:symbol" -> Set of its alerts; a key exists only while it has alerts
  const keyOf = (a) => `${a.src}:${a.symbol}`;

  function add(a) {
    const k = keyOf(a);
    let s = by.get(k);
    if (!s) by.set(k, (s = new Set()));
    all.add(a); s.add(a);
    return a;
  }
  function remove(a) {
    if (!all.delete(a)) return false;
    const k = keyOf(a), s = by.get(k);
    s.delete(a);
    if (!s.size) by.delete(k);
    return true;
  }
  for (const a of initial) add(a);

  return {
    add,
    remove,
    /* The alerts of src:sym that this bid has reached. They are removed from the book and returned, oldest first. */
    take(src, sym, bid) {
      const s = by.get(`${src}:${sym}`);
      if (!s) return NONE;
      let hit;
      for (const a of s) if (a.dir > 0 ? bid >= a.price : bid <= a.price) (hit ||= []).push(a);
      if (!hit) return NONE;
      for (const a of hit) remove(a);
      return hit;
    },
    /* Every alert of src:sym, removed and returned (the alert list's delete) */
    removeAll(src, sym) {
      const s = by.get(`${src}:${sym}`);
      if (!s) return NONE;
      const gone = [...s];
      for (const a of gone) remove(a);
      return gone;
    },
    list: () => [...all],
    get size() { return all.size; },
  };
}
