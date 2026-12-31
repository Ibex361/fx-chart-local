'use strict';
/* Drawing tools UI: one chart layer that paints every drawing, the gestures that create and edit them, the tools
   dialog, the favourites bar, the selection bar and the settings sheet. What a tool is comes from drawings.js.
   Uses the page's globals (chart, cs, candles, st, TFS, prec, key, toast).

   Cost: nothing is built until it is used. The layer is attached to the series only once a drawing exists or a tool is
   chosen; the dialogs are built on first tap; saved drawings are read once per board (on the repaint after a symbol or
   source change). A board is one symbol on one source: Exness XAUUSD and OANDA XAUUSD keep separate drawings, and the tools
   dialog's Import drawings copies them across on request. While no tool is chosen and no drawing is under the finger, every touch goes straight to the chart.

   Gestures. Phone (touch): choose a tool; a crosshair cursor appears and is moved by dragging anywhere on the chart, never
   under the finger; a tap sets the point where the cursor is; the pill at the top counts the steps ("2 of 4"). Mouse: click
   the points one after the other, or press, drag and release from the first to the second. Tap a drawing to select it; drag
   a handle to reshape it, or its body to move it; tap empty chart to deselect. The listeners sit in the capture phase on
   the chart's parent, so a touch that belongs to a drawing never reaches the chart's own pan and zoom. */
