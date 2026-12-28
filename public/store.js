'use strict';
/* Where the page keeps what the person creates. The server owns it (DATA_DIR, see datastore.js); localStorage is only this
   browser's cache, so the page still paints at once and still works when the server is briefly out of reach.
   - Synced: appearance, templates, indicators, autoscale, drawing preferences, favourites ('ap' 'apt' 'ind' 'asc' 'dopt'
     'dfav' 'ddef' 'favs'), and every board's drawings ('dr:<SOURCE>.<SYMBOL>': one symbol on one source).
     Everything else (panel positions, sort orders, the last chart) stays in this browser.
   - Start: the server puts its settings into the page (window.__SET). They replace the cache, except a key this browser
     changed and could not send yet (the 'sync.dirty' list): that one wins and is sent again. A synced key the server has
     never seen is sent once (the move from the old localStorage-only versions).
   - Write: localStorage at once, then one request about 300 ms later. A failed request is retried every 5 s, and the
     last changes are sent as the page closes. Other tabs and devices are told through the page's WebSocket (remote()).
   - Quota: the cache is small and disposable. A value the browser will not store stays in memory (held) for this visit,
     so it is still read back and still sent. To make room, the least recently used board the server is known to hold is
     dropped (never one with an unsent change); housekeeping keeps the latest KEEP boards. Boards come back through pull().
   Pure of the page: create() takes its storage, fetch and callbacks, so test/store.test.mjs runs it in Node. */
