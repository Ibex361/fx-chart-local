'use strict';
/* Drawing tools UI: one chart layer that paints every drawing, the gestures that create and edit them, the tools
   dialog, the favourites bar, the selection bar and the settings sheet. What a tool is comes from drawings.js.
   Uses the page's globals (chart, cs, candles, st, TFS, prec, key, toast).

   Cost: nothing is built until it is used. The layer is attached to the series only once a drawing exists or a tool is
   chosen; the dialogs are built on first tap; saved drawings are read once per symbol (on the repaint after a symbol
   change). While no tool is chosen and no drawing is under the finger, every touch goes straight to the chart.

   Gestures (touch and mouse): choose a tool, then tap the points one after the other, or press, drag and release
   from the first to the second. A single-point tool is placed where you release. Tap a drawing to select it; drag a
   handle to reshape it, or its body to move it; tap empty chart to deselect. The listeners sit in the capture phase on
   the chart's parent, so a touch that belongs to a drawing never reaches the chart's own pan and zoom. */
window.Draw = (() => {
  const D = Drawings;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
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
    copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>', 18),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7"/>', 18),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 16),
    chev: svg('<path d="M6 9l6 6 6-6"/>', 14),
    magnet: svg('<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3z"/><path d="M6 7h4M14 7h4"/>', 18),
    eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.7"/>', 18),
    grip: svg('<circle cx="9" cy="7" r="1"/><circle cx="15" cy="7" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="17" r="1"/><circle cx="15" cy="17" r="1"/>', 18),
  };
  const MAG = ['Off', 'Weak', 'Strong'];

  /* ---------- state ---------- */
  let items = [], loaded = null, sel = null, tool = null, draft = null, layer = null, axisViews = [], saveT = 0;
  const opts = { stay: false, lock: false, hide: false, magnet: 0, fav: true, rmLocked: 'ask', ...read('dopt', {}) };
  if (!['ask', 'always', 'never'].includes(opts.rmLocked)) opts.rmLocked = 'ask';
  let favs = read('dfav', ['rect', 'hline', 'fib']).filter((k) => D.TOOLS[k]);
  /* Every setting tweaked on a drawing becomes the starting value for the next drawing of that tool, as on TradingView: no "save as
     default" step. Only what was changed is remembered (not the text, and not a drawing's own lock or intervals). */
  const defs = read('ddef', {});
  for (const k of Object.keys(defs)) if (defs[k] && typeof defs[k] === 'object') delete defs[k].text; else delete defs[k];
  const snap = (d) => { d._last = JSON.parse(JSON.stringify(d.s)); };
  const byId = (id) => items.find((d) => d.id === id);
  const symKey = () => key(st.sym);
  const shown = (d) => !opts.hide && (!d.vis || d.vis.includes(st.tf));
  const saveOpts = () => write('dopt', opts);
  const persist = () => write('dr:' + loaded, items.filter((d) => !d.draft && !d.temp).map(({ id, type, pts, s, vis, lock }) => ({ id, type, pts, s, vis, lock })));
  const save = (now) => { clearTimeout(saveT); if (loaded == null) return; if (now) persist(); else saveT = setTimeout(persist, 300); };
  addEventListener('pagehide', () => save(true));
  const redraw = () => layer?.req?.();

  /* ---------- context ---------- */
  function mkCtx() {
    const ts = chart.timeScale(), span = TFS[st.tf], ps = chart.paneSize();
    const idx = (t) => D.idxOf(candles, t, span), at = (i) => D.timeAt(candles, i, span);
    return { W: ps.width, H: ps.height, prec, tick: 1 / 10 ** dataPrec, idx, at, fmt: (p) => p.toFixed(prec), X: (t) => ts.logicalToCoordinate(idx(t)), Y: (p) => cs.priceToCoordinate(p) };
  }
  const shapeOf = (d, c) => { try { return candles.length ? D.TOOLS[d.type].shape(d, c) : null; } catch (e) { console.error('drawing', e); return null; } };

  /* ---------- the layer ---------- */
  function ensureLayer() {
    if (layer) return;
    const view = { zOrder: () => 'top', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace(({ context }) => paint(context)) }) };
    layer = {
      attached(p) { this.req = p.requestUpdate; }, detached() { this.req = null; },
      updateAllViews() { axisViews = tags(); },
      paneViews: () => [view], priceAxisViews: () => axisViews,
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
    return out;
  }
  function paint(g) {
    if (!items.length || !candles.length) return;
    const c = mkCtx();
    g.save();
    g.beginPath(); g.rect(0, 0, c.W, c.H); g.clip();
    for (const d of items) if (shown(d)) {
      const o = shapeOf(d, c);
      if (!o) continue;
      for (const p of o.polys) poly(g, p);
      for (const l of o.lines) line(g, l);
      for (const t of o.texts) text(g, t);
    }
    const d = sel && byId(sel);
    if (d && shown(d) && !d.lock && !d.temp) {
      const o = shapeOf(d, c);
      if (o) for (const h of o.handles) { g.beginPath(); g.arc(h.x, h.y, 6, 0, 7); g.fillStyle = S.bg; g.fill(); g.lineWidth = 2; g.strokeStyle = d.s.color || '#2962FF'; g.setLineDash([]); g.stroke(); }
    }
    g.restore();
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
    if (t.bg) { g.fillStyle = t.bg; g.beginPath(); g.roundRect(x0 - pad, y0 - pad + 1, w + pad * 2, h + pad * 2 - 2, 4); g.fill(); }
    g.fillStyle = t.color; g.textBaseline = 'top'; g.textAlign = 'left';
    t.text.forEach((s, i) => g.fillText(s, t.align === 'center' ? x0 + (w - ws[i]) / 2 : t.align === 'right' ? x0 + w - ws[i] : x0, y0 + i * lh + (lh - t.size) / 2));
  }

  /* ---------- picking and snapping ---------- */
  const logical = (x) => chart.timeScale().coordinateToLogical(x) ?? 0;
  function place(p) { // a point on the chart: whole bars along time, price from the finger (or the nearest open / high / low / close)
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
    for (let i = items.length - 1; i >= 0; i--) {
      const d = items[i];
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
    if (e.touches && e.touches.length > 1) { if (g) endGesture(true); return; } // a second finger is the chart's pinch
    if (e.target.closest?.('.dw-ui, #jl, #legend button, #l-pop, #tools')) return; // bars and the jump-to-latest button keep their own taps
    const p = pos(e);
    if (!inPane(p)) return;
    if (tool) { stop(e); down(p); return; }
    const h = pick(p.x, p.y, p.touch);
    dropTemp();
    if (!h) return;
    stop(e); select(h.d.id);
    if (h.d.lock) return;
    g = { mode: h.handle ? 'handle' : 'body', d: h.d, k: h.k, base: h.d.pts.map((q) => ({ ...q })), l0: logical(p.x), p0: cs.coordinateToPrice(p.y), x0: p.x, y0: p.y, moved: false };
    track();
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
    if (!g.moved && Math.hypot(p.x - g.x0, p.y - g.y0) > 6) g.moved = true;
    if (!g.moved) return;
    if (g.mode === 'create') return float(place(p));
    const c = mkCtx(), d = g.d;
    if (g.mode === 'handle') D.drag(d, g.k, place(p), c);
    else d.pts = D.moved(d, g.base, Math.round(logical(p.x) - g.l0), (cs.coordinateToPrice(p.y) ?? g.p0) - g.p0, c);
    redraw();
  }
  function onUp(e) { if (g) endGesture(false, e); }
  function onCancel() { if (g) endGesture(true); }
  function endGesture(cancel, e) {
    const k = g; g = null; untrack();
    if (k.mode === 'create') { if (!cancel) up(k, e ? place(pos(e)) : null); return; }
    if (k.moved) { save(); syncBar(); }
  }
  /* creation: points 1..n-1 are fixed as they are placed; the rest follow the finger until placed */
  function down(p) {
    const pt = place(p), tl = D.TOOLS[tool];
    const first = !draft;
    if (first) {
      ensureLayer(); dropTemp();
      const d = D.make(tool, Array.from({ length: tl.n }, () => pt), defs[tool]);
      d.draft = true; draft = { d, k: 0 }; items.push(d); select(null, true);
      if (tl.n > 1) draft.k = 1;
    } else float(pt);
    g = { mode: 'create', first, x0: p.x, y0: p.y, moved: false };
    hint(); redraw(); track();
  }
  function float(pt) { if (!draft) return; const { d, k } = draft; for (let i = k; i < d.pts.length; i++) d.pts[i] = { ...pt }; redraw(); }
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
    save(); redraw();
    if (!opts.stay) setTool(null); else hint();
    select(d.id);
  }
  function cancelDraft() { if (!draft) return; items = items.filter((d) => d !== draft.d); draft = null; redraw(); }
  function dropTemp() { const n = items.length; items = items.filter((d) => !d.temp); if (items.length !== n) { if (sel && !byId(sel)) { sel = null; syncBar(); } redraw(); } }
  addEventListener('mousemove', (e) => { if (draft && !g && !e.buttons) { const p = pos(e); if (inPane(p)) float(place(p)); } });
  wrap.addEventListener('touchstart', onDown, { capture: true, passive: false });
  wrap.addEventListener('mousedown', onDown, { capture: true });
  chart.subscribeClick((p) => { // a tap the chart itself handled: it was not on a drawing
    if (tool || !p.point) return;
    dropTemp();
    if (sel && !pick(p.point.x, p.point.y, true)) select(null);
  });
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input,textarea,select') || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { if (tool || draft) setTool(null); else select(null); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); ask(byId(sel)); }
  });

  /* ---------- tools and selection ---------- */
  function setTool(id) {
    if (id === tool) id = null;
    cancelDraft(); if (id) dropTemp(); tool = id;
    if (id) { ensureLayer(); select(null); }
    $('drawbtn').classList.toggle('on', !!id);
    hint(); favs_(); redraw();
  }
  function select(id, quiet) {
    if (sel === id) return;
    const old = sel && byId(sel);
    sel = id;
    const nd = id && byId(id); if (nd) snap(nd);
    if (old?.temp && !quiet) dropTemp();
    syncBar(); redraw();
  }
  /* Removing a locked drawing asks first, as on TradingView; "Don't show again" keeps the choice (Remove: always, Cancel: never),
     and the tools dialog can switch it back to asking. */
  function ask(d, done) {
    if (!d) return;
    if (!d.lock || opts.rmLocked === 'always') { remove(d.id); done?.(); return; }
    if (opts.rmLocked === 'never') { toast('Locked drawing kept: unlock it to remove it'); return; }
    if (!cfm) {
      cfm = mkDialog('draw-cfm', 'dwx', `<div class="sh-h"><b>Remove locked drawing?</b><button class="x" data-x aria-label="Cancel">${ICON.x}</button></div><div class="dwp"><div class="lb">This drawing is locked. Removing it can't be undone.</div></div><label class="dwp"><span class="lb">Don't show again</span><input type="checkbox" id="cf-n" aria-label="Don't show again"></label><div class="dwf"><span class="grow"></span><button id="cf-no">Cancel</button><button id="cf-yes" class="dg">Remove</button></div>`);
      $('cf-no').onclick = () => { if ($('cf-n').checked) { opts.rmLocked = 'never'; saveOpts(); } cfm.close(); };
      $('cf-yes').onclick = () => { if ($('cf-n').checked) { opts.rmLocked = 'always'; saveOpts(); } const t = cfm._d; cfm.close(); if (t && byId(t.id)) { remove(t.id); cfm._done?.(); } };
    }
    cfm._d = d; cfm._done = done; $('cf-n').checked = false;
    cfm.showModal(); $('cf-no').focus();
  }
  function remove(id) { items = items.filter((d) => d.id !== id); if (sel === id) sel = null; save(); syncBar(); redraw(); }
  function clone(d) {
    const c = mkCtx(), n = D.make(d.type, D.moved(d, d.pts, 3, 0, c), null);
    n.s = JSON.parse(JSON.stringify(d.s)); n.vis = d.vis && d.vis.slice(); items.push(n); save(); select(n.id);
  }

  /* ---------- floating bars (favourites, selection) and the hint ---------- */
  const CSS = `
.dw-ui{position:absolute;z-index:6;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--ln);border-radius:10px;background:#161a22f2;color:var(--fg);touch-action:none;user-select:none;-webkit-user-select:none}
.dw-ui button{display:grid;place-items:center;width:38px;height:38px;padding:0;border:0;border-radius:8px;background:none;color:var(--fg);-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.dw-ui button:hover{background:#232834}.dw-ui button.on{background:#2962ff;color:#fff}.dw-ui button.dg{color:#ef5350}
.dw-ui .gr{width:22px;color:var(--mut);cursor:grab;touch-action:none}.dw-ui .tx{width:auto;min-width:38px;padding:0 8px;font-size:12px;font-weight:650}
.dw-ui .sp{width:1px;height:22px;margin:0 3px;background:var(--ln)}
.dw-ui .sw2{width:22px;height:22px;border-radius:6px;border:1px solid #ffffff3a;background:var(--c)}
#dfav .chv svg{transition:transform .12s}#dfav.c .chv svg{transform:rotate(-90deg)}
#dsel{flex-wrap:wrap}#dsel button{width:36px}@media (max-width:420px){#dsel button{width:34px}#dsel .tx{min-width:30px;padding:0 4px}}#dsel .tx{width:auto;min-width:34px;padding:0 6px}#dsel .gr{width:20px}
#dhint{left:50%;bottom:42px;transform:translateX(-50%);padding:5px 6px 5px 12px;gap:6px;font-size:13px;white-space:nowrap}
#dhint button{width:auto;height:32px;padding:0 10px;font-size:13px}
dialog.dwd{width:min(460px,calc(100vw - 24px));height:min(640px,86dvh)}
dialog.dws{width:min(480px,calc(100vw - 24px));max-height:min(82dvh,740px)}
dialog.dwx{width:min(380px,calc(100vw - 24px))}
.dwp input[type=checkbox]{width:22px;height:22px;accent-color:#2962ff}
.dwq{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:4px 14px 8px}
.dwq button{display:flex;align-items:center;gap:8px;height:40px;padding:0 10px;font-size:13px;line-height:1.15;border:1px solid var(--ln);border-radius:10px;background:#1b1f27;color:var(--fg);text-align:left;font-size:13px}
.dwq button.on{background:#1a2540;border-color:#2962ff;color:#8ab4ff}.dwq button small{margin-left:auto;color:var(--mut)}.dwq .dg{color:#ef5350}
.dwl{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.dwh{padding:12px 16px 6px;font-size:11px;font-weight:650;letter-spacing:.07em;text-transform:uppercase;color:var(--mut)}
.dwr{display:flex;align-items:center;border-bottom:1px solid #1a1e26}
.dwr .dwi{flex:1;min-width:0;display:flex;align-items:center;gap:14px;height:54px;padding:0 6px 0 16px;border:0;border-radius:0;background:none;color:var(--fg);text-align:left;font-size:15px}
.dwr .dwi:hover,.dwr .dwi:focus-visible{background:#171c26}.dwr .dwi.on{color:#8ab4ff}
.dwr .dwi svg{flex:none;color:#b2b5be}
.dwr .st{width:48px;height:54px}
#dfav .fv.mv{transition:transform .12s}#dfav .fv.lift{position:relative;z-index:2;background:#232834;box-shadow:0 4px 14px #000a;cursor:grabbing}
.dwb{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.dwf{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid var(--ln)}.dwf .grow{flex:1}.dwf .dg{color:#ef5350}.dwf button{height:38px;padding:0 14px}
.dwp{display:flex;align-items:center;gap:12px;min-height:54px;padding:6px 16px;border-bottom:1px solid #1a1e26}
.dwp .lb{flex:1;min-width:0;font-size:14px}.dwp .ct{display:flex;align-items:center;gap:8px;flex:none}
.dwp select,.dwp input[type=text],.dwp input[type=number]{height:38px;padding:0 10px;border:1px solid var(--ln);border-radius:9px;background:#1b1f27;color:var(--fg);font:inherit;font-size:14px}
.dwp input[type=number]{width:104px}.dwp input[type=text]{width:190px}.dwp input[type=range]{width:150px}
.dwp.sub{padding-left:32px;min-height:46px}.dwt{padding:12px 16px 4px;font-size:12px;font-weight:650;color:var(--mut)}
.dwk{flex:none;width:42px;height:26px;padding:0;border:0;border-radius:13px;background:#363a45;position:relative}
.dwk::after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:transform .12s}
.dwk[aria-checked=true]{background:#2962ff}.dwk[aria-checked=true]::after{transform:translateX(16px)}
.dwc{position:relative;flex:none;width:36px;height:36px;padding:0;border:1px solid #ffffff2e;border-radius:9px;overflow:hidden;background:repeating-conic-gradient(#8a8d97 0 25%,#c9ccd3 0 50%) 0 0/10px 10px}
.dwc span{position:absolute;inset:0}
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
    let h = $('dhint');
    if (!tool) { if (h) h.hidden = true; return; }
    css();
    if (!h) { h = el('div', 'dw-ui'); h.id = 'dhint'; wrap.append(h); }
    const tl = D.TOOLS[tool], k = draft ? draft.k : 0;
    const what = tl.n === 1 ? 'tap to place' : k === 0 ? 'tap the first point, or drag' : k === 1 ? 'tap the second point' : 'tap the third point';
    h.hidden = false; h.replaceChildren(el('span', '', `${tl.name}: ${what}`), ibtn('tx', 'Cancel', 'Cancel drawing', () => setTool(null)));
  }
  /* Where the selection bar sits, as TradingView's floating panel: in the top band of the chart, centred, below the legend (and
     the favourites bar when they would meet) until it is dragged; after that where it was left, kept inside the pane. */
  const selPos = read('dsb', { x: null, y: null });
  function placeSel(b) {
    if (b.hidden) return;
    const r = wrap.getBoundingClientRect(), pw = Math.min(r.width, chart.paneSize().width || r.width);
    b.style.maxWidth = Math.max(120, pw - 8) + 'px'; // on a narrow screen the buttons wrap onto a second row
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
  function syncBar() { // the bar for the selected drawing
    let b = $('dsel');
    const d = sel && byId(sel);
    if (!d || d.temp || d.draft) { if (b) b.hidden = true; return; }
    css();
    if (!b) { b = el('div', 'dw-ui'); b.id = 'dsel'; wrap.append(b); draggable(b, selPos, 'dsb'); }
    const tl = D.TOOLS[d.type], kids = [ibtn('gr', ICON.grip, 'Move this toolbar', () => {})];
    if (tl.main && !d.lock) {
      kids.push(swatchBtn(d.s[tl.main], `${tl.name} colour`, (c) => { d.s[tl.main] = c; if (d.s.tc && tl.text && d.s.tc === prev) d.s.tc = c; change(d); }));
      if (tl.fillKey) kids.push(swatchBtn(D.rgba(d.s[tl.fillKey], d.s.op), 'Background colour', (c, o) => { d.s[tl.fillKey] = c; if (o != null) d.s.op = o; change(d); }, () => d.s.op, d.s[tl.fillKey]));
      const w = ibtn('tx', `${d.s.width}px`, 'Line width', () => { d.s.width = d.s.width % 4 + 1; change(d); w.textContent = `${d.s.width}px`; });
      const ds = ibtn('tx', ['\u2014', '\u00b7\u00b7\u00b7', '- -'][d.s.dash], 'Line style', () => { d.s.dash = [2, 0, 1][d.s.dash] ?? 0; change(d); ds.textContent = ['\u2014', '\u00b7\u00b7\u00b7', '- -'][d.s.dash]; });
      kids.push(w, ds, el('i', 'sp'));
    }
    kids.push(ibtn('', ICON.gear, 'Settings', () => openSettings(d)), ibtn(d.lock ? 'on' : '', d.lock ? ICON.lock : ICON.unlock, d.lock ? 'Unlock' : 'Lock', () => { d.lock = !d.lock; save(); syncBar(); redraw(); }), ibtn('', ICON.copy, 'Clone', () => clone(d)), ibtn('dg', ICON.trash, 'Delete', () => ask(d)));
    b.hidden = false; b.replaceChildren(...kids); placeSel(b);
  }
  let prev = '';
  function swatchBtn(color, label, set, opacity, base) {
    const b = el('button'); b.type = 'button'; b.title = b.ariaLabel = label;
    const chip = el('span', 'sw2'); chip.style.setProperty('--c', color); b.append(chip);
    b.onclick = () => { prev = color; ColorPicker.open({ title: label, color: opacity ? base : color, opacity: opacity ? opacity() : undefined, onChange: (c, o) => { color = opacity ? D.rgba(c, o ?? opacity()) : c; chip.style.setProperty('--c', color); set(c, o); } }); };
    return b;
  }
  function change(d) {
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
      dlg = mkDialog('draw-dlg', 'dwd', `<div class="sh-h"><b>Drawing tools</b><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="dwq" id="dw-q"></div><div class="dwl" id="dw-l"></div>`);
    }
    drawDialog(); if (!dlg.open) dlg.showModal();
  }
  function drawDialog() {
    const q = $('dw-q'), l = $('dw-l');
    const quick = (cls, html, on) => { const b = el('button', cls); b.type = 'button'; b.innerHTML = html; b.onclick = on; return b; };
    const sw = (key, label, icon) => quick(opts[key] ? 'on' : '', `${icon}<span>${label}</span>`, () => { opts[key] = !opts[key]; saveOpts(); if (key === 'hide') { select(null); redraw(); } if (key === 'lock') select(null); drawDialog(); });
    let confirm = q._c;
    const gone = (d) => !d.draft && (!d.lock || opts.rmLocked === 'always');
    const rm = quick('dg', `${ICON.trash}<span>${confirm ? 'Tap again to remove' : 'Remove all'}</span><small>${items.filter(gone).length}</small>`, () => {
      if (!confirm) { q._c = true; drawDialog(); clearTimeout(q._t); q._t = setTimeout(() => { q._c = false; if (dlg.open) drawDialog(); }, 3000); return; }
      q._c = false;
      const kept = items.filter((d) => !d.draft && !gone(d)).length;
      items = items.filter((d) => !gone(d)); if (sel && !byId(sel)) sel = null;
      save(); syncBar(); redraw(); drawDialog();
      if (kept) toast(`${kept} locked drawing${kept > 1 ? 's' : ''} kept`);
    });
    const RL = { ask: 'Ask', always: 'Always', never: 'Never' };
    const lk = quick(opts.rmLocked === 'always' ? 'on' : '', `${ICON.lock}<span>Remove locked</span><small>${RL[opts.rmLocked]}</small>`, () => { opts.rmLocked = { ask: 'always', always: 'never', never: 'ask' }[opts.rmLocked]; saveOpts(); drawDialog(); });
    q.replaceChildren(
      quick(opts.magnet ? 'on' : '', `${ICON.magnet}<span>Magnet</span><small>${MAG[opts.magnet]}</small>`, () => { opts.magnet = (opts.magnet + 1) % 3; saveOpts(); drawDialog(); }),
      sw('stay', 'Stay in drawing mode', ICON.draw), sw('lock', 'Lock all', ICON.lock), sw('hide', 'Hide all', ICON.eye), sw('fav', 'Favourites bar', ICON.star), lk, rm);
    q.children[4].onclick = () => { opts.fav = !opts.fav; saveOpts(); favs_(); drawDialog(); };
    const frag = document.createDocumentFragment();
    D.CATS.forEach((name, ci) => {
      frag.append(el('div', 'dwh', name));
      for (const id of D.NAMES.filter((k) => D.TOOLS[k].cat === ci)) {
        const row = el('div', 'dwr'), b = el('button', 'dwi' + (tool === id ? ' on' : ''));
        b.type = 'button'; b.innerHTML = `${ICON[id]}<span>${D.TOOLS[id].name}</span>`;
        b.onclick = () => { dlg.close(); setTool(id); };
        const s = el('button', 'st' + (favs.includes(id) ? ' on' : '')); s.type = 'button'; s.innerHTML = ICON.star;
        s.setAttribute('aria-label', (favs.includes(id) ? 'Remove from favourites: ' : 'Add to favourites: ') + D.TOOLS[id].name); s.setAttribute('aria-pressed', favs.includes(id));
        s.onclick = () => { favs = favs.includes(id) ? favs.filter((k) => k !== id) : [...favs, id]; write('dfav', favs); if (favs.length === 1 && !opts.fav) { opts.fav = true; saveOpts(); } favs_(); drawDialog(); };
        row.append(b, s); frag.append(row);
      }
    });
    const top = l.scrollTop; l.replaceChildren(frag); l.scrollTop = top;
  }

  /* ---------- the settings sheet ---------- */
  let setDlg = null, cur = null, tab = 'style';
  function openSettings(d) {
    cur = d; tab = 'style';
    if (!setDlg) {
      setDlg = mkDialog('draw-set', 'dws', `<div class="sh-h"><b id="ds-t"></b><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="tabs" id="ds-tabs" role="tablist"></div><div class="dwb" id="ds-b"></div><div class="dwf"><button id="ds-del" class="dg">Delete</button><button id="ds-def" title="Back to the original settings for this tool, here and for new drawings">Reset</button><span class="grow"></span><button id="ds-ok" class="on">OK</button></div>`);
      $('ds-ok').onclick = () => setDlg.close();
      $('ds-del').onclick = () => { const d = cur; if (!d) return; if (!d.lock || opts.rmLocked === 'always') { remove(d.id); setDlg.close(); } else ask(d, () => setDlg.close()); };
      $('ds-def').onclick = () => { // original settings, for this drawing and for the next ones (its text is kept)
        const d = cur; if (!d) return;
        const text = d.s.text; d.s = D.defaults(d.type); if (text !== undefined) d.s.text = text;
        delete defs[d.type]; write('ddef', defs); snap(d); save(); redraw(); syncBar(); drawSettings(); toast('Settings reset for ' + D.TOOLS[d.type].name.toLowerCase());
      };
      $('ds-tabs').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { tab = b.dataset.tab; drawSettings(); } };
      setDlg.addEventListener('close', () => { cur = null; save(true); });
    }
    $('ds-t').textContent = D.TOOLS[d.type].name;
    drawSettings(); if (!setDlg.open) setDlg.showModal();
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
  function lineRow(s, u, label, st_) {
    const ct = [];
    if (u.on) ct.push(sw(st_[u.on], (v) => { st_[u.on] = v; change(cur); }));
    ct.push(colorBtn(label, () => st_[u.c], (c) => { st_[u.c] = c; }), sel_(WIDTHS, st_[u.w], (v) => { st_[u.w] = +v; change(cur); }, `${label} width`), sel_(DASHES, st_[u.d], (v) => { st_[u.d] = +v; change(cur); }, `${label} style`));
    return row(label, ...ct);
  }
  function drawSettings() {
    const d = cur, tl = D.TOOLS[d.type], s = d.s, tabs = [['style', 'Style']];
    if (tl.text) tabs.push(['text', 'Text']);
    tabs.push(['coords', 'Coordinates'], ['vis', 'Visibility']);
    $('ds-tabs').replaceChildren(...tabs.map(([k, t]) => { const b = el('button', 'tab' + (k === tab ? ' on' : ''), t); b.dataset.tab = k; b.setAttribute('role', 'tab'); return b; }));
    const body = [];
    if (tab === 'style') for (const u of tl.ui) {
      if (u.t === 'line') body.push(lineRow(s, u, u.l, s));
      else if (u.t === 'fill') body.push(row(u.l, sw(s[u.on], (v) => { s[u.on] = v; change(d); }), colorBtn(u.l, () => s[u.c], (c) => { s[u.c] = c; }, u.o, s)));
      else if (u.t === 'bool') body.push(row(u.l, sw(s[u.k], (v) => { s[u.k] = v; change(d); })));
      else if (u.t === 'color') body.push(row(u.l, colorBtn(u.l, () => s[u.k], (c) => { s[u.k] = c; })));
      else if (u.t === 'fib') body.push(...fibRows(d));
    }
    else if (tab === 'text') {
      const t = el('input'); t.type = 'text'; t.value = s.text; t.maxLength = 120; t.placeholder = 'Text'; t.setAttribute('aria-label', 'Text'); t.oninput = () => { s.text = t.value; change(d); };
      body.push(row('Text', t), row('Text colour', colorBtn('Text colour', () => s.tc, (c) => { s.tc = c; })),
        row('Size', sel_([10, 11, 12, 14, 16, 20, 24, 32].map((n) => [n, String(n)]), s.ts, (v) => { s.ts = +v; change(d); }, 'Text size')),
        row('Bold', sw(s.tb, (v) => { s.tb = v; change(d); })), row('Italic', sw(s.ti, (v) => { s.ti = v; change(d); })),
        row('Horizontal alignment', sel_([['left', 'Left'], ['center', 'Center'], ['right', 'Right']], s.ha, (v) => { s.ha = v; change(d); }, 'Horizontal alignment')),
        row('Vertical alignment', sel_([['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], s.va, (v) => { s.va = v; change(d); }, 'Vertical alignment')));
    } else if (tab === 'coords') {
      const c = mkCtx(), ax = tl.move || 'xy';
      d.pts.forEach((p, i) => {
        const ct = [];
        if (ax.includes('y')) { const n = el('input'); n.type = 'number'; n.step = String(1 / 10 ** dataPrec); n.value = +p.p.toFixed(dataPrec + 2); n.setAttribute('aria-label', `Point ${i + 1} price`); n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) { p.p = v; change(d); } }; ct.push(n); }
        if (ax.includes('x')) { const n = el('input'); n.type = 'number'; n.step = '1'; n.value = Math.round(c.idx(p.t)); n.setAttribute('aria-label', `Point ${i + 1} bar`); n.onchange = () => { const v = n.valueAsNumber; if (Number.isFinite(v)) { p.t = c.at(Math.round(v)); change(d); } }; ct.push(n); }
        body.push(row(d.pts.length > 1 ? `Point ${i + 1}${ax.includes('y') ? ' (price, bar)' : ' (bar)'}` : ax.includes('y') ? 'Price' : 'Bar', ...ct));
      });
      body.push(el('div', 'dwt', 'Bar 0 is the oldest bar loaded; later numbers continue past the newest bar.'));
    } else {
      const all = Object.keys(TFS), on = new Set(d.vis || all);
      const set = (k, v) => { v ? on.add(k) : on.delete(k); if (!on.size) on.add(k); d.vis = on.size === all.length ? null : all.filter((x) => on.has(x)); change(d); drawSettings(); };
      body.push(el('div', 'dwt', 'Show on these intervals'));
      for (const k of all) body.push(row(k, sw(on.has(k), (v) => set(k, v))));
    }
    const b = $('ds-b'); b.replaceChildren(...body); b.scrollTop = 0;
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
  function load(k) {
    cancelDraft(); loaded = k; sel = null;
    const raw = read('dr:' + k, []), tfs = Object.keys(TFS);
    items = (Array.isArray(raw) ? raw : []).slice(0, 300).map((r) => D.sanitize(r, tfs)).filter(Boolean);
    if (items.length) ensureLayer();
    syncBar();
  }
  function reset() { // called after every repaint of the bars
    const k = symKey();
    if (k !== loaded) load(k);
    redraw();
  }

  $('drawbtn').onclick = openDialog;
  favs_();
  return { reset, open: openDialog, setTool, select, items: () => items, state: () => ({ tool, sel, draft: !!draft, opts }), place, pick, mkCtx };
})();
