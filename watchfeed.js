/* Live prices for the page's watchlist. The page sends the whole set it wants; the server holds one subscription per
   symbol while it does, and sends the newest price of each changed symbol in one batch every `every` ms, so a long
   list never floods a phone. A source's stream is capped (Capital.com allows 40 instruments per connection) so the
   watchlist leaves room for the chart and alerts; rows over the cap are refreshed by the page from daily bars. */
export function createWatchFeed({ prepare, retain, release, quote, send, every = 500, perSource = 30, total = 120 }) {
  const clients = new Set();
  let timer = null;
  const keyOf = (src, sym) => `${src}:${sym}`;

  function flush() {
    for (const c of clients) {
      if (!c.watchPending.size) continue;
      if (send(c, { q: [...c.watchPending.values()] })) c.watchPending.clear(); // a backed-up socket keeps only the newest
    }
  }
  const run = () => {
    const busy = [...clients].some((c) => c.watched.size);
    if (busy && !timer) { timer = setInterval(flush, every); timer.unref?.(); }
    if (!busy && timer) { clearInterval(timer); timer = null; }
  };

  async function set(c, list) {
    if (!c.watched) { c.watched = new Map(); c.watchPending = new Map(); c.watchSeq = 0; }
    clients.add(c);
    const seq = ++c.watchSeq, want = new Map(), count = new Map();
    for (const item of Array.isArray(list) ? list : []) {
      if (want.size >= total) break;
      const [src, sym] = Array.isArray(item) ? item : [];
      if (typeof src !== 'string' || typeof sym !== 'string' || !src || !sym || want.has(keyOf(src, sym))) continue;
      const n = count.get(src) || 0;
      if (n >= perSource) continue;
      count.set(src, n + 1);
      want.set(keyOf(src, sym), [src, sym]);
    }
    for (const [k, [src, sym]] of c.watched) if (!want.has(k)) { c.watched.delete(k); c.watchPending.delete(k); release(src, sym); }
    // Each source on its own, so one that is still connecting does not hold back the others
    const bySrc = new Map();
    for (const [k, v] of want) if (!c.watched.has(k)) bySrc.set(v[0], [...(bySrc.get(v[0]) || []), v]);
    await Promise.all([...bySrc.values()].map(async (items) => {
      for (const [src, sym] of items) {
        let ok = false;
        try { ok = await prepare(src, sym); } catch { /* not set up, or still connecting: the page asks again */ }
        if (seq !== c.watchSeq) return; // a newer set decides now
        const k = keyOf(src, sym);
        if (!ok || c.watched.has(k)) continue;
        c.watched.set(k, [src, sym]); retain(src, sym);
        const q = quote(src, sym);
        if (q) c.watchPending.set(k, [src, sym, q.b]);
      }
      run();
    }));
    if (seq !== c.watchSeq) return;
    run();
    send(c, { watching: [...c.watched.values()] });
    flush();
  }

  function tick(src, sym, b) {
    const k = keyOf(src, sym);
    for (const c of clients) if (c.watched.has(k)) c.watchPending.set(k, [src, sym, b]);
  }

  function drop(c) {
    if (!c.watched) return;
    c.watchSeq++;
    for (const [src, sym] of c.watched.values()) release(src, sym);
    c.watched.clear(); c.watchPending.clear(); clients.delete(c);
    run();
  }

  return { set, tick, drop, flush };
}
