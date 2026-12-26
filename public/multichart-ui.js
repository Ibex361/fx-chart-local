'use strict';
/* The page part of multi-chart (engine: multichart.js). The top page is chart 1 and the host; charts 2-8 are frames of the
   same page, so each has the full feature set and its own feed socket. Both kinds run this file: every page exposes a
   "cell" (what the host may do with it); the top page also runs the host. */
(() => {
  const M = Multi, N = window.__CELL, D = document, root = D.documentElement;
  const el = (tag, cls, html) => { const e = D.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const host = N ? window.parent.MultiHost : null;
  if (N && !host) return;
  const choose = App.choose;

  D.head.append(el('style', '', `
#ml{position:relative;flex:1;min-width:0;min-height:0;z-index:0;isolation:isolate}#ml>#ml-main{position:absolute;inset:0;display:flex;flex-direction:column}
.ml-multi #ml{background:#2e2e2e}
#ml iframe{position:absolute;border:0;background:#0f0f0f;visibility:visible}
.ml-drag #ml iframe{pointer-events:none}
.ml-mark{position:absolute;z-index:10;pointer-events:none;border:2px solid transparent}.ml-mark.on{border-color:#2962ff}
.ml-mark i{position:absolute;left:4px;bottom:4px;width:10px;height:10px;border-radius:50%}
.ml-split{position:absolute;z-index:11;touch-action:none}
.ml-split.x{width:16px;margin-left:-8px;cursor:col-resize}.ml-split.y{height:16px;margin-top:-8px;cursor:row-resize}
.ml-split::after{content:'';position:absolute;inset:0;margin:auto}.ml-split.x::after{width:2px}.ml-split.y::after{height:2px}
.ml-split:hover::after,.ml-split.on::after{background:#2962ff}
#mlmax{display:none}.ml-multi #mlmax{display:grid}
.ml-multi:not(.ml-active) #tools,.ml-multi:not(.ml-active) #dfav{display:none}
.ml-multi:not(.ml-active) #legend #l-main{max-width:calc(100% - var(--psw,60px))}
.ml-narrow #legend #l-main{max-width:calc(100% - 44px)}.ml-narrow.ml-multi:not(.ml-active) #legend #l-main{max-width:100%}
.ml-narrow #srcbtn,.ml-narrow #srcbtn~.lg-sep,.ml-narrow #tfbtn+.lg-sep,.ml-narrow #l-pill,.ml-narrow .lg-logo{display:none}.ml-narrow .lg-title{margin-left:0}
.ml-cell #ap,.ml-cell #wl{display:none!important}
.ml-cell.ml-expanded,.ml-cell.ml-expanded body{background:transparent}
.ml-expanded #ml>#ml-main{position:fixed;inset:auto;left:var(--ml-x);top:var(--ml-y);width:var(--ml-w);height:var(--ml-h)}
.ml-narrow #tools{flex-direction:column}.ml-narrow #more{display:grid}.ml-narrow #tools-l{display:none;flex-direction:column}.ml-narrow #tools.open #tools-l{display:flex}
#ml-dlg .sh-b{overflow-y:auto;min-height:0}
.ml-row{display:flex;gap:6px;align-items:center;margin-bottom:6px}.ml-row>b{width:14px;color:var(--mut)}.ml-row>div{display:flex;flex-wrap:wrap;gap:4px}
.ml-lay{width:38px;height:32px;padding:3px;background:none;border:1px solid transparent;color:var(--mut)}button.ml-lay.on{background:none;color:#f2f2f2;border-color:#f2f2f2}
.ml-sw{display:flex;justify-content:space-between;align-items:center;margin:0;min-height:40px}.ml-sw input{width:18px;height:18px}
.ml-g{width:24px;height:24px;border-radius:50%;padding:0}.ml-g.on{outline:2px solid #fff;outline-offset:1px}
.ml-act{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}`));

  const area = el('div'); area.id = 'ml';
  /* This page's own chart is placed as a slot, not as #wrap itself: what docks under the chart (the Bar Replay bar, added
     with wrap.after) must take its height from the chart and move with it. */
  const slot = el('div'); slot.id = 'ml-main';
  $('wrap').before(area); area.append(slot); slot.append($('wrap'));

  /* ---------- this page as a cell ---------- */
  let mine = false; // the crosshair is being moved by this page's own pointer
  const times = () => M.timesOf(candles);
  const cell = {
    win: window,
    get: () => ({ src: st.src, sym: st.sym, tf: st.tf }),
    ready: () => sources.length > 0 && candles.length > 0,
    /* Before the source list has arrived a choice is just noted: the start-up code then loads it. */
    choose: (src, sym) => { if (sources.length) return choose(src, sym); st.src = src; st.sym = sym; save(); },
    setTf: (tf) => { if (sources.length) return App.setTf(tf); st.tf = tf; save(); },
    data: () => ({ times: times(), span: TFS[st.tf] }),
    range: () => chart.timeScale().getVisibleLogicalRange(),
    setRange: (r) => r && chart.timeScale().setVisibleLogicalRange(r),
    cross(t, price, same) {
      const d = cell.data(), i = t == null || !candles.length ? null : M.crosshairBar(d.times, d.span, t);
      const line = same && price != null;
      chart.applyOptions({ crosshair: { horzLine: { visible: i === null || line, labelVisible: i === null || line } } });
      if (i === null) chart.clearCrosshairPosition(); else chart.setCrosshairPosition(line ? price : candles[i].close, candles[i].time, cs);
      Legend.hover(i === null ? null : candles[i].time); legend();
    },
    drawings: (board) => window.Draw?.refresh?.(board),
    flags(multi, active, narrow) { root.classList.toggle('ml-multi', multi); root.classList.toggle('ml-active', active); root.classList.toggle('ml-narrow', multi && narrow); },
  };

  const hub = () => (N ? host : window.MultiHost);
  window.__onStore = (k) => {
    if (k === 'fx') hub().changed(N);
    else if (k.startsWith('dr:')) hub().drawings(N, k.slice(3));
  };
  chart.subscribeCrosshairMove((p) => {
    if (p.sourceEvent && p.time != null && p.point) {
      if (!mine) { mine = true; chart.applyOptions({ crosshair: { horzLine: { visible: true, labelVisible: true } } }); }
      hub().cross(N, p.time, p.paneIndex ? null : cs.coordinateToPrice(p.point.y));
    } else if (mine && !p.point) { mine = false; hub().cross(N, null); }
  });
  chart.timeScale().subscribeVisibleLogicalRangeChange((r) => r && hub().range(N, r));
  chart.subscribeClick((p) => { if (p.time != null && p.point && !window.Draw?.state().tool) hub().time(N, p.time, p.point.x / chart.timeScale().width()); });

  D.addEventListener('pointerdown', (e) => {
    if (N || e.target.closest?.('#ml-main')) hub().activate(N); // the layout menu and side panels belong to no chart
    if (e.altKey && e.target.closest?.('#chart')) { e.stopPropagation(); hub().max(N); }
  }, true);
  D.addEventListener('keydown', (e) => {
    if (!root.classList.contains('ml-multi') || D.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select')) return;
    if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); hub().cycle(N, e.shiftKey); }
    else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); e.stopPropagation(); hub().max(N); }
  }, true);

  const button = (id, title, path, fn) => {
    const b = el('button', 'tb', `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">${path}</svg>`);
    b.id = id; b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn;
    $('tools-l').append(b);
  };
  button('mlbtn', 'Select layout', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M12 12h9"/>', () => hub().open());
  button('mlmax', 'Maximize chart (Alt+Enter)', '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', () => hub().max(N));

  if (N) {
    root.classList.add('ml-cell');
    /* One alerts panel and one watchlist for the layout: the top page's. */
    D.addEventListener('click', (e) => {
      const b = e.target.closest?.('#al, #wlbtn');
      if (b) { e.stopImmediatePropagation(); e.preventDefault(); window.parent.document.getElementById(b.id)?.click(); }
    }, true);
    /* A dialog would be squeezed into the frame: the frame covers the window while one is open, the chart stays where it is. */
    const show = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () { host.expand(N, true); return show.call(this); };
    D.addEventListener('close', () => setTimeout(() => D.querySelector('dialog[open]') || host.expand(N, false)), true);
    cell.expanded = (rect) => {
      root.classList.toggle('ml-expanded', !!rect);
      if (rect) for (const [k, v] of [['x', rect.left], ['y', rect.top], ['w', rect.width], ['h', rect.height]]) root.style.setProperty('--ml-' + k, v + 'px');
    };
    host.attach(N, cell);
    return;
  }

  /* ---------- host ---------- */
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const state = M.sanitizeState(read('ml', null));
  const keep = () => { const { layout, sizes, sync, groups } = state; Store.save('ml', JSON.stringify({ layout, sizes, sync, groups })); };
  const cells = [cell], last = [], frames = [], marks = [], applying = M.guard();
  let active = 0, maxed = null, expanded = 0;
  const n = () => M.count(state.layout);
  const GROUPS = ['', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣'];
  const DOT = { '🔴': '#f23645', '🟠': '#ff9800', '🟡': '#fdd835', '🟢': '#089981', '🔵': '#2962ff', '🟣': '#9c27b0' };
  const narrow = (i) => (i ? frames[i] : slot).offsetWidth <= 320;
  const live = () => cells.slice(0, n()).map((c, i) => [c, i]).filter(([c]) => c);

  /* A new chart starts as a copy of chart 1's symbol and indicators (not its appearance), as on TradingView. */
  function seed(i) {
    const at = (k) => `${k}@${i}`;
    if (!localStorage.getItem(at('fx'))) Store.save(at('fx'), JSON.stringify(cell.get()));
    const ind = localStorage.getItem('ind');
    if (!localStorage.getItem(at('ind')) && ind) Store.save(at('ind'), ind);
    if (!cells[active]) return;
    const a = cells[active].get(), own = read(at('fx'), a), follows = (kind) => M.targets(state.sync, state.groups, active, kind, n()).includes(i);
    Store.save(at('fx'), JSON.stringify({ ...own, ...(follows('symbol') ? { src: a.src, sym: a.sym } : {}), ...(follows('interval') ? { tf: a.tf } : {}) }));
  }

  function layout() {
    const count = n(), multi = count > 1;
    if (active >= count) active = 0;
    if (maxed !== null && (maxed >= count || !multi)) maxed = null;
    root.classList.toggle('ml-multi', multi);
    for (let i = 1; i < 8; i++) {
      if (i < count && !frames[i]) {
        seed(i);
        const f = frames[i] = el('iframe'); f.title = `Chart ${i + 1}`; f.src = `/?cell=${i}`; area.append(f);
      } else if (i >= count && frames[i]) { frames[i].remove(); frames[i] = cells[i] = last[i] = null; }
    }
    const W = area.clientWidth, H = area.clientHeight, rects = M.view(state.layout, state.sizes, maxed);
    for (let i = 0; i < 8; i++) {
      const node = i ? frames[i] : slot, r = rects[i];
      if (!node) { marks[i]?.remove(); marks[i] = null; continue; }
      const b = r ? M.box(r, W, H, multi && maxed === null ? 4 : 0) : null;
      if (expanded !== i || !i) {
        Object.assign(node.style, { position: 'absolute', inset: 'auto', zIndex: '', visibility: b ? '' : 'hidden' });
        if (b) Object.assign(node.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
      }
      const m = marks[i] ||= area.appendChild(el('div', 'ml-mark', '<i></i>'));
      m.hidden = !multi || !b; m.classList.toggle('on', i === active);
      if (b) Object.assign(m.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
      m.firstChild.style.background = DOT[state.groups[i]] || 'transparent';
    }
    for (const [c, i] of live()) c.flags(multi, i === active, narrow(i));
    splitters(multi && maxed === null, W, H);
  }

  const bars = new Map(); // splitter id -> element (kept while dragging, so the pointer capture survives)
  function splitters(on, W, H) {
    const want = on ? M.splitters(state.layout, state.sizes) : [];
    for (const [id, e] of bars) if (!want.some((s) => s.id === id)) { e.remove(); bars.delete(id); }
    for (const s of want) {
      let e = bars.get(s.id);
      if (!e) {
        e = el('div', `ml-split ${s.dir}`); bars.set(s.id, e); area.append(e);
        e.ondblclick = () => { state.sizes = M.reset(); keep(); layout(); };
        e.onpointerdown = (down) => {
          down.preventDefault(); e.setPointerCapture(down.pointerId); e.classList.add('on'); root.classList.add('ml-drag');
          e.onpointermove = (ev) => {
            const r = area.getBoundingClientRect(), pos = s.dir === 'x' ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
            state.sizes = M.drag(state.layout, state.sizes, s.id, pos, { shift: ev.shiftKey }); layout();
          };
          e.onpointerup = e.onpointercancel = () => { e.onpointermove = null; e.classList.remove('on'); root.classList.remove('ml-drag'); keep(); };
        };
      }
      const x = s.dir === 'x';
      Object.assign(e.style, { left: (x ? s.pos : s.from) * W + 'px', top: (x ? s.from : s.pos) * H + 'px', width: x ? '' : (s.to - s.from) * W + 'px', height: x ? (s.to - s.from) * H + 'px' : '' });
    }
  }

  const H = window.MultiHost = {
    attach(i, c) {
      cells[i] = c; last[i] = c.get();
      c.win.addEventListener('focus', () => H.activate(i));
      c.flags(n() > 1, i === active, narrow(i));
    },
    activate(i) {
      if (i === active) return;
      cells[active]?.cross(null);
      active = i; layout();
    },
    cycle(from, back) {
      active = M.cycle(n(), from, back);
      if (maxed !== null) maxed = active;
      layout(); (active ? frames[active] : window).focus();
    },
    max(i) { if (n() < 2) return; active = i; maxed = maxed === null ? i : null; layout(); },
    expand(i, on) {
      const f = frames[i];
      if (!f) return;
      if (on) {
        const rect = f.getBoundingClientRect(); expanded = i; active = i;
        Object.assign(f.style, { position: 'fixed', left: 0, top: 0, width: '100%', height: '100%', zIndex: 60 });
        area.style.zIndex = 60; cells[i].expanded(rect);
      } else if (expanded === i) { expanded = 0; area.style.zIndex = ''; cells[i].expanded(null); layout(); }
    },
    changed(i) {
      const c = cells[i];
      if (!c) return;
      const now = c.get(), was = last[i];
      last[i] = now;
      if (!was) return;
      const sym = now.sym !== was.sym || now.src !== was.src, tf = now.tf !== was.tf;
      applying(() => {
        for (const kind of [sym && 'symbol', tf && 'interval']) {
          if (!kind) continue;
          for (const j of M.targets(state.sync, state.groups, i, kind, n())) {
            const t = cells[j];
            if (!t) continue;
            if (kind === 'symbol') t.choose(now.src, now.sym); else t.setTf(now.tf);
            last[j] = t.get();
          }
        }
      });
    },
    drawings(i, board) { applying(() => { for (const [c, j] of live()) if (j !== i) c.drawings(board); }); },
    cross(i, t, price) {
      if (i !== active && t != null) H.activate(i);
      const a = cells[i]?.get();
      for (const j of M.targets(state.sync, state.groups, i, 'crosshair', n())) {
        const c = cells[j], b = c?.get();
        if (c?.ready()) c.cross(t, price, a.src === b.src && a.sym === b.sym);
      }
    },
    range(i, r) { // only the chart being used leads, so a follower's own change never echoes back
      if (i !== active || !cells[i]?.ready()) return;
      const a = cells[i].data();
      for (const j of M.targets(state.sync, state.groups, i, 'range', n())) {
        const c = cells[j];
        if (!c?.ready()) continue;
        const b = c.data(); c.setRange(M.mapRange(a.times, a.span, b.times, b.span, r));
      }
    },
    time(i, t, share) {
      for (const j of M.targets(state.sync, state.groups, i, 'time', n())) {
        const c = cells[j], r = c?.ready() && c.range();
        if (!r) continue;
        const b = c.data(); c.setRange(M.mapTime(b.times, b.span, t, share, r.to - r.from));
      }
    },
    open() { menu(); },
  };

  /* Chart 1's own pickers, watchlist and alerts list all go through App.choose: it acts on the active chart. */
  App.choose = (src, sym) => (active && cells[active] ? cells[active].choose(src, sym) : choose(src, sym));

  /* ---------- the layout menu ---------- */
  const dlg = el('dialog', 'sheet'); dlg.id = 'ml-dlg'; D.body.append(dlg);
  const icon = (id) => `<svg viewBox="0 0 30 24" width="30" height="24" fill="none" stroke="currentColor" stroke-width="1.4">${M.rects(id).map((r) => `<rect x="${1 + r.x * 28}" y="${1 + r.y * 22}" width="${r.w * 28}" height="${r.h * 22}"/>`).join('')}</svg>`;
  /* "Apply to all": the active chart's settings and indicators go to every chart; the page reloads to show them. Pages
     save their indicators once more as they close, so the other frames close first and chart 1's last save is dropped. */
  function applyAll() {
    for (let i = 1; i < 8; i++) frames[i]?.remove();
    dispatchEvent(new Event('pagehide')); // chart 1 saves too: untouched indicators are not stored until then
    const key = (k, i) => (i ? `${k}@${i}` : k);
    for (const k of ['ap', 'ind']) {
      const v = localStorage.getItem(key(k, active)) ?? (k === 'ap' ? '{}' : null); // no saved appearance: the defaults
      if (v === null) continue;
      for (let i = 0; i < n(); i++) {
        if (i === active) continue;
        if (i) Store.save(key(k, i), v); else Store.write(k, JSON.parse(v));
      }
    }
    if (active) Store.write = () => {};
    location.reload();
  }
  function menu() {
    const body = el('div', 'sh-b');
    const btn = (cls, html, label, fn) => { const b = el('button', cls, html); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.onclick = fn; return b; };
    const redraw = () => { keep(); layout(); menu(); };
    for (let c = 1; c <= M.MAX; c++) {
      const row = el('div', 'ml-row', `<b>${c}</b>`), box = row.appendChild(el('div'));
      for (const id of M.byCount(c)) box.append(btn(`ml-lay${id === state.layout ? ' on' : ''}`, icon(id), `Layout ${id}`, () => { state.layout = id; state.sizes = M.sanitizeSizes(id, state.sizes); maxed = null; redraw(); }));
      body.append(row);
    }
    body.append(el('p', 'tl', 'SYNC IN LAYOUT'));
    for (const [k, label] of [['symbol', 'Symbol'], ['interval', 'Interval'], ['crosshair', 'Crosshair'], ['time', 'Time'], ['range', 'Date range']]) {
      const row = el('label', 'ml-sw', `<span>${label}</span>`), box = el('input'); box.type = 'checkbox'; box.checked = state.sync[k];
      box.onchange = () => {
        state.sync[k] = box.checked; keep();
        const a = cells[active]?.get();
        if (box.checked && (k === 'symbol' || k === 'interval') && a) for (const j of M.targets(state.sync, state.groups, active, k, n())) { if (cells[j]) { if (k === 'symbol') applying(() => cells[j].choose(a.src, a.sym)); else applying(() => cells[j].setTf(a.tf)); last[j] = cells[j].get(); } }
      };
      row.append(box); body.append(row);
    }
    if (n() > 1) {
      body.append(el('p', 'tl', `SYMBOL AND INTERVAL GROUP OF CHART ${active + 1}`));
      const row = el('div', 'ml-row');
      for (const g of GROUPS) { const b = btn(`ml-g${state.groups[active] === g ? ' on' : ''}`, g ? '' : '∅', g ? `Group ${g}` : 'No group', () => { state.groups[active] = g; redraw(); }); if (g) b.style.background = DOT[g]; row.append(b); }
      const act = el('div', 'ml-act');
      act.append(btn('', 'Apply chart settings to all', 'Apply chart settings to all', applyAll), btn('', 'Reset chart sizes', 'Reset chart sizes', () => { state.sizes = M.reset(); redraw(); }));
      body.append(row, act);
    }
    const head = el('div', 'sh-h', '<b>Select layout</b>');
    head.append(btn('x', '✕', 'Close', () => dlg.close()));
    const scroll = dlg.querySelector('.sh-b')?.scrollTop || 0;
    dlg.replaceChildren(head, body);
    if (!dlg.open) dlg.showModal();
    body.scrollTop = scroll;
  }
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());

  new ResizeObserver(layout).observe(area);
  layout();
})();
