/* Watchlists: the data model, after TradingView's. Pure functions, no DOM, no network: the page loads it as a plain
   script (globalThis.Watchlist), the server imports it to check what it saves.
   { v:1, active, lists: [{ id, name, items: [{ s, src } | { h, c }] }], flags: { "src|SYMBOL": colour } }
   h is a section heading (c: collapsed). A symbol keeps the source it was added from. Flags belong to the symbol, so
   they show in every list, and each colour is also a list of its own. */
(() => {
  const COLORS = { red: '#f23645', orange: '#ff9800', yellow: '#fdd835', green: '#089981', cyan: '#00bcd4', blue: '#2962ff', purple: '#9c27b0' };
  const MAX_LISTS = 30, MAX_ITEMS = 500, MAX_NAME = 40;
  const norm = (s) => String(s ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 30);
  const clean = (s, d) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_NAME) || d;
  const isSrc = (s) => typeof s === 'string' && /^[a-z0-9_]{1,30}$/.test(s);
  const key = (src, s) => `${src}|${s}`;
  const newId = () => Math.random().toString(36).slice(2, 10);
  const newList = (name, items = []) => ({ id: newId(), name: clean(name, 'Watchlist'), items });

  function cleanItems(list) {
    const out = [], seen = new Set();
    for (const it of Array.isArray(list) ? list : []) {
      if (out.length >= MAX_ITEMS) break;
      if (it && typeof it.h === 'string') out.push({ h: clean(it.h, 'Section'), ...(it.c ? { c: true } : {}) });
      else if (it && isSrc(it.src) && norm(it.s) && !seen.has(key(it.src, norm(it.s)))) { seen.add(key(it.src, norm(it.s))); out.push({ s: norm(it.s), src: it.src }); }
    }
    return out;
  }
  /* Anything (a saved file, a request body) -> a usable document with at least one list. */
  function sanitize(raw) {
    const lists = [], ids = new Set();
    for (const l of Array.isArray(raw?.lists) ? raw.lists.slice(0, MAX_LISTS) : []) {
      if (!l || typeof l !== 'object') continue;
      let id = typeof l.id === 'string' && /^[a-z0-9]{1,16}$/i.test(l.id) ? l.id : newId();
      while (ids.has(id)) id = newId();
      ids.add(id);
      lists.push({ id, name: clean(l.name, 'Watchlist'), items: cleanItems(l.items) });
    }
    if (!lists.length) lists.push(newList('Watchlist'));
    const flags = {};
    for (const [k, c] of Object.entries(raw?.flags || {}).slice(0, 2000)) if (/^[a-z0-9_]{1,30}\|[A-Z0-9]{1,30}$/.test(k) && COLORS[c]) flags[k] = c;
    return { v: 1, active: lists.some((l) => l.id === raw?.active) ? raw.active : lists[0].id, lists, flags };
  }

  const indexOf = (list, src, s) => list.items.findIndex((it) => it.s === s && it.src === src);
  /* Adds at the bottom, as TradingView does (or before item `at`). False when it is already there or the list is full. */
  function add(list, src, s, at = list.items.length) {
    if (!isSrc(src) || !norm(s) || indexOf(list, src, norm(s)) >= 0 || list.items.length >= MAX_ITEMS) return false;
    list.items.splice(at, 0, { s: norm(s), src });
    return true;
  }
  /* Item `from` ends up before what is now at `to` (to = length: the end). */
  function move(list, from, to) {
    if (!(from >= 0 && from < list.items.length) || to === from || to === from + 1) return false;
    const [it] = list.items.splice(from, 1);
    list.items.splice(to > from ? to - 1 : to, 0, it);
    return true;
  }
  const symbols = (list) => list.items.filter((it) => it.s);
  const flagged = (doc, color) => Object.entries(doc.flags).filter(([, c]) => c === color).map(([k]) => ({ src: k.slice(0, k.indexOf('|')), s: k.slice(k.indexOf('|') + 1) }));

  /* What is drawn, in order. Sorting never changes the list and stays inside each section, as on TradingView.
     valueOf(item, col) -> number (or the ticker for 'sym'), null when unknown: unknown values go last either way. */
  function view(items, sort, valueOf) {
    const groups = [{ head: null, rows: [] }];
    items.forEach((it, i) => {
      if (it.h !== undefined) groups.push({ head: { type: 'sec', name: it.h, collapsed: !!it.c, i }, rows: [] });
      else groups[groups.length - 1].rows.push({ type: 'sym', s: it.s, src: it.src, i });
    });
    const out = [];
    for (const g of groups) {
      if (sort?.col) {
        const d = sort.dir === 'asc' ? 1 : -1;
        g.rows.sort((a, b) => {
          const x = valueOf(a, sort.col), y = valueOf(b, sort.col);
          if (x === null || y === null) return (x === null) - (y === null);
          return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d;
        });
      }
      if (g.head) out.push({ ...g.head, count: g.rows.length });
      if (!g.head?.collapsed) out.push(...g.rows);
    }
    return out;
  }
  /* A tap on a column: the first direction, then the other, then back to the list's own order. */
  function cycle(sort, col) {
    const first = col === 'sym' ? 'asc' : 'desc', second = col === 'sym' ? 'desc' : 'asc';
    if (sort?.col !== col) return { col, dir: first };
    return sort.dir === first ? { col, dir: second } : null;
  }

  /* TradingView's list file: "###SECTION,EXCHANGE:SYMBOL,..." (commas or new lines). */
  const EXCHANGE = { oanda: 'OANDA', capital: 'CAPITALCOM', deriv: 'DERIV', ctrader: 'CTRADER' };
  const exportText = (items) => items.map((it) => (it.h !== undefined ? `###${it.h.replace(/,/g, ' ')}` : `${it.src.startsWith('exness') ? 'EXNESS' : EXCHANGE[it.src] || it.src.toUpperCase()}:${it.s}`)).join(',');
  function parseText(text) {
    const out = [];
    for (const part of String(text).split(/[,\n\r]+/).map((p) => p.trim()).filter(Boolean)) {
      if (part.startsWith('###')) out.push({ h: clean(part.slice(3), 'Section') });
      else {
        const i = part.indexOf(':'), s = norm(part.slice(i + 1));
        if (s) out.push({ ex: i < 0 ? '' : part.slice(0, i).toUpperCase(), s });
      }
    }
    return out.slice(0, MAX_ITEMS);
  }
  /* The source for an imported exchange prefix among the usable ones, else the fallback (the chart's source). */
  function sourceFor(ex, ids, fallback) {
    const want = ex === 'EXNESS' ? (fallback.startsWith('exness') ? fallback : 'exness') : Object.keys(EXCHANGE).find((k) => EXCHANGE[k] === ex) || ex.toLowerCase();
    return ids.includes(want) ? want : fallback;
  }

  /* Decimals a broker quotes a symbol with, seen from its prices (only when the broker does not say: see /api/bars digits). */
  const decimals = (values, max = 10) => values.reduce((d, v) => {
    if (!Number.isFinite(v)) return d;
    const t = v.toFixed(max).replace(/0+$/, '');
    return Math.max(d, t.length - t.indexOf('.') - 1);
  }, 0);

  globalThis.Watchlist = { COLORS, MAX_LISTS, MAX_ITEMS, key, newList, sanitize, indexOf, add, move, symbols, flagged, view, cycle, exportText, parseText, sourceFor, decimals };
})();
