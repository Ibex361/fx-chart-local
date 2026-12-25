'use strict';
/* The chart's Settings dialog, laid out as TradingView's (tabs Symbol, Status line, Scales and lines, Canvas, Alerts, Events; Template,
   Cancel, Ok), and everything that puts the settings on the chart. Changes show at once; Cancel, the cross, Escape and a
   tap outside take them back; only Ok saves ('ap', templates 'apt': synced to the server by store.js).
   Uses the page's globals (chart, cs, candles, st, S, A, prec, TFS, synced, paintBars, setPrecision, legend, quote,
   dayRef, cur, colOf, upAt, volume). Settings and their defaults live in appearance.js.
   Cost: the dialog is built on the first open; lines and watermark exist only while switched on. */
window.Appear = (() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const { read, write } = Store; // 'ap' and 'apt' are synced to the server (store.js)
  const { createTextWatermark } = LightweightCharts;

  /* ================= apply ================= */
  const lineMap = new Map(); // name -> price line
  function setLine(name, price, opts) {
    let l = lineMap.get(name);
    if (price == null) { if (l) { cs.removePriceLine(l); lineMap.delete(name); } return; }
    const o = { price, axisLabelVisible: true, ...opts };
    if (l) l.applyOptions(o); else lineMap.set(name, cs.createPriceLine(o));
  }
  const pl = (color, width, style, title) => ({ color, lineWidth: width, lineStyle: style, title, axisLabelColor: A.split(color).hex });

  /* High and low of the bars on screen. */
  function highLow() {
    let hi = null, lo = null;
    const r = S.highLow && candles.length && chart.timeScale().getVisibleLogicalRange();
    if (r) for (let i = Math.max(0, Math.ceil(r.from)), n = Math.min(candles.length - 1, Math.floor(r.to)); i <= n; i++) {
      if (hi === null || candles[i].high > hi) hi = candles[i].high;
      if (lo === null || candles[i].low < lo) lo = candles[i].low;
    }
    setLine('high', hi, pl(S.highLowColor, S.highLowWidth, S.highLowStyle, 'High'));
    setLine('low', lo, pl(S.highLowColor, S.highLowWidth, S.highLowStyle, 'Low'));
  }
  let ba = null; // the newest bid / ask and the source|symbol they belong to
  function bidAsk() {
    const on = S.bidAsk && ba && ba.k === `${st.src}|${st.sym}` && candles.length && !window.Replay?.on();
    setLine('bid', on && ba.b > 0 ? ba.b : null, pl(S.bidColor, S.bidAskWidth, S.bidAskStyle, 'Bid'));
    setLine('ask', on && ba.a > 0 ? ba.a : null, pl(S.askColor, S.bidAskWidth, S.bidAskStyle, 'Ask'));
  }
  function lines() {
    const ref = S.prevDay && synced && candles.length ? dayRef() : null;
    setLine('prev', ref ? ref.close : null, pl(S.prevDayColor, S.prevDayWidth, S.prevDayStyle, 'Prev close'));
    highLow(); bidAsk();
  }
  function quoteIn(m) { ba = { k: `${m.src}|${m.s}`, b: m.b, a: m.a }; if (S.bidAsk) bidAsk(); }

  /* The last-price line and its axis tag. '' follows the last bar; with the body hidden the bar has no fill of its own. */
  let lastPlc = null;
  function priceColor() {
    const L = candles.length - 1;
    const c = S.priceLineColor || (L >= 0 && (!S.body || S.prevClose) ? A.split(colOf(upAt(L))).hex : '');
    if (c !== lastPlc) cs.applyOptions({ priceLineColor: (lastPlc = c) });
  }

  let wm = null, wmKey = '';
  function watermark() {
    const name = window.describeSym?.(key(st.sym)) || '';
    const k = S.watermark ? `${st.sym}|${st.tf}|${S.watermarkColor}|${name}` : '';
    if (k === wmKey) return;
    wmKey = k;
    wm?.detach(); wm = null;
    if (k) wm = createTextWatermark(chart.panes()[0], { horzAlign: 'center', vertAlign: 'center', lines: [
      { text: `${st.sym}, ${st.tf}`, color: S.watermarkColor, fontSize: 44, fontStyle: 'bold' },
      ...(name ? [{ text: name, color: S.watermarkColor, fontSize: 22 }] : []),
    ] });
  }

  const css = el('style'); document.head.append(css);
  function statusLine() {
    const bg = S.statusBg ? A.join(S.bg, 1 - S.statusBgTransparency / 100) : 'transparent';
    css.textContent = `#wrap{--lbg:${bg}}#chart .pl,#ind-ov .ir{background:var(--lbg)}#ind-ov .ir,#chart .pl .ir{border-radius:3px}`
      + (S.logo ? '' : '#l-logo{display:none}')
      + (S.indTitles ? '' : '.ir .in{display:none}') + (S.indValues ? '' : '.ir .iv{display:none}')
      + (S.navButtons === 'never' ? '#jl,#jl-tip{display:none!important}' : '')
      + (S.navButtons === 'hover' ? '@media (hover:hover){#wrap:not(:hover) #jl{opacity:0}}' : '');
  }

  /* Put the settings on the chart. prev = what is on it now (null on the first run). */
  function apply(next, prev) {
    S = next;
    const changed = (...k) => !prev || k.some((x) => prev[x] !== S[x]);
    chart.applyOptions({ ...A.chartOptions(S),
      localization: { timeFormatter: (t) => A.timeLabel(S, t, TFS[st.tf]) },
      timeScale: { borderColor: S.lineColor, tickMarkFormatter: (t, type) => A.tickLabel(S, t, type, TFS[st.tf]) } });
    cs.applyOptions(A.seriesOptions(S)); window.Tree?.seriesOptions();
    if (changed('alertLines', 'alertColor', 'alertsOnlyActive')) window.Alerts?.restyle(); // the alert lines and marks follow the Alerts tab
    if (prev && changed('econEvents', 'timezone', 'dateFormat', 'hours')) window.Econ?.settings();
    if (changed('marginTop', 'marginBottom')) cs.priceScale().applyOptions({ scaleMargins: { top: S.marginTop / 100, bottom: S.marginBottom / 100 } });
    if (prev && changed('rightBars')) chart.timeScale().applyOptions({ rightOffset: S.rightBars }); // moves the view to the newest bar, so only when changed
    $('wrap').classList.toggle('light', A.isLight(S.bg));
    document.documentElement.style.setProperty('--chart-bg', S.bg);
    $('wrap').style.background = S.bg;
    statusLine();
    if (changed('indArgs')) window.Ind?.relabel();
    if (cur()) volume();
    if (!candles.length) return;
    if (changed('precision')) { setPrecision(); if (prev) { window.Ind?.reset(); window.Alerts?.refresh(); } }
    if (changed('prevClose', 'body', 'up', 'down', 'borders', 'borderUp', 'borderDown', 'wick', 'wickUp', 'wickDown')) paintBars();
    refresh();
  }
  function refresh() { // what depends on the bars, the symbol or the timeframe
    priceColor(); watermark(); lines(); legend(); qKey = ''; quote();
  }
  const bars = () => { priceColor(); watermark(); lines(); };
  const tick = () => { priceColor(); if (S.highLow) highLow(); };
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => S.highLow && highLow());

  /* ================= dialog ================= */
  const svg = (d) => `<svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const X = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const CHEV = '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>';

  /* Rows: ['h', heading] ['check', key, label] ['row', label, controls, checkKey] */
  const color = (k, label, o = {}) => ({ t: 'color', k, label, ...o });
  const select = (k, label, options, o = {}) => ({ t: 'select', k, label, options, ...o });
  const number = (k, label, unit) => ({ t: 'number', k, label, unit });
  const lineCtl = (k, label, w, y) => color(k, label, { width: w, style: y });
  const zoneName = (z) => z === 'local' ? 'Local time' : z === 'UTC' ? 'UTC' : z.split('/').pop().replace(/_/g, ' ');
  const zones = () => { const now = Date.now() / 1000; return A.TIMEZONES.map((z) => [z, z === 'UTC' ? 'UTC' : `${A.offsetLabel(z, now)} ${zoneName(z)}`]); };
  const sample = () => A.parts(Date.UTC(1997, 8, 29, 12) / 1000, 'UTC');

  const TABS = [
    { id: 'symbol', name: 'Symbol', icon: svg('<path d="M9 8v12M9 5v3M9 20v3M19 8v10M19 4v4M19 18v5"/><rect x="7" y="8" width="4" height="12"/><rect x="17" y="8" width="4" height="10"/>'), rows: () => [
      ['h', 'Candles'],
      ['check', 'prevClose', 'Color bars based on previous close'],
      ['row', 'Body', [color('up', 'Up body'), color('down', 'Down body')], 'body'],
      ['row', 'Borders', [color('borderUp', 'Up border'), color('borderDown', 'Down border')], 'borders'],
      ['row', 'Wick', [color('wickUp', 'Up wick'), color('wickDown', 'Down wick')], 'wick'],
      ['h', 'Data modification'],
      ['row', 'Precision', [select('precision', 'Precision', [['default', 'Default'], ...['0', '1', '2', '3', '4', '5', '6', '7', '8'].map((n) => [n, n === '0' ? '1' : `1/1${'0'.repeat(+n)}`])])]],
      ['row', 'Timezone', [select('timezone', 'Timezone', zones())]],
    ] },
    { id: 'status', name: 'Status line', icon: svg('<path d="M5 8h18M5 14h18M5 20h11"/>'), rows: () => [
      ['h', 'Symbol'],
      ['check', 'logo', 'Logo'],
      ['row', 'Title', [select('titleMode', 'Title', [['description', 'Description'], ['ticker', 'Ticker'], ['both', 'Ticker and description']])]],
      ['check', 'marketStatus', 'Open market status'],
      ['check', 'barChange', 'Bar change values'],
      ['check', 'statusVolume', 'Volume'],
      ['check', 'lastDay', 'Last day change values'],
      ['h', 'Indicators'],
      ['check', 'indTitles', 'Titles'],
      ['check', 'indArgs', 'Inputs', { sub: true }],
      ['check', 'indValues', 'Values'],
      ['row', 'Background', [{ t: 'range', k: 'statusBgTransparency', label: 'Background transparency' }], 'statusBg'],
    ] },
    { id: 'scales', name: 'Scales and lines', icon: svg('<path d="M20 4v20M20 8h4M20 14h4M20 20h4M4 18l5-6 4 3 4-7"/>'), rows: () => [
      ['h', 'Price scale'],
      ['check', 'noOverlap', 'No overlapping labels'],
      ['h', 'Price labels & lines'],
      ['check', 'symbolLabel', 'Symbol last price label'],
      ['row', 'Symbol last price line', [lineCtl('priceLineColor', 'Price line', 'priceLineWidth', 'priceLineStyle')], 'priceLine'],
      ['check', 'countdown', 'Countdown to bar close'],
      ['row', 'Previous day close', [lineCtl('prevDayColor', 'Previous day close', 'prevDayWidth', 'prevDayStyle')], 'prevDay'],
      ['row', 'High and low', [lineCtl('highLowColor', 'High and low', 'highLowWidth', 'highLowStyle')], 'highLow'],
      ['row', 'Bid and ask', [lineCtl('bidColor', 'Bid', 'bidAskWidth', 'bidAskStyle'), lineCtl('askColor', 'Ask', 'bidAskWidth', 'bidAskStyle')], 'bidAsk'],
      ['h', 'Time scale'],
      ['check', 'dayOfWeek', 'Day of week on labels'],
      ['row', 'Date format', [select('dateFormat', 'Date format', A.DATE_FORMATS.map((f) => [f, A.date(sample(), f, draft.dayOfWeek)]))]],
      ['row', 'Time hours format', [select('hours', 'Time hours format', [['24', '24-hours'], ['12', '12-hours']])]],
    ] },
    { id: 'canvas', name: 'Canvas', icon: svg('<path d="M5 23l3-1L22 8a2.1 2.1 0 0 0-3-3L5.500 18.500z"/><path d="M17 7l3 3"/>'), rows: () => [
      ['h', 'Chart basic styles'],
      ['row', 'Background', [select('bgType', 'Background type', [['solid', 'Solid'], ['gradient', 'Gradient']]), color('bg', 'Background'), ...(draft.bgType === 'gradient' ? [color('bg2', 'Background, bottom')] : [])]],
      ['row', 'Grid lines', [select('grid', 'Grid lines', [['both', 'Vert and horz'], ['vert', 'Vert'], ['horz', 'Horz'], ['none', 'None']]), color('vertGrid', 'Vertical grid lines'), color('horzGrid', 'Horizontal grid lines')]],
      ['row', 'Pane separators', [color('separator', 'Pane separators')]],
      ['row', 'Crosshair', [lineCtl('crossColor', 'Crosshair', 'crossWidth', 'crossStyle')]],
      ['row', 'Watermark', [color('watermarkColor', 'Watermark')], 'watermark'],
      ['h', 'Scales'],
      ['row', 'Text', [color('textColor', 'Scale text'), select('fontSize', 'Scale text size', [10, 11, 12, 14, 16, 20, 24].map((n) => [n, String(n)]))]],
      ['row', 'Lines', [color('lineColor', 'Scale lines')]],
      ['h', 'Buttons'],
      ['row', 'Navigation', [select('navButtons', 'Navigation buttons', [['hover', 'Visible on mouse over'], ['always', 'Always visible'], ['never', 'Always invisible']])]],
      ['h', 'Margins'],
      ['row', 'Top', [number('marginTop', 'Top margin', '%')]],
      ['row', 'Bottom', [number('marginBottom', 'Bottom margin', '%')]],
      ['row', 'Right', [number('rightBars', 'Right margin', 'bars')]],
    ] },
    { id: 'alerts', name: 'Alerts', icon: svg('<path d="M7 20h14l-2-3v-5.500a5 5 0 0 0-10 0V17z"/><path d="M12 23a2 2 0 0 0 4 0"/>'), rows: () => [
      ['h', 'Chart line visibility'],
      ['row', 'Alert lines', [color('alertColor', 'Alert lines')], 'alertLines'],
      ['check', 'alertsOnlyActive', 'Only active alerts'],
      ['h', 'Notifications'],
      ['row', 'Alert volume', [{ t: 'range', k: 'alertVolume', label: 'Alert volume' }]],
      ['check', 'alertAutoHide', 'Automatically hide toasts'],
    ] },
    { id: 'events', name: 'Events', icon: svg('<rect x="5" y="6" width="18" height="17" rx="2"/><path d="M5 11h18M10 4v4M18 4v4M10 15.500h2M16 15.500h2M10 19h2M16 19h2"/>'), rows: () => [
      ['h', 'Events'],
      ['check', 'econEvents', 'Economic events'],
    ] },
    /* Read-only: how full this browser's cache is (store.js). It has no setting, so it never touches the draft. */
    { id: 'storage', name: 'Storage', icon: svg('<ellipse cx="14" cy="8" rx="8" ry="3"/><path d="M6 8v12c0 1.700 3.600 3 8 3s8-1.300 8-3V8M6 14c0 1.700 3.600 3 8 3s8-1.300 8-3"/>'), draw: () => {
      const vals = {};
      const line = (label, id) => {
        const r = el('div', 'cfg-r'), l = el('div', 'cfg-l', label), c = el('div', 'cfg-ctl'), v = el('span', '', '…');
        l.style.cursor = 'default'; vals[id] = v; c.append(v); r.append(l, c); return r;
      };
      const note = el('div', 'cfg-r', 'Drawings, alerts and settings are also kept on the server. If the browser cache fills up, the oldest drawing boards are dropped from it and read back from the server when opened.');
      note.style.cssText = 'color:var(--mut);font-size:12px;padding:8px 0';
      const out = [el('div', 'cfg-hd', 'This browser'), line('Settings and drawings cache', 'cache'), line('Drawing boards cached', 'boards'), line('Saved bars', 'bars'), line('Whole site', 'site'), line('Protected from clearing', 'persist'), note];
      Store.usage().then((u) => {
        if (tab !== 'storage' || !dlg || !dlg.open) return;
        const pct = Math.round((u.used / u.limit) * 100);
        vals.cache.textContent = `${u.fmt(u.used)} of ${u.fmt(u.limit)} (${pct}%)${u.held ? `, ${u.held} kept in memory only` : ''}`;
        if (pct >= 80 || u.held) vals.cache.style.color = '#f23645';
        vals.boards.textContent = String(u.boards);
        vals.bars.textContent = u.bars == null ? 'Not reported' : u.fmt(u.bars);
        vals.site.textContent = u.site ? `${u.fmt(u.site.used)} of ${u.fmt(u.site.quota)}` : 'Not reported';
        vals.persist.textContent = u.persisted === true ? 'Yes' : u.persisted === false ? 'No: the browser may clear it when space is low' : 'Not reported';
      });
      return out;
    } },
  ];

  /* TradingView's dark dialog: #1f1f1f card, neutral greys, white primary button and checkboxes. */
  const DCSS = `
