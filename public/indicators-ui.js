'use strict';
/* Indicators UI: the add dialog, the per-indicator settings sheet, the legend rows and the chart series / panes.
   Everything it knows about an indicator comes from the registry in indicators.js (inputs, plots, fills), so a new
   indicator needs no code here. Uses the page's globals (chart, candles, prec, st, hasVol, TFS, toast ...).

   Cost: nothing is built until an indicator exists; the dialogs are built on first tap; a hidden indicator owns no
   series and is never computed; a live tick recomputes only the newest bar of each indicator (O(1)) and updates only
   its newest point. All user text goes through textContent.

   Calculation > Timeframe: an indicator set to another timeframe reads that timeframe's broker bars from one shared live
   series per timeframe (mtf.js, started on first use, dropped when no indicator needs it); the maths and TradingView's
   confirm / gap / realtime rules are in indicators.js (mapMtf). A change in a series recomputes only what it touches:
   the newest bar when only the forming bar moved, everything when an older bar did. */
window.Ind = (() => {
  const I = Indicators, { LineSeries } = LightweightCharts;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const MAX = 12, SUB = 0.32; // most indicators on a chart; a new pane's share of the height next to the main pane's 1
  const BRK = 'rgba(0,0,0,0)'; // the last point of a session: the segment that would join it to the next session is invisible

  const ICON = {
    eye: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.6A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.2 3.9M6.3 6.8A17 17 0 0 0 2 12s3.6 6.5 10 6.5a9.7 9.7 0 0 0 4.2-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    x: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    bell: '<svg viewBox="-0.9 -0.9 25.8 25.8" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21.36 12A9.8 9.8 0 1 0 11.56 21.8"/><path d="M11.56 5.8V12.2H7.3"/><path d="M0 5.8L4.9 0.7M23.1 5.3L18.2 0.7"/><path d="M18.7 14.2V24M13.8 19.1H23.6"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
    chev: '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>',
  };
  const ibtn = (cls, svg, label, on) => { const b = el('button', cls); b.type = 'button'; b.innerHTML = svg; b.title = label; b.setAttribute('aria-label', label); b.onclick = on; return b; };

  /* ---------- the instances ---------- */
  const items = [];
  const uid = () => Math.random().toString(36).slice(2, 8);
  let saveT = 0;
  const save = (now) => {
    window.Tree?.changed(true);
    clearTimeout(saveT);
    const go = () => Store.write('ind', items.map((i) => ({ id: i.id, t: i.type, on: i.on, p: i.p, s: i.s }))); // synced to the server (store.js)
    if (now) go(); else saveT = setTimeout(go, 300);
  };
  addEventListener('pagehide', () => save(true));
  /* The other-timeframe series (mtf.js), created on first use. Page globals: api, Saved, candles, countTicks. */
  let M = null, raf = 0;
  const mtf = () => (M ||= Mtf.create({
    id: () => `${st.src}|${st.sym.toUpperCase().replace(/[^A-Z0-9]/g, '')}|${App.sources().find((x) => x.id === st.src)?.rev || ''}`,
    q: (tf) => `src=${st.src}&symbol=${encodeURIComponent(st.sym)}&tf=${tf}`,
    span: (tf) => TFS[tf], tfs: () => App.tfs(), api, saved: Saved, now: Date.now,
    first: () => candles[0]?.time || 0, counts: (m) => (countTicks ? m.n ?? 1 : 0), visible: () => !document.hidden, notify: onSeries,
  }));
  const other = (inst) => !!inst.p.tf && inst.p.tf !== st.tf;
  const usedTfs = () => { const o = []; for (const i of items) if (i.on && other(i) && !o.includes(i.p.tf)) o.push(i.p.tf); return o; };
  const trim = () => { if (M || usedTfs().length) mtf().want(usedTfs()); }; // series nobody needs any more are dropped
  const cx = (inst) => {
    const c = { span: TFS[st.tf], end: (t) => t + Candles.spanOf(st.tf, t), tf: st.tf, tfs: App.tfs(), volume: hasVol, live: true, now: Date.now() / 1000 };
    if (inst && other(inst) && c.tfs.includes(inst.p.tf)) {
      const r = mtf().get(inst.p.tf);
      if (r) c.mtf = { bars: r.bars, span: r.span, end: (t) => t + Candles.spanOf(inst.p.tf, t), ready: r.ready, err: r.err, from: r.dirty };
      if (r && window.Replay?.on()) Object.assign(c.mtf, past(inst.p.tf, r.bars, c.mtf.end));
    }
    if (window.Replay?.on()) c.now = Replay.clock();
    return c;
  };
  /* Bar Replay: the other timeframe as it was at the replay clock, so nothing from after it reaches an indicator. */
  const pasts = new Map();
  function past(tf, src, end) {
    const T = Replay.clock(), m = pasts.get(tf);
    if (m && m.src === src && m.n === src.length && m.T === T && m.c === candles) return m.out;
    const bars = ReplayCore.asOf(src, T, end, candles);
    const out = { bars, from: m && m.src === src && m.n === src.length && m.c === candles && T > m.T ? Math.max(0, m.out.bars.length - 1) : 0 };
    pasts.set(tf, { src, n: src.length, T, c: candles, out });
    return out;
  }
  const nth = (inst) => items.filter((x) => x.type === inst.type).indexOf(inst);
  const sig = (inst) => I.plotsOf(inst.def, inst.p).map((x) => x.k).join() + '|' + I.fillsOf(inst.def, inst.p).map((x) => x.k).join();
  const guard = (fn) => { try { fn(); } catch (e) { console.error('indicator', e); } }; // a faulty indicator never takes the chart down

  function make(d, v, on = true, id = uid()) {
    return { id, type: d.id, def: d, p: v.p, s: v.s, on, sx: null, ser: {}, pane: null, prims: [], plines: [], built: false, dirty: -1, sig: '', row: null, vals: [], note: null, nameEl: null, eyeEl: null };
  }
  /* What the chart showed before indicators were a list: one EMA cloud (its saved settings are carried over). */
  function legacy() {
    const c = read('ema', null);
    if (!c || typeof c !== 'object') return [{ t: 'emacloud' }];
    return [{ t: 'emacloud', on: c.on !== false, p: { fast: c.fast, slow: c.slow }, s: { fast: { color: c.fc, width: c.w }, slow: { color: c.sc, width: c.w }, cloud: { up: c.up, dn: c.dn, op: c.op } } }];
  }
  (function restore() {
    let raw = read('ind', null);
    if (!Array.isArray(raw)) raw = legacy();
    for (const r of raw.slice(0, MAX)) {
      const d = r && I.get(r.t);
      if (!d) continue;
      const n = items.filter((x) => x.type === d.id).length;
      items.push(make(d, I.sanitize(d, r, n), r.on !== false, typeof r.id === 'string' && r.id ? r.id.slice(0, 12) : uid()));
    }
  })();

  /* ---------- fills drawn under the lines ---------- */
  /* The space between two plots (a cloud coloured by which is on top, or one colour for a band). Only the visible bars
     are drawn, and the crossing of the two lines is exact. A session break (VWAP) ends the shape. */
  class DataFill {
    constructor(inst, f) { this.inst = inst; this.f = f; }
    attached(p) { this.ser = p.series; this.req = p.requestUpdate; }
    detached() { this.req = null; }
    updateAllViews() {}
    paneViews() { return [this.view ||= { zOrder: () => 'bottom', renderer: () => this.rd ||= { draw: (t) => t.useBitmapCoordinateSpace((sc) => this.draw(sc)) } }]; }
    draw({ context: x, horizontalPixelRatio: hr, verticalPixelRatio: vr }) {
      const { inst, f, ser } = this, sx = inst.sx, s = inst.s[f.k], n = candles.length, ts = chart.timeScale(), r = ts.getVisibleLogicalRange();
      if (!inst.on || !sx || sx.off || !s || !s.on || !ser || !r || n < 2) return;
      const A = sx.o[f.a], B = sx.o[f.b], brk = sx.x.brk;
      if (!A || !B || A.length !== n) return;
      const lo = Math.max(0, Math.floor(r.from) - 1), hi = Math.min(n - 1, Math.ceil(r.to) + 1);
      let top = [], bot = [], sg = 0, pd = 0, px = 0, py = 0;
      const color = (g) => (f.two ? (g > 0 ? s.up : s.dn) : s.color);
      const end = () => {
        if (top.length > 1) {
          x.fillStyle = color(sg); x.globalAlpha = s.op;
          x.beginPath();
          for (let k = 0; k < top.length; k++) k ? x.lineTo(top[k][0] * hr, top[k][1] * vr) : x.moveTo(top[k][0] * hr, top[k][1] * vr);
          for (let k = bot.length - 1; k >= 0; k--) x.lineTo(bot[k][0] * hr, bot[k][1] * vr);
          x.closePath(); x.fill();
        }
        top = []; bot = []; sg = 0;
      };
      for (let k = lo; k <= hi; k++) {
        if (brk && brk[k]) end();
        const a = A[k], b = B[k], cxk = ts.logicalToCoordinate(k), ya = ser.priceToCoordinate(a), yb = ser.priceToCoordinate(b);
        if (!(a === a && b === b) || cxk === null || ya === null || yb === null) { end(); continue; }
        const d = a - b, g = f.two && d < 0 ? -1 : 1;
        if (top.length && g !== sg) { // the lines cross between the previous bar and this one
          const t = pd / (pd - d), xc = px + t * (cxk - px), yc = py + t * (ya - py);
          top.push([xc, yc]); bot.push([xc, yc]); end();
          top.push([xc, yc]); bot.push([xc, yc]);
        }
        sg = g; pd = d; px = cxk; py = ya;
        top.push([cxk, ya]); bot.push([cxk, yb]);
      }
      end();
    }
  }
  /* A band between two fixed prices across the pane (RSI overbought to oversold). */
  class LevelBand {
    constructor(inst, f) { this.inst = inst; this.f = f; }
    attached(p) { this.ser = p.series; this.req = p.requestUpdate; }
    detached() { this.req = null; }
    updateAllViews() {}
    paneViews() { return [this.view ||= { zOrder: () => 'bottom', renderer: () => this.rd ||= { draw: (t) => t.useBitmapCoordinateSpace((sc) => this.draw(sc)) } }]; }
    draw({ context: x, bitmapSize: z, verticalPixelRatio: vr }) {
      const { inst, f, ser } = this, s = inst.s[f.k], l = inst.def.levels?.(inst.p);
      if (!inst.on || !s || !s.on || !l || !ser) return;
      const y1 = ser.priceToCoordinate(l[0].v), y2 = ser.priceToCoordinate(l[2].v);
      if (y1 === null || y2 === null) return;
      x.globalAlpha = s.op; x.fillStyle = s.color;
      x.fillRect(0, Math.min(y1, y2) * vr, z.width, Math.abs(y2 - y1) * vr);
    }
  }

  /* ---------- series and panes ---------- */
  const decimals = (d) => d.dec ?? prec;
  const fmtOpt = (d) => { const n = decimals(d); return { type: 'price', precision: n, minMove: 1 / 10 ** n }; };
  const lineOpts = (inst, pl) => { const s = inst.s[pl.k]; return { color: s.color, lineWidth: s.width, lineStyle: s.dash, visible: s.on, lastValueVisible: !!inst.s.tag, priceLineVisible: false, crosshairMarkerVisible: false }; };

  function build(inst) {
    const d = inst.def, plots = I.plotsOf(d, inst.p), own = d.pane === 'own';
    let pane = null;
    for (const pl of plots) {
      const o = { ...lineOpts(inst, pl), priceFormat: fmtOpt(d) };
      if (d.range) {
        o.autoscaleInfoProvider = (base) => { // the data and the level lines always fit, and the scale never leaves its limits
          const r = base(), lv = d.levels ? d.levels(inst.p).map((l) => l.v) : [], lo = Math.min(r ? r.priceRange.minValue : 50, ...lv), hi = Math.max(r ? r.priceRange.maxValue : 50, ...lv);
          return { priceRange: { minValue: Math.max(d.range[0], lo), maxValue: Math.min(d.range[1], hi) }, margins: { above: 8, below: 8 } };
        };
      }
      const idx = own ? (pane ? pane.paneIndex() : chart.panes().length) : 0;
      const ser = chart.addSeries(LineSeries, o, idx);
      if (own && !pane) { pane = ser.getPane(); pane.setStretchFactor(SUB); }
      inst.ser[pl.k] = ser;
    }
    inst.pane = pane;
    const first = inst.ser[plots[0].k];
    for (const f of I.fillsOf(d, inst.p)) {
      const prim = f.band ? new LevelBand(inst, f) : new DataFill(inst, f);
      (f.band ? first : inst.ser[f.b] || first).attachPrimitive(prim);
      inst.prims.push(prim);
    }
    inst.built = true; inst.sig = sig(inst);
    levels(inst);
    place(inst);
  }
  function destroy(inst) {
    for (const k in inst.ser) { try { chart.removeSeries(inst.ser[k]); } catch {} }
    inst.ser = {}; inst.prims = []; inst.plines = []; inst.pane = null; inst.built = false; inst.sx = null; inst.dirty = -1;
    place(inst);
    // the chart reuses pane elements by position, so the rows of the panes that remain are put back where they belong
    requestAnimationFrame(() => { for (const o of items) if (o.built && o.pane) place(o); });
  }
  /* Dashed level lines (RSI 70 / 50 / 30) with their price-axis tags. */
  function levels(inst) {
    const d = inst.def, first = inst.ser[I.plotsOf(d, inst.p)[0]?.k];
    if (!first || !d.levels) return;
    for (const l of inst.plines) { try { first.removePriceLine(l); } catch {} }
    inst.plines = [];
    const s = inst.s[d.lines[0].k];
    if (!s.on) return;
    for (const l of d.levels(inst.p)) {
      inst.plines.push(first.createPriceLine({ price: l.v, color: s.color, lineWidth: s.width, lineStyle: s.dash, axisLabelVisible: l.tag, title: '', axisLabelColor: '#2a2e39', axisLabelTextColor: '#d1d4dc' }));
    }
  }
  const pt = (inst, k, i) => {
    const v = inst.sx.o[k][i], t = candles[i].time;
    return v !== v ? { time: t } : inst.def.brk && inst.sx.x.brk[i + 1] ? { time: t, value: v, color: BRK } : { time: t, value: v };
  };
  function setAll(inst) {
    const n = candles.length;
    for (const pl of I.plotsOf(inst.def, inst.p)) {
      const ser = inst.ser[pl.k], data = new Array(n);
      for (let i = 0; i < n; i++) data[i] = pt(inst, pl.k, i);
      ser.setData(data);
    }
    for (const p of inst.prims) p.req?.();
    inst.dirty = -1;
  }
  const calc = (inst, from) => { inst.sx = I.calc(inst.def, inst.p, candles, from === 0 ? null : inst.sx, from, cx(inst)); };
  function recalc(inst) { guard(() => { calc(inst, 0); setAll(inst); }); values(inst); }

  /* A series changed (first load, a sync, older bars, a new bar): from = its first changed bar. */
  function onSeries(tf, from) {
    const r = M?.get(tf);
    if (!r) return;
    const tail = from >= r.bars.length - 1; // only the forming bar moved: the chart's newest bars are enough
    for (const inst of items) {
      if (!inst.on || !inst.built || inst.p.tf !== tf || tf === st.tf) continue;
      guard(() => {
        if (tail && inst.sx) { const f = Math.max(1, candles.length - 2); calc(inst, f); inst.dirty = inst.dirty < 0 ? f : Math.min(inst.dirty, f); }
        else { calc(inst, 0); setAll(inst); }
      });
      values(inst);
    }
    M.clean(tf);
    if (candles.length) M.cover(candles[0].time); // reach back as far as the chart does (no-op once it does)
    raf ||= requestAnimationFrame(() => { raf = 0; flush(); });
  }
  const feed = (m) => { if (M) M.tick(m); }; // a live tick: the other timeframes' newest bars follow it

  /* ---------- page hooks ---------- */
  let lastPrec = -1;
  function reset() { // the bars changed: everything is computed again, once
    const p2 = prec;
    trim();
    for (const inst of items) {
      if (!inst.on) continue;
      guard(() => {
        if (!inst.built) build(inst);
        else if (p2 !== lastPrec && !inst.def.dec) for (const k in inst.ser) inst.ser[k].applyOptions({ priceFormat: fmtOpt(inst.def) });
        calc(inst, 0); setAll(inst);
      });
    }
    lastPrec = p2;
    if (M) { M.clean(); if (candles.length) M.cover(candles[0].time); }
    legend(); window.Alerts?.sync(); window.Tree?.changed(true);
  }
  function tick(from = candles.length - 1) { // a live tick or live bar: only the newest bar(s) change
    const L = candles.length - 1;
    for (const inst of items) {
      if (!inst.built || !inst.sx) continue;
      const f = other(inst) ? Math.max(1, Math.min(from, L - 1)) : from; // the bar before the newest may just have been confirmed
      guard(() => { calc(inst, f); inst.dirty = inst.dirty < 0 ? f : Math.min(inst.dirty, f); });
    }
    if (M) M.clean();
  }
  function flush() { // once per frame, after the candle series is updated
    const L = candles.length - 1;
    for (const inst of items) {
      if (inst.dirty < 0 || !inst.built) continue;
      let from = Math.min(inst.dirty, L);
      if (inst.def.brk && from === L && L > 0 && inst.sx.x.brk[L]) from = L - 1; // a new session began: the bar before it ends its line
      guard(() => {
        for (const pl of I.plotsOf(inst.def, inst.p)) for (let i = from; i <= L; i++) inst.ser[pl.k].update(pt(inst, pl.k, i), i < L);
      });
      inst.dirty = -1;
    }
  }

  /* ---------- legend ---------- */
  const css = el('style'); css.textContent = `
#ind-ov{display:flex;flex-direction:column;align-items:flex-start}
.ir{display:flex;align-items:center;gap:2px;min-height:22px;max-width:100%;white-space:nowrap;font-size:13px;line-height:22px}
.ir button{pointer-events:auto;background:none;border:0;border-radius:4px;padding:0;color:inherit;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ir .in{font-weight:400;color:var(--fg);padding:0 4px 0 0;overflow:hidden;text-overflow:ellipsis}
.ir .in:hover{color:#f2f2f2}
.ir .iv{display:inline-flex;gap:7px;font-variant-numeric:tabular-nums;font-weight:400}
.ir .no{color:var(--mut)}
.ir .ia{display:inline-flex;margin-left:4px;opacity:0;transition:opacity .12s}
.ir:hover .ia,.ir:focus-within .ia{opacity:1}
@media (hover:none){.ir .ia{opacity:.8}.ir .ia .g{display:none}}
.ir .ia button{width:26px;height:24px;display:grid;place-items:center;color:var(--mut)}
.ir .ia button:hover{color:var(--fg);background:#2e2e2e}
.ir.off .in,.ir.off .iv{opacity:.45}
.ig{pointer-events:auto;display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 4px;border:0;background:none;color:var(--mut);font-size:12px}
.ig svg{transition:transform .12s}.ig.col svg{transform:rotate(-90deg)}
#ind-ov.col .ir{display:none}
.pl{position:absolute;left:8px;top:3px;z-index:3;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif}
`;
  document.head.append(css);

  function ensureRow(inst) {
    if (inst.row) return inst.row;
    const row = el('div', 'ir'); row.dataset.id = inst.id;
    inst.nameEl = ibtn('in', '', 'Settings', () => openSettings(inst)); inst.nameEl.innerHTML = '';
    const iv = el('span', 'iv'); inst.vals = [];
    inst.note = el('span', 'no'); inst.note.hidden = true;
    const act = el('span', 'ia');
    inst.eyeEl = ibtn('', ICON.eye, 'Hide', () => toggle(inst));
    const gear = ibtn('g', ICON.gear, 'Settings', () => openSettings(inst));
    inst.bellEl = ibtn('', ICON.bell, 'Add alert', () => window.Alerts?.forIndicator(inst));
    act.append(inst.eyeEl, gear, inst.bellEl, ibtn('', ICON.x, 'Remove', () => remove(inst)));
    row.append(inst.nameEl, iv, inst.note, act);
    inst.valsBox = iv; inst.row = row;
    return row;
  }
  function paneLegend(inst) {
    const tr = inst.pane && inst.pane.getHTMLElement(), host = tr && tr.children[1]; // the pane's own cell, between the two price axes
    if (!host) return null;
    let box = host.querySelector(':scope > .pl');
    if (!box) { if (getComputedStyle(host).position === 'static') host.style.position = 'relative'; box = el('div', 'pl'); host.append(box); }
    return box;
  }
  /* A row lives in the main legend, or in its own pane's corner while that pane exists. */
  function place(inst, tries = 0) {
    const row = ensureRow(inst), host = inst.built && inst.pane ? paneLegend(inst) : null;
    if (inst.built && inst.pane && !host && tries < 10) requestAnimationFrame(() => inst.built && place(inst, tries + 1)); // a new pane's element exists from the next frame
    (host || $('ind-ov')).append(row);
    // value spans follow the plots that exist for the current inputs
    inst.valsBox.replaceChildren(); inst.vals = [];
    for (const pl of I.plotsOf(inst.def, inst.p)) { const e = el('span'); e.style.color = inst.s[pl.k].color; inst.valsBox.append(e); inst.vals.push({ k: pl.k, e, t: '' }); }
    row.classList.toggle('off', !inst.on);
    inst.eyeEl.innerHTML = inst.on ? ICON.eye : ICON.eyeOff;
    const lb = inst.on ? 'Hide' : 'Show'; inst.eyeEl.title = lb; inst.eyeEl.setAttribute('aria-label', `${lb} ${I.titleOf(inst.def, inst.p)}`);
    inst.nameEl.textContent = S.indArgs ? I.titleOf(inst.def, inst.p) : inst.def.short;
    inst.nameEl.setAttribute('aria-label', `${I.titleOf(inst.def, inst.p)}: settings`);
    const at = `Add alert on ${I.titleOf(inst.def, inst.p)}`; inst.bellEl.title = at; inst.bellEl.setAttribute('aria-label', at);
    values(inst); head(); window.Alerts?.sync();
  }
  function head() { // a folding header once the main legend has three or more rows
    const ov = $('ind-ov'), n = ov.querySelectorAll('.ir').length;
    let g = ov.querySelector('.ig');
    if (n < 3) { g?.remove(); ov.classList.remove('col'); return; }
    if (!g) {
      g = el('button', 'ig'); g.type = 'button';
      g.onclick = () => { const c = ov.classList.toggle('col'); Store.save('indCol', c ? '1' : ''); head(); };
      ov.prepend(g);
      if (read('indCol', '')) ov.classList.add('col');
    }
    const c = ov.classList.contains('col');
    g.classList.toggle('col', c); g.setAttribute('aria-expanded', !c);
    g.innerHTML = ICON.chev; g.append(el('span', '', c ? `${n} indicators` : ''));
    g.title = c ? 'Show indicators' : 'Hide the list';
  }
  function values(inst, i = candles.length - 1) {
    if (!inst.row) return;
    const off = inst.on && inst.sx && inst.sx.off;
    inst.valsBox.hidden = !!off; inst.note.hidden = !off;
    if (off) { if (inst.note.textContent !== off) inst.note.textContent = off; return; }
    const n = decimals(inst.def);
    for (const v of inst.vals) {
      const x = inst.on && inst.sx ? inst.sx.o[v.k][i] : NaN, t = x === x && x !== undefined ? x.toFixed(n) : '∅';
      if (t !== v.t) { v.t = t; v.e.textContent = t; }
    }
  }
  function legend(i) {
    const j = i === undefined ? candles.length - 1 : i;
    for (const inst of items) if (inst.on) values(inst, j);
  }

  /* ---------- changes ---------- */
  function toggle(inst) {
    inst.on = !inst.on;
    if (inst.on) { if (candles.length) guard(() => { build(inst); calc(inst, 0); setAll(inst); }); place(inst); }
    else destroy(inst);
    trim(); save(); if (listD?.open) drawList();
  }
  function remove(inst) {
    destroy(inst);
    inst.row?.remove(); items.splice(items.indexOf(inst), 1);
    head(); trim(); save(); window.Alerts?.sync();
    if (setD?.open && cur === inst) setD.close();
    if (listD?.open) drawList();
  }
  function add(type) {
    const d = I.get(type);
    if (!d) return;
    if (items.length >= MAX) return toast(`At most ${MAX} indicators on a chart`);
    const inst = make(d, I.defaults(d, items.filter((x) => x.type === type).length));
    items.push(inst); ensureRow(inst); place(inst);
    if (candles.length) guard(() => { build(inst); calc(inst, 0); setAll(inst); place(inst); });
    save();
    return inst;
  }
  /* An input or a style changed: redraw only what depends on it. */
  function inputsChanged(inst) {
    inst.p = I.sanitize(inst.def, { p: inst.p, s: inst.s }).p;
    if (inst.on && inst.built) {
      if (sig(inst) !== inst.sig) { destroy(inst); inst.on = true; if (candles.length) guard(() => { build(inst); calc(inst, 0); setAll(inst); }); }
      else { recalc(inst); levels(inst); }
    }
    trim(); place(inst); save(); refreshSet();
  }
  function styleChanged(inst) {
    if (inst.on && inst.built) {
      for (const pl of I.plotsOf(inst.def, inst.p)) inst.ser[pl.k].applyOptions(lineOpts(inst, pl));
      for (const p of inst.prims) p.req?.();
      levels(inst);
    }
    for (const v of inst.vals) v.e.style.color = inst.s[v.k].color;
    save();
  }

  /* ---------- dialogs ---------- */
  const dcss = `
dialog.ind{width:min(520px,calc(100vw - 24px));height:min(620px,84dvh)}
dialog.is{width:min(480px,calc(100vw - 24px));max-height:min(80dvh,720px)}
@media (max-width:640px){dialog.ind{height:min(78dvh,640px)}}
.il{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.ih{padding:14px 16px 6px;font-size:11px;font-weight:650;letter-spacing:.07em;text-transform:uppercase;color:var(--mut)}
.ii{display:flex;align-items:center;gap:12px;width:100%;min-height:60px;padding:8px 16px;border:0;border-bottom:1px solid #2e2e2e;border-radius:0;background:none;color:var(--fg);text-align:left;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ii:hover,.ii:focus-visible{background:#2a2a2a}.ii:active{background:#2e2e2e}
.ib{flex:none;min-width:46px;height:28px;padding:0 7px;display:grid;place-items:center;border-radius:7px;background:#2e2e2e;color:#f2f2f2;font:650 11px/1 system-ui;letter-spacing:.3px}
.ind-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.ind-txt b{font-size:15px;font-weight:600}
.ind-txt small{font-size:12px;color:var(--mut);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ind-n{flex:none;min-width:22px;height:22px;padding:0 6px;display:grid;place-items:center;border-radius:11px;background:#2962ff;color:#fff;font-size:11px;font-weight:650}
.ii .pl2{flex:none;width:28px;height:28px;display:grid;place-items:center;color:var(--mut);font-size:20px;line-height:1}
.io{display:flex;align-items:center;min-height:52px;padding:0 6px 0 16px;border-bottom:1px solid #2e2e2e}
.io .ot{flex:1;min-width:0;display:flex;align-items:center;gap:10px;height:52px;padding:0;border:0;border-radius:0;background:none;color:var(--fg);text-align:left}
.io .ot i{flex:none;width:10px;height:10px;border-radius:50%}
.io .ot span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}.io.off .ot{opacity:.5}
.io .x{width:44px;height:44px}
.if{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 16px;border-top:1px solid var(--ln);color:var(--mut);font-size:12px}
.if button,.isf button{height:38px;padding:0 14px}
.ht{display:flex;flex-direction:column;gap:2px;min-width:0}.ht small{font-size:12px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.isb{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.sr{display:flex;align-items:center;gap:12px;min-height:54px;padding:6px 16px;border-bottom:1px solid #2e2e2e}
.sr[hidden]{display:none}
.sr .lb{flex:1;min-width:0;margin:0;display:block;font-size:14px}
.sr .ct{display:flex;align-items:center;gap:8px;flex:none}
.sr.wr{flex-wrap:wrap}
.sg{padding:14px 16px 6px;font-size:11px;letter-spacing:.06em;color:var(--mut);border-bottom:1px solid #2e2e2e}.sg[hidden]{display:none}
.ind-cb{flex:none;width:22px;height:22px;padding:0;border:1.5px solid #5c5c5c;border-radius:5px;background:none;position:relative}
.ind-cb[aria-checked=true]{background:#dbdbdb;border-color:#dbdbdb}
.ind-cb[aria-checked=true]::after{content:'';position:absolute;left:6px;top:2px;width:5px;height:10px;border:solid #0f0f0f;border-width:0 2px 2px 0;transform:rotate(45deg)}
.ind-cb:focus-visible,.qm:focus-visible{outline:2px solid #2962ff;outline-offset:1px}
.qm{flex:none;width:22px;height:22px;padding:0;border:1px solid #5c5c5c;border-radius:50%;background:none;color:var(--mut);font-size:12px;line-height:1}
.sr.dis .lb,.sr.dis .ct select,.sr.dis .ind-cb{opacity:.45}
.sr .tp{flex-basis:100%;order:9;font-size:12px;line-height:1.4;color:var(--mut);padding:0 0 6px}.sr .tp[hidden]{display:none}
.num{display:flex;align-items:center;border:1px solid var(--ln);border-radius:9px;background:#2e2e2e;overflow:hidden}
.num:focus-within{border-color:#8c8c8c}
.num button{width:38px;height:38px;border:0;border-radius:0;background:none;color:var(--mut);font-size:20px;line-height:1;padding:0}
.num button:active{background:#3d3d3d}
.num input{width:70px;height:38px;padding:0;border:0;border-radius:0;background:none;color:var(--fg);text-align:center;font-size:15px;outline:none;-moz-appearance:textfield}
.num input::-webkit-outer-spin-button,.num input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.sr select{width:auto;max-width:190px;height:38px;padding:0 10px;border:1px solid var(--ln);border-radius:9px;background:#2e2e2e;color:var(--fg);font:inherit;font-size:14px}
.sr select:focus-visible,.ind-sw:focus-visible,.ck:focus-visible,.sr input[type=range]:focus-visible{outline:2px solid #2962ff;outline-offset:1px}
.ck{flex:none;width:42px;height:26px;padding:0;border:0;border-radius:13px;background:#3d3d3d;position:relative;transition:background .12s}
.ck::after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:transform .12s}
.ck[aria-checked=true]{background:#f2f2f2}.ck[aria-checked=true]::after{background:#0f0f0f;transform:translateX(16px)}
@media (prefers-reduced-motion:reduce){.ck,.ck::after,.ir .ia,.ig svg{transition:none}}
.ind-sw{position:relative;flex:none;width:36px;height:36px;padding:0;border:1px solid #ffffff2e;border-radius:9px;overflow:hidden;background:repeating-conic-gradient(#8a8d97 0 25%,#c9ccd3 0 50%) 0 0/10px 10px;-webkit-tap-highlight-color:transparent}
.ind-sw span{position:absolute;inset:0}
.isf{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid var(--ln)}
.isf .grow{flex:1}.isf .dg{color:#ef5350}
.isf .on{min-width:78px}
.nb2{padding:18px 16px;color:var(--mut);text-align:center}`;
  const sheet = (id, cls, html) => {
    if (!document.getElementById('ind-dcss')) { const s = el('style'); s.id = 'ind-dcss'; s.textContent = dcss; document.head.append(s); }
    const d = document.createElement('dialog');
    d.id = id; d.className = 'sheet ' + cls; d.innerHTML = html;
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.querySelector('[data-x]').setAttribute('autofocus', '');
    d.querySelector('[data-x]').onclick = () => d.close();
    document.body.append(d);
    return d;
  };

  /* --- add dialog --- */
  let listD, listQ, listB;
  function openAdd() {
    if (!listD) {
      listD = sheet('ind-dlg', 'ind', `<div class="sh-s"><label class="sf">${ICON.search}<input type="text" id="ind-q" placeholder="Search indicators" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="Search indicators"></label><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="il" id="ind-l"></div><div class="if"><span>Chart data</span><button type="button" id="ind-clr">Clear saved bars</button></div>`);
      listQ = $('ind-q'); listB = $('ind-l');
      listQ.oninput = drawList;
      $('ind-clr').onclick = () => Saved.clear().then(() => toast('Saved bars cleared'));
      listB.onclick = (e) => {
        const a = e.target.closest('[data-add]'), o = e.target.closest('[data-open]'), v = e.target.closest('[data-eye]'), r = e.target.closest('[data-del]');
        if (a) { const inst = add(a.dataset.add); if (inst) listD.close(); return; }
        const inst = items.find((x) => x.id === (o || v || r)?.dataset.id);
        if (!inst) return;
        if (o) { listD.close(); openSettings(inst); } else if (v) toggle(inst); else if (r) remove(inst);
      };
    }
    listQ.value = '';
    drawList();
    listD.showModal();
    if (matchMedia('(pointer:fine)').matches) listQ.focus();
  }
  function drawList() {
    const q = listQ.value.trim().toLowerCase(), frag = document.createDocumentFragment();
    const hit = (...t) => !q || t.some((x) => x.toLowerCase().includes(q));
    const mine = items.filter((i) => hit(i.def.name, i.def.short, I.titleOf(i.def, i.p)));
    if (mine.length) {
      frag.append(el('div', 'ih', `On chart (${mine.length})`));
      for (const inst of mine) {
        const row = el('div', 'io' + (inst.on ? '' : ' off')), dot = el('i'), t = el('button', 'ot'), c = I.plotsOf(inst.def, inst.p)[0];
        dot.style.background = inst.s[c.k].color; t.type = 'button'; t.dataset.open = ''; t.dataset.id = inst.id; t.title = 'Settings';
        t.append(dot, el('span', '', I.titleOf(inst.def, inst.p)));
        const eye = ibtn('x', inst.on ? ICON.eye : ICON.eyeOff, inst.on ? 'Hide' : 'Show', null), del = ibtn('x', ICON.x, 'Remove', null);
        eye.dataset.eye = ''; eye.dataset.id = inst.id; del.dataset.del = ''; del.dataset.id = inst.id;
        row.append(t, eye, del); frag.append(row);
      }
    }
    for (const g of ['Moving averages', 'Oscillators', 'Volume']) {
      const ds = I.list().filter((d) => d.group === g && hit(d.name, d.short, d.desc, g));
      if (!ds.length) continue;
      frag.append(el('div', 'ih', g));
      for (const d of ds) {
        const b = el('button', 'ii'), n = items.filter((i) => i.type === d.id).length;
        b.type = 'button'; b.dataset.add = d.id;
        const t = el('span', 'ind-txt'); t.append(el('b', '', d.name), el('small', '', d.desc));
        b.append(el('span', 'ib', d.short.replace(' Cloud', '')), t);
        if (n) b.append(el('span', 'ind-n', String(n)));
        b.append(el('span', 'pl2', '+'));
        b.setAttribute('aria-label', `Add ${d.name}`);
        frag.append(b);
      }
    }
    if (!frag.childNodes.length) frag.append(el('div', 'nb2', `No indicator matches “${listQ.value.trim()}”`));
    listB.replaceChildren(frag);
  }

  /* --- settings sheet --- */
  let setD, cur = null, tab = 'in', rows = [];
  function openSettings(inst) {
    if (!setD) {
      setD = sheet('ind-set', 'is', `<div class="sh-h"><span class="ht"><b id="is-t"></b><small id="is-s"></small></span><button class="x" data-x aria-label="Close">${ICON.x}</button></div><div class="tabs" id="is-tabs" role="tablist"><button class="tab on" role="tab" data-tab="in">Inputs</button><button class="tab" role="tab" data-tab="st">Style</button></div><div class="isb" id="is-b"></div><div class="isf"><button type="button" id="is-reset">Defaults</button><span class="grow"></span><button type="button" class="dg" id="is-del">Remove</button><button type="button" class="on" data-x2 id="is-ok">Done</button></div>`);
      $('is-tabs').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { tab = b.dataset.tab; drawSet(); } };
      $('is-ok').onclick = () => setD.close();
      $('is-del').onclick = () => cur && remove(cur);
      $('is-reset').onclick = () => {
        if (!cur) return;
        const v = I.defaults(cur.def, Math.max(0, nth(cur)));
        cur.p = v.p; cur.s = v.s; inputsChanged(cur); styleChanged(cur); drawSet();
      };
      setD.addEventListener('close', () => { cur = null; });
    }
    cur = inst; tab = 'in'; drawSet();
    if (!setD.open) setD.showModal();
  }
  function refreshSet() { // hide or show the rows that depend on other inputs
    if (!cur) return;
    for (const r of rows) {
      r.el.hidden = !!(r.when && !r.when(cur.p));
      if (r.en) { const on = !!r.en(cur.p); r.el.classList.toggle('dis', !on); for (const c of r.ctl) c.disabled = !on; } // e.g. waiting for closes needs another timeframe
    }
    $('is-t').textContent = cur.def.name; $('is-s').textContent = I.titleOf(cur.def, cur.p);
  }
  function drawSet() {
    const inst = cur, d = inst.def, body = $('is-b'), frag = document.createDocumentFragment();
    rows = [];
    const tabs = $('is-tabs');
    tabs.querySelectorAll('.tab').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    const row = (when, cls, en) => { const r = el('div', 'sr' + (cls ? ' ' + cls : '')); rows.push({ el: r, when, en, ctl: [] }); frag.append(r); return r; };
    if (tab === 'in') {
      let grp = '';
      for (const i of d.inputs) {
        if (i.group && i.group !== grp) { const h = el('div', 'sg', i.group.toUpperCase()); rows.push({ el: h, when: i.when, ctl: [] }); frag.append(h); }
        grp = i.group || '';
        const r = row(i.when, i.tip ? 'wr' : '', i.enabled), lb = el('label', 'lb', i.label), ct = el('div', 'ct'), me = rows[rows.length - 1];
        r.append(lb, ct);
        if (i.type === 'int' || i.type === 'float') { const n = numBox(inst, i); lb.htmlFor = n.input.id = `ii-${i.k}`; ct.append(n.box); me.ctl.push(n.input); }
        else if (i.type === 'tf') { // TradingView: "Chart" first, then the timeframes the source offers
          const s = el('select'), have = App.tfs(); s.id = lb.htmlFor = `ii-${i.k}`;
          for (const [v, t] of [['', 'Chart'], ...I.TF.filter((x) => have.includes(x[0]) || x[0] === inst.p[i.k]).map((x) => [x[0], x[1]])]) { const o = el('option', '', t); o.value = v; s.append(o); }
          s.value = inst.p[i.k]; s.onchange = () => { inst.p[i.k] = s.value; inputsChanged(inst); };
          ct.append(s); me.ctl.push(s);
        } else if (i.box) { // a check box before its label, as TradingView draws it
          const b = sw(inst.p[i.k], (v) => { inst.p[i.k] = v; inputsChanged(inst); }); b.className = 'ind-cb'; b.setAttribute('role', 'checkbox'); b.setAttribute('aria-label', i.label);
          lb.onclick = () => !b.disabled && b.click(); r.replaceChildren(b, lb, ct); me.ctl.push(b);
        }
        else if (i.type === 'select') {
          const s = el('select'); s.id = lb.htmlFor = `ii-${i.k}`;
          for (const [v, t] of i.options) { const o = el('option', '', t); o.value = v; s.append(o); }
          s.value = inst.p[i.k]; s.onchange = () => { inst.p[i.k] = s.value; inputsChanged(inst); };
          ct.append(s); me.ctl.push(s);
        } else {
          const b = sw(inst.p[i.k], (v) => { inst.p[i.k] = v; inputsChanged(inst); }); b.setAttribute('aria-label', i.label); ct.append(b); lb.onclick = () => b.click(); me.ctl.push(b);
        }
        if (i.tip) { // the "?" of TradingView's inputs: tap to read, long press / hover shows it too
          const q = el('button', 'qm', '?'), tp = el('div', 'tp', i.tip); q.type = 'button'; q.title = i.tip; q.setAttribute('aria-label', `About ${i.label}`);
          tp.hidden = true; q.onclick = () => { tp.hidden = !tp.hidden; }; (r.querySelector('.ct') || r).append(q); r.append(tp);
        }
      }
    } else {
      for (const pl of d.plots.concat(d.lines || [])) styleLine(inst, pl, row(pl.when, 'wr'));
      for (const f of d.fills) styleFill(inst, f, row(f.when, 'wr'));
      const r = row(null), lb = el('label', 'lb', 'Value on price scale'), b = sw(!!inst.s.tag, (v) => { inst.s.tag = v; styleChanged(inst); });
      b.setAttribute('aria-label', 'Value on price scale'); lb.onclick = () => b.click(); r.append(lb, b);
    }
    body.replaceChildren(frag); body.scrollTop = 0;
    refreshSet();
  }
  function sw(on, set) {
    const b = el('button', 'ck'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', !!on);
    b.onclick = () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', v); set(v); };
    return b;
  }
  /* A colour swatch: tapping it opens the shared colour card (colorpicker.js). `fill` = { get, set } adds opacity to the card. */
  function swatch(color, set, label, fill) {
    const b = el('button', 'ind-sw'); b.type = 'button'; b.setAttribute('aria-label', label); b.setAttribute('aria-haspopup', 'dialog');
    const chip = el('span'); b.append(chip);
    const paint = () => { chip.style.background = fill ? ColorPicker.util.rgba(color, fill.get()) : color; };
    b.onclick = () => ColorPicker.open({
      title: label, color, opacity: fill ? fill.get() : undefined,
      onChange: (c, o) => { if (c !== color) { color = c; set(c); } if (fill && o !== fill.get()) fill.set(o); paint(); },
    });
    paint(); return b;
  }
  function numBox(inst, i) {
    const box = el('div', 'num'), input = el('input'), minus = el('button', '', '−'), plus = el('button', '', '+');
    const step = i.step || (i.type === 'int' ? 1 : 0.1), dp = String(step).split('.')[1]?.length || 0;
    minus.type = plus.type = 'button'; minus.tabIndex = plus.tabIndex = -1;
    minus.setAttribute('aria-label', `Decrease ${i.label}`); plus.setAttribute('aria-label', `Increase ${i.label}`);
    input.type = 'number'; input.inputMode = i.type === 'int' ? 'numeric' : 'decimal'; input.step = step; input.min = i.min; input.max = i.max; input.value = inst.p[i.k];
    const apply = (v) => { if (v !== inst.p[i.k]) { inst.p[i.k] = v; inputsChanged(inst); } };
    const fix = (v) => Math.min(i.max, Math.max(i.min, i.type === 'int' ? Math.round(v) : +v.toFixed(dp + 2)));
    input.oninput = () => { const v = input.valueAsNumber; if (Number.isFinite(v) && v >= i.min && v <= i.max) apply(i.type === 'int' ? Math.round(v) : v); };
    input.onchange = () => { const v = input.valueAsNumber; input.value = fix(Number.isFinite(v) ? v : inst.p[i.k]); apply(+input.value); };
    const bump = (s) => () => { const v = fix(inst.p[i.k] + s * step); input.value = v; apply(v); };
    minus.onclick = bump(-1); plus.onclick = bump(1);
    box.append(minus, input, plus);
    return { box, input };
  }
  function styleLine(inst, pl, r) {
    const s = inst.s[pl.k], lb = el('label', 'lb', pl.label), ct = el('div', 'ct');
    const on = sw(s.on, (v) => { s.on = v; styleChanged(inst); levels(inst); }); on.setAttribute('aria-label', `Show ${pl.label}`);
    const wd = el('select'), ds = el('select');
    for (let n = 1; n <= 4; n++) { const o = el('option', '', `${n} px`); o.value = n; wd.append(o); }
    for (const [v, t] of [[0, 'Solid'], [2, 'Dashed'], [1, 'Dotted']]) { const o = el('option', '', t); o.value = v; ds.append(o); }
    wd.value = s.width; ds.value = s.dash; wd.setAttribute('aria-label', `${pl.label} width`); ds.setAttribute('aria-label', `${pl.label} style`);
    wd.onchange = () => { s.width = +wd.value; styleChanged(inst); }; ds.onchange = () => { s.dash = +ds.value; styleChanged(inst); };
    ct.append(swatch(s.color, (c) => { s.color = c; styleChanged(inst); }, `${pl.label} colour`), wd, ds);
    lb.onclick = () => on.click();
    r.append(on, lb, ct);
  }
  function styleFill(inst, f, r) {
    const s = inst.s[f.k], lb = el('label', 'lb', f.label), ct = el('div', 'ct');
    const on = sw(s.on, (v) => { s.on = v; styleChanged(inst); }); on.setAttribute('aria-label', `Show ${f.label}`); lb.onclick = () => on.click();
    const fill = { get: () => s.op, set: (v) => { s.op = v; styleChanged(inst); } };
    if (f.two) ct.append(swatch(s.up, (c) => { s.up = c; styleChanged(inst); }, `${f.label} up colour`, fill), swatch(s.dn, (c) => { s.dn = c; styleChanged(inst); }, `${f.label} down colour`, fill));
    else ct.append(swatch(s.color, (c) => { s.color = c; styleChanged(inst); }, `${f.label} colour`, fill));
    r.append(on, lb, ct);
  }

  /* ---------- start ---------- */
  for (const inst of items) { ensureRow(inst); place(inst); }
  $('indbtn').onclick = openAdd;
  addEventListener('keydown', (e) => { // desktop: "i" opens the indicator list
    if (e.key !== 'i' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,select,dialog[open]') || document.querySelector('dialog[open]')) return;
    e.preventDefault(); openAdd();
  });

  const relabel = () => { for (const o of items) if (o.row) place(o); }; // the status-line settings changed
  /* ---- for the object tree ---- */
  const record = (i) => ({ id: i.id, t: i.type, on: i.on, p: i.p, s: i.s });
  const seriesOf = (inst) => Object.values(inst.ser);
  function reorder(ids) { // the stacking order of the price pane's indicators (back to front); others keep their places
    const want = ids.map((id) => items.find((x) => x.id === id)).filter(Boolean), at = items.map((x, i) => (want.includes(x) ? i : -1)).filter((i) => i >= 0);
    if (want.every((x, k) => items[at[k]] === x)) return;
    want.forEach((x, k) => { items[at[k]] = x; });
    for (const x of items) if (x.row && !x.pane) $('ind-ov').append(x.row);
    head(); save(); window.Tree?.changed();
  }
  const snapshot = () => JSON.stringify(items.map(record));
  function restore(snapped) { // Undo of a removal
    for (const i of items.splice(0)) { destroy(i); i.row?.remove(); }
    for (const r of JSON.parse(snapped)) { const d = I.get(r.t); if (d) items.push(make(d, I.sanitize(d, r, 0), r.on, r.id)); }
    for (const inst of items) { ensureRow(inst); place(inst); }
    reset(); trim(); save();
  }

  return { relabel, reset, tick, feed, flush, legend, open: openAdd, count: () => items.length, items, toggle, remove, settings: openSettings, reorder, snapshot, restore, seriesOf };
})();
