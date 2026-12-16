'use strict';
/* Where the page keeps what the person creates. The server owns it (DATA_DIR, see datastore.js); localStorage is only this
   browser's cache, so the page still paints at once and still works when the server is briefly out of reach.
   - Synced: appearance, templates, indicators, autoscale, drawing preferences, favourites ('ap' 'apt' 'ind' 'asc' 'dopt'
     'dfav' 'ddef' 'favs'), and every symbol's drawings ('dr:<SYMBOL>'). Everything else (panel positions, sort orders, the
     last chart) stays in this browser.
   - Start: the server puts its settings into the page (window.__SET). They replace the cache, except a key this browser
     changed and could not send yet (the 'sync.dirty' list): that one wins and is sent again. A synced key the server has
     never seen is sent once (the move from the old localStorage-only versions).
   - Write: localStorage at once, then one request about 300 ms later. A failed request is retried every 5 s, and the
     last changes are sent as the page closes. Other tabs and devices are told through the page's WebSocket (remote()).
   Pure of the page: create() takes its storage, fetch and callbacks, so test/store.test.mjs runs it in Node. */
(() => {
  const SYNC = ['ap', 'apt', 'ind', 'asc', 'dopt', 'dfav', 'ddef', 'favs'];
  const isDr = (k) => /^dr:[A-Z0-9]{1,40}$/.test(k);
  const synced = (k) => SYNC.includes(k) || isDr(k);
  const DIRTY = 'sync.dirty';

  function create({ ls, request, beacon, boot, from, hidden = () => false, onError = () => {}, onRemote = () => {}, delay = 300, retry = 5000 }) {
    const get = (k) => { try { return ls.getItem(k); } catch { return null; } };
    const put = (k, s) => { try { ls.setItem(k, s); return true; } catch { return false; } };
    const read = (k, d) => { try { return JSON.parse(get(k)) ?? d; } catch { return d; } };
    const dirty = new Set(read(DIRTY, []));
    const saveDirty = () => put(DIRTY, JSON.stringify([...dirty]));
    const pending = new Set(); // keys waiting for their request
    let timer = 0, failing = false;

    const body = (k, s) => (isDr(k) ? ['/api/store/drawings', { sym: k.slice(3), items: JSON.parse(s), from }] : ['/api/store/settings', { set: { [k]: JSON.parse(s) }, from }]);

    function queue(k) {
      pending.add(k); dirty.add(k); saveDirty();
      if (!timer) timer = setTimeout(flush, delay);
    }
    function write(k, v) {
      const s = JSON.stringify(v);
      put(k, s); // the cache: failing here (a full quota) must not stop the server copy
      if (synced(k)) { queue(k); if (hidden()) leave(); } // a save made as the page closes (the modules' pagehide handlers) goes out now
    }

    async function flush() {
      timer = 0;
      const keys = [...pending]; pending.clear();
      const failed = [];
      await Promise.all(keys.map(async (k) => {
        const s = get(k);
        if (s === null) { dirty.delete(k); return; }
        try {
          const [url, b] = body(k, s);
          await request(url, { method: 'PUT', body: JSON.stringify(b) });
          if (get(k) === s) dirty.delete(k); else { pending.add(k); } // changed again while it was in flight
        } catch { failed.push(k); }
      }));
      saveDirty();
      if (failed.length) {
        for (const k of failed) pending.add(k);
        if (!failing) { failing = true; onError(); }
        timer = setTimeout(flush, retry);
      } else {
        failing = false;
        if (pending.size && !timer) timer = setTimeout(flush, delay);
      }
    }
    /* The page is closing: send what is left in a way that survives it. Keys stay dirty until a later start sees the server has them. */
    function leave() {
      clearTimeout(timer); timer = 0;
      if (!pending.size) return;
      if (beacon) for (const k of pending) { const s = get(k); if (s !== null) { try { const [url, b] = body(k, s); beacon(url, JSON.stringify(b)); } catch {} } }
      timer = setTimeout(flush, retry); // the page may only have gone to the background: the keys stay pending until a request is acknowledged
    }

    /* ---------- start ---------- */
    function init() {
      const data = boot && boot.data && typeof boot.data === 'object' ? boot.data : null;
      if (!data) { for (const k of dirty) queue(k); return; } // the server did not answer: keep working from the cache
      for (const k of SYNC) {
        if (dirty.has(k)) queue(k);
        else if (k in data) put(k, JSON.stringify(data[k]));
        else if (get(k) !== null) queue(k);
      }
      for (const k of dirty) if (isDr(k)) queue(k);
    }

    /* ---------- drawings of one symbol ---------- */
    /* Resolves { changed } : true when the cache now holds the server's copy (the caller re-reads it). Never rejects. */
    async function pull(k) {
      if (!isDr(k) || dirty.has(k) || pending.has(k)) return { changed: false };
      try {
        const r = await request(`/api/store/drawings?sym=${k.slice(3)}`);
        if (dirty.has(k) || pending.has(k)) return { changed: false }; // edited while the request was out
        if (!r || !Array.isArray(r.items)) { const s = get(k); if (s && s !== '[]') queue(k); return { changed: false }; } // never saved on the server: send ours
        const s = JSON.stringify(r.items);
        if (get(k) === s) return { changed: false };
        put(k, s);
        return { changed: true };
      } catch { return { changed: false }; }
    }

    /* A message from the WebSocket: another tab or device saved something. */
    async function remote(m) {
      if (!m || m.from === from) return;
      if (m.store === 'drawings' && typeof m.sym === 'string') {
        const k = 'dr:' + m.sym;
        if ((await pull(k)).changed) onRemote('drawings', m.sym);
      } else if (m.store === 'settings') {
        try {
          const r = await request('/api/store/settings');
          const changed = [];
          for (const k of SYNC) {
            if (dirty.has(k) || pending.has(k) || !r || !r.data || !(k in r.data)) continue;
            const s = JSON.stringify(r.data[k]);
            if (get(k) !== s) { put(k, s); changed.push(k); }
          }
          if (changed.length) onRemote('settings', changed);
        } catch {}
      }
    }

    init();
    return { read, write, pull, remote, flush, leave, cache: put, dirty: () => [...dirty], pending: () => [...pending] };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { create, SYNC, isDr }; return; }

  /* ---------- browser part ---------- */
  const me = Math.random().toString(36).slice(2, 10);
  let warned = false;
  const request = async (url, o) => {
    const r = await fetch(url, o ? { ...o, headers: { 'content-type': 'application/json' }, keepalive: true } : undefined);
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  };
  const mem = new Map(); // when the browser refuses localStorage (private mode, blocked site data) the page still works until it is closed
  const ls = (() => { try { localStorage.getItem('x'); return localStorage; } catch { return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }; } })();
  const store = create({
    ls, request, from: me, boot: window.__SET, hidden: () => document.hidden,
    beacon: (url, text) => navigator.sendBeacon && navigator.sendBeacon(url, new Blob([text], { type: 'text/plain' })),
    onError: () => { if (!warned && window.toast) { warned = true; window.toast('Could not save to the server; will keep trying'); } },
    onRemote: (what, x) => {
      if (what === 'drawings') window.Draw?.refresh?.(x);
      else if (window.toast) window.toast('Settings changed on another device', 'Reload', () => location.reload());
    },
  });
  addEventListener('pagehide', store.leave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.leave(); });
  window.Store = { ...store, from: me };
})();