dialog.cfg{--ln:#4a4a4a;--fg:#dbdbdb;--mut:#8c8c8c;width:min(720px,calc(100vw - 24px));height:min(640px,calc(100dvh - 32px));max-width:none;max-height:none;margin:auto;padding:0;border:0;border-radius:8px;background:#1f1f1f;color:var(--fg);font:14px/1.3 system-ui,sans-serif;box-shadow:0 8px 24px #0009;overflow:hidden}
dialog.cfg[open]{display:flex;flex-direction:column}
dialog.cfg::backdrop{background:#00000059}
.cfg button,.cfg select,.cfg input{font:inherit;color:var(--fg);-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.cfg :focus-visible{outline:2px solid #2962ff;outline-offset:1px}
.cfg-h{display:flex;align-items:center;justify-content:space-between;flex:none;height:64px;padding:0 14px 0 20px;border-bottom:1px solid #3d3d3d}
.cfg-h h2{margin:0;font-size:20px;font-weight:600}
.cfg-x{width:34px;height:34px;display:grid;place-items:center;padding:0;border:0;border-radius:8px;background:none}
.cfg-x:hover,.cfg-tab:hover,.cfg-tb:hover,.cfg-b:hover{background:#2e2e2e}
.cfg-m{display:flex;flex:1;min-height:0}
.cfg-tabs{flex:none;width:210px;overflow-y:auto;padding:8px 0;border-right:1px solid #3d3d3d}
.cfg-tab{display:flex;align-items:center;gap:10px;width:100%;height:46px;padding:0 14px;border:0;border-radius:0;background:none;text-align:left;white-space:nowrap}
.cfg-tab svg{flex:none}.cfg-tab[aria-selected=true]{background:#2e2e2e}
.cfg-c{flex:1;min-width:0;overflow-y:auto;overscroll-behavior:contain;padding:6px 20px 14px}
.cfg-hd{margin:16px 0 6px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--mut)}
.cfg-r{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;min-height:46px}
.cfg-r.sub{padding-left:28px}
.cfg .cfg-l{display:flex;align-items:center;justify-content:flex-start;gap:10px;flex:1 1 130px;min-width:0;margin:0;cursor:pointer}
.cfg-ctl{display:flex;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:8px;flex:0 1 250px}
.cfg-r input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:none;width:18px;height:18px;margin:0;border:1px solid #707070;border-radius:4px;background:none;cursor:pointer}
.cfg-r input[type=checkbox]:checked{border-color:#dbdbdb;background:#dbdbdb url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18' fill='none' stroke='%230f0f0f' stroke-width='2'%3E%3Cpath d='M4 9.5l3.200 3L14 5.800'/%3E%3C/svg%3E") center/16px no-repeat}
.cfg-sw{flex:none;width:34px;height:34px;padding:3px;border:1px solid var(--ln);border-radius:6px;background:none;cursor:pointer}
.cfg-sw i{display:block;width:100%;height:100%;border-radius:3px;background:repeating-conic-gradient(#555 0 25%,#777 0 50%) 0 0/8px 8px;overflow:hidden}
.cfg-sw i b{display:block;width:100%;height:100%}
.cfg select,.cfg input[type=number]{height:34px;border:1px solid var(--ln);border-radius:6px;background:#1f1f1f;padding:0 8px}
.cfg select{max-width:100%;min-width:110px}.cfg input[type=number]{width:80px}
.cfg input[type=range]{width:160px;accent-color:#dbdbdb}
.cfg-u{color:var(--mut)}
.cfg [data-off]{opacity:.4;pointer-events:none}
.cfg-f{display:flex;align-items:center;gap:10px;flex:none;padding:14px 20px;border-top:1px solid #3d3d3d;position:relative}
.cfg-f .grow{flex:1}
.cfg-tb,.cfg-b{height:36px;padding:0 14px;border:1px solid var(--ln);border-radius:8px;background:none;cursor:pointer}
.cfg-tb{display:flex;align-items:center;gap:8px}
.cfg-ok,.cfg-ok:hover{border-color:#f2f2f2;background:#f2f2f2}.cfg .cfg-ok{color:#0f0f0f;min-width:64px}
.cfg-tm{position:absolute;left:20px;bottom:56px;z-index:1;width:min(260px,calc(100% - 40px));max-height:300px;overflow-y:auto;padding:6px 0;border-radius:8px;background:#1f1f1f;box-shadow:0 2px 12px #000c,0 0 0 1px #3d3d3d}
.cfg-tm button{display:flex;align-items:center;width:100%;min-height:36px;padding:0 14px;border:0;background:none;text-align:left}
.cfg-tm button:hover{background:#2e2e2e}
.cfg-tm .it{display:flex}.cfg-tm .it button:first-child{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.cfg-tm .it button+button{width:40px;justify-content:center;color:var(--mut)}
.cfg-tm hr{border:0;border-top:1px solid #3d3d3d;margin:6px 0}
.cfg-tm form{display:flex;gap:6px;padding:4px 10px}.cfg-tm input{flex:1;min-width:0;height:32px;padding:0 8px;border:1px solid var(--ln);border-radius:6px;background:#1f1f1f}.cfg-tm form button{width:auto;border:1px solid var(--ln);border-radius:6px;min-height:32px}
@media (max-width:620px){
  dialog.cfg{width:100vw;height:100dvh;border-radius:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
  .cfg-tabs{width:52px}.cfg-tab{justify-content:center;padding:0}.cfg-tab span{display:none}
  .cfg-c{padding:4px 12px 12px}.cfg-h{height:54px}.cfg-ctl{flex-basis:auto}.cfg-f{padding:10px 12px}.cfg-tm{left:12px;bottom:52px}
}`;

  let dlg, body, tabsEl, menu, title, draft = null, saved = null, tab = 'symbol';

  function set(k, v) {
    const next = A.sanitize({ ...draft, [k]: v }), prev = draft;
    draft = next;
    apply(next, prev);
  }

  function control(c) {
    if (c.t === 'color') {
      const b = el('button', 'cfg-sw'); b.type = 'button'; b.dataset.k = c.k; b.setAttribute('aria-label', `${c.label} color`); b.title = c.label;
      const chip = el('b'), i = el('i'); i.append(chip); b.append(i);
      const shown = () => draft[c.k] || colOf(candles.length ? upAt(candles.length - 1) : true); // '' follows the last bar
      chip.style.background = shown();
      b.onclick = () => {
        const { hex, a } = A.split(shown());
        ColorPicker.open({
          title: c.label, color: hex, opacity: a,
          onChange: (h, o) => { set(c.k, A.join(h, o)); chip.style.background = draft[c.k]; },
          ...(c.width && { width: draft[c.width], onWidth: (w) => set(c.width, w), lineStyle: draft[c.style], onLineStyle: (n) => set(c.style, n) }),
        });
      };
      return [b];
    }
    if (c.t === 'select') {
      const s = el('select'); s.dataset.k = c.k; s.setAttribute('aria-label', c.label);
      for (const [v, text] of c.options) { const o = el('option', '', text); o.value = v; s.append(o); }
      s.value = draft[c.k];
      s.onchange = () => { set(c.k, typeof A.DEFAULTS[c.k] === 'number' ? +s.value : s.value); if (c.k === 'bgType') render(c.k); };
      return [s];
    }
    if (c.t === 'number') {
      const n = el('input'); n.type = 'number'; n.dataset.k = c.k; n.inputMode = 'numeric'; n.min = 0; n.step = 1; n.value = draft[c.k]; n.setAttribute('aria-label', c.label);
      n.oninput = () => { if (n.value !== '' && Number.isFinite(n.valueAsNumber)) set(c.k, n.valueAsNumber); };
      n.onchange = () => { n.value = draft[c.k]; };
      return [n, el('span', 'cfg-u', c.unit)];
    }
    const r = el('input'); r.type = 'range'; r.min = 0; r.max = 100; r.dataset.k = c.k; r.value = draft[c.k]; r.setAttribute('aria-label', c.label);
    r.oninput = () => set(c.k, +r.value);
    return [r];
  }
  function checkbox(k) {
    const c = el('input'); c.type = 'checkbox'; c.checked = draft[k]; c.dataset.k = k;
    c.onchange = () => { set(k, c.checked); render(k); };
    return c;
  }
  function render(focus) {
    const def = TABS.find((t) => t.id === tab), y = body.scrollTop, frag = document.createDocumentFragment();
    if (def.draw) frag.append(...def.draw());
    else for (const [type, a, b, c] of def.rows()) {
      if (type === 'h') { frag.append(el('div', 'cfg-hd', a)); continue; }
      const row = el('div', 'cfg-r'), label = el('label', 'cfg-l');
      if (type === 'check') { if (c?.sub) row.classList.add('sub'); label.append(checkbox(a), el('span', '', b)); row.append(label); }
      else {
        if (c) label.append(checkbox(c));
        label.append(el('span', '', a));
        const ctl = el('div', 'cfg-ctl'); for (const x of b) ctl.append(...control(x));
        if (c && !draft[c]) ctl.setAttribute('data-off', '');
        row.append(label, ctl);
      }
      frag.append(row);
    }
    body.replaceChildren(frag);
    body.scrollTop = y;
    for (const t of tabsEl.children) t.setAttribute('aria-selected', String(t.dataset.id === tab));
    if (focus) body.querySelector(`[data-k="${focus}"]`)?.focus({ preventScroll: true });
  }

  /* ---------- templates ---------- */
  const templates = () => { const t = read('apt', []); return Array.isArray(t) ? t.filter((x) => x && typeof x.n === 'string') : []; };
  const closeMenu = () => { menu.hidden = true; title.setAttribute('aria-expanded', 'false'); };
  function useSettings(v) { const prev = draft; draft = A.sanitize(v); apply(draft, prev); render(); closeMenu(); }
  function openMenu() {
    const items = [];
    const btn = (text, on) => { const b = el('button', '', text); b.type = 'button'; b.onclick = on; return b; };
    items.push(btn('Apply defaults', () => useSettings(A.DEFAULTS)));
    items.push(btn('Save as…', () => {
      const f = el('form'), i = el('input'), ok = el('button', '', 'Save');
      i.placeholder = 'Template name'; i.maxLength = 40; i.setAttribute('aria-label', 'Template name'); ok.type = 'submit';
      f.onsubmit = (e) => {
        e.preventDefault();
        const n = i.value.trim(); if (!n) return i.focus();
        write('apt', [...templates().filter((t) => t.n !== n), { n, s: draft }].slice(-20));
        closeMenu();
      };
      f.append(i, ok); menu.replaceChildren(f); i.focus();
    }));
    const list = templates();
    if (list.length) items.push(el('hr'));
    for (const t of list) {
      const row = el('div', 'it'), del = btn('×', (e) => { e.stopPropagation(); write('apt', templates().filter((x) => x.n !== t.n)); openMenu(); });
      del.setAttribute('aria-label', `Delete template ${t.n}`);
      row.append(btn(t.n, () => useSettings(t.s)), del); items.push(row);
    }
    menu.replaceChildren(...items); menu.hidden = false; title.setAttribute('aria-expanded', 'true');
  }

  /* ---------- open / close ---------- */
  function build() {
    const s = el('style'); s.textContent = DCSS; document.head.append(s);
    dlg = el('dialog', 'cfg'); dlg.setAttribute('aria-labelledby', 'cfg-t');
    dlg.innerHTML = `<div class="cfg-h"><h2 id="cfg-t">Settings</h2><button type="button" class="cfg-x" data-cancel aria-label="Close" autofocus>${X}</button></div>
<div class="cfg-m"><div class="cfg-tabs" role="tablist" aria-orientation="vertical"></div><div class="cfg-c" role="tabpanel"></div></div>
<div class="cfg-f"><button type="button" class="cfg-tb" aria-haspopup="true" aria-expanded="false">Template ${CHEV}</button><span class="grow"></span><button type="button" class="cfg-b" data-cancel>Cancel</button><button type="button" class="cfg-b cfg-ok">Ok</button><div class="cfg-tm" hidden></div></div>`;
    body = dlg.querySelector('.cfg-c'); tabsEl = dlg.querySelector('.cfg-tabs'); menu = dlg.querySelector('.cfg-tm'); title = dlg.querySelector('.cfg-tb');
    for (const t of TABS) {
      const b = el('button', 'cfg-tab'); b.type = 'button'; b.dataset.id = t.id; b.setAttribute('role', 'tab'); b.title = t.name; b.setAttribute('aria-label', t.name);
      b.innerHTML = t.icon; b.append(el('span', '', t.name));
      b.onclick = () => { tab = t.id; closeMenu(); body.scrollTop = 0; render(); };
      tabsEl.append(b);
    }
    title.onclick = () => (menu.hidden ? openMenu() : closeMenu());
    dlg.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('.cfg-tm, .cfg-tb')) closeMenu(); });
    let down = null; // a press that started outside; a drag that ends outside must not discard the changes
    dlg.addEventListener('pointerdown', (e) => { down = e.target; });
    dlg.addEventListener('click', (e) => { if (e.target === dlg && down === dlg) dlg.close(); });
    for (const b of dlg.querySelectorAll('[data-cancel]')) b.onclick = () => dlg.close();
    dlg.querySelector('.cfg-ok').onclick = () => { saved = draft; write('ap', draft); dlg.close(); };
    dlg.addEventListener('close', () => { // anything but Ok puts the chart back
      if (draft !== saved) apply(saved, draft);
      draft = saved = null;
    });
    document.body.append(dlg);
  }
  function open() {
    if (!dlg) build();
    if (dlg.open) return;
    draft = saved = S;
    closeMenu(); render(); body.scrollTop = 0; dlg.showModal();
  }

  $('sc-s').onclick = open;
  /* A double-click with the mouse on a candle opens the settings, as on TradingView. Touch is left to the chart. */
  $('chart').addEventListener('dblclick', (e) => {
    if (e.sourceCapabilities?.firesTouchEvents || !candles.length) return;
    const r = $('chart').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const d = window.Draw, ds = d?.state(); if (ds && (ds.tool || ds.draft || d.pick(x, y, false))) return; // the clicks belong to a drawing
    const i = chart.timeScale().coordinateToLogical(x), c = i === null ? null : candles[Math.round(i)];
    if (!c) return;
    const top = cs.priceToCoordinate(c.high), bottom = cs.priceToCoordinate(c.low);
    if (top !== null && bottom !== null && y >= top - 4 && y <= bottom + 4) open();
  });

  apply(S, null);
  /* One setting changed from outside the dialog (the chart's right-click menu), saved like the dialog's OK */
  function setting(k, v) {
    const prev = S, next = A.sanitize({ ...S, [k]: v });
    if (next[k] === prev[k]) return;
    write('ap', next); apply(next, prev);
    if (dlg?.open) { draft = saved = next; render(); }
  }
  return { open, lines, bars, tick, quote: quoteIn, refresh, set: setting };
})();