window.Draw = (() => {
  const D = Drawings;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const { read, write } = Store; // drawings ('dr:<SYMBOL>') and the drawing preferences are synced to the server; the bars' positions are not (store.js)
  const svg = (inner, w = 20) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const ICON = {
    trend: svg('<path d="M5 19L19 5"/><circle cx="5" cy="19" r="1.7"/><circle cx="19" cy="5" r="1.7"/>'),
    ray: svg('<path d="M5 18L21 6"/><circle cx="5" cy="18" r="1.7"/>'),
    extended: svg('<path d="M3 20L21 4"/><circle cx="9" cy="14.7" r="1.6"/><circle cx="15" cy="9.3" r="1.6"/>'),
    hline: svg('<path d="M3 12h18"/><circle cx="12" cy="12" r="1.9"/>'),
    hray: svg('<path d="M8 12h13"/><circle cx="5.5" cy="12" r="1.9"/>'),
    vline: svg('<path d="M12 3v18"/><circle cx="12" cy="12" r="1.9"/>'),
    channel: svg('<path d="M4 14L20 6M4 20L20 12"/>'),
    rect: svg('<rect x="4" y="6.5" width="16" height="11" rx="1"/>'),
    fib: svg('<path d="M3 5h18M3 9.7h18M3 14.3h18M3 19h18"/><path d="M6 19L18 5" stroke-dasharray="2 2.5"/>'),
    measure: svg('<rect x="2.5" y="9" width="19" height="6" rx="1" transform="rotate(-35 12 12)"/><path d="M8.5 13.2l1.4 1M11.4 11.2l1.4 1M14.3 9.2l1.4 1" transform="rotate(0)"/>'),
    dpr: svg('<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M4 12h16M12 5v14"/>'),
    draw: svg('<path d="M4 19l2.8-.7L19 6.1a1.9 1.9 0 0 0-2.7-2.7L4.7 15.2z"/><path d="M14.5 5.2l4.3 4.3"/><path d="M3 21h8"/>'),
    star: svg('<path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.8l5.9-.8z"/>', 18),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 18),
    lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 18),
    unlock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.9"/>', 18),
    autoLock: svg('<rect x="3.5" y="10.5" width="11" height="9" rx="2"/><path d="M6 10.5V8a3 3 0 0 1 6 0v2.5"/><path d="M18 3.5v6M15 6.5h6"/>'),
    lockDel: svg('<rect x="3.5" y="10.5" width="11" height="9" rx="2"/><path d="M6 10.5V8a3 3 0 0 1 6 0v2.5"/><path d="M15.5 4l5 5M20.5 4l-5 5"/>'),
    copyIn: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2M14 11.5v5M11.5 14h5"/>'),
    fileIn: svg('<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>'),
    fileOut: svg('<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14"/>'),
    alarm: svg('<circle cx="12" cy="13" r="7"/><path d="M12 10v3l2 1.5M4.5 5.5l3-2.5M19.5 5.5l-3-2.5"/>'),
    order: svg('<path d="M12 3.5L18.5 10h-13zM12 20.5L5.5 14h13z"/>'),
    layers: svg('<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>'),
    copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>', 18),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7"/>', 18),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 16),
    chev: svg('<path d="M6 9l6 6 6-6"/>', 14),
    magnet: svg('<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3z"/><path d="M6 7h4M14 7h4"/>', 18),
    eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.7"/>', 18),
    grip: svg('<circle cx="9" cy="7" r="1"/><circle cx="15" cy="7" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="17" r="1"/><circle cx="15" cy="17" r="1"/>', 18),
  };
  Object.assign(ICON, {
    long: svg('<path d="M3 5h18M3 14h18M3 19h18"/><path d="M6 11l9-4" stroke-dasharray="2 2.5"/><circle cx="3.5" cy="5" r="1.6"/><circle cx="3.5" cy="14" r="1.6"/><circle cx="20.5" cy="19" r="1.6"/>'),
    short: svg('<path d="M3 5h18M3 10h18M3 19h18"/><path d="M6 13l9 4" stroke-dasharray="2 2.5"/><circle cx="20.5" cy="5" r="1.6"/><circle cx="3.5" cy="10" r="1.6"/><circle cx="3.5" cy="19" r="1.6"/>'),
  });
  Object.assign(ICON, { /* the floating bar and the settings dialog */
    tpl: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.3"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.3"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.3"/><path d="M16.75 13.5v7M13.25 17h7"/>', 22),
    pencil: svg('<path d="M4.5 19.5l.9-3.9L16.6 4.4a2 2 0 0 1 2.8 2.8L8.2 18.4z"/><path d="M14.8 6.2l3 3"/>', 22),
    bucket: svg('<path d="M4.8 12.2l6.4-6.4a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8l-6.4 6.4a2 2 0 0 1-2.8 0L4.8 15a2 2 0 0 1 0-2.8z"/><path d="M4.8 12h13.6"/><path d="M20 15c0 1.2-.8 2-1.5 2s-1.5-.8-1.5-2c0-.8 1-2 1.5-2.8.5.8 1.5 2 1.5 2.8z"/>', 22),
    textT: svg('<path d="M6 7V5.5h12V7M12 5.5v13M9.5 18.5h5"/>', 22),
    hex: svg('<path d="M8 4h8l5 8-5 8H8l-5-8z"/><circle cx="12" cy="12" r="3"/>', 22),
    angle: svg('<path d="M4.5 19.5h15M4.5 19.5L16.5 7.5"/><path d="M11.5 19.5a7 7 0 0 0-2-4.9"/>', 22),
    more: svg('<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>', 22),
  });
  Object.assign(ICON, { /* annotation tools */
    text: svg('<path d="M5 7V5h14v2M12 5v14M9 19h6"/>'),
    textabs: svg('<path d="M6 6V4.5h12V6M12 4.5v9M10 13.5h4"/><circle cx="12" cy="18.2" r="1.6"/><path d="M12 19.8V21"/>'),
    note: svg('<path d="M5 4.5h14v11H12l-4 4v-4H5z"/><path d="M8.5 9h7M8.5 12h4.5"/>'),
    noteabs: svg('<path d="M4.5 4h13v10h-6l-3.5 3.5V14h-3.5z"/><path d="M8 8h6M8 11h3.5"/><circle cx="19" cy="19.5" r="1.5"/>'),
    pin: svg('<path d="M12 21s6-5.6 6-11a6 6 0 0 0-12 0c0 5.4 6 11 6 11z"/><circle cx="12" cy="10" r="2.2"/>'),
    signpost: svg('<path d="M12 3v18"/><rect x="5" y="4.5" width="14" height="7" rx="1.4"/>'),
    callout: svg('<rect x="4" y="4" width="16" height="10" rx="2"/><path d="M8.5 14L5 20l7-6"/>'),
    comment: svg('<path d="M4 4.5h16V16H10l-5 4v-4H4z"/>'),
    balloon: svg('<ellipse cx="12" cy="10" rx="8" ry="6"/><path d="M10.5 15.5l-1.2 4.5 5-4.3"/>'),
    pricelabel: svg('<path d="M4 6.5h11.5L20 12l-4.5 5.5H4z"/><circle cx="8" cy="12" r="1.4"/>'),
    pricenote: svg('<path d="M4.5 19.5L12 12"/><circle cx="4.5" cy="19.5" r="1.5"/><rect x="11" y="4" width="9" height="7" rx="1.5"/>'),
    arrow: svg('<path d="M5 19L18 6M18 6v7M18 6h-7"/>'),
    arrowup: svg('<path d="M12 20V5M6 11l6-6 6 6"/>'),
    arrowdown: svg('<path d="M12 4v15M6 13l6 6 6-6"/>'),
    arrowleft: svg('<path d="M20 12H5M11 6l-6 6 6 6"/>'),
    arrowright: svg('<path d="M4 12h15M13 6l6 6-6 6"/>'),
    flag: svg('<path d="M6 21V4M6 5h12l-3 4 3 4H6"/>'),
  });
  const COARSE = matchMedia('(pointer: coarse)'); // a phone or tablet: the touch flow and the larger handles
  const MAG = ['Off', 'Weak', 'Strong'];

  /* ---------- state ---------- */
  let items = [], loaded = null, sel = null, tool = null, draft = null, layer = null, axisViews = [], timeViews = [], saveT = 0;
  let multi = new Set(); // more than one selected (object tree, or Ctrl/Cmd-click); `sel` is one of them
  let cpos = null, cmode = 'mouse', cmoved = false, shiftDown = false; // the touch cursor (pane pixels), whether it has moved since the last tap
  let hov = null, ed = null, txtDlg = null, lastTap = { id: null, at: 0 }; // the note under the mouse; the text being edited; the dialog that edits it on a phone; the last tap on a drawing (a second one edits)
  const opts = { stay: false, lock: false, auto: false, hide: false, magnet: 0, fav: true, rmLocked: 'ask', angle: false, ...read('dopt', {}) };
  if (!['ask', 'always', 'never'].includes(opts.rmLocked)) opts.rmLocked = 'ask';
  let favs = read('dfav', ['rect', 'hline', 'fib']).filter((k) => D.TOOLS[k]);
  /* Every setting tweaked on a drawing becomes the starting value for the next drawing of that tool, as on TradingView: no "save as
     default" step. Only what was changed is remembered (not the text, and not a drawing's own lock or intervals). */
  const defs = read('ddef', {});
  for (const k of Object.keys(defs)) if (defs[k] && typeof defs[k] === 'object') delete defs[k].text; else delete defs[k];
  const snap = (d) => { d._last = JSON.parse(JSON.stringify(d.s)); };
  const byId = (id) => items.find((d) => d.id === id);
  const symKey = () => D.boardId(st.src, key(st.sym)) || loaded; // the board on screen; before a source is chosen, the one already loaded
  const srcLabel = (id) => (window.App?.sources?.().find((x) => x.id === id) || {}).label || id;
  const shown = (d) => !opts.hide && !d.hide && D.visibleOn(d.vis, TFS[st.tf]);
  const saveOpts = () => write('dopt', opts);
  /* Auto-lock: every drawing but the selected one (and one still being made) is locked, except a tool with autoLock: false. Returns how many it locked. */
  function autoLock(list) {
    let n = 0;
    if (opts.auto) for (const d of list) if (!d.lock && !d.draft && !d.temp && d.id !== sel && D.TOOLS[d.type].autoLock !== false) { d.lock = true; n++; }
    return n;
  }
  /* another chart of a layout, or another tab, changed the preferences: follow its Auto-lock, so this one neither ignores it nor saves the old choice back */
  addEventListener('storage', (e) => {
    if (e.key !== 'dopt') return;
    opts.auto = read('dopt', {}).auto === true;
    if (autoLock(items)) { save(); syncBar(); redraw(); }
  });
  let unsaved = false; // an edit is waiting for its 300 ms save: a copy arriving from the server must not replace it
  const record = ({ id, type, pts, s, vis, lock, name, hide, below, grp }) => ({ id, type, pts, s, vis, lock, name, hide: hide || undefined, below, grp });
  const kept = () => items.filter((d) => !d.draft && !d.temp);
  const persist = () => { unsaved = false; write('dr:' + loaded, kept().map(record)); };
  const known = new Map(); // id -> the points' times and anchors as last seen (drawings.js: anchor)
  const note = (d, bars) => { if (!D.TOOLS[d.type].screen) known.set(d.id, D.anchor(d.pts, known.get(d.id), bars, TFS[st.tf])); };
  const save = (now) => { clearTimeout(saveT); if (loaded == null) return; kept().forEach((d) => note(d, candles)); unsaved = true; if (now) persist(); else saveT = setTimeout(persist, 300); };
  addEventListener('pagehide', () => { if (unsaved) save(true); }); // only an edit still waiting: a board shown unchanged must not overwrite a newer copy saved elsewhere
  const redraw = () => { layer?.req?.(); window.Tree?.changed(); for (const p of painters.values()) p.req?.(); };

  /* ---------- stacking (the object tree's order) ----------
     `stack` is the price pane's sources, back to front: [{ key, series }] (series null while that source is hidden). Drawings with
     no `below` sit above every source and are painted by the top layer; the others are painted by a small primitive on the
     nearest drawn source beneath their place, so candles and indicator lines cover them as on TradingView. */
  let stack = [], painters = new Map(); // series -> primitive
  const sourceKeys = () => (stack.length ? stack.map((x) => x.key) : [ObjTree.SERIES]);
  const ordered = () => { // every drawing, back to front, as painted
    const tree = ObjTree.build(items, sourceKeys()), out = [];
    for (let i = tree.length - 1; i >= 0; i--) if (tree[i].t !== 'src') ObjTree.leaves(tree[i], out);
    return out;
  };
  function slots() { // which drawings each painter shows: series -> [drawings]; `null` is under everything
    const map = new Map(), top = [], keys = sourceKeys(), tree = ObjTree.build(items, keys);
    let beneath = null, wait = [];
    for (let i = tree.length - 1; i >= 0; i--) {
      const n = tree[i];
      if (n.t !== 'src') { ObjTree.leaves(n, wait); continue; }
      if (wait.length) map.set(beneath, [...(map.get(beneath) || []), ...wait]);
      wait = [];
      beneath = stack.find((x) => x.key === n.id)?.series || beneath;
    }
    top.push(...wait);
    return { map, top };
  }
  function painter(series, under) {
    const draw = (z) => (t) => t.useMediaCoordinateSpace(({ context }) => paintList(context, slots().map.get(z === 'bottom' ? null : series) || []));
    const views = (under ? ['bottom', 'normal'] : ['normal']).map((z) => ({ zOrder: () => z, renderer: () => ({ draw: draw(z) }) }));
    return { attached(p) { this.req = p.requestUpdate; }, detached() { this.req = null; }, updateAllViews() {}, paneViews: () => views };
  }
  function syncPainters() { // primitives exist only while some drawing is stacked beneath a source
    const need = new Map(); // series -> also paints "under everything"
    if (items.some((d) => d.below)) {
      const { map } = slots();
      for (const k of map.keys()) need.set(k || cs, k === null || need.get(k || cs) === true);
    }
    for (const [series, p] of painters) if (!need.has(series) || p.under !== need.get(series)) { try { series.detachPrimitive(p); } catch {} painters.delete(series); }
    for (const [series, under] of need) if (!painters.has(series)) { const p = painter(series, under); p.under = under; series.attachPrimitive(p); painters.set(series, p); }
  }
  function setStack(list) {
    for (const [series, p] of painters) { try { series.detachPrimitive(p); } catch {} } // indicator series come and go
    painters = new Map(); stack = list; syncPainters(); redraw();
  }

  /* ---------- context ---------- */
  const mctx = document.createElement('canvas').getContext('2d'); // measures text exactly as paint() draws it
  const measure = (s, size, bold, italic) => { mctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px system-ui, sans-serif`; return mctx.measureText(s).width; };
  /* The broker's contract size of the chart's symbol, for a position in Simple mode. Asked only when one needs it, once per source and
     symbol and page visit; a failure is asked again later (5 s while the source connects, else a minute). */
  const contracts = new Map();
  function contractOf() {
    const src = st.src, sym = key(st.sym), k = `${src}|${sym}`;
    let e = contracts.get(k);
    if (!src || (e && (e.status !== 'error' || Date.now() < e.until))) return e || { status: 'loading' };
    contracts.set(k, (e = { status: 'loading' }));
    api(`/api/contract?src=${encodeURIComponent(src)}&symbol=${encodeURIComponent(sym)}`)
      .then((r) => Object.assign(e, { status: 'ok', size: r.contractSize, min: r.volumeMin, max: r.volumeMax }))
      .catch((err) => {
        const wait = !err.status || err.status >= 500 ? 5000 : 60000;
        Object.assign(e, { status: 'error', missing: err.status === 404, why: err.message, until: Date.now() + wait });
        setTimeout(() => { redraw(); contractNote(); }, wait + 50);
      })
      .finally(() => { redraw(); contractNote(); });
    return e;
  }
  function contractText() { // the line under Lot size in the settings dialog
    const k = contractOf();
    return k.status === 'ok' ? `Lot is automatic. Exness contract size: ${k.size.toLocaleString('en-US')}` : k.status === 'loading' ? 'Asking Exness for the contract size\u2026' : `No contract size: ${k.why}`;
  }
  function contractNote() { const n = setDlg?.open && $('ds-cs'); if (n) n.textContent = contractText(); }
  /* the symbol's real hours, asked for behind the drawing: until they arrive the calendar makes do without */
  const hoursSeen = new Map();
  function hoursFor(src, sym) {
    const k = `${src}|${sym}`;
    let e = hoursSeen.get(k);
    if (!e) hoursSeen.set(k, (e = { next: 0, h: null }));
    if (Date.now() >= e.next) {
      e.next = Date.now() + 60000;
      fetch(`/api/hours?src=${encodeURIComponent(src)}&symbol=${encodeURIComponent(sym)}`).then((r) => (r.ok ? r.json() : null)).then((h) => {
        if (!h) return;
        e.next = Date.now() + 600000;
        if (h.v !== e.h?.v) { e.h = h; redraw(); }
      }).catch(() => {});
    }
    return e.h;
  }

  /* A position's trade is judged on the finest bars the source gives, whatever the chart shows: a 1H bar cannot say whether
     the entry, the stop or the target came first. null = use the chart's bars (they are fine enough, or in Bar Replay,
     where finer bars could show what has not been replayed yet). Loaded at low priority; open trades are re-read. */
  const fineCache = new Map();
  function fineBars(d) {
    if (window.Replay?.on() || !candles.length) return null;
    const from = d.pts[0].t, right = d.pts[3].t, now = Date.now() / 1000, to = Math.min(right + 60, now);
    if (!(from < to)) return null;
    const tfs = window.App?.sources?.().find((x) => x.id === st.src)?.tfs || [];
    const need = (tf) => Math.ceil((to - from) / TFS[tf]) + 2;
    const tf = tfs.filter((k) => TFS[k] <= 14400 && need(k) <= 5000).sort((a, b) => TFS[a] - TFS[b])[0];
    if (!tf || (TFS[tf] >= TFS[st.tf] && candles[0].time <= from)) return null;
    const key = `${st.src}|${st.sym}|${tf}|${from}|${right}`;
    let e = fineCache.get(key);
    if (!e && g) return null; // being dragged: ask once it is let go, not at every step
    if (!e) { if (fineCache.size > 60) fineCache.clear(); fineCache.set(key, (e = { bars: null, next: 0 })); }
    if (Date.now() >= e.next) {
      const over = right + TFS[tf] < now;
      e.next = Infinity; // one request at a time
      fetch(`/api/bars?src=${encodeURIComponent(st.src)}&symbol=${encodeURIComponent(st.sym)}&tf=${tf}&count=${need(tf)}&to=${Math.floor(to * 1000)}&pri=low`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
        .then(({ bars }) => {
          /* bars that do not reach back to the entry would report the wrong trade */
          e.bars = bars.length && bars[0].time <= from ? bars.filter((b) => b.time >= from && b.time <= right) : null;
          e.next = over && e.bars ? Infinity : Date.now() + (e.bars ? 20000 : 600000);
          redraw();
        })
        .catch(() => { e.next = Date.now() + 60000; });
    }
    if (!e.bars?.length) return null;
    const last = candles[candles.length - 1], end = e.bars[e.bars.length - 1];
    if (right < last.time) return e.bars;
    /* still running: the newest price is the chart's */
    return [...e.bars.slice(0, -1), { ...end, close: last.close, high: Math.max(end.high, last.close), low: Math.min(end.low, last.close) }];
  }

  function mkCtx() {
    const ts = chart.timeScale(), span = TFS[st.tf], ps = chart.paneSize();
    candles.hours = hoursFor(st.src, st.sym);
    for (const d of items) if (!d.draft && !D.TOOLS[d.type].screen) D.resolve(d.pts, candles, span); // future points follow the bars that arrived
    const idx = (t) => D.idxOf(candles, t, span), at = (i) => D.timeAt(candles, i, span);
    return { W: ps.width, H: ps.height, prec, tick: 1 / 10 ** dataPrec, bars: candles, contract: contractOf, hr: COARSE.matches ? 13 : 0, price: (y) => cs.coordinateToPrice(y), idx, at, tw: measure, fmt: (p) => p.toFixed(prec), fine: fineBars, X: (t) => ts.logicalToCoordinate(D.barAt(candles, t, span)), Y: (p) => cs.priceToCoordinate(p) };
  }
  /* `hot`: a note shows its text while selected or under the mouse, a pin only while selected; `moving`: it is being dragged (drawings.js reads both) */
  const shapeOf = (d, c) => {
    try {
      if (!candles.length) return null;
      const tl = D.TOOLS[d.type];
      d.hot = !!(tl.text || tl.stats) && (d.id === sel || (!!tl.hover && d.id === hov));
      d.moving = !!g?.moved && (g.d === d || !!g.group?.includes(d));
      return tl.shape(d, c);
    } catch (e) { console.error('drawing', e); return null; }
  };
  const px = (d, q, c) => (D.TOOLS[d.type].screen ? [q.t * c.W, q.p * c.H] : [c.X(q.t), c.Y(q.p)]); // a point in pixels (anchored tools keep a share of the pane)

  /* ---------- the layer ---------- */
  function ensureLayer() {
    if (layer) return;
    const view = { zOrder: () => 'top', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace(({ context }) => paint(context)) }) };
    const priceBand = axisBand('price'), timeBand = axisBand('time');
    layer = {
      attached(p) { this.req = p.requestUpdate; }, detached() { this.req = null; },
      updateAllViews() { axisViews = tags(); timeViews = cursorTime(); placeEd(); },
      paneViews: () => [view], priceAxisViews: () => axisViews, timeAxisViews: () => timeViews,
      priceAxisPaneViews: () => priceBand, timeAxisPaneViews: () => timeBand,
    };
    cs.attachPrimitive(layer);
  }
  function tags() { // price-axis tags of horizontal lines and rays
    const out = [];
    if (!candles.length) return out;
    for (const d of items) {
      if (!shown(d) || !d.s.showPrice || (d.type !== 'hline' && d.type !== 'hray')) continue;
      const p = d.pts[0].p;
      out.push({ coordinate: () => cs.priceToCoordinate(p) ?? -1e5, text: () => p.toFixed(prec), textColor: () => '#fff', backColor: () => d.s.color, visible: () => true, tickVisible: () => true });
    }
    for (const d of items) { // a position's entry, target and stop stay on the price scale
      if (!shown(d) || !D.TOOLS[d.type].priceTags || !d.s.showPrice) continue;
      [['#787b86', d.pts[0].p], [d.s.target, d.pts[1].p], [d.s.stop, d.pts[2].p]].forEach(([col, p], i) => out.push({ coordinate: () => cs.priceToCoordinate(p) ?? -1e5, text: () => p.toFixed(prec), textColor: () => '#fff', backColor: () => (heldPrice(d, i) ? crossStyle().labelBackgroundColor : col), visible: () => true, tickVisible: () => true }));
    }
    const sd = selShown(); // a selected drawing shows each point's price on the axis, in blue, as on TradingView (not an anchored one: it has no price)
    if (sd && !D.TOOLS[sd.type].screen && !(D.TOOLS[sd.type].priceTags && sd.s.showPrice)) sd.pts.forEach((q, i) => out.push({ coordinate: () => cs.priceToCoordinate(q.p) ?? -1e5, text: () => q.p.toFixed(prec), textColor: () => '#fff', backColor: () => (heldPrice(sd, i) ? crossStyle().labelBackgroundColor : '#2962ff'), visible: () => true, tickVisible: () => true }));
    const cp = scrNow() ? null : curPt(); // the touch cursor's price, on the axis like TradingView's crosshair (an anchored tool has no price)
    if (cp) out.push({ coordinate: () => cs.priceToCoordinate(cp.p) ?? -1e5, text: () => cp.p.toFixed(prec), textColor: () => '#fff', backColor: () => '#363a45', visible: () => true, tickVisible: () => true });
    return out;
  }
  const timeText = (t) => { try { const f = chart.options().localization?.timeFormatter; return f ? String(f(t)) : new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' '); } catch { return ''; } };
  const selShown = () => { const d = sel && byId(sel); return d && !d.draft && !d.temp && shown(d) ? d : null; };
  function cursorTime() {
    const cp = scrNow() ? null : curPt(), sd0 = selShown(), sd = sd0 && !D.TOOLS[sd0.type].screen ? sd0 : null;
    if (!cp && !sd) return [];
    const c = mkCtx();
    if (sd && !cp) return sd.pts.filter((q, i) => sd.pts.findIndex((x) => x.t === q.t) === i).map((q) => ({ coordinate: () => c.X(q.t) ?? -1e5, text: () => timeText(q.t), textColor: () => '#fff', backColor: () => (dragged()?.d === sd && q.t === sd.pts[dragged().k === 3 ? 3 : 0].t ? crossStyle().labelBackgroundColor : '#2962ff'), visible: () => true, tickVisible: () => true }));
    return [{ coordinate: () => c.X(cp.t) ?? -1e5, text: () => timeText(cp.t), textColor: () => '#fff', backColor: () => '#363a45', visible: () => true, tickVisible: () => true }];
  }
  function paintDrawings(g, list, c) {
    for (const d of list) if (shown(d)) {
      const o = shapeOf(d, c);
      if (!o) continue;
      for (const p of o.polys) poly(g, p);
      for (const l of o.lines) line(g, l);
      for (const t of o.texts) text(g, t);
    }
  }
  function paintList(g, list) { // drawings stacked beneath a source
    if (!candles.length || !list.length) return;
    const c = mkCtx();
    g.save(); g.beginPath(); g.rect(0, 0, c.W, c.H); g.clip();
    paintDrawings(g, list, c);
    g.restore();
  }
  function paint(g) {
    if (!candles.length || (!items.length && !cpos)) return;
    const c = mkCtx();
    g.save();
    g.beginPath(); g.rect(0, 0, c.W, c.H); g.clip();
    paintDrawings(g, slots().top, c);
    for (const id of picked()) {
      const d = byId(id);
      if (!d || !shown(d) || d.temp || (d.lock && multi.size < 2)) continue;
      const o = shapeOf(d, c);
      if (o) {
        const tv = D.TOOLS[d.type].priceTags; // the position tools' handles are TradingView's: filled, larger, well rounded
        const r = COARSE.matches ? (multi.size > 1 ? 9 : tv ? 12 : o.handles.length > 3 ? 9 : 14) : 6, held = heldOn(d);
        for (const h of o.handles) if (!held || h.k !== held.k) ring(g, h.x, h.y, r, tv || !COARSE.matches, h.sq, tv ? r * 0.6 : 2); // the one under the finger is not drawn
      }
    }
    let onRing = false;
    if (draft && cmode === 'touch') { // the points already set while a drawing is being made
      for (let i = 0; i < draft.k; i++) { const [x, y] = px(draft.d, draft.d.pts[i], c); if (x != null && y != null) ring(g, x, y, 14, false); }
      const cp = curPt(), a = cp && draft.d.pts[draft.k - 1];
      onRing = !!(a && cp.t === a.t && cp.p === a.p);
    }
    const held = dragged();
    if (held) { const h = shapeOf(held.d, c)?.handles.find((q) => q.k === held.k); if (h) dragCross(g, h.x, h.y, c); }
    const cp = curPt();
    if (cp) { const [cx, cy] = scrNow() ? [cp.t * c.W, cp.p * c.H] : [c.X(cp.t), c.Y(cp.p)]; crosshair(g, cx, cy, c, !onRing); }
    g.restore();
  }
  /* A handle: TradingView's blue ring (hollow and large for a finger, filled and small for a mouse). */
  function ring(g, x, y, r, fill, square, corner = 2) {
    g.beginPath(); if (square) g.roundRect(x - r, y - r, r * 2, r * 2, corner); else g.arc(x, y, r, 0, 7);
    if (fill) { g.fillStyle = S.bg; g.fill(); }
    g.lineWidth = r > 8 ? 3 : 2; g.strokeStyle = '#2962FF'; g.setLineDash([]); g.stroke();
  }
  /* A position handle being dragged, as on TradingView: the handle goes (heldOn), and under a finger the chart's own crosshair lines
     run through the point, with dark price and time tags on the axes (a mouse keeps the chart's crosshair). */
  const heldOn = (d) => (g && g.mode === 'handle' && g.moved && g.d === d && D.TOOLS[d.type].priceTags ? g : null);
  const dragged = () => (g && g.touch && heldOn(g.d) && shown(g.d) ? g : null);
  const heldPrice = (d, i) => { const h = dragged(); return !!h && h.d === d && i === (h.k === 1 || h.k === 2 ? h.k : 0); };
  const crossStyle = () => chart.options().crosshair.vertLine;
  function dragCross(g2, x, y, c) {
    g2.beginPath(); g2.moveTo(x, 0); g2.lineTo(x, c.H); g2.moveTo(0, y); g2.lineTo(c.W, y);
    g2.strokeStyle = crossStyle().color; g2.lineWidth = 1; g2.setLineDash([4, 4]); g2.stroke(); g2.setLineDash([]);
  }
  /* A selected position tints the stretch of both axes that it covers. */
  function axisBand(axis) {
    const view = { zOrder: () => 'bottom', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const d = selShown();
      if (!d || !D.TOOLS[d.type].priceTags || !candles.length) return;
      const c = mkCtx(), at = axis === 'price' ? d.pts.map((q) => c.Y(q.p)) : d.pts.map((q) => c.X(q.t));
      if (at.some((v) => v == null)) return;
      const a = Math.min(...at), size = Math.max(...at) - a;
      context.fillStyle = 'rgba(41,98,255,0.25)';
      if (axis === 'price') context.fillRect(0, a, mediaSize.width, size); else context.fillRect(a, 0, size, mediaSize.height);
    }) }) };
    return [view];
  }
  function crosshair(g, x, y, c, dot) {
    if (x == null || y == null) return;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, c.H); g.moveTo(0, y); g.lineTo(c.W, y);
    g.strokeStyle = '#2962FF'; g.lineWidth = 1; g.setLineDash([4, 4]); g.stroke(); g.setLineDash([]);
    if (dot) { g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fillStyle = '#2962FF'; g.fill(); }
  }
  function line(g, l) {
    g.beginPath(); g.moveTo(l.x1, l.y1); g.lineTo(l.x2, l.y2);
    g.strokeStyle = l.color; g.lineWidth = l.width; g.setLineDash(D.dashArr(l.dash, l.width)); g.lineCap = 'butt'; g.stroke(); g.setLineDash([]);
  }
  function poly(g, p) {
    g.beginPath(); p.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    if (p.fill) { g.fillStyle = p.fill; g.fill(); }
    if (p.stroke) { g.strokeStyle = p.stroke.color; g.lineWidth = p.stroke.width; g.setLineDash(D.dashArr(p.stroke.dash, p.stroke.width)); g.lineJoin = 'miter'; g.stroke(); g.setLineDash([]); }
  }
  function text(g, t) {
    g.font = `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${t.size}px system-ui, sans-serif`;
    const lh = t.size * 1.3, ws = t.text.map((s) => g.measureText(s).width), w = Math.max(...ws), h = lh * t.text.length, pad = t.pad || 0;
    const x0 = t.align === 'center' ? t.x - w / 2 : t.align === 'right' ? t.x - w : t.x;
    const y0 = t.base === 'top' ? t.y : t.base === 'bottom' ? t.y - h : t.y - h / 2;
    if (t.bg) { g.fillStyle = t.bg; g.beginPath(); g.roundRect(x0 - pad, y0 - pad + 1, w + pad * 2, h + pad * 2 - 2, 4); g.fill(); if (t.border) { g.strokeStyle = t.border; g.lineWidth = 1; g.setLineDash([]); g.stroke(); } }
    g.fillStyle = t.color; g.textBaseline = 'top'; g.textAlign = 'left';
    t.text.forEach((s, i) => g.fillText(s, t.align === 'center' ? x0 + (w - ws[i]) / 2 : t.align === 'right' ? x0 + w - ws[i] : x0, y0 + i * lh + (lh - t.size) / 2));
  }

  /* ---------- picking and snapping ---------- */
  const logical = (x) => chart.timeScale().coordinateToLogical(x) ?? 0;
  /* An anchored tool (anchored text, anchored note) keeps its place in the window: its point is a share of the pane's width and height. */
  const scrNow = () => { const t = g && g.mode === 'handle' ? g.d.type : tool; return !!(t && D.TOOLS[t].screen); };
  function place(p, a) { // a point on the chart: whole bars along time, price from the finger (or the nearest open / high / low / close); `a` snaps to 45° / a square around an anchor pixel
    if (scrNow()) { const z = chart.paneSize(); return { t: Math.min(Math.max(p.x / z.width, 0), 1), p: Math.min(Math.max(p.y / z.height, 0), 1) }; }
    if (a) { const [x, y] = (a.kind === 'box' ? D.squareSnap : D.angleSnap)(a.x, a.y, p.x, p.y); p = { x, y }; }
    const c = mkCtx(), i = Math.round(logical(p.x));
    let price = cs.coordinateToPrice(p.y) ?? 0;
    if (opts.magnet && i >= 0 && i < candles.length) {
      const b = candles[i];
      let best = null, bd = 1e9;
      for (const v of [b.open, b.high, b.low, b.close]) { const y = cs.priceToCoordinate(v); if (y != null && Math.abs(y - p.y) < bd) { bd = Math.abs(y - p.y); best = v; } }
      if (best != null && (opts.magnet === 2 || bd <= 18)) price = best;
    }
    return { t: c.at(i), p: price };
  }
  function pick(x, y, touch) {
    if (opts.lock || opts.hide || !candles.length) return null;
    const c = mkCtx(), tol = touch ? 14 : 8, hr = touch ? 18 : 10, s = sel && byId(sel);
    if (s && shown(s) && !s.lock && !s.draft) { const h = D.hit(shapeOf(s, c), x, y, 0, hr, true); if (h?.handle) return { d: s, ...h }; }
    const list = ordered();
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i];
      if (!shown(d) || d.draft || d.temp) continue;
      const h = D.hit(shapeOf(d, c), x, y, tol, hr, d === s && !d.lock);
      if (h) return { d, ...h };
    }
    return null;
  }

  /* ---------- gestures ---------- */
  const wrap = $('wrap'), host = $('chart');
  let g = null; // the gesture in progress
  const pos = (e) => { const t = e.touches?.[0] || e.changedTouches?.[0] || e, r = host.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top, touch: !!(e.touches || e.changedTouches) }; };
  const inPane = (p) => { const s = chart.paneSize(); return p.x >= 0 && p.y >= 0 && p.x < s.width && p.y < s.height; };
  const stop = (e) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
  function onDown(e) {
    if (e.type === 'mousedown' && e.button !== 0) return;
    if (window.Replay?.selecting()) return; // the scissors have the pointer
    if (e.touches && e.touches.length > 1) { if (g) endGesture(true); return; } // a second finger is the chart's pinch
    if (e.alMark) return; // on an alert's mark (alerts-ui.js): a tap selects the alert, a swipe is the chart's
    if (ed && !e.target.closest?.('.dw-ed')) closeEditor(false); // a tap anywhere else finishes the text being typed
    if (e.target.closest?.('.dw-ui, .al-ui, .rp-ui, .dw-ed, #jl, #legend button, #l-pop, #tools, #ev-pop') || (!tool && !draft && e.target.closest?.('.ev-ui'))) return; // bars, the text editor, the jump-to-latest button and the alert marks and + keep their own taps
    const p = pos(e);
    if (!inPane(p)) return;
    if (tool) { stop(e); if (p.touch) curDown(p); else down(p); return; }
    const h = pick(p.x, p.y, p.touch);
    dropTemp();
    if (!h) return;
    if (!p.touch && (e.ctrlKey || e.metaKey)) { // add to or remove from the selection
      stop(e);
      const cur_ = new Set(picked());
      if (cur_.has(h.d.id)) cur_.delete(h.d.id); else cur_.add(h.d.id);
      selectMany([...cur_]); return;
    }
    if (multi.size > 1 && multi.has(h.d.id)) { // drag one of several: they move together
      if (p.touch && h.d.lock) return;
      stop(e);
      const group = [...multi].map(byId).filter((d) => d && !d.lock && shown(d) && !D.TOOLS[d.type].screen);
      g = { mode: 'multi', d: h.d, group, bases: group.map((d) => d.pts.map((q) => ({ ...q }))), l0: logical(p.x), p0: cs.coordinateToPrice(p.y), x0: p.x, y0: p.y, moved: false };
      track(); return;
    }
    // A swipe pans the chart: a touch takes only the selected drawing; others wait for a tap. A locked one never moves.
    if (p.touch && (h.d.lock || h.d.id !== sel)) { awaitTap(h.d, p); return; }
    if (h.d.lock) { select(h.d.id); return; }
    stop(e); select(h.d.id);
    g = { mode: h.handle ? 'handle' : 'body', d: h.d, k: h.k, touch: p.touch, base: h.d.pts.map((q) => ({ ...q })), l0: logical(p.x), p0: cs.coordinateToPrice(p.y), x0: p.x, y0: p.y, moved: false };
    track();
  }
  function awaitTap(d, p0) { // the touch stays with the chart; only a short tap that never moved selects the drawing
    const at = performance.now();
    let moved = false;
    const move = (e) => { const p = pos(e); if (e.touches.length > 1 || Math.hypot(p.x - p0.x, p.y - p0.y) > 6) moved = true; };
    const end = (e) => {
      removeEventListener('touchmove', move); removeEventListener('touchend', end); removeEventListener('touchcancel', end);
      if (moved || e.type === 'touchcancel' || e.touches.length || performance.now() - at > 500 || !byId(d.id)) return;
      if (e.cancelable) e.preventDefault(); // no emulated mousedown: it would count as a second tap
      select(d.id);
      lastTap = { id: d.id, at: performance.now() };
    };
    addEventListener('touchmove', move, { passive: true }); addEventListener('touchend', end, { passive: false }); addEventListener('touchcancel', end);
  }
  function track() {
    addEventListener('mousemove', onMove); addEventListener('mouseup', onUp);
    addEventListener('touchmove', onMove, { passive: false }); addEventListener('touchend', onUp); addEventListener('touchcancel', onCancel);
  }
  function untrack() {
    removeEventListener('mousemove', onMove); removeEventListener('mouseup', onUp);
    removeEventListener('touchmove', onMove); removeEventListener('touchend', onUp); removeEventListener('touchcancel', onCancel);
  }
  function onMove(e) {
    if (!g) return;
    if (e.touches && e.touches.length > 1) return endGesture(true);
    const p = pos(e);
    if (e.cancelable) e.preventDefault();
    if (g.mode === 'cur') return curMove(p);
    if (!g.moved && Math.hypot(p.x - g.x0, p.y - g.y0) > 6) g.moved = true;
    if (!g.moved) return;
    if (g.mode === 'create') return float(place(p, aimFor()));
    const c = mkCtx(), d = g.d;
    if (g.mode === 'multi') {
      const di = Math.round(logical(p.x) - g.l0), dp = (cs.coordinateToPrice(p.y) ?? g.p0) - g.p0;
      g.group.forEach((x, i) => { x.pts = D.moved(x, g.bases[i], di, dp, c); });
      return redraw();
    }
    if (g.mode === 'handle') D.drag(d, g.k, place(p, anchorOf(d, g.k, c)), c);
    else if (D.TOOLS[d.type].screen) d.pts = g.base.map((q) => ({ t: Math.min(Math.max(q.t + (p.x - g.x0) / c.W, 0), 1), p: Math.min(Math.max(q.p + (p.y - g.y0) / c.H, 0), 1) }));
    else d.pts = D.moved(d, g.base, Math.round(logical(p.x) - g.l0), (cs.coordinateToPrice(p.y) ?? g.p0) - g.p0, c);
    redraw();
  }
  function onUp(e) { if (g) endGesture(false, e); }
  function onCancel() { if (g) endGesture(true); }
  function endGesture(cancel, e) {
    const k = g; g = null; untrack();
    if (k.mode === 'handle' || k.moved) redraw(); // the held handle, crosshair, dark tags and a position's middle stats come back
    if (k.mode === 'cur') { if (!cancel && !k.moved) confirm(); return; } // a tap sets the point under the cursor
    if (k.mode === 'create') { if (!cancel) up(k, e ? place(pos(e), aimFor()) : null); return; }
    if (k.moved) { save(); syncBar(); lastTap = { id: null, at: 0 }; return; }
    if (k.mode === 'multi') { if (!cancel) select(k.d.id); return; }
    if (!cancel && D.TOOLS[k.d.type].editable && !k.d.lock) { // a second tap on the same drawing edits its text, as a double-click does
      const now = performance.now();
      if (lastTap.id === k.d.id && now - lastTap.at < 450) { lastTap = { id: null, at: 0 }; editText(k.d); } else lastTap = { id: k.d.id, at: now };
    }
  }
  /* creation: points 1..n-1 are fixed as they are placed; the rest follow the finger until placed */
  function down(p) {
    const pt = place(p, aimFor()), tl = D.TOOLS[tool];
    const first = !draft;
    if (first) {
      ensureLayer(); dropTemp();
      const d = D.make(tool, Array.from({ length: tl.n }, () => pt), defs[tool]);
      d.draft = true; draft = { d, k: 0 }; items.push(d); select(null, true);
      if (tl.born) return born(d, tl, pt);
      if (tl.n > 1) draft.k = 1;
    } else float(pt);
    g = { mode: 'create', first, x0: p.x, y0: p.y, moved: false };
    hint(); redraw(); track();
  }
  function born(d, tl, pt) { d.pts = tl.born(pt, mkCtx()).map((q) => ({ t: q.t, p: q.p })); D.settle(d); finish(); } // placed by one click or tap
  function float(pt) { if (!draft) return; const { d, k } = draft; for (let i = k; i < d.pts.length; i++) d.pts[i] = { ...pt }; D.settle(d); redraw(); }
  /* ---- the touch cursor ---- */
  const centre = () => { const z = chart.paneSize(); return { x: z.width / 2, y: z.height / 2 }; };
  /* 45° and square snapping measure from this pixel: the first point while the second is being placed (null when it is off). */
  function aimFor() {
    const tl = tool && D.TOOLS[tool];
    if (!tl || !tl.angle || !(opts.angle || shiftDown) || !draft || draft.k !== 1) return null;
    const c = mkCtx(), q = draft.d.pts[0], x = c.X(q.t), y = c.Y(q.p);
    return x == null || y == null ? null : { x, y, kind: tl.angle };
  }
  /* The same while an existing drawing is reshaped: measured from the point (or corner) opposite the handle. */
  function anchorOf(d, k, c) {
    const tl = D.TOOLS[d.type];
    if (!tl.angle || !(opts.angle || shiftDown)) return null;
    const px = (q) => { const x = c.X(q.t), y = c.Y(q.p); return x == null || y == null ? null : { x, y, kind: tl.angle }; };
    if (tl.angle === 'box') { const [a, b] = d.pts, o = { a: b, c: a, b: { t: a.t, p: b.p }, d: { t: b.t, p: a.p } }[k]; return o ? px(o) : null; }
    return k === 0 || k === 1 ? px(d.pts[1 - k]) : null;
  }
  function curPt() { // the point under the touch cursor
    if (!tool || cmode !== 'touch' || !cpos || !candles.length) return null;
    return place(cpos, aimFor());
  }
  function stepInfo() { // "2 of 4": move, tap, move, tap
    const n = D.TOOLS[tool].born ? 1 : D.TOOLS[tool].n, k = draft ? draft.k : 0;
    return { no: k * 2 + (cmoved ? 2 : 1), total: n * 2, text: cmoved ? (k === n - 1 ? 'Tap to finish up' : `Tap to set ${['first', 'second'][k]} point`) : k === 0 ? 'Move cursor to start point' : 'Move cursor to next point' };
  }
  function curDown(p) {
    if (!cpos) cpos = centre();
    g = { mode: 'cur', sx: p.x, sy: p.y, c0: { ...cpos }, moved: false };
    track();
  }
  function curMove(p) { // the cursor follows the finger's movement, not the finger
    if (!g.moved) { if (Math.hypot(p.x - g.sx, p.y - g.sy) <= 6) return; g.moved = true; g.sx = p.x; g.sy = p.y; g.c0 = { ...cpos }; }
    const z = chart.paneSize();
    cpos = { x: Math.min(Math.max(g.c0.x + p.x - g.sx, 0), z.width - 1), y: Math.min(Math.max(g.c0.y + p.y - g.sy, 0), z.height - 1) };
    cmoved = true;
    const q = curPt(); if (draft && q) float(q);
    hint(); redraw();
  }
  function confirm() { // a tap: set the point where the cursor is
    const pt = curPt(), tl = D.TOOLS[tool];
    if (!pt) return;
    if (!draft) {
      ensureLayer(); dropTemp();
      const d = D.make(tool, Array.from({ length: tl.n }, () => pt), defs[tool]);
      d.draft = true; draft = { d, k: 0 }; items.push(d); select(null, true);
      if (tl.born) return born(d, tl, pt);
    }
    float(pt); draft.k++; cmoved = false;
    if (draft.k >= tl.n) finish(); else { hint(); redraw(); }
  }
  addEventListener('keydown', (e) => { if (e.key === 'Shift') shiftDown = true; });
  addEventListener('keyup', (e) => { if (e.key === 'Shift') shiftDown = false; });
  addEventListener('blur', () => { shiftDown = false; });
  function up(k, pt) {
    if (!draft || !pt) return;
    const n = draft.d.pts.length;
    if (n > 1 && k.first && !k.moved) { hint(); return; } // a tap: the first point stays, the next tap places the second
    float(pt); draft.k = Math.min(n, draft.k + 1);
    if (draft.k >= n) finish(); else hint();
  }
  function finish() {
    const d = draft.d; draft = null; delete d.draft;
    if (D.TOOLS[d.type].temp) d.temp = true;
    else { // some new drawings file themselves; Bar Replay comes first, positions drawn there stay with it
      const folder = window.Replay?.on() ? ObjTree.REPLAY : d.type === 'long' || d.type === 'short' ? ObjTree.POSITIONS : null;
      if (folder) { ObjTree.join(items, d, folder); syncPainters(); }
    }
    save(); redraw();
    if (!opts.stay) setTool(null); else hint();
    select(d.id);
    if (D.TOOLS[d.type].auto) setTimeout(() => { if (byId(d.id)) editText(d, true); }); // a text tool opens its text for typing as soon as it is placed
  }
  function lineAt(x, y) { // the quick wheel: a horizontal line at a tapped pixel, placed and selected like a drawn one
    if (!candles.length) return;
    const pt = place({ x, y }, null);
    ensureLayer(); dropTemp();
    const d = D.make('hline', [pt], defs.hline);
    d.draft = true; draft = { d, k: 0 }; items.push(d); finish();
  }
  function cancelDraft() { if (!draft) return; items = items.filter((d) => d !== draft.d); draft = null; redraw(); }
  function dropTemp() { const n = items.length; items = items.filter((d) => !d.temp); if (items.length !== n) { if (sel && !byId(sel)) { sel = null; syncBar(); } redraw(); } }
  addEventListener('mousemove', (e) => { if (draft && !g && !e.buttons) { const p = pos(e); if (inPane(p)) float(place(p, aimFor())); } });
  wrap.addEventListener('touchstart', onDown, { capture: true, passive: false });
  wrap.addEventListener('mousedown', onDown, { capture: true });
  /* A note shows its text while the mouse is over it. A phone has no hover: the note shows while it is selected. */
  addEventListener('mousemove', (e) => {
    if (COARSE.matches || e.buttons) return;
    let id = null;
    if (!g && !draft && !tool && !ed && items.some((d) => D.TOOLS[d.type].hover)) {
      const p = pos(e);
      if (inPane(p) && !e.target.closest?.('.dw-ui, .al-ui, .rp-ui, .ev-ui, #tools')) { const h = pick(p.x, p.y, false); if (h && D.TOOLS[h.d.type].hover) id = h.d.id; }
    }
    if (id !== hov) { hov = id; redraw(); }
  });
  wrap.addEventListener('dblclick', (e) => { // a double-click on a drawing with text edits that text
    if (tool || window.Replay?.selecting() || e.target.closest?.('.dw-ui, .al-ui, .rp-ui, .ev-ui, .dw-ed, #tools')) return;
    const p = pos(e), h = inPane(p) && pick(p.x, p.y, false);
    if (h && D.TOOLS[h.d.type].editable && !h.d.lock) { stop(e); lastTap = { id: null, at: 0 }; editText(h.d); }
  }, { capture: true });
  chart.subscribeClick((p) => { // a tap the chart itself handled: it was not on a drawing
    if (tool || !p.point) return;
    dropTemp();
    if ((sel || multi.size) && !pick(p.point.x, p.point.y, true)) select(null);
  });
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input,textarea,select') || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { if (tool || draft) setTool(null); else select(null); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !e.target.closest?.('#ot')) { e.preventDefault(); if (multi.size > 1) removeMany([...multi]); else ask(byId(sel)); }
  });

  /* ---------- tools and selection ---------- */
  function setTool(id) {
    if (id === tool) id = null;
    cancelDraft(); if (id) dropTemp(); tool = id; cmoved = false;
    cmode = id && COARSE.matches ? 'touch' : 'mouse'; cpos = cmode === 'touch' ? centre() : null;
    if (id) { ensureLayer(); select(null); }
    $('drawbtn').classList.toggle('on', !!id);
    hint(); favs_(); redraw();
  }
  const picked = () => (multi.size > 1 ? [...multi] : sel ? [sel] : []);
  function selectMany(ids) {
    const list = ids.filter((id) => byId(id));
    if (list.length < 2) { multi = new Set(); select(list[0] || null); return; }
    const before = picked().map(byId).filter((d) => d && !list.includes(d.id));
    multi = new Set(list); sel = list[list.length - 1];
    if (autoLock(before)) save();
    dropTemp(); ensureLayer(); syncBar(); redraw();
  }
  function select(id, quiet) {
    if (multi.size) { // leaving a multiple selection
      const before = [...multi].filter((x) => x !== id).map(byId).filter(Boolean);
      multi = new Set();
      if (autoLock(before)) save();
      if (sel === id) { syncBar(); redraw(); return; }
    }
    if (sel === id) return;
    const old = sel && byId(sel);
    sel = id;
    const nd = id && byId(id); if (nd) snap(nd);
    if (old && autoLock([old])) save(); // Auto-lock: tapping away locks the drawing again
    if (old?.temp && !quiet) dropTemp();
    syncBar(); redraw();
  }
  /* Removing a locked drawing asks first, as on TradingView; "Don't show again" keeps the choice (Remove: always, Cancel: never),
     and the tools dialog can switch it back to asking. */
  function ask(d, done, instead) { // instead: run this rather than removing the one drawing (a whole selection)
    if (!d) return;
    if (!d.lock || opts.rmLocked === 'always') { if (instead) instead(); else remove(d.id); done?.(); return; }
    if (opts.rmLocked === 'never') { toast('Locked drawing kept: unlock it to remove it'); return; }
    if (!cfm) {
      cfm = mkDialog('draw-cfm', 'dwx', `<div class="sh-h"><b>Remove locked drawing?</b><button class="x" data-x aria-label="Cancel">${ICON.x}</button></div><div class="dwp"><div class="lb">This drawing is locked. Removing it can't be undone.</div></div><label class="dwp"><span class="lb">Don't show again</span><input type="checkbox" id="cf-n" aria-label="Don't show again"></label><div class="dwf"><span class="grow"></span><button id="cf-no">Cancel</button><button id="cf-yes" class="dg">Remove</button></div>`);
      $('cf-no').onclick = () => { if ($('cf-n').checked) { opts.rmLocked = 'never'; saveOpts(); } cfm.close(); };
      $('cf-yes').onclick = () => { if ($('cf-n').checked) { opts.rmLocked = 'always'; saveOpts(); } const t = cfm._d, other = cfm._instead; cfm.close(); if (t && byId(t.id)) { if (other) other(); else remove(t.id); cfm._done?.(); } };
    }
    cfm._d = d; cfm._done = done; cfm._instead = instead; $('cf-n').checked = false;
    cfm.showModal(); $('cf-no').focus();
  }
  function remove(id) { items = items.filter((d) => d.id !== id); multi.delete(id); if (sel === id) sel = null; save(); syncBar(); redraw(); }
  const snapshot = () => ({ board: loaded, list: JSON.stringify(kept().map(record)) });
  function restore(snapped) {
    if (snapped.board !== loaded) return toast('The chart changed: nothing was undone');
    items = JSON.parse(snapped.list).map((r) => D.sanitize(r, TFS)).filter(Boolean);
    sel = null; multi = new Set(); if (items.length) ensureLayer(); syncPainters(); save(); syncBar(); redraw();
  }
  /* Removes several at once, with Undo. Locked ones follow the "Remove locked" choice; asking is done once for all. */
  function removeMany(ids, note) {
    const list = ids.map(byId).filter(Boolean);
    if (!list.length) return;
    const locked = list.filter((d) => d.lock).length;
    const go = (withLocked) => {
      const before = snapshot(), gone = new Set(list.filter((d) => withLocked || !d.lock).map((d) => d.id));
      if (!gone.size) return toast('Locked drawings kept: unlock them to remove them');
      items = items.filter((d) => !gone.has(d.id)); if (gone.has(sel)) sel = null; multi = new Set();
      syncPainters(); save(); syncBar(); redraw();
      const n = gone.size;
      toast(note || `${n} drawing${n > 1 ? 's' : ''} removed`, 'Undo', () => restore(before));
    };
    if (!locked || opts.rmLocked !== 'ask') return go(opts.rmLocked === 'always');
    ask({ id: list.find((d) => d.lock).id, lock: true }, null, () => go(true));
  }
  /* Copies sit at the top of their own group (or of their own place in the stack), a few bars to the right. */
  function cloneMany(ids) {
    const c = mkCtx(), made = [];
    for (const d of ordered().filter((x) => ids.includes(x.id))) {
      if (items.length >= 300) { toast('A chart holds 300 drawings'); break; }
      const n = D.make(d.type, D.moved(d, d.pts, 3, 0, c), null);
      n.s = JSON.parse(JSON.stringify(d.s)); n.vis = d.vis && JSON.parse(JSON.stringify(d.vis)); n.name = d.name;
      n.below = d.below; if (d.grp) n.grp = d.grp.map((x) => ({ ...x }));
      items.push(n); made.push(n.id);
    }
    if (made.length) { syncPainters(); save(); selectMany(made); }
  }
  /* The object tree changed something (order, groups, names, lock, hide). */
  function apply(list) {
    if (list) { const temps = items.filter((d) => d.draft || d.temp); items = [...list, ...temps]; }
    if (items.length) ensureLayer();
    syncPainters(); save(); syncBar(); redraw();
  }
  const clone = (d) => cloneMany([d.id]);

  /* ---------- typing a drawing's text on the chart ----------
     A mouse edits where the text sits: a see-through box laid over the shape, in the shape's own font, so the shape grows as you
     type. A phone opens a small dialog instead (the keyboard would cover the chart). Enter adds a line; Esc, a click elsewhere or
     Ctrl+Enter finishes. A drawing just placed and left empty is removed, as on TradingView. */
  function editText(d, isNew) {
    const tl = D.TOOLS[d.type];
    if (!tl.editable || d.lock || !byId(d.id)) return;
    closeEditor(false); select(d.id);
    if (COARSE.matches) return textDialog(d, isNew);
    css();
    const box = el('textarea', 'dw-ed'), s = d.s;
    box.value = s.text; box.maxLength = 200; box.spellcheck = false; box.setAttribute('aria-label', 'Text'); box.setAttribute('wrap', s.wrap ? 'soft' : 'off');
    box.style.cssText = `font:${s.ti ? 'italic ' : ''}${s.tb ? 'bold ' : ''}${s.ts}px/1.3 system-ui,sans-serif;color:${s.tc};white-space:${s.wrap ? 'pre-wrap' : 'pre'}`;
    ed = { d, isNew: !!isNew, before: s.text, box }; d.editing = true;
    box.oninput = () => { s.text = box.value; redraw(); placeEd(); };
    box.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); closeEditor(false); }
    };
    box.onblur = () => closeEditor(false);
    wrap.append(box); redraw(); placeEd(); box.focus(); box.setSelectionRange(box.value.length, box.value.length);
  }
  function placeEd() { // the box sits exactly where the shape says its text goes (it moves with the chart)
    if (!ed) return;
    const o = shapeOf(ed.d, mkCtx()), e = o && o.edit, b = ed.box;
    if (!e || e.x + e.w < 0 || e.x > chart.paneSize().width) { b.style.visibility = 'hidden'; return; }
    const hr = host.getBoundingClientRect(), wr = wrap.getBoundingClientRect(), w = Math.max(e.w, 40) + 6;
    b.style.visibility = ''; b.style.width = w + 'px'; b.style.height = Math.max(e.h, ed.d.s.ts * 1.3) + 2 + 'px'; b.style.textAlign = e.align;
    b.style.left = hr.left - wr.left + (e.align === 'center' ? e.x + e.w / 2 - w / 2 : e.align === 'right' ? e.x + e.w - w + 3 : e.x - 3) + 'px';
    b.style.top = hr.top - wr.top + e.y - 1 + 'px';
  }
  function closeEditor(revert) {
    if (!ed) return;
    const { d, isNew, before, box } = ed; ed = null; // first: removing the box blurs it, which calls this again
    delete d.editing; box.onblur = null; box.remove();
    if (revert) d.s.text = before;
    if (isNew && D.TOOLS[d.type].auto && !d.s.text.trim()) return remove(d.id);
    if (d.s.text !== before) change(d); else redraw();
    syncBar();
  }
  function textDialog(d, isNew) {
    if (!txtDlg) {
      txtDlg = mkDialog('draw-txt', 'dws', `<div class="sh-h"><div class="dwn"><b id="dt-t"></b></div><button class="x" data-x aria-label="Cancel">${ICON.x}</button></div><div class="dwb"><textarea id="dt-a" placeholder="Add text" maxlength="200" aria-label="Text"></textarea></div><div class="dwf"><span class="grow"></span><button type="button" id="dt-no">Cancel</button><button type="button" class="ok" id="dt-ok">Ok</button></div>`);
      $('dt-ok').onclick = () => txtDlg.close('ok');
      $('dt-no').onclick = () => txtDlg.close();
      txtDlg.addEventListener('close', () => {
        const t = txtDlg._e; txtDlg._e = null;
        if (!t || !byId(t.d.id)) return;
        const d = t.d, before = d.s.text;
        if (txtDlg.returnValue === 'ok') d.s.text = $('dt-a').value.slice(0, 200);
        if (t.isNew && D.TOOLS[d.type].auto && !d.s.text.trim()) return remove(d.id);
        if (d.s.text !== before) change(d); else redraw();
        syncBar();
      });
    }
    txtDlg._e = { d, isNew: !!isNew }; txtDlg.returnValue = '';
    $('dt-t').textContent = d.name || D.TOOLS[d.type].name; $('dt-a').value = d.s.text;
    txtDlg.showModal(); $('dt-a').focus();
  }

  /* ---------- floating bars (favourites, selection) and the hint ---------- */
  const CSS = `
.dw-ui{position:absolute;z-index:6;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--ln);border-radius:10px;background:#1f1f1ff2;color:var(--fg);touch-action:none;user-select:none;-webkit-user-select:none}
.dw-ui button{display:grid;place-items:center;width:38px;height:38px;padding:0;border:0;border-radius:8px;background:none;color:var(--fg);-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.dw-ui button:hover{background:#3d3d3d}.dw-ui button.on{background:#f2f2f2;color:#0f0f0f}.dw-ui button.dg{color:#ef5350}
.dw-ui .gr{width:22px;color:var(--mut);cursor:grab;touch-action:none}.dw-ui .tx{width:auto;min-width:38px;padding:0 8px;font-size:12px;font-weight:650}
.dw-ui .sp{width:1px;height:22px;margin:0 3px;background:var(--ln)}
.dw-ui .sw2{width:22px;height:22px;border-radius:6px;border:1px solid #ffffff3a;background:var(--c)}
#dfav .chv svg{transition:transform .12s}#dfav.c .chv svg{transform:rotate(-90deg)}
#dsel{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;touch-action:pan-x;overscroll-behavior:contain}#dsel::-webkit-scrollbar{display:none}#dsel>*{flex:none}#dsel button{width:36px}#dsel .lw{width:auto}@media (max-width:420px){#dsel button{width:34px}#dsel .lw{width:auto}#dsel .tx{min-width:30px;padding:0 4px}}#dsel .tx{width:auto;min-width:34px;padding:0 6px}#dsel .gr{width:20px}
.dw-ui .cnt{padding:0 8px;font-size:12px;font-weight:600;white-space:nowrap}
#dhint{left:50%;bottom:42px;transform:translateX(-50%);padding:5px 6px 5px 12px;gap:6px;font-size:13px;white-space:nowrap}
#dhint button{width:auto;height:32px;padding:0 10px;font-size:13px}
dialog.dwd{width:min(460px,calc(100vw - 24px));height:min(640px,86dvh)}
dialog.dwx{width:min(380px,calc(100vw - 24px))}
.dwp input[type=checkbox]{width:22px;height:22px}
.dw-hb{display:flex;gap:2px}
.dwq{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:4px 14px 10px}
.dwq button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:0;height:68px;padding:0 4px;border:1px solid transparent;border-radius:8px;background:#2a2a2a;color:var(--fg);-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.dwq span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:16px}.dwq small{font-size:11px;line-height:13px;color:var(--mut)}
.dwq button.on{background:#3d3d3d;border-color:#8c8c8c;color:#fff}.dwq button.on small{color:#fff}
.dws0{padding:0 14px 8px}.dws0 input{width:100%;height:40px;padding:0 12px 0 38px;border:1px solid var(--ln);border-radius:10px;background:#2e2e2e url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23868993' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M20 20l-3.5-3.5'/%3E%3C/svg%3E") 11px 50%/18px no-repeat;color:var(--fg);font-size:15px}.dws0 input:focus{outline:none;border-color:#8c8c8c}
.dwl{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;border-top:1px solid var(--ln)}
.dwh{position:sticky;top:0;z-index:1;padding:14px 16px 8px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#8c8c8c;background:#1f1f1f}
.dwr{display:flex;align-items:center}
.dwr .dwi{flex:1;min-width:0;display:flex;align-items:center;gap:16px;height:48px;padding:0 6px 0 16px;border:0;border-radius:0;background:none;color:#dbdbdb;text-align:left;font-size:15px}
.dwr .dwi span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dwr .dwi:active,.dwr .dwi:focus-visible{background:#2e2e2e;outline:none}.dwr .dwi.on{color:#f2f2f2;background:#2e2e2e}
.dwr .dwi svg{flex:none;width:24px;height:24px;color:#b8b8b8}.dwr .dwi.on svg{color:#f2f2f2}
.dwr .st{width:52px;height:48px;color:#5c5c5c}.dwr .st.on{color:#f5a623}.dwr .st svg{width:22px;height:22px}
.dwe0{padding:28px 16px;text-align:center;color:#8c8c8c;font-size:14px}
#dfav .fv.mv{transition:transform .12s}#dfav .fv.lift{position:relative;z-index:2;background:#3d3d3d;box-shadow:0 4px 14px #000a;cursor:grabbing}
.dwb{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.dwf{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid var(--ln)}.dwf .grow{flex:1}.dwf .dg{color:#ef5350}.dwf button{height:38px;padding:0 14px}
.dwp{display:flex;align-items:center;gap:12px;min-height:54px;padding:6px 16px;border-bottom:1px solid #2e2e2e}
.dwp .lb{flex:1;min-width:0;font-size:14px}.dwp .ct{display:flex;align-items:center;gap:8px;flex:none}
.dwp select,.dwp input[type=text],.dwp input[type=number]{height:38px;padding:0 10px;border:1px solid var(--ln);border-radius:9px;background:#2e2e2e;color:var(--fg);font:inherit;font-size:14px}
.dwp input[type=number]{width:104px}.dwp input[type=text]{width:190px}.dwp input[type=range]{width:150px}
.dwp.sub{padding-left:32px;min-height:46px}.dwt{padding:12px 16px 4px;font-size:12px;font-weight:650;color:var(--mut)}
.dwk{flex:none;width:42px;height:26px;padding:0;border:0;border-radius:13px;background:#3d3d3d;position:relative}
.dwk::after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:transform .12s}
.dwk[aria-checked=true]{background:#f2f2f2}.dwk[aria-checked=true]::after{background:#0f0f0f;transform:translateX(16px)}
.dwc{position:relative;flex:none;width:36px;height:36px;padding:0;border:1px solid #ffffff2e;border-radius:9px;overflow:hidden;background:repeating-conic-gradient(#8a8d97 0 25%,#c9ccd3 0 50%) 0 0/10px 10px}
.dwc span{position:absolute;inset:0}
.dw-pill{top:6px;left:34%;right:6px;justify-content:space-between;gap:10px;padding:6px 6px 6px 6px;border:0;border-radius:12px;background:#2e2e2ef2;font-size:15px;z-index:9}
.dw-pill b{flex:none;padding:7px 10px;border-radius:8px;background:#4a4a4a;font-size:14px;font-weight:650}
.dw-pill span{flex:1;min-width:0;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dw-pill button{width:40px;height:38px}
.dw-ui button.lk{background:#f2f2f2;color:#0f0f0f}
.dw-ui .uc{position:relative}.dw-ui .ul{position:absolute;left:10px;right:10px;bottom:5px;height:3px;border-radius:2px}
.dw-ui .lw{display:flex;align-items:center;gap:6px;width:auto;padding:0 6px}
.dw-ln{display:block;flex:none;width:18px;height:0;border-top:2px solid currentColor}
/* the settings dialog, as TradingView's phone app: black card, grey tabs on a track, outlined Cancel and a white Ok */
dialog.dws{width:min(440px,calc(100vw - 24px));max-height:min(86dvh,780px);border:1px solid #3d3d3d;border-radius:24px;background:#000}
dialog.dws .sh-h{padding:18px 16px 6px 22px}
.dwn{display:flex;align-items:center;gap:8px;min-width:0}.dwn b{font-size:22px;font-weight:600;color:#dbdbdb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dwn input{width:min(230px,56vw);height:40px}
.dwe{display:grid;place-items:center;flex:none;width:34px;height:34px;padding:0;border:0;background:none;color:#8c8c8c}
dialog.dws .tabs{gap:24px;padding:6px 22px 0;border-bottom:3px solid #3d3d3d}
dialog.dws .tab{height:46px;padding:0;border-bottom:3px solid transparent;margin-bottom:-3px;font-size:17px;font-weight:600;color:#8c8c8c}
dialog.dws .tab.on{color:#fff;border-bottom-color:#fff}
dialog.dws .dwb{padding:10px 22px}
dialog.dws .dwp{min-height:60px;padding:6px 0;border:0}
dialog.dws .dwp .lb{font-size:16px;color:#dbdbdb}
dialog.dws .dwp.tv .ct{justify-content:flex-start}
dialog.dws select,dialog.dws input[type=text],dialog.dws input[type=number],dialog.dws textarea{height:48px;padding:0 14px;border:1px solid #363a45;border-radius:12px;background:#000;color:#e0e3eb;font:inherit;font-size:16px}
dialog.dws .dwp select{flex:1;min-width:0;max-width:210px}dialog.dws .dwp.tv .lb{flex:0 0 34%}dialog.dws .dwp.tv .ct{flex:1;min-width:0}dialog.dws .dwp.tv select{padding:0 8px 0 12px}
dialog.dws .dwb>.dwx2:first-child{margin-top:10px}
dialog.dws input:disabled,dialog.dws select:disabled{opacity:.4;cursor:not-allowed}
.dwnote{padding:0 0 6px;font-size:13px;line-height:18px;color:var(--mut)}
dialog.dws textarea{display:block;width:100%;height:132px;padding:12px 14px;resize:none}
dialog.dws .dwp input[type=number]{width:128px}dialog.dws .dwp.tv .lb:has(+.ct:empty){flex:1}dialog.dws .dwp.tv .ct:empty{display:none}
dialog.dws input[type=checkbox]{-webkit-appearance:none;appearance:none;flex:none;width:26px;height:26px;margin:0;padding:0;border:2px solid #6a6d78;border-radius:7px;background:transparent}
dialog.dws input[type=checkbox]:checked{border-color:#f2f2f2;background:#f2f2f2 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5'/%3E%3C/svg%3E") center/18px no-repeat}
dialog.dws input[type=checkbox]:focus-visible{outline:2px solid #2962ff;outline-offset:2px}
.cb{display:flex;align-items:center;justify-content:flex-start;text-align:left;gap:14px;min-width:0;font-size:16px;color:#dbdbdb}
.dwlb{display:flex;align-items:center;gap:10px;height:48px;padding:0 10px;border:1px solid #3d3d3d;border-radius:12px;background:#000}
.dwlb .chip{flex:none;width:32px;height:32px;border-radius:8px;box-shadow:inset 0 0 0 1px #ffffff2e}
.dwlb .pv{flex:none;width:44px;height:0}
.dwimp .dwl{flex:1;min-height:180px;overflow:auto;padding:0 0 4px}.dwimp .dws0{padding-top:2px}
.dwimp .dwl .dwi{display:flex;width:100%;flex-direction:column;align-items:flex-start;gap:3px;height:auto;min-height:58px;padding:9px 16px;border:0;border-radius:0;background:none;color:#dbdbdb;text-align:left;font-size:15px}
.dwimp .dwl .dwi b{font-weight:600}.dwimp .dwl .dwi small{color:var(--mut);font-size:12px;line-height:1.3}.dwimp .dwl .dwi.on{color:#f2f2f2;background:#2e2e2e}.dwimp .dwl .dwi.on small{color:#f2f2f2cc}
.dwimp .dwt{padding:10px 16px 6px;font-weight:500}dialog.dwimp .dwf button.ok{background:#f2f2f2;color:#000}dialog.dwimp .dwf button.ok:disabled{opacity:.4}
.dwbn{display:block;color:#ffb02e;margin-top:4px}
.dwct{padding:0 16px 4px;overflow-y:auto}.dwct p{margin:8px 0;font-size:14px;line-height:1.45;overflow-wrap:anywhere}
.dwfi{padding:4px 16px 8px}.dwfi b,.dwfi small,.dwfr b,.dwfr small{display:block;overflow-wrap:anywhere}.dwfi small,.dwfr small{color:#8c8c8c;font-size:13px}.dwfi small.warn{color:#ffb02e;margin-top:4px}
.dwfr{display:flex;align-items:center;gap:12px;min-height:48px;padding:4px 16px;cursor:pointer}.dwfr .ic{flex:none;display:grid}.dwfr .tx{min-width:0}.dwfr:has(input:disabled){opacity:.5}.dwfall{flex:none;border-bottom:1px solid var(--ln)}
.dwx2{display:flex;gap:10px;align-items:center;margin-bottom:14px}
.dwx2 select{flex:none;width:132px}
.dwg{flex:none;width:52px;height:48px;padding:0;border:1px solid #3d3d3d;border-radius:12px;background:#000;color:#dbdbdb;font-size:18px;font-weight:700}
.dwg[aria-pressed=true]{border-color:#f2f2f2;background:#f2f2f2;color:#000}.dwg.it{font-style:italic;font-family:Georgia,serif}
.dwp.vs{display:grid;grid-template-columns:112px 68px minmax(0,1fr) 68px;gap:10px;align-items:center}
.dwp.vs .cb{white-space:nowrap;gap:12px}
dialog.dws .dwp.vs input[type=number]{width:100%;padding:0 10px;text-align:left}
dialog.dws.wide{width:min(520px,calc(100vw - 24px))}
.dd{position:relative;height:28px;min-width:0}
.dd::before{content:'';position:absolute;left:0;right:0;top:11px;height:6px;border-radius:3px;background:#3d3d3d}
.dd i{position:absolute;top:11px;height:6px;background:#d9d9d9}
.dd input{position:absolute;inset:0;width:100%;height:28px;margin:0;padding:0;border:0;background:none;pointer-events:none;-webkit-appearance:none;appearance:none}
.dd input::-webkit-slider-runnable-track{background:none;height:28px}
.dd input::-webkit-slider-thumb{pointer-events:auto;-webkit-appearance:none;width:18px;height:18px;margin-top:5px;border:3px solid #fff;border-radius:50%;background:#000}
.dd input::-moz-range-thumb{pointer-events:auto;width:12px;height:12px;border:3px solid #fff;border-radius:50%;background:#000}
dialog.dws .dwf{gap:12px;padding:14px 22px 20px;border:0}
dialog.dws .dwf button{height:48px;padding:0 22px;border:1px solid #f2f2f2;border-radius:12px;background:none;color:#fff;font-size:17px;font-weight:600}
dialog.dws .dwf button.ok{background:#f2f2f2;color:#000}
dialog.dws .dwf button.dwm{width:76px;padding:0;border-color:#3d3d3d}
.dw-ed{position:absolute;z-index:8;box-sizing:content-box;margin:0;padding:0;border:0;outline:1px dashed #2962ff;outline-offset:3px;background:transparent;resize:none;overflow:hidden;caret-color:currentColor;border-radius:0;-webkit-tap-highlight-color:transparent}
.dwem{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin:0 0 14px}
.dwem button{height:44px;padding:0;border:1px solid #3d3d3d;border-radius:10px;background:#000;font-size:22px;line-height:1}.dwem button[aria-pressed=true]{border-color:#f2f2f2;background:#2e2e2e}
@media (prefers-reduced-motion:reduce){.dwk::after,#dfav .chv svg,#dfav .fv.mv{transition:none}}`;
  function css() { if (!$('dw-css')) { const s = el('style'); s.id = 'dw-css'; s.textContent = CSS; document.head.append(s); } }
  const ibtn = (cls, html, label, on) => { const b = el('button', cls); b.type = 'button'; b.innerHTML = html; b.title = label; b.setAttribute('aria-label', label); b.onclick = on; return b; };

  let favEl = null;
  const bar = read('dbar', { x: null, y: 64, c: false });
  /* A bar that moves by its grip (".gr"), with the mouse or a finger, stays inside the chart and remembers where it was left. */
  function draggable(elm, pos, key) {
    let drag = null;
    const mv = (e) => {
      if (!drag) return;
      const t = e.touches?.[0] || e, r = wrap.getBoundingClientRect(), maxX = Math.min(r.width, chart.paneSize().width || r.width) - elm.offsetWidth;
      if (e.cancelable) e.preventDefault();
      pos.x = Math.min(Math.max(0, t.clientX - r.left - drag.dx), Math.max(0, maxX)); pos.y = Math.min(Math.max(0, t.clientY - r.top - drag.dy), Math.max(0, r.height - elm.offsetHeight));
      elm.style.left = pos.x + 'px'; elm.style.top = pos.y + 'px';
    };
    const end = () => { drag = null; removeEventListener('mousemove', mv); removeEventListener('mouseup', end); removeEventListener('touchmove', mv); removeEventListener('touchend', end); write(key, pos); };
    const start = (e) => {
      if (!e.target.closest('.gr')) return;
      const t = e.touches?.[0] || e, r = elm.getBoundingClientRect(); drag = { dx: t.clientX - r.left, dy: t.clientY - r.top }; if (e.cancelable) e.preventDefault();
      addEventListener('mousemove', mv); addEventListener('mouseup', end); addEventListener('touchmove', mv, { passive: false }); addEventListener('touchend', end);
    };
    elm.addEventListener('mousedown', start); elm.addEventListener('touchstart', start, { passive: false });
  }
  function favs_() { // the favourites bar: starred tools, draggable, can fold away
    if (!favs.length || !opts.fav) { if (favEl) favEl.hidden = true; return; }
    css();
    if (!favEl) {
      favEl = el('div', 'dw-ui'); favEl.id = 'dfav'; wrap.append(favEl);
      draggable(favEl, bar, 'dbar');
    }
    favEl.hidden = false; favEl.classList.toggle('c', !!bar.c);
    favEl.replaceChildren(ibtn('gr', ICON.grip, 'Move the favourites bar', () => {}));
    if (!bar.c) favs.forEach((id, i) => {
      const b = ibtn((tool === id ? 'on ' : '') + 'fv', ICON[id], D.TOOLS[id].name, () => { if (performance.now() - dragEnd > 300) setTool(id); });
      b.onpointerdown = (e) => favPress(e, b, i);
      b.onkeydown = (e) => { // Alt + arrow keys move the focused tool
        const to = e.altKey && e.key === 'ArrowLeft' ? i - 1 : e.altKey && e.key === 'ArrowRight' ? i + 1 : null;
        if (to == null || to < 0 || to >= favs.length) return;
        e.preventDefault(); reorder(i, to); favEl.querySelectorAll('button.fv')[to]?.focus();
      };
      favEl.append(b);
    });
    favEl.append(el('i', 'sp'), ibtn('chv', ICON.chev, bar.c ? 'Show favourite tools' : 'Hide favourite tools', () => { bar.c = !bar.c; write('dbar', bar); favs_(); }));
    const r = wrap.getBoundingClientRect(), w = favEl.offsetWidth || 160;
    const x = bar.x == null ? Math.max(8, (r.width - w) / 2) : Math.min(bar.x, Math.max(0, r.width - w));
    favEl.style.left = x + 'px'; favEl.style.top = Math.min(bar.y, Math.max(0, r.height - 50)) + 'px';
  }
  /* Reordering, as on TradingView: drag a tool along the bar. The button lifts and follows the pointer, the ones it passes step
     aside, and on release the bar takes the new order (and keeps it). A tap, with no drag, still arms the tool. */
  let dragEnd = 0;
  function reorder(from, to) { favs = D.moveItem(favs, from, to); write('dfav', favs); favs_(); }
  function favPress(e, b, from) {
    if (e.button) return;
    const btns = [...favEl.querySelectorAll('button.fv')], last = btns.length - 1;
    if (last < 1) return;
    const r = btns.map((x) => x.getBoundingClientRect()), step = r[1].left - r[0].left, x0 = e.clientX;
    let on = false, to = from;
    b.setPointerCapture(e.pointerId);
    b.onpointermove = (ev) => {
      const d0 = ev.clientX - x0;
      if (!on) { if (Math.abs(d0) < 6) return; on = true; b.classList.add('lift'); btns.forEach((x) => x !== b && x.classList.add('mv')); }
      const dx = Math.min(Math.max(d0, -from * step), (last - from) * step);
      b.style.transform = `translateX(${dx}px) scale(1.08)`;
      to = Math.min(Math.max(Math.round(from + dx / step), 0), last);
      btns.forEach((x, i) => { if (x !== b) x.style.transform = from < to && i > from && i <= to ? `translateX(${-step}px)` : from > to && i >= to && i < from ? `translateX(${step}px)` : ''; });
    };
    b.onpointerup = b.onpointercancel = (ev) => {
      b.onpointermove = b.onpointerup = b.onpointercancel = null;
      if (!on) return;
      dragEnd = performance.now();
      if (ev.type !== 'pointercancel' && to !== from) reorder(from, to); else btns.forEach((x) => { x.style.transform = ''; x.classList.remove('lift', 'mv'); });
    };
  }
  function hint() {
    let h = $('dhint'), pl = $('dpill');
    if (!tool) { if (h) h.hidden = true; if (pl) pl.hidden = true; return; }
    css();
    if (cmode === 'touch') { // TradingView's step pill: "2 of 4 · Tap to set first point", with a bin that cancels
      if (h) h.hidden = true;
      const si = stepInfo(), key = `${si.no}/${si.total}/${si.text}`;
      if (!pl) { pl = el('div', 'dw-ui dw-pill'); pl.id = 'dpill'; wrap.append(pl); }
      if (pl._k !== key || pl.hidden) { pl._k = key; pl.hidden = false; pl.replaceChildren(el('b', '', `${si.no} of ${si.total}`), el('span', '', si.text), ibtn('dg', ICON.trash, 'Cancel drawing', () => setTool(null))); }
      return;
    }
    if (pl) pl.hidden = true;
    if (!h) { h = el('div', 'dw-ui'); h.id = 'dhint'; wrap.append(h); }
    const tl = D.TOOLS[tool], k = draft ? draft.k : 0;
    const what = tl.n === 1 ? 'click to place' : k === 0 ? 'click the first point, or drag' : k === 1 ? 'click the second point' : 'click the third point';
    h.hidden = false; h.replaceChildren(el('span', '', `${tl.name}: ${what}`), ibtn('tx', 'Cancel', 'Cancel drawing', () => setTool(null)));
  }
  /* Where the selection bar sits, as TradingView's floating panel: in the top band of the chart, centred, below the legend (and
     the favourites bar when they would meet) until it is dragged; after that where it was left, kept inside the pane. */
  const selPos = read('dsb', { x: null, y: null });
  function placeSel(b) {
    if (b.hidden) return;
    const r = wrap.getBoundingClientRect(), pw = r.width; // the whole chart width: on a phone the bar must stay one row, as on TradingView
    b.style.maxWidth = Math.max(120, pw - 8) + 'px'; // a bar wider than the screen scrolls sideways in one row, as on TradingView
    const w = b.offsetWidth, h = b.offsetHeight;
    let x, y;
    if (selPos.x == null) {
      x = (pw - w) / 2;
      y = ($('legend') ? $('legend').getBoundingClientRect().bottom - r.top : 0) + 8;
      if (favEl && !favEl.hidden) { const f = favEl.getBoundingClientRect(); if (f.right - r.left > x && f.left - r.left < x + w && f.bottom - r.top > y - 4 && f.top - r.top < y + h + 4) y = f.bottom - r.top + 6; }
    } else { x = selPos.x; y = selPos.y; }
    b.style.left = Math.min(Math.max(0, x), Math.max(0, pw - w)) + 'px'; b.style.top = Math.min(Math.max(0, y), Math.max(0, r.height - h)) + 'px';
  }
  addEventListener('resize', () => { const b = $('dsel'); if (b) placeSel(b); });
  /* Popup lists under a button: the shared menu (ui.js). */
  const closeMenu = () => window.UI?.closeMenu('dw');
  const menu = (anchor, list) => window.UI.menu(list, { anchor, owner: 'dw' });
  const miLine = (w, st) => `<i class="dw-ln" style="border-top:${w}px ${['solid', 'dotted', 'dashed'][st]} currentColor"></i>`;
  /* Templates: the defaults of a tool. Tweaks are remembered automatically; these three act on them by hand. */
  function tplMenu(anchor, d, after, inDialog) {
    const keep = (n) => { if (d.s.text !== undefined) n.text = d.s.text; return n; };
    menu(anchor, [
      { label: 'Apply default', fn: () => { d.s = keep(D.defaults(d.type, defs[d.type])); change(d); syncBar(); after?.(); } },
      { label: 'Save as default', fn: () => { defs[d.type] = D.styleDelta(D.defaults(d.type), d.s); write('ddef', defs); toast('Saved as default for ' + D.TOOLS[d.type].name.toLowerCase()); } },
      { label: 'Reset settings', fn: () => { if (inDialog) resetDef = true; else { delete defs[d.type]; write('ddef', defs); } d.s = keep(D.defaults(d.type)); change(d); syncBar(); after?.(); toast('Settings reset for ' + D.TOOLS[d.type].name.toLowerCase()); } },
    ]);
  }
  function order(ids, op) { // TradingView's Visual order, among the drawing's siblings in the tree
    const tree = ObjTree.build(kept(), sourceKeys());
    if (!ObjTree.order(tree, ids, op)) return;
    const r = ObjTree.flatten(tree);
    window.Tree?.sourcesMoved(r.sources);
    apply(r.items);
  }
  const VISUAL = [['Bring to front', 'front'], ['Bring forward', 'forward'], ['Send backward', 'backward'], ['Send to back', 'back']];
  /* A bar button with a colour bar under its icon, like TradingView's pencil, bucket and T. */
  function uBtn(icon, color, label, open) {
    const b = ibtn('uc', icon, label, () => open(u)), u = el('i', 'ul');
    u.style.background = color; b.append(u); return b;
  }
  function moreItems(d, tl) { // grouped as on TradingView: about this drawing | arrange | elsewhere
    const items = [];
    if (tl.editable && !d.lock) items.push({ label: 'Edit text', icon: ICON.pencil, fn: () => editText(d) });
    if (window.AlertDraw?.supports(d) && window.Alerts) items.push({ label: `Add alert on ${window.AlertDraw.nameOf(d)}\u2026`, icon: ICON.alarm, fn: () => window.Alerts.forDrawing(d) });
    items.push('-', { label: 'Visual order', icon: ICON.order, sub: VISUAL.map(([label, op]) => ({ label, fn: () => order([d.id], op) })) }, { label: 'Clone', icon: ICON.copy, fn: () => clone(d) });
    if (window.Tree) items.push('-', { label: 'Object tree\u2026', icon: ICON.layers, fn: () => window.Tree.open('tree') });
    return items;
  }
  function syncBar() { // the floating bar of the selected drawing, in TradingView's order
    let b = $('dsel');
    const d = sel && byId(sel);
    closeMenu();
    window.Tree?.changed();
    if (!d || d.temp || d.draft) { if (b) b.hidden = true; return; }
    css();
    if (!b) { b = el('div', 'dw-ui'); b.id = 'dsel'; wrap.append(b); draggable(b, selPos, 'dsb'); }
    if (multi.size > 1) {
      const ids = [...multi], all = ids.map(byId).filter(Boolean), locked = all.every((x) => x.lock);
      b.hidden = false;
      b.replaceChildren(ibtn('gr', ICON.grip, 'Move this toolbar', () => {}), el('span', 'cnt', `${all.length} selected`),
        ibtn('', ICON.hex, 'Settings', () => openMulti(ids)),
        ibtn(locked ? 'lk' : '', locked ? ICON.lock : ICON.unlock, locked ? 'Unlock' : 'Lock', () => { for (const x of all) x.lock = !locked; apply(); }),
        ibtn('dg', ICON.trash, 'Delete', () => removeMany(ids)));
      return placeSel(b);
    }
    const tl = D.TOOLS[d.type], s = d.s;
    const kids = [ibtn('gr', ICON.grip, 'Move this toolbar', () => {}), ibtn('', ICON.tpl, 'Templates', (e) => tplMenu(e.currentTarget, d))];
    if (!d.lock) {
      if (tl.main) {
        const follow = (c) => { const was = s[tl.main]; s[tl.main] = c; if (tl.text && s.tc === was) s.tc = c; }; // a text in the line's colour keeps following it
        kids.push(uBtn(ICON.pencil, s[tl.main], `${tl.name} colour`, (u) => ColorPicker.open({ title: `${tl.name} colour`, color: s[tl.main], ...(tl.noLine ? {} : { width: s.width, lineStyle: s.dash }),
          onChange: (c) => { follow(c); change(d); syncBar(); }, onWidth: (v) => { s.width = v; change(d); syncBar(); }, onLineStyle: (v) => { s.dash = v; change(d); syncBar(); } })));
      }
      if (tl.fillKey) kids.push(uBtn(ICON.bucket, D.rgba(s[tl.fillKey], s.op), 'Background colour', (u) => ColorPicker.open({ title: 'Background colour', color: s[tl.fillKey], opacity: s.op,
        onChange: (c, o) => { s[tl.fillKey] = c; if (o != null) s.op = o; if (tl.ann?.fill) s.fill = true; change(d); syncBar(); } })));
      if (tl.text || tl.fmt) kids.push(uBtn(ICON.textT, s.tc, 'Text colour', (u) => ColorPicker.open({ title: 'Text colour', color: s.tc, onChange: (c) => { s.tc = c; change(d); syncBar(); } })));
      if (tl.main && !tl.noLine) kids.push(
        ibtn('lw', `${miLine(2, 0)}<span>${s.width}px</span>`, 'Line width', (e) => menu(e.currentTarget, [1, 2, 3, 4].map((n) => ({ label: `${n}px`, icon: miLine(n, 0), selected: s.width === n, fn: () => { s.width = n; change(d); syncBar(); } })))),
        ibtn('', miLine(2, s.dash), 'Line style', (e) => menu(e.currentTarget, [['Solid', 0], ['Dashed', 2], ['Dotted', 1]].map(([label, v]) => ({ label, icon: miLine(2, v), selected: s.dash === v, fn: () => { s.dash = v; change(d); syncBar(); } })))));
    }
    kids.push(ibtn('', ICON.hex, 'Settings', () => openSettings(d)));
    kids.push(ibtn(d.lock ? 'lk' : '', d.lock ? ICON.lock : ICON.unlock, d.lock ? 'Unlock' : 'Lock', () => { d.lock = !d.lock; save(); syncBar(); redraw(); }));
    if (tl.angle && !d.lock) kids.push(ibtn(opts.angle ? 'lk' : '', ICON.angle, '45° alignment', () => { opts.angle = !opts.angle; saveOpts(); syncBar(); }));
    kids.push(ibtn('dg', ICON.trash, 'Delete', () => ask(d)),
      ibtn('', ICON.more, 'More', (e) => menu(e.currentTarget, moreItems(d, tl))));
    b.hidden = false; b.replaceChildren(...kids); placeSel(b);
  }
  function change(d) {
    if (d) D.settle(d);
    if (d && setDlg?.open && cur === d) { redraw(); return; } // inside the settings dialog nothing is kept until Ok
    if (d?._last) {
      const delta = D.styleDelta(d._last, d.s);
      if (Object.keys(delta).length) { defs[d.type] = { ...defs[d.type], ...delta }; write('ddef', defs); }
    }
    if (d) snap(d);
    save(); redraw();
  }

  /* ---------- the tools dialog ---------- */
  let dlg = null, cfm = null;
  function mkDialog(id, cls, html) {
    css();
    const d = el('dialog', 'sheet ' + cls); d.id = id; d.innerHTML = html;
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.querySelector('[data-x]').onclick = () => d.close();
    document.body.append(d); return d;
  }
  function openDialog() {
    if (!dlg) {
      dlg = mkDialog('draw-dlg', 'dwd', `<div class="sh-h"><b>Drawing tools</b><span class="dw-hb"><button class="x" id="dw-more" aria-label="More drawing actions" aria-haspopup="menu">${ICON.more}</button><button class="x" data-x aria-label="Close">${ICON.x}</button></span></div><div class="dwq" id="dw-q"></div><div class="dws0"><input type="search" id="dw-s" placeholder="Search tools" autocomplete="off" aria-label="Search drawing tools"></div><div class="dwl" id="dw-l"></div>`);
      $('dw-s').oninput = () => drawDialog();
      $('dw-more').onclick = (e) => menu(e.currentTarget, toolActions());
    }
    $('dw-s').value = ''; drawDialog(); if (!dlg.open) dlg.showModal();
  }
  /* What the drawing tools window can do besides switching modes, in its "More" menu. */
  function toolActions() {
    const gone = (d) => !d.draft && (!d.lock || opts.rmLocked === 'always'), n = items.filter(gone).length;
    const shut = (fn) => () => { dlg.close(); fn(); };
    const removeAll = () => {
      const kept = items.filter((d) => !d.draft && !gone(d)).length;
      items = items.filter((d) => !gone(d)); if (sel && !byId(sel)) sel = null;
      save(); syncBar(); redraw(); drawDialog();
      if (kept) toast(`${kept} locked drawing${kept > 1 ? 's' : ''} kept`);
    };
    const RL = { ask: 'Ask', always: 'Always', never: 'Never' };
    return [
      { label: 'Import drawings\u2026', icon: ICON.copyIn, fn: shut(openImport) },
      { label: 'Import file\u2026', icon: ICON.fileIn, fn: shut(() => fileAction('pick')) },
      { label: 'Export file', icon: ICON.fileOut, fn: shut(() => fileAction('save')) },
      '-',
      { label: `Remove locked: ${RL[opts.rmLocked]}`, icon: ICON.lockDel, sub: Object.entries(RL).map(([v, label]) => ({ label, checked: opts.rmLocked === v, fn: () => { opts.rmLocked = v; saveOpts(); } })) },
      /* a second tap, inside the submenu, confirms */
      { label: 'Remove all', icon: ICON.trash, danger: true, disabled: !n, sub: [{ label: `Remove ${n} drawing${n === 1 ? '' : 's'}`, icon: ICON.trash, danger: true, fn: removeAll }] },
    ];
  }
  function drawDialog() {
    const q = $('dw-q'), l = $('dw-l');
    const tile = (on, label, icon, state, fn) => { const b = el('button', on ? 'on' : ''); b.type = 'button'; b.setAttribute('aria-pressed', !!on); b.innerHTML = `${icon}<span>${label}</span><small>${state}</small>`; b.onclick = fn; return b; };
    const sw = (key, label, icon) => tile(opts[key], label, icon, opts[key] ? 'On' : 'Off', () => { opts[key] = !opts[key]; saveOpts(); if (key === 'hide') { select(null); redraw(); } if (key === 'lock') select(null); if (key === 'auto' && opts.auto) { select(null); if (autoLock(items)) { save(); syncBar(); redraw(); } } if (key === 'fav') favs_(); drawDialog(); });
    q.replaceChildren(
      tile(opts.magnet, 'Magnet', ICON.magnet, MAG[opts.magnet], () => { opts.magnet = (opts.magnet + 1) % 3; saveOpts(); drawDialog(); }),
      sw('stay', 'Keep drawing', ICON.draw), sw('lock', 'Lock all', ICON.lock), sw('auto', 'Auto-lock', ICON.autoLock), sw('hide', 'Hide all', ICON.eye), sw('fav', 'Favourites bar', ICON.star));
    const frag = document.createDocumentFragment();
    const find = $('dw-s').value.trim().toLowerCase();
    D.CATS.forEach((name, ci) => {
      const ids = D.NAMES.filter((k) => D.TOOLS[k].cat === ci && (!find || D.TOOLS[k].name.toLowerCase().includes(find)));
      if (!ids.length) return;
      frag.append(el('div', 'dwh', name));
      for (const id of ids) {
        const row = el('div', 'dwr'), b = el('button', 'dwi' + (tool === id ? ' on' : ''));
        b.type = 'button'; b.innerHTML = `${ICON[id]}<span>${D.TOOLS[id].name}</span>`;
        b.onclick = () => { dlg.close(); setTool(id); };
        const s = el('button', 'st' + (favs.includes(id) ? ' on' : '')); s.type = 'button'; s.innerHTML = ICON.star;
        s.setAttribute('aria-label', (favs.includes(id) ? 'Remove from favourites: ' : 'Add to favourites: ') + D.TOOLS[id].name); s.setAttribute('aria-pressed', favs.includes(id));
        s.onclick = () => { favs = favs.includes(id) ? favs.filter((k) => k !== id) : [...favs, id]; write('dfav', favs); if (favs.length === 1 && !opts.fav) { opts.fav = true; saveOpts(); } favs_(); drawDialog(); };
        row.append(b, s); frag.append(row);
      }
    });
    if (!frag.childNodes.length) frag.append(el('div', 'dwe0', 'No tools match'));
    const top = l.scrollTop; l.replaceChildren(frag); l.scrollTop = top;
  }

  /* ---------- Import drawings: copy drawings saved on any other chart onto this one ----------
     Any symbol or source can be chosen, because brokers name one instrument differently (USTEC, NAS100USD). The list is grouped:
     the same symbol on other sources, likely the same instrument under another name (drawings.js), then everything else; the search
     box narrows it. Drawings keep their own prices, so a different instrument is allowed but warned about. */
  let impDlg = null, impSel = null, impAll = null; // impAll: null while the list is being fetched
  const IMP_MAX = 60, IMP_GROUPS = ['Same symbol', 'Likely the same instrument', 'Other symbols'];
  const when = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const summary = (types) => Object.entries(types || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, n]) => `${D.TOOLS[t]?.name || t}${n > 1 ? ` × ${n}` : ''}`).join(' · ');
  /* a board's source is saved upper-case (OANDA, EXNESS_CTRADER): find the source it names */
  const srcId = (up) => (window.App?.sources?.().find((x) => D.boardId(x.id, 'A') === up + '.A') || { id: up }).id;
  const impName = (b) => `${b.sym} · ${srcLabel(srcId(b.src))}`;
  const impRank = (b, p) => (b.sym === p.sym ? 0 : D.sameInstrument(b.sym, p.sym) ? 1 : 2);
  const IMP_NOTE = 'Copies: later changes on either chart do not affect the other. Drawings already here are skipped.';
  const IMP_WARN = ['', ' Another name for the same instrument: broker prices can differ a little, so check the levels.', ' A different instrument: drawings keep their original prices, so they may sit off screen here.'];
  /* Drawings keep their raw prices, so putting them on another symbol is asked for first. The same symbol (also at another
     broker) goes straight through. The ask sits over the window it came from: Cancel returns there. */
  function confirmSymbol(from, k, count, yes) {
    const to = D.parseBoard(k)?.sym, rank = from ? impRank({ sym: from }, { sym: to }) : 2;
    if (!rank) return yes();
    const n = `${count} drawing${count === 1 ? '' : 's'}`;
    const d = mkDialog('draw-sym', 'dwimp dwcf', `<div class="sh-h"><b>${from ? 'Import onto a different symbol?' : 'Import from an unknown symbol?'}</b><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="dwct"></div><div class="dwf"><span class="grow"></span><button type="button" autofocus>Cancel</button><button type="button" class="ok">Import ${n}</button></div>`);
    const text = d.querySelector('.dwct'), [cancel, ok] = d.querySelectorAll('.dwf button');
    text.append(el('p', '', from ? `${n} made on ${from} will be added to ${to}.` : `The file does not say which symbol its drawings were made on. This chart is ${to}.`),
      el('p', '', rank === 1 ? 'These are likely the same instrument, but broker prices can differ. Check the levels afterwards.' : 'Prices are not converted, so the drawings may be far off screen or at meaningless levels.'),
      el('p', '', 'You can undo the import.'));
    d.addEventListener('close', () => d.remove());
    cancel.onclick = () => d.close();
    ok.onclick = () => { d.close(); yes(); };
    d.showModal();
  }
  /* The same symbol at another broker is not asked about, only pointed out: both import screens show this line. */
  function brokerNote(from, k) {
    const a = D.parseBoard(from), b = D.parseBoard(k);
    if (!a || !b || a.sym !== b.sym || a.src === b.src) return '';
    return `Drawn on ${srcLabel(srcId(a.src))}, and this chart is ${srcLabel(srcId(b.src))}. Broker prices can differ a little, so check the levels.`;
  }
  async function openImport() {
    const k = loaded, p = D.parseBoard(k);
    if (!p) return toast('Open a chart first');
    if (!impDlg) {
      impDlg = mkDialog('draw-imp', 'dwimp', `<div class="sh-h"><b>Import drawings</b><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="dwt" id="im-h"></div><div class="dws0"><input type="search" id="im-s" placeholder="Search symbol or source" autocomplete="off" aria-label="Search symbol or source"></div><div class="dwl" id="im-l" role="radiogroup" aria-label="Drawings to import"></div><div class="dwt" id="im-n"></div><div class="dwf"><span class="grow"></span><button id="im-no">Cancel</button><button id="im-ok" class="ok" disabled>Import</button></div>`);
      $('im-s').oninput = drawImport;
      $('im-no').onclick = () => impDlg.close();
      $('im-ok').onclick = () => { const b = impSel, here = impDlg._k, name = b && impName(b); if (b) confirmSymbol(b.sym, here, b.count, () => { impDlg.close(); doImport(b, here, name); }); };
    }
    impDlg._k = k; impDlg._p = p; impSel = null; impAll = null; $('im-s').value = '';
    $('im-h').textContent = `Into ${srcLabel(st.src)} · ${p.sym}`;
    $('im-l').replaceChildren(el('div', 'dwe0', 'Looking for drawings…'));
    pickImport(null);
    if (!impDlg.open) impDlg.showModal();
    const all = (await Store.boards()).filter((b) => b.id !== k && b.count > 0);
    if (!impDlg.open || impDlg._k !== k) return;
    impAll = all; drawImport();
  }
  function pickImport(b) { // the chosen row: enables Import and words the note for how close it is to this chart
    impSel = b; const ok = $('im-ok');
    ok.disabled = !b; ok.textContent = b ? `Import ${b.count}` : 'Import';
    $('im-n').textContent = IMP_NOTE + (b ? IMP_WARN[impRank(b, impDlg._p)] : '');
    const note = b ? brokerNote(b.id, impDlg._k) : '';
    if (note) $('im-n').append(el('span', 'dwbn', note));
    for (const x of $('im-l').querySelectorAll('.dwi')) { const on = !!b && x._id === b.id; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); }
  }
  function drawImport() {
    if (!impAll) return; // still fetching: what was typed applies when the list arrives
    const p = impDlg._p, box = $('im-l'), words = $('im-s').value.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (b) => { const label = impName(b).toLowerCase(); return words.every((w) => label.includes(w)); }; // "oanda nas" finds NAS100USD · OANDA
    const rows = impAll.filter(match)
      .map((b) => ({ b, r: impRank(b, p) }))
      .sort((x, y) => x.r - y.r || (x.r < 2 ? y.b.updated - x.b.updated : x.b.sym.localeCompare(y.b.sym) || impName(x.b).localeCompare(impName(y.b))));
    if (impSel && !rows.some((x) => x.b.id === impSel.id)) impSel = null;
    if (!impAll.length) { box.replaceChildren(el('div', 'dwe0', 'No drawings saved on any other chart yet')); return pickImport(null); }
    if (!rows.length) { box.replaceChildren(el('div', 'dwe0', 'No saved drawings match')); return pickImport(null); }
    const kids = []; let group = -1;
    for (const { b, r } of rows.slice(0, IMP_MAX)) {
      if (r !== group) { group = r; kids.push(el('div', 'dwh', IMP_GROUPS[r])); }
      const row = el('button', 'dwi'); row.type = 'button'; row._id = b.id; row.setAttribute('role', 'radio'); row.setAttribute('aria-checked', 'false');
      row.append(el('b', '', impName(b)), el('small', '', [`${b.count} drawing${b.count > 1 ? 's' : ''}`, summary(b.types), when(b.updated)].filter(Boolean).join(' · ')));
      row.onclick = () => pickImport(b);
      kids.push(row);
    }
    if (rows.length > IMP_MAX) kids.push(el('div', 'dwe0', `${rows.length - IMP_MAX} more: search to narrow the list`));
    const top = box.scrollTop; box.replaceChildren(...kids); box.scrollTop = top;
    pickImport(impSel);
  }
  async function doImport(b, k, name) {
    const from = await Store.peek(b.id);
    if (!from || !from.length) return toast('Could not read those drawings');
    addImported(from, name, k);
  }
  function addImported(from, name, k) { // from another chart or from a file
    if (k !== loaded) return toast('The chart changed: import again');
    const r = D.mergeImport(items, from, TFS);
    if (!r.added.length) return toast(r.skipped ? 'Those drawings are already here' : 'Nothing to import');
    cancelDraft(); autoLock(r.added); r.added.forEach((d) => note(d, [])); items.push(...r.added); ensureLayer(); save(true); syncBar(); redraw();
    const ids = new Set(r.added.map((d) => d.id)), n = r.added.length;
    const extra = [r.skipped && `${r.skipped} already here`, r.dropped && `${r.dropped} could not be imported`].filter(Boolean).join(', ');
    toast(`Imported ${n} drawing${n > 1 ? 's' : ''} from ${name}${extra ? ` (${extra})` : ''}`, 'Undo', () => {
      if (loaded !== k) return;
      items = items.filter((d) => !ids.has(d.id)); if (sel && !byId(sel)) sel = null; save(true); syncBar(); redraw();
    });
  }

  let fileCode = null; // drawfile.js is fetched on the first export or import
  function fileAction(what) {
    fileCode ||= new Promise((done, fail) => { const s = el('script'); s.src = '/drawfile.js'; s.onload = done; s.onerror = () => { s.remove(); fileCode = null; fail(); }; document.head.append(s); });
    fileCode.then(() => DrawFile[what](), () => toast('Could not load file import and export'));
  }

  /* ---------- the settings dialog (TradingView's phone dialog: Cancel puts everything back, Ok keeps it) ---------- */
  let setDlg = null, cur = null, tab = 'style', before = null, resetDef = false, titleEl = null;
  function openSettings(d) {
    cur = d; tab = D.TOOLS[d.type].inputs ? 'inputs' : 'style'; resetDef = false;
    before = JSON.stringify({ s: d.s, pts: d.pts, vis: d.vis, name: d.name });
    if (!setDlg) {
      setDlg = mkDialog('draw-set', 'dws', `<div class="sh-h"><div class="dwn"><b id="ds-t"></b><button type="button" class="dwe" id="ds-n" aria-label="Rename">${ICON.pencil}</button></div><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="tabs" id="ds-tabs" role="tablist"></div><div class="dwb" id="ds-b"></div><div class="dwf"><button type="button" class="dwm" id="ds-tp" aria-label="Templates">${ICON.more}</button><span class="grow"></span><button type="button" id="ds-no">Cancel</button><button type="button" class="ok" id="ds-ok">Ok</button></div>`);
      titleEl = $('ds-t');
      $('ds-ok').onclick = () => setDlg.close('ok');
      $('ds-no').onclick = () => setDlg.close();
      $('ds-tp').onclick = (e) => tplMenu(e.currentTarget, cur, drawSettings, true);
      $('ds-n').onclick = rename;
      $('ds-tabs').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { tab = b.dataset.tab; drawSettings(); } };
      setDlg.addEventListener('close', () => {
        const d = cur; cur = null; closeMenu();
        if (!d) return;
        const old = JSON.parse(before);
        if (setDlg.returnValue === 'ok') { // what was changed becomes the start of the next drawing of this tool
          if (resetDef) delete defs[d.type];
          const delta = D.styleDelta(old.s, d.s);
          if (resetDef || Object.keys(delta).length) { defs[d.type] = { ...defs[d.type], ...delta }; write('ddef', defs); }
        } else { d.s = old.s; d.pts = old.pts; d.vis = old.vis; d.name = old.name; }
        snap(d); save(true); syncBar(); redraw();
      });
    }
    setDlg.returnValue = '';
    const stray = setDlg.querySelector('.dwn input'); if (stray) stray.replaceWith(titleEl);
    titleEl.textContent = d.name || D.TOOLS[d.type].name;
    drawSettings(); if (!setDlg.open) setDlg.showModal();
  }
  function rename() { // the pencil by the title: the drawing's own name
    const t = titleEl, d = cur, tl = D.TOOLS[d.type];
    if (!t || !d || !t.isConnected) return;
    const i = el('input'); i.type = 'text'; i.maxLength = 60; i.value = d.name || tl.name; i.setAttribute('aria-label', 'Drawing name');
    t.replaceWith(i); i.focus(); i.select();
    const done = () => { const v = i.value.trim(); d.name = v && v !== tl.name ? v.slice(0, 60) : ''; t.textContent = d.name || tl.name; if (i.isConnected) i.replaceWith(t); };
    i.onblur = done; i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); else if (e.key === 'Escape') { e.stopPropagation(); i.value = d.name || tl.name; i.blur(); } };
  }
  const sw = (on, set) => { const b = el('button', 'dwk'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', !!on); b.onclick = () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', v); set(v); }; return b; };
  function colorBtn(label, get, set, opKey, s) {
    const b = el('button', 'dwc'); b.type = 'button'; b.setAttribute('aria-label', label);
    const chip = el('span'); b.append(chip);
    const paint = () => { chip.style.background = opKey ? D.rgba(get(), s[opKey]) : get(); };
    b.onclick = () => ColorPicker.open({ title: label, color: get(), opacity: opKey ? s[opKey] : undefined, onChange: (c, o) => { set(c); if (opKey && o != null) s[opKey] = o; paint(); change(cur); } });
    paint(); return b;
  }
  const sel_ = (opts_, val, set, label) => { const s = el('select'); for (const [v, t] of opts_) { const o = el('option', '', t); o.value = v; s.append(o); } s.value = val; s.setAttribute('aria-label', label); s.onchange = () => set(s.value); return s; };
  const row = (label, ...ct) => { const r = el('div', 'dwp'), l = el('div', 'lb', label), c = el('div', 'ct'); c.append(...ct); r.append(l, c); return r; };
  const WIDTHS = [1, 2, 3, 4, 5, 6].map((n) => [n, `${n} px`]), DASHES = [[0, 'Solid'], [2, 'Dashed'], [1, 'Dotted']];
  /* ---- rows as TradingView's phone dialog draws them: a checkbox before its label, the control in the second column ---- */
  const chk = (on, set) => { const c = el('input'); c.type = 'checkbox'; c.checked = !!on; c.onchange = () => set(c.checked); return c; };
  const lab = (c, text) => { const l = el('label', 'cb'); l.append(c, el('span', '', text)); return l; };
  const trow = (left, ...ct) => { const r = el('div', 'dwp tv'), l = el('div', 'lb'), c = el('div', 'ct'); l.append(left); c.append(...ct); r.append(l, c); return r; };
  /* A colour chip with the line beside it (when there is a width); it opens the colour card, which also sets thickness and style. */
  function lineBtn(label, st_, c, w, dd, opKey) {
    const b = el('button', 'dwlb'), chip = el('span', 'chip'), pv = w ? el('i', 'pv') : null;
    b.type = 'button'; b.setAttribute('aria-label', label); b.append(chip); if (pv) b.append(pv);
    const paint = () => {
      const col = opKey ? D.rgba(st_[c], st_[opKey]) : st_[c];
      chip.style.background = `linear-gradient(${col},${col}),repeating-conic-gradient(#8a8d97 0 25%,#c9ccd3 0 50%) 0 0/10px 10px`;
      if (pv) pv.style.borderTop = `${Math.min(st_[w], 4)}px ${['solid', 'dotted', 'dashed'][st_[dd] || 0]} ${st_[c]}`;
    };
    b.onclick = () => ColorPicker.open({ title: label, color: st_[c], opacity: opKey ? st_[opKey] : undefined, width: w ? st_[w] : undefined, lineStyle: dd ? st_[dd] : undefined,
      onChange: (col, o) => { st_[c] = col; if (opKey && o != null) st_[opKey] = o; paint(); change(cur); },
      onWidth: (v) => { st_[w] = v; paint(); change(cur); }, onLineStyle: (v) => { st_[dd] = v; paint(); change(cur); } });
    paint(); return b;
  }
  function lineRow(s, u, label, st_) {
    return trow(u.on ? lab(chk(st_[u.on], (v) => { st_[u.on] = v; change(cur); }), label) : label, lineBtn(label, st_, u.c, u.w, u.d));
  }
  const tgl = (label, on, set, cls) => { const b = el('button', 'dwg ' + (cls || ''), label); b.type = 'button'; b.setAttribute('aria-label', label === 'B' ? 'Bold' : 'Italic'); b.setAttribute('aria-pressed', !!on); b.onclick = () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v); set(v); }; return b; };
  const clampInt = (v, a, b) => Math.min(b, Math.max(a, Math.round(Number.isFinite(v) ? v : a)));
  /* colour, size, bold and italic of one text, as TradingView's Text tab opens */
  function fontRow(d, c, sz, b, i) {
    const s = d.s, top = el('div', 'dwx2');
    top.append(lineBtn('Text colour', s, c), sel_(TEXT_SIZES.map((n) => [n, String(n)]), s[sz], (v) => { s[sz] = +v; change(d); }, 'Text size'), tgl('B', s[b], (v) => { s[b] = v; change(d); }), tgl('I', s[i], (v) => { s[i] = v; change(d); }, 'it'));
    return top;
  }
  const EMOJI = ['\u{1F642}', '\u{1F600}', '\u{1F60E}', '\u{1F914}', '\u{1F631}', '\u{1F525}', '\u{1F680}', '\u{1F4B0}', '\u{1F4C8}', '\u{1F4C9}', '\u{26A0}\u{FE0F}', '\u{1F4A1}', '\u{2705}', '\u{274C}', '\u{1F3AF}', '\u{1F4F0}', '\u{1F4E3}', '\u{1F514}'];
  function emojiRows(d) { // the signpost's optional emoji at its point
    const s = d.s, g = el('div', 'dwem');
    for (const e of EMOJI) { const b = el('button', '', e); b.type = 'button'; b.setAttribute('aria-label', 'Emoji ' + e); b.setAttribute('aria-pressed', s.emoji === e); b.onclick = () => { s.emoji = e; s.showImage = true; change(d); drawSettings(); }; g.append(b); }
    return [trow(lab(chk(s.showImage, (v) => { s.showImage = v; change(d); }), 'Emoji')), g];
  }
  const numBox = (v, min, max) => { const n = el('input'); n.type = 'number'; n.min = min; n.max = max; n.step = 1; n.value = v; return n; };
  /* the two-thumb range of the Visibility tab */
  function dual(min, max, a, b, set) {
    const w = el('div', 'dd'), r1 = el('input'), r2 = el('input'), fill = el('i');
    for (const r of [r1, r2]) { r.type = 'range'; r.min = min; r.max = max; r.step = 1; }
    r1.setAttribute('aria-label', 'From'); r2.setAttribute('aria-label', 'To'); r1.value = a; r2.value = b;
    const paint = () => { const pc = (v) => ((v - min) / (max - min)) * 100; fill.style.left = pc(+r1.value) + '%'; fill.style.right = 100 - pc(+r2.value) + '%'; };
    r1.oninput = () => { if (+r1.value > +r2.value) r1.value = r2.value; paint(); set(+r1.value, +r2.value); };
    r2.oninput = () => { if (+r2.value < +r1.value) r2.value = r1.value; paint(); set(+r1.value, +r2.value); };
    w.append(fill, r1, r2); paint(); w.sync = (x, y) => { r1.value = x; r2.value = y; paint(); };
    return w;
  }
  const TEXT_SIZES = [10, 11, 12, 14, 16, 20, 24, 28, 32, 40];
  function drawSettings() {
    const d = cur, tl = D.TOOLS[d.type], s = d.s, tabs = [];
    if (tl.inputs) tabs.push(['inputs', 'Inputs']);
    if (tl.ui.length) tabs.push(['style', 'Style']); // a text box has nothing to style but its text
    if (tl.text) tabs.push(['text', 'Text']);
    if (!tl.inputs) tabs.push(['coords', 'Coordinates']); // a position's prices are on its Inputs tab
    tabs.push(['vis', 'Visibility']);
    if (!tabs.some(([k]) => k === tab)) tab = tabs[0][0];
    $('ds-tabs').replaceChildren(...tabs.map(([k, t]) => { const b = el('button', 'tab' + (k === tab ? ' on' : ''), t); b.dataset.tab = k; b.setAttribute('role', 'tab'); return b; }));
    const body = [];
    setDlg.classList.toggle('wide', tab === 'vis');
    if (tab === 'inputs') body.push(...positionRows(d));
    else if (tab === 'style') for (const u of tl.ui) {
      if (u.t === 'extend') body.push(trow('Extend', sel_([['none', 'Don’t extend'], ['left', 'Extend left'], ['right', 'Extend right'], ['both', 'Extend both']], s.extL && s.extR ? 'both' : s.extL ? 'left' : s.extR ? 'right' : 'none',
        (v) => { s.extL = v === 'left' || v === 'both'; s.extR = v === 'right' || v === 'both'; change(d); }, 'Extend')));
      else if (u.t === 'line') body.push(lineRow(s, u, u.l, s));
      else if (u.t === 'fill') body.push(trow(lab(chk(s[u.on], (v) => { s[u.on] = v; change(d); }), u.l), lineBtn(u.l, s, u.c, null, null, u.o)));
      else if (u.t === 'bool') body.push(trow(lab(chk(s[u.k], (v) => { s[u.k] = v; change(d); }), u.l)));
      else if (u.t === 'color') body.push(trow(u.l, lineBtn(u.l, s, u.k)));
      else if (u.t === 'fib') body.push(...fibRows(d));
      else if (u.t === 'font') body.push(el('div', 'dwt', u.l), fontRow(d, u.c, u.s, u.b, u.i));
      else if (u.t === 'emoji') body.push(...emojiRows(d));
      else if (u.t === 'area') body.push(trow(u.l, lineBtn(u.l, s, u.c, null, null, u.o)));
      else if (u.t === 'textsize') body.push(trow(u.l, lineBtn('Text colour', s, u.c), sel_(TEXT_SIZES.map((n) => [n, String(n)]), s[u.s], (v) => { s[u.s] = +v; change(d); }, 'Text size')));
    }
    else if (tab === 'text') {
      const top = fontRow(d, 'tc', 'ts', 'tb', 'ti'), ta = el('textarea');
      if ('showLabel' in s) body.push(trow(lab(chk(s.showLabel, (v) => { s.showLabel = v; change(d); }), 'Show label'))); // arrows and the price note
      ta.placeholder = 'Add text'; ta.value = s.text; ta.maxLength = 200; ta.setAttribute('aria-label', 'Text'); ta.oninput = () => { s.text = ta.value; change(d); };
      const wrapTa = el('div', 'dwx2'); wrapTa.append(ta);
      body.push(top, wrapTa);
      if (s.ha !== undefined) body.push(trow('Text alignment',
        sel_([['top', 'Top'], ['middle', d.type === 'rect' ? 'Inside' : 'Middle'], ['bottom', 'Bottom']], s.va, (v) => { s.va = v; change(d); }, 'Vertical alignment'),
        sel_([['left', 'Left'], ['center', 'Center'], ['right', 'Right']], s.ha, (v) => { s.ha = v; change(d); }, 'Horizontal alignment')));
      const a = tl.ann || {}; // the box around the text: what each annotation tool offers (TradingView's Background, Border and Text wrap)
      if (a.fill) body.push(trow(lab(chk(s.fill, (v) => { s.fill = v; change(d); }), 'Background'), lineBtn('Background', s, 'bg', null, null, 'op')));
      if (a.border) body.push(trow(lab(chk(s.border, (v) => { s.border = v; change(d); }), 'Border'), lineBtn('Border', s, 'bc', a.bw ? 'bw' : null, a.bw ? 'bd' : null)));
      if (a.wrap) {
        const n = numBox(s.ww, 40, 1000); n.setAttribute('aria-label', 'Wrap width');
        n.onchange = () => { s.ww = clampInt(n.valueAsNumber, 40, 1000); n.value = s.ww; change(d); };
        body.push(trow(lab(chk(s.wrap, (v) => { s.wrap = v; change(d); }), 'Text wrap'), n));
      }
    } else if (tab === 'coords') {
      const c = mkCtx();
      d.pts.forEach((p, i) => {
        const ct = [], ax = (tl.axes && tl.axes[i]) || tl.move || 'xy';
        if (tl.screen) { // an anchored tool keeps its place in the window: its point is a share of the pane's width and height
          for (const [k, lbl] of [['t', 'from left'], ['p', 'from top']]) { const n = numBox(+(p[k] * 100).toFixed(1), 0, 100); n.step = '0.1'; n.setAttribute('aria-label', `Point ${i + 1} % ${lbl}`); n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) { p[k] = Math.min(Math.max(v / 100, 0), 1); change(d); } }; ct.push(n); }
          body.push(trow(`#${i + 1} (% from left, % from top)`, ...ct)); return;
        }
        if (ax.includes('y')) { const n = el('input'); n.type = 'number'; n.step = Prices.step(dataPrec); n.value = Prices.plain(+p.p.toFixed(dataPrec + 2)); n.setAttribute('aria-label', `Point ${i + 1} price`); n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) { p.p = v; change(d); } }; ct.push(n); }
        if (ax.includes('x')) { const n = el('input'); n.type = 'number'; n.step = '1'; n.value = Math.round(c.idx(p.t)); n.setAttribute('aria-label', `Point ${i + 1} bar`); n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) { p.t = c.at(Math.round(v)); change(d); } }; ct.push(n); }
        body.push(trow(`#${i + 1} (${ax === 'xy' ? 'price, bar' : ax === 'y' ? 'price' : 'bar'})`, ...ct));
      });
    } else body.push(...visRows(D.cleanVis(d.vis) || D.visFull(), (v) => { d.vis = D.cleanVis(v); change(d); }));
    const b = $('ds-b'); b.replaceChildren(...body); b.scrollTop = 0;
  }
  /* The position tools' Inputs tab, in TradingView's order. Ticks and Price are two views of one level, so each follows the other. */
  function positionRows(d) {
    const s = d.s, c = mkCtx(), tick = c.tick, dir = d.type === 'long' ? 1 : -1, synced = [];
    const price = (v) => Prices.plain(+v.toFixed(dataPrec));
    const field = (label, get, set, step) => {
      const n = el('input'); n.type = 'number'; n.step = step; n.inputMode = 'decimal'; n.setAttribute('aria-label', label);
      const sync = () => { n.value = get(); };
      n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) set(v); change(d); synced.forEach((f) => f()); };
      synced.push(sync); sync(); return n;
    };
    const num = (label, key, min, step) => field(label, () => s[key], (v) => { if (v >= min) s[key] = v; }, step);
    const level = (i, side) => [
      trow(`Ticks`, field(`${i === 1 ? 'Profit' : 'Stop'} level in ticks`, () => Math.round(Math.abs(d.pts[i].p - d.pts[0].p) / tick), (v) => { d.pts[i].p = d.pts[0].p + side * Math.max(1, Math.round(v)) * tick; }, 1)),
      trow(`Price`, field(`${i === 1 ? 'Profit' : 'Stop'} level price`, () => price(d.pts[i].p), (v) => { d.pts[i].p = v; }, Prices.step(dataPrec))),
    ];
    const entry = field('Entry price', () => price(d.pts[0].p), (v) => { // the levels keep their distance, in ticks
      const by = v - d.pts[0].p; if (v > 0) for (const q of d.pts) q.p += by;
    }, Prices.step(dataPrec));
    /* Simple mode works out the lot itself: the fields it does not use take no input. */
    const off = (label, hint) => { const n = el('input'); n.type = 'number'; n.disabled = true; n.placeholder = hint; n.setAttribute('aria-label', label); return n; };
    const note = () => { const n = el('div', 'dwnote', contractText()); n.id = 'ds-cs'; return n; };
    const precision = sel_([[-1, 'Default'], ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, String(n)])], s.qtyPrec, (v) => { s.qtyPrec = +v; change(d); }, 'Quantity precision');
    precision.disabled = s.simple;
    return [
      trow('Account size', num('Account size', 'accountSize', 0, 'any')),
      trow('Lot size', s.simple ? off('Lot size', 'Auto') : num('Lot size', 'lotSize', 1e-9, 'any')),
      ...(s.simple ? [note()] : []),
      trow('Risk', num('Risk', 'risk', 0, 'any'), sel_([['percents', '%'], ['money', 'Amount']], s.riskMode, (v) => { // switching keeps the same money at risk
        if (v !== s.riskMode && s.accountSize > 0) s.risk = +(v === 'money' ? (s.risk / 100) * s.accountSize : (s.risk / s.accountSize) * 100).toFixed(2);
        s.riskMode = v; change(d); synced.forEach((f) => f());
      }, 'Risk unit')),
      trow('Entry price', entry),
      trow('Leverage', s.simple ? off('Leverage', 'Not used') : num('Leverage', 'leverage', 1, 'any')),
      el('div', 'dwt', 'PROFIT LEVEL'), ...level(1, dir),
      el('div', 'dwt', 'STOP LEVEL'), ...level(2, -dir),
      trow('QTY precision', precision),
    ];
  }
  function visRows(v, done) {
      const body = [], commit = () => done(v);
      for (const u of D.VIS_UNITS) {
        if (!u.max) { body.push(trow(lab(chk(v[u.k], (x) => { v[u.k] = x; commit(); }), u.l))); continue; }
        const o = v[u.k], lo = numBox(o.min, 1, u.max), hi = numBox(o.max, 1, u.max), r = el('div', 'dwp vs');
        lo.setAttribute('aria-label', `${u.l} from`); hi.setAttribute('aria-label', `${u.l} to`);
        const sl = dual(1, u.max, o.min, o.max, (a, b) => { o.min = a; o.max = b; lo.value = a; hi.value = b; commit(); });
        const apply = (a, b) => { o.min = a; o.max = b; lo.value = a; hi.value = b; sl.sync(a, b); commit(); };
        lo.onchange = () => apply(clampInt(lo.valueAsNumber, 1, o.max), o.max);
        hi.onchange = () => apply(o.min, clampInt(hi.valueAsNumber, o.min, u.max));
        r.append(lab(chk(o.on, (x) => { o.on = x; commit(); }), u.l), lo, sl, hi);
        body.push(r);
      }
      return body;
  }
  /* A group, or several drawings: what they share (line colour, width, style) and their Visibility on intervals. Cancel restores. */
  let mulDlg = null, mul = null;
  function openMulti(ids) {
    const list = ids.map(byId).filter(Boolean);
    if (!list.length) return;
    if (!mulDlg) {
      mulDlg = mkDialog('draw-multi', 'dws wide', `<div class="sh-h"><div class="dwn"><b id="dm-t"></b></div><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="tabs" id="dm-tabs" role="tablist"></div><div class="dwb" id="dm-b"></div><div class="dwf"><span class="grow"></span><button type="button" id="dm-no">Cancel</button><button type="button" class="ok" id="dm-ok">Ok</button></div>`);
      $('dm-ok').onclick = () => mulDlg.close('ok');
      $('dm-no').onclick = () => mulDlg.close();
      $('dm-tabs').onclick = (e) => { const t = e.target.closest('.tab'); if (t) { mul.tab = t.dataset.tab; drawMulti(); } };
      mulDlg.addEventListener('close', () => {
        const m = mul; mul = null; closeMenu();
        if (!m) return;
        if (mulDlg.returnValue !== 'ok') m.list.forEach((d, i) => { const o = JSON.parse(m.before[i]); d.s = o.s; d.vis = o.vis; });
        m.list.forEach(snap); apply();
      });
    }
    mul = { list, before: list.map((d) => JSON.stringify({ s: d.s, vis: d.vis })), tab: 'style' };
    mulDlg.returnValue = ''; $('dm-t').textContent = `${list.length} drawing${list.length > 1 ? 's' : ''}`;
    drawMulti(); if (!mulDlg.open) mulDlg.showModal();
  }
  function drawMulti() {
    const lines = mul.list.filter((d) => D.TOOLS[d.type].main);
    if (!lines.length) mul.tab = 'vis';
    $('dm-tabs').replaceChildren(...[...(lines.length ? [['style', 'Style']] : []), ['vis', 'Visibility']].map(([k, t]) => { const b = el('button', 'tab' + (k === mul.tab ? ' on' : ''), t); b.type = 'button'; b.dataset.tab = k; b.setAttribute('role', 'tab'); return b; }));
    const body = [], list = mul.list, first = lines[0];
    if (mul.tab === 'style') {
      const main = (d) => D.TOOLS[d.type].main;
      const colour = el('button', 'dwc'), chip = el('span'); colour.type = 'button'; colour.setAttribute('aria-label', 'Colour'); chip.style.background = first.s[main(first)]; colour.append(chip);
      colour.onclick = () => ColorPicker.open({ title: 'Colour', color: first.s[main(first)], onChange: (c) => { for (const d of lines) { const was = d.s[main(d)]; d.s[main(d)] = c; if (D.TOOLS[d.type].text && d.s.tc === was) d.s.tc = c; } chip.style.background = c; redraw(); } });
      body.push(row('Colour', colour),
        row('Line width', sel_(WIDTHS, first.s.width ?? 2, (v) => { for (const d of lines) if (d.s.width !== undefined) d.s.width = +v; redraw(); }, 'Line width')),
        row('Line style', sel_(DASHES, first.s.dash ?? 0, (v) => { for (const d of lines) if (d.s.dash !== undefined) d.s.dash = +v; redraw(); }, 'Line style')));
    } else body.push(...visRows(D.cleanVis(list[0].vis) || D.visFull(), (v) => { for (const d of list) d.vis = D.cleanVis(v); redraw(); }));
    const b = $('dm-b'); b.replaceChildren(...body); b.scrollTop = 0;
  }
  function visPreset(ids, kind) {
    const sp = TFS[st.tf], [unit, mult] = sp < 60 ? ['seconds', sp] : sp < 3600 ? ['minutes', sp / 60] : sp < 86400 ? ['hours', sp / 3600] : sp < 604800 ? ['days', sp / 86400] : sp < 2592000 ? ['weeks', sp / 604800] : ['months', 1];
    for (const id of ids) { const d = byId(id); if (d) d.vis = D.cleanVis(ObjTree.visPreset(kind, unit, mult, D.VIS_UNITS)); }
    apply();
  }
  function fibRows(d) {
    const s = d.s, out = [];
    out.push(lineRow(s, { on: 'on', c: 'color', w: 'width', d: 'dash' }, 'Trend line', s.tl));
    out.push(row('Levels line', sel_(WIDTHS, s.lw, (v) => { s.lw = +v; change(d); }, 'Levels line width')));
    out.push(el('div', 'dwt', 'Levels'));
    s.lv.forEach((l, i) => {
      const n = el('input'); n.type = 'number'; n.step = '0.001'; n.value = l.c; n.setAttribute('aria-label', `Level ${i + 1} value`);
      n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) { l.c = v; change(d); } else n.value = l.c; };
      const r = row('', sw(l.on, (v) => { l.on = v; change(d); }), n, colorBtn(`Level ${i + 1} colour`, () => l.col, (c) => { l.col = c; }));
      r.classList.add('sub'); r.firstChild.remove(); r.firstChild.style.marginLeft = '0'; out.push(r);
    });
    out.push(el('div', 'dwt', 'Options'));
    out.push(row('Extend lines right', sw(s.ext, (v) => { s.ext = v; change(d); })), row('Extend lines left', sw(s.extL, (v) => { s.extL = v; change(d); })), row('Reverse', sw(s.rev, (v) => { s.rev = v; change(d); })));
    const op = el('input'); op.type = 'range'; op.min = 0; op.max = 100; op.value = Math.round(s.op * 100); op.setAttribute('aria-label', 'Background opacity'); op.oninput = () => { s.op = op.value / 100; change(d); };
    out.push(row('Background', sw(s.fill, (v) => { s.fill = v; change(d); }), op));
    out.push(row('Show levels', sw(s.coeffs, (v) => { s.coeffs = v; change(d); })), row('Show prices', sw(s.prices, (v) => { s.prices = v; change(d); })),
      row('Levels as', sel_([['0', 'Values'], ['1', 'Percents']], s.pct ? '1' : '0', (v) => { s.pct = v === '1'; change(d); }, 'Levels as')),
      row('Labels', sel_([['left', 'Left'], ['center', 'Center'], ['right', 'Right']], s.ha, (v) => { s.ha = v; change(d); }, 'Label position'), sel_([['top', 'Above'], ['middle', 'On line'], ['bottom', 'Below']], s.va, (v) => { s.va = v; change(d); }, 'Label height')),
      row('Label size', sel_([10, 11, 12, 14, 16, 20].map((n) => [n, String(n)]), s.ts, (v) => { s.ts = +v; change(d); }, 'Label size')));
    return out;
  }

  /* ---------- loading per symbol ---------- */
  /* The cache paints at once; then the server's copy is fetched and, if it differs (another device drew), replaces it. */
  function fill(k) {
    const raw = read('dr:' + k, []);
    items = (Array.isArray(raw) ? raw : []).slice(0, 300).map((r) => D.sanitize(r, TFS)).filter(Boolean);
    known.clear(); items.forEach((d) => note(d, [])); // as loaded: nothing here is newly placed
    autoLock(items); // one left unlocked by a reload or a symbol change; not saved here, so a stale copy never overwrites a newer one
    if (items.length) ensureLayer();
    syncPainters(); syncBar(); window.Tree?.changed();
  }
  function sync(k) {
    Store.pull('dr:' + k).then((r) => {
      if (!r.changed || k !== loaded || draft || unsaved) return; // this one is stale or being edited: the next load catches up
      sel = null; fill(k); redraw();
    });
  }
  function load(k) {
    closeEditor(false); cancelDraft(); loaded = k; sel = null; multi = new Set();
    fill(k);
    sync(k);
  }
  function reset() { // called after every repaint of the bars
    const k = symKey();
    if (k !== loaded) load(k);
    redraw();
  }

  $('drawbtn').onclick = openDialog;
  favs_();
  /* refresh: another device saved this symbol and store.js already put its copy in the cache */
  return { reset, refresh: (k) => { if (k === loaded && !draft && !unsaved) { sel = null; multi = new Set(); fill(k); redraw(); } }, open: openDialog, lineAt, setTool, select, items: () => items, state: () => ({ tool, sel, draft: !!draft, opts }), place, pick, mkCtx,
    /* for the object tree */
    kept, records: () => kept().map(record), addImported, confirmSymbol, brokerNote, dialog: mkDialog, board: () => loaded, selected: picked, selectMany, apply, snapshot, restore, removeMany, cloneMany, order, visPreset, setStack, icons: ICON, importDrawings: openImport,
    settings: (ids) => { const d = ids.length === 1 && byId(ids[0]); if (d) openSettings(d); else openMulti(ids); } };
})();