(() => {
  const SYNC = ['ap', 'apt', 'ind', 'asc', 'dopt', 'dfav', 'ddef', 'favs', 'tree', 'scr'];
  const LIMIT = 5 * 1024 * 1024, WARN = 0.8, KEEP = 20, USE = 'dr.use'; // localStorage is about 5 MB per site, shared by every chart frame
  const fmt = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
  const isDr = (k) => /^dr:[A-Z0-9_]{1,30}\.[A-Z0-9]{1,40}$/.test(k);
  const isOld = (k) => k === 'drclaim' || /^dr:[A-Z0-9]{1,40}$/.test(k); // left by versions that shared one set across sources
  const isSynced = (k) => SYNC.includes(k) || isDr(k);
  const DIRTY = 'sync.dirty';

  function create({ ls, keys = () => [], request, beacon, boot, from, skip = [], hidden = () => false, onError = () => {}, onRemote = () => {}, onQuota = () => {}, chores = false, limit = LIMIT, keepBoards = KEEP, now = Date.now, delay = 300, retry = 5000, idle = 3000 }) {
    const held = new Map(); // values the browser refused (full quota): kept for this visit so they are read back and still sent
    const raw = (k) => { try { return ls.getItem(k); } catch { return null; } };
    const get = (k) => (held.has(k) ? held.get(k) : raw(k));
    const tryPut = (k, s) => { try { ls.setItem(k, s); return true; } catch { return false; } };
    const drop = (k) => { try { ls.removeItem(k); } catch {} };
    const read = (k, d) => { try { return JSON.parse(get(k)) ?? d; } catch { return d; } };
    const shared = SYNC.filter((k) => !skip.includes(k)); // a chart frame of a layout keeps its own copy of the skipped ones
    const synced = (k) => isSynced(k) && !skip.includes(k);
    const dirty = new Set(read(DIRTY, []));
    const saveDirty = () => put(DIRTY, JSON.stringify([...dirty]));
    const pending = new Set(); // keys waiting for their request
    let timer = 0, failing = false, warnedFull = false;

    /* ---------- the cache's size ---------- */
    /* USE: { board: [last use ms, 1 when the server holds this copy] }. Kept best effort, never by evicting. */
    const useGet = () => { const u = read(USE, {}); return u && typeof u === 'object' && !Array.isArray(u) ? u : {}; };
    function touch(k, confirmed) { // confirmed: 1 the server holds this copy, 0 not yet, undefined unchanged
      if (!isDr(k)) return;
      const id = k.slice(3), u = useGet(), t = now(), m = u[id];
      if (m && t - m[0] < 60000 && (confirmed === undefined || m[1] === confirmed)) return;
      u[id] = [t, confirmed === undefined ? (m ? m[1] : 0) : confirmed];
      tryPut(USE, JSON.stringify(u));
    }
    const cached = () => keys().filter(isDr);
    /* Boards that may be dropped, oldest first: confirmed on the server, nothing unsent, not the key being written. */
    function evictable(except) {
      const u = useGet();
      return cached().filter((k) => k !== except && !dirty.has(k) && !pending.has(k) && !held.has(k) && u[k.slice(3)] && u[k.slice(3)][1] === 1)
        .sort((a, b) => u[a.slice(3)][0] - u[b.slice(3)][0]);
    }
    function room(k, s) { for (const o of evictable(k)) { drop(o); if (tryPut(k, s)) return true; } return false; }
    /* The one way into the cache. Never throws and never loses the value: false means it is only in memory for this visit. */
    function put(k, s) {
      if (tryPut(k, s) || room(k, s)) { held.delete(k); return true; }
      held.set(k, s);
      if (!warnedFull) { warnedFull = true; onQuota('full'); }
      return false;
    }
    function trim(max = keepBoards) { // the latest `max` boards stay; returns how many were dropped
      const over = cached().length - max;
      if (over <= 0) return 0;
      const gone = evictable().slice(0, over);
      for (const k of gone) drop(k);
      return gone.length;
    }
    function usage() { let used = 0; for (const k of keys()) used += k.length + (raw(k) ?? '').length; return { used, limit, boards: cached().length, held: held.size }; }
    /* Once per start: learn which cached boards the server holds (same count), drop the oldest beyond KEEP, warn when nearly full.
       Without an answer from the server nothing unknown is ever dropped. */
    async function housekeep() {
      const u = useGet();
      const unknown = cached().filter((k) => !dirty.has(k) && !pending.has(k) && !(u[k.slice(3)] && u[k.slice(3)][1] === 1));
      if (unknown.length) {
        try {
          const r = await request('/api/store/drawings/list');
          const by = new Map((r && Array.isArray(r.boards) ? r.boards : []).map((b) => [b.id, b]));
          const cur = useGet();
          for (const k of unknown) {
            if (dirty.has(k) || pending.has(k)) continue;
            const id = k.slice(3), b = by.get(id), items = read(k, null);
            if (b && Array.isArray(items) && b.count === items.length) cur[id] = [cur[id] ? cur[id][0] : 0, 1];
          }
          tryPut(USE, JSON.stringify(cur));
        } catch {}
      }
      const have = new Set(cached().map((k) => k.slice(3))), cur = useGet();
      let changed = false;
      for (const id of Object.keys(cur)) if (!have.has(id)) { delete cur[id]; changed = true; }
      if (changed) tryPut(USE, JSON.stringify(cur));
      trim();
      if (usage().used > limit * WARN) onQuota('near');
    }

    const body = (k, s) => (isDr(k) ? ['/api/store/drawings', { sym: k.slice(3), items: JSON.parse(s), from }] : ['/api/store/settings', { set: { [k]: JSON.parse(s) }, from }]);

    function queue(k) {
      pending.add(k); dirty.add(k); saveDirty();
      if (!timer) timer = setTimeout(flush, delay);
    }
    function write(k, v) {
      const s = JSON.stringify(v);
      put(k, s); // the cache: a full quota is handled inside put(), the value is still read back and sent
      touch(k, 0);
      if (synced(k)) { queue(k); if (hidden()) leave(); } // a save made as the page closes (the modules' pagehide handlers) goes out now
    }

    async function flush() {
      timer = 0;
      const keys = [...pending]; pending.clear();
      const failed = []; let sent = false;
      await Promise.all(keys.map(async (k) => {
        const s = get(k);
        if (s === null) { dirty.delete(k); return; }
        try {
          const [url, b] = body(k, s);
          await request(url, { method: 'PUT', body: JSON.stringify(b) });
          if (get(k) === s) { dirty.delete(k); touch(k, 1); sent = true; } else { pending.add(k); } // changed again while it was in flight
        } catch { failed.push(k); }
      }));
      saveDirty();
      for (const [k, s] of [...held]) if (tryPut(k, s) || room(k, s)) held.delete(k); // room may have appeared
      if (sent) trim();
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
      for (const k of keys().filter(isOld)) try { ls.removeItem(k); } catch {}
      for (const k of dirty) if (!synced(k)) dirty.delete(k); // an unsent change to something no longer synced
      saveDirty();
      const data = boot && boot.data && typeof boot.data === 'object' ? boot.data : null;
      if (!data) { for (const k of dirty) queue(k); return; } // the server did not answer: keep working from the cache
      for (const k of shared) {
        if (dirty.has(k)) queue(k);
        else if (k in data) put(k, JSON.stringify(data[k]));
        else if (get(k) !== null) queue(k);
      }
      for (const k of dirty) if (isDr(k)) queue(k);
    }

    /* ---------- drawings of one symbol ---------- */
    /* Resolves { changed, found }. changed: the cache now holds the server's copy (the caller re-reads it). found: this board has
       been saved before (here or on the server); false only when the server answered that it never was; null when it could not be
       asked. Never rejects. */
    async function pull(k) {
      if (!isDr(k)) return { changed: false, found: null };
      if (dirty.has(k) || pending.has(k)) return { changed: false, found: true };
      try {
        const r = await request(`/api/store/drawings?sym=${k.slice(3)}`);
        if (dirty.has(k) || pending.has(k)) return { changed: false, found: true }; // edited while the request was out
        if (!r || !Array.isArray(r.items)) { const s = get(k); if (s !== null) { if (s !== '[]') queue(k); return { changed: false, found: true }; } return { changed: false, found: false }; } // never saved on the server: send ours
        const s = JSON.stringify(r.items);
        if (get(k) === s) { touch(k, 1); return { changed: false, found: true }; }
        if (put(k, s)) touch(k, 1);
        return { changed: true, found: true };
      } catch { return { changed: false, found: null }; }
    }
    /* The saved drawings of any board, read without touching the cache (for the Import dialog).
       An array, or null when there are none. Falls back to this browser's copy when the server cannot be reached. */
    async function peek(board) {
      try { const r = await request(`/api/store/drawings?sym=${board}`); return r && Array.isArray(r.items) ? r.items : null; }
      catch { const v = read('dr:' + board, null); return Array.isArray(v) ? v : null; }
    }
    /* Every board that holds drawings, any symbol or source: [{ id, src, sym, count, types, updated }]. Offline: what this browser has cached. */
    async function boards() {
      try { const r = await request('/api/store/drawings/list'); return r && Array.isArray(r.boards) ? r.boards : []; }
      catch {
        const out = [];
        for (const k of keys()) {
          if (!isDr(k)) continue;
          const v = read(k, null); if (!Array.isArray(v) || !v.length) continue;
          const types = {}; for (const x of v) if (x && typeof x.type === 'string') types[x.type] = (types[x.type] || 0) + 1;
          const id = k.slice(3), [src, sym] = id.split('.');
          out.push({ id, src, sym, count: v.length, types, updated: 0 });
        }
        return out;
      }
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
          for (const k of shared) {
            if (dirty.has(k) || pending.has(k) || !r || !r.data || !(k in r.data)) continue;
            const s = JSON.stringify(r.data[k]);
            if (get(k) !== s) { put(k, s); changed.push(k); }
          }
          if (changed.length) onRemote('settings', changed);
        } catch {}
      }
    }

    init();
    if (chores) setTimeout(() => housekeep().catch(() => {}), idle);
    /* read() also marks a board as used; save(k, text) is for per-device keys that are not synced (same safety as write) */
    return { read: (k, d) => { touch(k); return read(k, d); }, write, save: put, pull, peek, boards, remote, flush, leave, cache: put, usage, trim, housekeep, held: () => [...held.keys()], dirty: () => [...dirty], pending: () => [...pending] };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { create, SYNC, isDr, fmt, LIMIT, KEEP }; return; }

  /* ---------- browser part ---------- */
  const me = Math.random().toString(36).slice(2, 10);
  let warned = false, warnedQuota = false;
  const request = async (url, o) => {
    const r = await fetch(url, o ? { ...o, headers: { 'content-type': 'application/json' }, keepalive: true } : undefined);
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  };
  const mem = new Map(); // when the browser refuses localStorage (private mode, blocked site data) the page still works until it is closed
  const ls = (() => { try { localStorage.getItem('x'); return localStorage; } catch { return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) }; } })();
  const store = create({
    chores: !window.__CELL, // the clean-up runs once, from chart 1
    ls, request, from: me, boot: window.__SET, skip: window.__CELL ? ['ap', 'ind', 'asc'] : [], keys: () => { try { return Object.keys(ls); } catch { return []; } }, hidden: () => document.hidden,
    beacon: (url, text) => navigator.sendBeacon && navigator.sendBeacon(url, new Blob([text], { type: 'text/plain' })),
    onError: () => { if (!warned && window.toast) { warned = true; window.toast('Could not save to the server; will keep trying'); } },
    onQuota: (kind) => { if (!warnedQuota && window.toast) { warnedQuota = true; window.toast(kind === 'full' ? 'Browser storage is full; changes still save to the server' : 'Browser storage is almost full; old drawing caches are cleared first'); } },
    onRemote: (what, x) => {
      if (what === 'drawings') window.Draw?.refresh?.(x);
      else if (window.toast) window.toast('Settings changed on another device', 'Reload', () => location.reload());
    },
  });
  addEventListener('pagehide', store.leave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.leave(); });

  /* Ask the browser not to clear this site's storage (the saved bars and the cache) when the device runs low on space. It may
     say no (Chrome decides from how the site is used); the answer is only shown in Settings > Storage. Once per start, chart 1. */
  let persisted = null;
  async function persist() {
    try {
      if (!navigator.storage || !navigator.storage.persist) return;
      persisted = (await navigator.storage.persisted()) || (await navigator.storage.persist());
    } catch {}
  }
  if (!window.__CELL) setTimeout(persist, 5000);

  /* What Settings > Storage shows: this cache, then the browser's own figures for the whole site (when it gives them). */
  async function usage() {
    const out = { ...store.usage(), fmt, site: null, bars: null, persisted };
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        out.site = { used: e.usage || 0, quota: e.quota || 0 };
        if (e.usageDetails && typeof e.usageDetails.indexedDB === 'number') out.bars = e.usageDetails.indexedDB;
      }
      if (persisted === null && navigator.storage && navigator.storage.persisted) out.persisted = await navigator.storage.persisted();
    } catch {}
    return out;
  }
  window.Store = { ...store, usage, fmt, from: me };
})();
