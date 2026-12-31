'use strict';
/* Alerts UI, modelled on TradingView's Supercharts (research and decisions: alerts_ui in chart_project_rules_and_context.json).
   - Ways in: the + that follows the cursor beside the price scale (of the chart or of an indicator's pane), right-click with
     a mouse ("Add alert on EURUSD at 1.10623", "Add alert on RSI 14 at 63.20"; a long press on a phone does nothing), the bell
     in an indicator's legend row, Alt+A, the Alerts panel. All of them open the Create alert dialog (Settings, Message, Notifications).
   - Conditions, operators and triggers are TradingView's; their model is alert-rules.js. A plain price level with Only once or
     Once per minute is saved as the price alert it always was; anything else is saved with `conds`.
   - On the chart: a dashed line and a bell mark per active alert. Drag the mark to move the alert (a second finger cancels:
     it is a zoom), double-click or double tap edits, tap or right-click opens the menu. A fired alert's mark blinks.
   - The panel is TradingView's manager: status text, stop / restart / edit / delete, sorting, and the Log of firings.
   Every control here sits in the .al-ui layer, which the drawing tools never hit-test, and touches are read on the window in
   the capture phase, ahead of the drawing layer, so a drawing under the finger or the + can never block an alert.
   Uses the page's globals (chart, cs, st, S, api, toast ...). All user text goes through textContent. */
window.Alerts = (() => {
  const el = (tag, cls, text, on) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '', onclick: on || null });
  const svg = (d, w = 18, vb = '0 0 24 24', sw = 1.8) => `<svg viewBox="${vb}" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const icon = (name, w) => (name === 'alarm' ? svg(I.alarm, w, '-0.9 -0.9 25.8 25.8', 1.3) : svg(I[name], w));
  const I = {
    tree: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>',
    bell: '<path d="M6 17h12l-1.5-2V10a4.5 4.5 0 0 0-9 0v5z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    /* the circled plus of TradingView's + chip, and its "Add alert" alarm clock (measured from its Android screenshots) */
    cplus: '<circle cx="12" cy="12" r="10.4" stroke-width="1.2"/><path d="M12 7.2v9.6M7.2 12h9.6" stroke-width="1.2"/>',
    alarm: '<path d="M21.36 12A9.8 9.8 0 1 0 11.56 21.8"/><path d="M11.56 5.8V12.2H7.3"/><path d="M0 5.8L4.9 0.7M23.1 5.3L18.2 0.7"/><path d="M18.7 14.2V24M13.8 19.1H23.6"/>',
    edit: '<path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8l1-12M9 7V4.5h6V7"/>',
    stop: '<path d="M9 5v14M15 5v14"/>',
    play: '<path d="M8 5l11 7-11 7z"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    sort: '<path d="M8 5v14M5 16l3 3 3-3M16 19V5M13 8l3-3 3 3"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  };
  const OP = { cross: 'Crossing', up: 'Crossing Up', down: 'Crossing Down' }, R = AlertRules;
  /* TradingView's alert states and their colours */
  const STATUS = { active: ['Active', '#089981'], triggered: ['Stopped — Triggered', '#f57c00'], paused: ['Stopped manually', '#8c8c8c'], expired: ['Stopped — Expired', '#f23645'], throttled: ['Stopped — Triggered too often', '#f57c00'] };
  const SORTS = {
    ticker: ['Ticker', (a, b) => a.symbol.localeCompare(b.symbol)],
    name: ['Name', (a, b) => (a.name || a.symbol).localeCompare(b.name || b.symbol)],
    message: ['Message', (a, b) => (a.message || '').localeCompare(b.message || '')],
    created: ['Date created', (a, b) => (b.created || 0) - (a.created || 0)],
    triggered: ['Time triggered', (a, b) => (b.firedAt || 0) - (a.firedAt || 0)],
  };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => Store.save(k, JSON.stringify(v)); // store.js: survives a full browser quota
  const dtf = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const fine = matchMedia('(pointer: fine)').matches; // a mouse: shortcut hints make sense
  const BAR = '#2e2e2e', LINE = '#3d3d3d';

  document.head.append(el('style', '', `
#main{display:flex;flex:1;min-height:0;flex-direction:column}
#ap{display:none;flex-direction:column;height:46%;border-top:1px solid ${LINE};background:#1f1f1f;color:#dbdbdb;--mut:#8c8c8c;--ln:${LINE}}
#ap.open{display:flex}
@media (min-width:760px){#main{flex-direction:row}#ap{height:auto;width:340px;border:0;border-left:1px solid ${LINE}}}
#ap button{font:inherit;color:inherit;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.al-h{display:flex;align-items:center;gap:2px;flex:none;height:48px;padding:0 6px 0 14px}.al-h b{flex:1;font-size:16px;font-weight:600}
.al-ib{display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:6px;background:none;cursor:pointer}.al-ib:hover{background:${BAR}}
.al-tabs{display:flex;gap:6px;flex:none;padding:0 10px;border-bottom:1px solid ${LINE}}
.al-tabs button{height:34px;padding:0 6px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--mut);cursor:pointer}
.al-tabs button[aria-selected=true]{color:#dbdbdb;border-bottom-color:#dbdbdb}
#al-list{flex:1;overflow:auto;overscroll-behavior:contain}
.al-row{display:flex;align-items:center;gap:2px;padding:8px 4px 8px 14px;border-bottom:1px solid #2a2a2a;cursor:pointer;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none}
.al-row:hover{background:#262626}.al-row.off .al-ri{opacity:.75}
.al-ri{flex:1;min-width:0}.al-ri>*{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.al-ri b{font-weight:600}.al-ri .c{margin-left:6px;font-weight:400;color:#b8b8b8}
.al-st{margin-top:1px;font-size:12px}.al-sub{margin-top:1px;font-size:12px;color:var(--mut)}
.al-row .al-ib{width:32px;height:32px;color:#b8b8b8}.al-row .al-ib:hover{color:#fff}
.al-f{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:none;padding:8px 10px;border-bottom:1px solid ${LINE}}
.al-f input{flex:1;min-width:0;height:30px;padding:0 10px;border:1px solid ${LINE};border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:13px}
.al-f input:focus{outline:0;border-color:#2962ff}
#ap .al-pill{height:28px;padding:0 10px;border:1px solid ${LINE};border-radius:6px;background:none;font-size:12px;white-space:nowrap;cursor:pointer}
#ap .al-pill[aria-pressed=true]{background:#f2f2f2;border-color:#f2f2f2;color:#0f0f0f}
.al-seg{display:flex;gap:4px;width:100%}
.al-n{display:flex;justify-content:center;align-items:center;gap:8px;padding:10px;font-size:12px;color:var(--mut)}
.al-empty{padding:28px 20px;text-align:center;color:var(--mut)}
#al-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4;--alc:#f5a623}
.al-ui{pointer-events:auto}
.al-mk{position:absolute;width:40px;height:40px;margin-top:-20px;display:grid;place-items:center;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:ns-resize}
.al-chip{display:grid;place-items:center;width:22px;height:22px;color:var(--alc);filter:drop-shadow(0 0 1px var(--chart-bg,#0f0f0f)) drop-shadow(0 0 2px var(--chart-bg,#0f0f0f));transition:transform .1s}
.al-chip svg{display:block;fill:currentColor;stroke:currentColor;stroke-width:1.4}
#al-layer.touch .al-mk{pointer-events:none} /* fingers land on the chart itself, so a pinch always reaches it; a drag is taken over below */
.al-mk:hover .al-chip,.al-mk.drag .al-chip{transform:scale(1.12)}
.al-mk.blink .al-chip{animation:al-blink .5s steps(2,jump-none) infinite}
@keyframes al-blink{50%{opacity:.2}}
#al-plus{position:absolute;display:none;place-items:center;padding:0;border:0;border-radius:3px 0 0 3px;background:#3d3d3d;color:#fff;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#al-plus::before{content:'';position:absolute;inset:-6px 0 -6px -10px} /* the grab area is larger than the chip: TradingView's chip is small, a finger is not */
#al-plus svg{display:block}
@media (hover:hover){#al-plus:hover{filter:brightness(1.25)}}#al-plus:active{filter:brightness(1.4)}
#al-pops{position:fixed;z-index:25;top:calc(env(safe-area-inset-top,0px) + 8px);left:50%;transform:translateX(-50%);display:flex;flex-direction:column;gap:6px;width:min(360px,calc(100vw - 16px));pointer-events:none}
.al-pop{display:flex;gap:10px;align-items:flex-start;padding:10px 6px 10px 12px;border-radius:6px;border-left:3px solid #f5a623;background:#1f1f1f;color:#dbdbdb;box-shadow:0 2px 12px #000c;font:13px/1.35 system-ui,sans-serif;pointer-events:auto}
.al-pop>i{color:#f5a623;margin-top:1px}.al-pop div{flex:1;min-width:0;word-break:break-word}.al-pop b{display:block;font-size:14px}
dialog.ad{--ln:#4a4a4a;--fg:#dbdbdb;--mut:#8c8c8c;width:min(460px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 32px);margin:auto;padding:0;border:0;border-radius:8px;background:#1f1f1f;color:var(--fg);font:14px/1.3 system-ui,sans-serif;box-shadow:0 8px 24px #0009;overflow:hidden}
dialog.ad[open]{display:flex;flex-direction:column}dialog.ad::backdrop{background:#00000059}
.ad button,.ad select,.ad input,.ad textarea{font:inherit;color:var(--fg);-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ad :focus-visible{outline:2px solid #2962ff;outline-offset:1px}
.ad-h{display:flex;align-items:center;justify-content:space-between;flex:none;height:56px;padding:0 10px 0 20px;border-bottom:1px solid ${LINE}}.ad-h h2{margin:0;font-size:18px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ad-x{display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:8px;background:none;cursor:pointer}.ad-x:hover{background:${BAR}}
.ad-tabs{display:flex;gap:14px;flex:none;padding:0 20px;border-bottom:1px solid ${LINE}}
.ad-tabs button{height:40px;padding:0 2px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--mut);cursor:pointer}
.ad-tabs button[aria-selected=true]{color:var(--fg);border-bottom-color:var(--fg)}
.ad-c{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 20px 14px}
.ad-r{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;min-height:52px}.ad-r>label:first-child{flex:0 0 96px;margin:0;color:var(--mut)}
.ad-v{flex:1 1 200px;display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}.ad-v small{color:var(--mut)}
.ad select,.ad input[type=number],.ad input[type=text],.ad input[type=datetime-local],.ad textarea{width:100%;min-height:36px;padding:0 10px;border:1px solid var(--ln);border-radius:6px;background:#1f1f1f}
.ad-v.two>select{flex:1 1 120px;width:auto}.ad-v.two>input[type=number]{flex:1 1 90px;width:auto}
.ad-cs{display:flex;flex-direction:column;gap:6px;padding:8px 0 2px}.ad-cs:empty{display:none}
.ad-chip{display:flex;align-items:center;min-height:40px;border:1px solid var(--ln);border-radius:8px}
.ad-chip.on{border-color:#dbdbdb}
.ad .ad-chip button{border:0;background:none;cursor:pointer;min-height:40px}
.ad .ad-chip .t{flex:1;min-width:0;padding:6px 4px 6px 12px;text-align:left;font-size:13px}
.ad .ad-chip .d{display:grid;place-items:center;flex:none;width:40px;padding:0;color:var(--mut)}
.ad .ad-add{display:flex;align-items:center;gap:8px;min-height:40px;margin:2px 0 6px;padding:0;border:0;background:none;color:var(--mut);cursor:pointer}
.ad .ad-add:hover{color:var(--fg)}.ad .ad-add:disabled{opacity:.4;cursor:default}
.ad-box{border-bottom:1px solid ${LINE};padding-bottom:8px;margin-bottom:6px}
.ad textarea{padding:8px 10px;min-height:92px;resize:vertical}.ad-v input[type=datetime-local]{flex:1 1 180px;width:auto}
.ad-r.col{flex-direction:column;align-items:stretch;padding:6px 0}.ad-r.col>label:first-child{flex:none}.ad-hint{margin:0 0 6px;font-size:12px;color:var(--mut)}
.ad-ck{display:flex;align-items:center;justify-content:flex-start;gap:10px;flex:1 1 auto;margin:0;min-height:48px;cursor:pointer}.ad-ck small{display:block}
.ad input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:none;width:18px;height:18px;margin:0;border:1px solid #707070;border-radius:4px;background:none;cursor:pointer}
.ad input[type=checkbox]:checked{border-color:#dbdbdb;background:#dbdbdb url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18' fill='none' stroke='%230f0f0f' stroke-width='2'%3E%3Cpath d='M4 9.5l3.2 3L14 5.8'/%3E%3C/svg%3E") center/16px no-repeat}
.ad-f{display:flex;align-items:center;gap:10px;flex:none;padding:12px 20px;border-top:1px solid ${LINE}}.ad-err{flex:1;min-width:0;color:#f23645;font-size:13px}
.ad-f button{height:36px;padding:0 16px;border:1px solid var(--ln);border-radius:8px;background:none;cursor:pointer}.ad-f button:hover{background:${BAR}}
.ad .ad-ok,.ad .ad-ok:hover{border-color:#f2f2f2;background:#f2f2f2;color:#0f0f0f;min-width:72px}
@media (max-width:520px){dialog.ad{width:100vw;height:100dvh;max-height:none;border-radius:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}.ad-c{padding:4px 14px 12px}.ad-f,.ad-tabs{padding-left:14px;padding-right:14px}.ad-h{padding-left:14px}}`));

  /* ---------- structure ---------- */
  const wrap = $('wrap'), main = el('div'), panel = el('div'), layer = el('div'), plus = el('button', 'al-ui');
  main.id = 'main'; panel.id = 'ap'; layer.id = 'al-layer'; plus.id = 'al-plus'; plus.type = 'button'; plus.innerHTML = svg(I.cplus, 16);
  plus.setAttribute('aria-label', 'Add alert at this price');
  wrap.before(main); main.append(wrap, panel); layer.append(plus); wrap.append(layer);
  panel.innerHTML = `<div class="al-h"><b>Alerts</b><button class="al-ib" id="al-new" type="button" title="Create alert" aria-label="Create alert">${svg(I.plus)}</button><button class="al-ib" id="al-sort" type="button" title="Sorting" aria-label="Sorting">${svg(I.sort)}</button><button class="al-ib" id="al-more" type="button" title="More actions" aria-label="More actions" aria-haspopup="menu"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button><button class="al-ib" id="al-x" type="button" title="Close" aria-label="Close">${svg(I.x)}</button></div>
<div class="al-tabs" role="tablist"><button type="button" role="tab" data-v="alerts">Alerts</button><button type="button" role="tab" data-v="log">Log</button></div><div class="al-f"><input id="al-q" type="search" placeholder="Search alerts" aria-label="Search alerts" autocomplete="off"><button type="button" class="al-pill" id="al-sym" aria-haspopup="menu"></button><div class="al-seg" id="al-seg"></div></div><div id="al-list"></div>`;
  const pops = el('div'); pops.id = 'al-pops'; document.body.append(pops);

  let list = [], logList = [], view = 'alerts', drag = null, seq = 0, query = '', symF = read('al.sym', ''), statF = read('al.stat', 'all'), sortBy = read('al.sort', 'created');
  if (!SORTS[sortBy]) sortBy = 'created';
  const marks = new Map(); // id -> { a, line, el }
  const blink = new Map(); // id -> time until its mark stops blinking
  const here = (a) => a.src === st.src && a.symbol === key(st.sym);
  const fmt = (a, p = a.price) => (here(a) && candles.length ? p.toFixed(prec) : Prices.plain(p));
  const busy = () => !!window.Draw?.state?.().tool; // a drawing tool is armed: the chart belongs to it
  const psw = () => chart.priceScale('right').width();
  /* The scale's text size, its crosshair label's height (measured per size: the + chip is exactly as tall) and its colour */
  const LABEL_H = { 10: 18, 11: 18, 12: 20, 14: 24, 16: 28, 20: 34, 24: 42 };
  const geo = () => {
    const o = chart.options(), f = o.layout.fontSize || 12;
    return { f, h: LABEL_H[f] || Math.round(f * 1.72), bg: o.crosshair?.horzLine?.labelBackgroundColor || '#363a45', font: o.layout.fontFamily };
  };
  const cond = (a) => (a.conds ? R.text(a) : `${OP[a.cond] || OP.cross} ${fmt(a)}`);

  /* ---------- server ---------- */
  async function refresh() {
    const n = ++seq;
    try { const l = await api('/api/alerts'); if (n === seq) { list = l; render(); } } catch {}
    if (view === 'log' && panel.classList.contains('open')) refreshLog();
  }
  async function refreshLog() { try { logList = await api('/api/alerts?log=1'); if (view === 'log') renderList(); } catch {} }
  async function send(method, id, body) {
    try {
      await api('/api/alerts' + (id ? `?id=${id}` : ''), { method, body: body && JSON.stringify(body) });
      return true;
    } catch (e) { toast(e.message); return false; } finally { await refresh(); }
  }
  const FIELDS = ['cond', 'price', 'repeat', 'conds', 'trigger', 'expires', 'name', 'message', 'push', 'popup', 'sound'];
  const copy = (a) => Object.fromEntries(FIELDS.map((k) => [k, a[k]]));
  async function create(a) {
    if (await send('POST', '', a)) toast(`Alert created: ${a.conds ? R.describe(a) : `${a.symbol} ${OP[a.cond] || OP.cross} ${Prices.plain(a.price)}`}`);
  }
  async function restore(a) {
    if (!(await send('POST', '', { src: a.src, symbol: a.symbol, ...copy(a), expires: a.expires > Date.now() ? a.expires : null }))) return;
    if (a.status !== 'active') await send('PATCH', list[list.length - 1].id, { status: 'paused' }); // never re-arm a stopped alert
  }
  async function remove(a) {
    if (await send('DELETE', a.id)) toast('Alert deleted', 'Undo', () => restore(a));
  }
  const stop = (a) => send('PATCH', a.id, { status: 'paused' });
  async function restart(a) {
    if (a.status === 'expired' || (a.expires && a.expires <= Date.now())) toast('Restarted without an expiration');
    return send('PATCH', a.id, { status: 'active' });
  }
  async function move(a, price) {
    const old = a.price;
    a.price = price; render();
    if (await send('PATCH', a.id, { price })) toast(`Alert moved to ${price}`, 'Undo', () => send('PATCH', a.id, { price: old }));
  }

  /* ---------- menus ---------- */
  let touchAt = 0; // touchAt: the last touch event (a phone's long press makes the browser fire a contextmenu, which is not a right-click)
  const closeMenu = () => window.UI?.closeMenu('al');
  /* items: the shared menu's (ui.js), with icon given by name; x, y in viewport pixels, or an anchor rect (the + chip),
     under which the menu opens right-aligned */
  function menu(items, x, y, from) {
    window.UI.menu(items.map((it) => (it.icon ? { ...it, icon: icon(it.icon, 24) } : it)), { x, y, rect: from, end: !!from, owner: 'al' });
  }
  /* TradingView's right-click menus (the chart, an alert line) carry "Alert lines": show or hide them all */
  const linesItem = () => ({ icon: 'bell', label: S.alertLines ? 'Hide alert lines' : 'Show alert lines', fn: () => window.Appear?.set('alertLines', !S.alertLines) });
  const alertItems = (a) => [
    { head: `${a.name || a.symbol} · ${cond(a)}` },
    { icon: 'edit', label: 'Edit alert…', fn: () => edit(list.find((x) => x.id === a.id) || a) },
    a.status === 'active' ? { icon: 'stop', label: 'Stop alert', fn: () => stop(a) } : { icon: 'play', label: 'Restart alert', fn: () => restart(a) },
    { label: `Show only ${a.symbol}`, fn: () => setSym(a.symbol) },
    linesItem(),
    '-',
    { icon: 'trash', label: 'Delete alert', danger: true, fn: () => remove(a) },
  ];
  /* "Add alert on …" at a level: of the price (inst null) or of an indicator's pane */
  const addItem = (value, inst) => ({ icon: 'alarm', label: `Add alert on ${inst ? titleOf(inst) : key(st.sym)} at ${value}`, hint: fine ? 'Alt + A' : '', fn: () => edit(null, inst ? { inst, value: +value } : +value) });

  /* ---------- Create / Edit alert dialog: tabs Settings, Message, Notifications ---------- */
  const dlg = el('dialog', 'ad'); dlg.id = 'al-dlg';
  dlg.innerHTML = `<div class="ad-h"><h2></h2><button type="button" class="ad-x" aria-label="Close">${svg(I.x)}</button></div>
<div class="ad-tabs" role="tablist"><button type="button" role="tab" data-t="s">Settings</button><button type="button" role="tab" data-t="m">Message</button><button type="button" role="tab" data-t="n">Notifications</button></div>
<div class="ad-c">
<div data-p="s">
<div class="ad-r"><label>Symbol</label><div class="ad-v"><span data-f="sym"></span><small data-f="src"></small></div></div>
<div class="ad-cs" data-f="chips"></div>
<div class="ad-box">
<div class="ad-r"><label for="ad-left">Condition</label><div class="ad-v two"><select id="ad-left" name="left" aria-label="Condition source"></select><select name="leftplot" aria-label="Condition line"></select></div></div>
<div class="ad-r"><label></label><div class="ad-v"><select id="ad-cond" name="cond" aria-label="Operator">${R.OPS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></div></div>
<div class="ad-r" data-row="right"><label for="ad-right" data-f="rlabel">Value</label><div class="ad-v two"><select id="ad-right" name="right" aria-label="Compare with"></select><select name="rightplot" aria-label="Compare with line"></select><input id="ad-price" name="price" type="number" step="any" inputmode="decimal" aria-label="Value"></div></div>
<div class="ad-r" data-row="right2"><label for="ad-right2">Lower bound</label><div class="ad-v two"><select id="ad-right2" name="right2" aria-label="Lower bound"></select><select name="right2plot" aria-label="Lower bound line"></select><input name="price2" type="number" step="any" inputmode="decimal" aria-label="Lower bound value"></div></div>
<div class="ad-r" data-row="bars"><label for="ad-bars">Within</label><div class="ad-v two"><input id="ad-bars" name="bars" type="number" min="1" max="5000" step="1" inputmode="numeric"><small>bars</small></div></div>
<div class="ad-r" data-row="tf"><label for="ad-tf">Interval</label><div class="ad-v"><select id="ad-tf" name="tf"></select></div></div>
</div>
<button type="button" class="ad-add" data-a="add">${svg(I.plus)}<span>Add condition</span></button>
<div class="ad-r"><label for="ad-trig">Trigger</label><div class="ad-v"><select id="ad-trig" name="trigger"></select></div></div>
<div class="ad-r"><label>Expiration</label><div class="ad-v"><label class="ad-ck"><input type="checkbox" name="open"><span>Open-ended alert</span></label><input type="datetime-local" name="expires" aria-label="Expiration date and time"></div></div>
</div>
<div data-p="m" hidden>
<div class="ad-r col"><label for="ad-name">Alert name</label><input id="ad-name" name="name" type="text" maxlength="300" autocomplete="off"></div>
<div class="ad-r col"><label for="ad-msg">Message</label><textarea id="ad-msg" name="message" maxlength="4000"></textarea><p class="ad-hint" data-f="hint"></p></div>
</div>
<div data-p="n" hidden>
<label class="ad-ck"><input type="checkbox" name="push"><span>Notify on phone<small class="ad-hint">Termux notification with sound</small></span></label>
<label class="ad-ck"><input type="checkbox" name="popup"><span>Show pop-up</span></label>
<label class="ad-ck"><input type="checkbox" name="sound"><span>Play sound</span></label>
</div>
</div>
<div class="ad-f"><span class="ad-err" role="alert"></span><button type="button" data-a="no">Cancel</button><button type="button" data-a="ok" class="ad-ok">Create</button></div>`;
  document.body.append(dlg);
  const F = (n) => dlg.querySelector(`[name=${n}]`), T = (f) => dlg.querySelector(`[data-f=${f}]`), err = dlg.querySelector('.ad-err');
  const row$ = (k) => dlg.querySelector(`[data-row=${k}]`);
  const tabTo = (t) => {
    for (const b of dlg.querySelectorAll('.ad-tabs button')) b.setAttribute('aria-selected', String(b.dataset.t === t));
    for (const p of dlg.querySelectorAll('[data-p]')) p.hidden = p.dataset.p !== t;
  };
  for (const b of dlg.querySelectorAll('.ad-tabs button')) b.onclick = () => tabTo(b.dataset.t);
  const localInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 16); };
  const syncExp = () => { F('expires').disabled = F('expires').hidden = F('open').checked; }; // an open-ended alert has no date to show
  F('open').onchange = () => {
    syncExp();
    if (!F('open').checked && !F('expires').value) F('expires').value = localInput(Date.now() + 7 * 864e5); // a week, until the user picks
  };
  dlg.querySelector('.ad-x').onclick = dlg.querySelector('[data-a=no]').onclick = () => dlg.close();
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  /* The indicators a condition can read: the ones on the chart, plus those an edited alert saved (its snapshot), which
     stay selectable after the chart's indicator was changed or removed. */
  const titleOf = (inst) => Indicators.titleOf(inst.def, inst.p);
  const canon = (o) => JSON.stringify([o.id, o.tf || '', o.tf ? o.wait !== false : true, Object.keys(o.p).filter((k) => k !== 'tf' && k !== 'wait').sort().map((k) => [k, o.p[k]])]);
  let srcs = []; // { op: an operand (first plot), title, plots: [{ k, label }] }
  function addSource(o) {
    const id = canon(o);
    let i = srcs.findIndex((s) => canon(s.op) === id);
    if (i < 0) {
      const d = Indicators.get(o.id);
      i = srcs.push({ op: o, title: Indicators.titleOf(d, { ...o.p, tf: o.tf || '' }), plots: Indicators.plotsOf(d, o.p) }) - 1;
    }
    return i;
  }
  const last = () => candles[candles.length - 1]?.close;
  function valueOf(o) { // what the operand reads on the chart right now, to prefill a level
    if (o.k === 'price') return last();
    const inst = (window.Ind?.items || []).find((x) => canon(R.snapshot(x)) === canon(o)), v = inst?.sx?.o[o.plot]?.[candles.length - 1];
    return Number.isFinite(v) ? v : undefined;
  }
  const show = (v, o) => (!Number.isFinite(v) ? '' : o.k === 'price' ? v.toFixed(dataPrec) : Prices.plain(+v.toFixed(Indicators.get(o.id).dec ?? dataPrec)));

  let conds = [], cur = 0, chartSym = true; // the conditions being edited, as form values
  const SIDES = [['left', 'leftplot', null], ['right', 'rightplot', 'price'], ['right2', 'right2plot', 'price2']];
  function fillSide(side, plotName, o) {
    const s = F(side), pl = F(plotName), opts = [];
    if (side !== 'left') opts.push(['value', 'Value']);
    opts.push(['price', 'Price'], ...srcs.map((x, i) => [String(i), x.title]));
    if (side !== 'left' && conds[cur].left.k === 'price') { // a drawing's line is a price, so only the price can be compared with it
      if (o.k === 'draw') drawOf(o);
      for (const [v, x] of drawOps) opts.push([v, x.label]);
    }
    s.replaceChildren(...opts.map(([v, t]) => Object.assign(el('option', '', t), { value: v })));
    const i = o.k === 'ind' ? addSource(o) : -1;
    s.value = o.k === 'ind' ? String(i) : o.k === 'draw' ? dkey(o) : o.k;
    const plots = i >= 0 ? srcs[i].plots : [];
    pl.replaceChildren(...plots.map((x) => Object.assign(el('option', '', x.label), { value: x.k })));
    pl.hidden = plots.length < 2;
    if (i >= 0) pl.value = o.plot;
  }
  /* the drawings the right side can read: every line of every drawing on this chart, plus the ones an edited alert already uses */
  let drawOps = new Map();
  const dkey = (o) => `d:${o.id}:${o.part}`;
  const drawOf = (o) => { if (!drawOps.has(dkey(o))) drawOps.set(dkey(o), o); };
  function collectDraws() {
    drawOps = new Map();
    const AD = globalThis.AlertDraw;
    if (!AD || !chartSym) return;
    for (const d of window.Draw?.items?.() || []) if (!d.draft && !d.temp && AD.supports(d)) for (const p of AD.parts(d)) drawOf({ k: 'draw', id: d.id, part: p.k, tool: d.type, label: AD.value ? labelOf(d, p, AD) : p.label });
  }
  const labelOf = (d, p, AD) => `${AD.nameOf(d)}${AD.parts(d).length > 1 ? `: ${p.label}` : ''}`;
  function readSide(side, plotName, input) {
    const v = F(side).value;
    if (v.startsWith('d:')) return drawOps.get(v) || { k: 'value', v: NaN };
    if (v === 'price') return { k: 'price' };
    if (v === 'value') { const x = F(input).value.trim(); return { k: 'value', v: x === '' ? NaN : +x }; }
    const s = srcs[+v], plot = s.plots.some((x) => x.k === F(plotName).value) ? F(plotName).value : s.plots[0].k;
    return { ...s.op, plot };
  }
  function readForm() {
    const c = conds[cur], op = F('cond').value, k = R.kindOf(op);
    c.op = op; c.tf = F('tf').value; c.left = readSide('left', 'leftplot');
    if (c.left.k === 'price' && (op === 'gt' || op === 'lt')) c.tick = +(10 ** -dataPrec).toFixed(dataPrec); // past the level by at least one minimum tick (TradingView)
    else delete c.tick;
    c.right = k === 'moving' ? { k: 'value', v: F('price').value.trim() === '' ? NaN : +F('price').value } : readSide('right', 'rightplot', 'price');
    if (k === 'channel') c.right2 = readSide('right2', 'right2plot', 'price2'); else delete c.right2;
    if (k === 'moving') c.bars = Math.round(+F('bars').value); else delete c.bars;
  }
  const isLevel = () => conds.length === 1 && conds[0].left.k === 'price' && conds[0].right.k === 'value' && ['cross', 'up', 'down'].includes(conds[0].op);
  function fillTriggers(want) {
    const allowed = conds.length > 1 ? R.TRIGGERS.filter(([v]) => R.MULTI_TRIGGERS.includes(v)) : R.TRIGGERS, s = F('trigger');
    s.replaceChildren(...allowed.map(([v, t]) => Object.assign(el('option', '', t), { value: v })));
    s.value = allowed.some(([v]) => v === want) ? want : allowed[0][0];
  }
  function layout() { // which rows the current operator and operands need; the chips; the hints
    const c = conds[cur], k = R.kindOf(c.op);
    T('rlabel').textContent = k === 'channel' ? 'Upper bound' : k === 'moving' ? (c.op.endsWith('p') ? 'Percent' : 'Amount') : 'Value';
    F('right').hidden = k === 'moving';
    F('rightplot').hidden = k === 'moving' || F('rightplot').options.length < 2;
    F('price').hidden = k !== 'moving' && F('right').value !== 'value';
    F('price2').hidden = F('right2').value !== 'value';
    row$('right2').hidden = k !== 'channel'; row$('bars').hidden = k !== 'moving';
    row$('tf').hidden = isLevel() && ['once', 'every', 'minute'].includes(F('trigger').value); // a price level does not depend on the interval
    const add = dlg.querySelector('[data-a=add]');
    add.disabled = conds.length >= R.MAX_CONDS;
    T('chips').replaceChildren(...(conds.length < 2 ? [] : conds.map((x, i) => {
      const chip = el('div', `ad-chip${i === cur ? ' on' : ''}`);
      let text; try { text = `${R.conditionText(x)} (${R.tfShort(x.tf)})`; } catch { text = `Condition ${i + 1}`; }
      const b = el('button', 't', text, () => { readForm(); cur = i; fillForm(); }), d = el('button', 'd', '', () => {
        readForm(); conds.splice(i, 1); cur = Math.min(cur > i ? cur - 1 : cur, conds.length - 1); fillTriggers(F('trigger').value); fillForm();
      });
      b.type = d.type = 'button'; d.innerHTML = svg(I.x, 16); d.setAttribute('aria-label', `Remove condition ${i + 1}`);
      chip.append(b, d); return chip;
    })));
    const tech = !isLevel() || !['once', 'minute'].includes(F('trigger').value);
    T('hint').textContent = tech
      ? 'Placeholders: {{ticker}} {{exchange}} {{interval}} {{open}} {{high}} {{low}} {{close}} {{volume}} {{time}} {{timenow}} {{plot_0}} {{plot("RSI")}}'
      : 'Placeholders: {{ticker}} {{close}} {{exchange}} {{time}}';
  }
  function fillForm() {
    const c = conds[cur], k = R.kindOf(c.op);
    for (const [side, plotName, input] of SIDES) {
      const o = c[side] || { k: 'value', v: NaN };
      fillSide(side, plotName, o);
      if (input) F(input).value = o.k === 'value' && Number.isFinite(o.v) ? Prices.plain(o.v) : '';
    }
    F('cond').value = c.op;
    F('bars').value = c.bars || 1;
    const tfs = [...new Set([...App.tfs(), c.tf])];
    F('tf').replaceChildren(...tfs.map((t) => Object.assign(el('option', '', Indicators.TF.find((x) => x[0] === t)?.[1] || t), { value: t })));
    F('tf').value = c.tf;
    layout();
  }
  F('cond').onchange = () => {
    const was = R.kindOf(conds[cur].op), k = R.kindOf(F('cond').value);
    readForm();
    const c = conds[cur];
    if (k !== was) {
      if (k === 'moving') { c.right = { k: 'value', v: NaN }; c.bars = 1; }
      else if (was === 'moving') c.right = { k: 'value', v: valueOf(c.left) ?? NaN };
      if (k === 'channel' && !c.right2) c.right2 = { k: 'value', v: NaN };
    }
    fillForm();
  };
  F('left').onchange = () => {
    const before = conds[cur].left;
    readForm();
    const c = conds[cur];
    if (c.left.k === 'ind') c.left.plot = srcs[+F('left').value].plots[0].k;
    // a level typed for one scale means nothing on another: start from what the new source reads now
    if ((before.k !== c.left.k || before.id !== c.left.id) && R.kindOf(c.op) !== 'moving') {
      if (c.right.k === 'value') { const v = valueOf(c.left); c.right.v = v === undefined ? NaN : +show(v, c.left); }
      if (c.right2?.k === 'value') c.right2.v = NaN;
    }
    if (c.left.k !== 'price') for (const s of ['right', 'right2']) if (c[s]?.k === 'draw') c[s] = { k: 'value', v: NaN }; // a drawing is only a price
    fillForm();
  };
  for (const n of ['leftplot', 'right', 'rightplot', 'right2', 'right2plot', 'tf', 'trigger']) F(n).onchange = () => {
    readForm();
    if (n === 'right' || n === 'right2') {
      const o = conds[cur][n], l = conds[cur].left; // never offer the line the condition already reads as its own comparison
      if (o.k === 'ind') { const ps = srcs[+F(n).value].plots, same = (x) => l.k === 'ind' && canon(l) === canon(o) && l.plot === x.k; o.plot = (ps.find((x) => !same(x)) || ps[0]).k; }
      fillForm();
    }
    else layout();
  };
  dlg.querySelector('[data-a=add]').onclick = () => {
    readForm();
    const v = last();
    conds.push({ tf: conds[cur].tf, op: 'gt', left: { k: 'price' }, right: { k: 'value', v: v > 0 ? +v.toFixed(dataPrec) : NaN } });
    cur = conds.length - 1;
    fillTriggers(F('trigger').value === 'once' ? 'close' : F('trigger').value);
    fillForm();
  };
  function problem(c) { // what is missing from a condition, or ''
    const k = R.kindOf(c.op), bad = (o) => o.k === 'value' && !Number.isFinite(o.v);
    if (k === 'moving') return !(c.right.v > 0) ? `Enter ${c.op.endsWith('p') ? 'a percentage' : 'an amount'} above 0` : !(c.bars >= 1 && c.bars <= 5000) ? 'Enter a number of bars' : '';
    if (bad(c.right) || (k === 'channel' && bad(c.right2))) return k === 'channel' ? 'Enter both bounds' : 'Enter a value';
    if (c.left.k === 'price' && c.right.k === 'price' && k !== 'channel') return 'Choose two different things to compare';
    return '';
  }

  /* a: the alert to edit, or null. at: for a new one, a price or { inst, value } (an indicator, and a level on it). */
  function edit(a, at) {
    if (!a && window.Replay?.on()) return toast('Alerts can\u2019t be created during Bar Replay');
    const inst = !a && at?.inst, dr = !a && at?.draw, price = typeof at === 'number' ? at : last();
    if (!a && !inst && !(price > 0)) return toast('Wait for the chart to load');
    closeMenu();
    const t = a || { src: st.src, symbol: key(st.sym), name: '', message: '', push: true, popup: true, sound: true, expires: null };
    chartSym = here(t);
    srcs = [];
    collectDraws();
    for (const x of chartSym ? window.Ind?.items || [] : []) addSource(R.snapshot(x));
    let trigger = 'once';
    if (a?.conds) { conds = JSON.parse(JSON.stringify(a.conds)); trigger = a.trigger; for (const c of conds) for (const o of R.operandsOf(c)) if (o.k === 'ind') addSource(o); }
    else if (a) { conds = [{ tf: st.tf, op: a.cond, left: { k: 'price' }, right: { k: 'value', v: a.price } }]; trigger = a.repeat ? 'minute' : 'once'; }
    else if (dr) {
      const sg = AlertDraw.suggest(dr, last());
      if (!sg) return toast('This drawing has no line to alert on');
      conds = [{ tf: st.tf, op: sg.op, left: { k: 'price' }, right: sg.right }];
      if (sg.right2) conds[0].right2 = sg.right2;
    } else if (inst) {
      const left = R.snapshot(inst, at.plot), v = at.value ?? valueOf(left);
      conds = [{ tf: st.tf, op: 'cross', left, right: { k: 'value', v: Number.isFinite(v) ? +show(v, left) : NaN } }];
    } else conds = [{ tf: st.tf, op: 'cross', left: { k: 'price' }, right: { k: 'value', v: +price.toFixed(dataPrec) } }];
    cur = 0;
    dlg.querySelector('h2').textContent = `${a ? 'Edit' : 'Create'} alert on ${t.symbol}`;
    dlg.querySelector('[data-a=ok]').textContent = a ? 'Save' : 'Create';
    T('sym').textContent = t.symbol; T('src').textContent = sources.find((s) => s.id === t.src)?.label || t.src;
    fillTriggers(trigger);
    fillForm();
    F('open').checked = !t.expires; F('expires').value = t.expires ? localInput(t.expires) : ''; syncExp();
    F('name').value = t.name || ''; F('message').value = t.message || '';
    let ph = ''; try { ph = a?.conds || inst || dr ? R.describe({ symbol: t.symbol, conds }) : `${t.symbol} ${OP[conds[0].op]} ${Prices.plain(conds[0].right.v)}`; } catch {}
    F('name').placeholder = ph; F('message').placeholder = ph;
    F('push').checked = t.push !== false; F('popup').checked = t.popup !== false; F('sound').checked = t.sound !== false;
    err.textContent = ''; tabTo('s');
    const submit = () => {
      readForm();
      const ms = F('open').checked ? null : new Date(F('expires').value).getTime();
      for (let i = 0; i < conds.length; i++) {
        const p = problem(conds[i]);
        if (!p) continue;
        cur = i; fillForm(); tabTo('s'); err.textContent = p; return F(R.kindOf(conds[i].op) === 'channel' && conds[i].right.k !== 'value' ? 'price2' : 'price').focus();
      }
      if (ms !== null && !(ms > Date.now())) { tabTo('s'); err.textContent = 'The expiration must be in the future'; return F('expires').focus(); }
      const trig = F('trigger').value, level = isLevel() && (trig === 'once' || trig === 'minute');
      if (level && !(conds[0].right.v > 0)) { err.textContent = 'Enter a price'; return F('price').focus(); }
      const what = level ? { cond: conds[0].op, price: conds[0].right.v, repeat: trig === 'minute' } : { conds, trigger: trig };
      const o = { ...what, expires: ms, name: F('name').value.trim(), message: F('message').value.trim(),
        push: F('push').checked, popup: F('popup').checked, sound: F('sound').checked };
      dlg.close();
      if (!a) return create({ src: t.src, symbol: t.symbol, ...o });
      if (!['active', 'paused'].includes(a.status)) o.status = 'active'; // saving a stopped alert sets it again
      send('PATCH', a.id, o);
    };
    dlg.querySelector('[data-a=ok]').onclick = submit;
    dlg.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); submit(); } };
    dlg.showModal();
    dlg.querySelector('.ad-c').scrollTop = 0;
    if (fine && !F('price').hidden) { F('price').focus(); F('price').select(); }
  }

  /* ---------- the panel (TradingView's Alerts manager and Log) ---------- */
  function goto(a) {
    if (here(a)) return;
    if (!sources.some((s) => s.id === a.src && s.configured)) return toast('That source is not set up');
    st.sym = a.symbol;
    if (a.src !== st.src) return setSource(a.src);
    save(); candles = []; load(); subscribe();
  }
  const ibtn = (icon, title, fn) => { const b = el('button', 'al-ib', '', (e) => { e.stopPropagation(); fn(); }); b.type = 'button'; b.innerHTML = svg(I[icon], 17); b.title = title; b.setAttribute('aria-label', title); return b; };
  function row(a) {
    const r = el('div', `al-row${a.status === 'active' ? '' : ' off'}`, '', () => goto(a)), info = el('div', 'al-ri');
    const now = here(a) && candles.length ? candles[candles.length - 1].close : a.bid;
    const [label, color] = a.why && a.status === 'paused' ? ['Stopped — drawing deleted', '#f57c00'] : STATUS[a.status] || STATUS.paused;
    const title = el('span'); title.append(el('b', '', a.name || a.symbol), el('span', 'c', a.name ? `${a.symbol} ${cond(a)}` : cond(a)));
    const st1 = el('span', 'al-st', label); st1.style.color = color;
    const source = sources.find((s) => s.id === a.src)?.label || a.src;
    const bits = [a.status === 'triggered' && a.firedAt && dtf.format(a.firedAt), a.status === 'active' && !a.conds && now && `${((a.price / now - 1) * 100).toFixed(2)}% away`,
      a.conds && R.tfShort(R.baseTf(a.conds)), a.conds && R.TRIGGER[a.trigger],
      a.status === 'active' && a.expires && `expires ${dtf.format(a.expires)}`, a.repeat && 'once per minute', source, a.message].filter(Boolean);
    info.append(title, st1, el('span', 'al-sub', bits.join(' · ')));
    const on = a.status === 'active';
    r.append(info, ibtn(on ? 'stop' : 'play', on ? 'Stop alert' : 'Restart alert', () => (on ? stop(a) : restart(a))), ibtn('edit', 'Edit alert', () => edit(a)), ibtn('trash', 'Delete alert', () => remove(a)));
    r.ondblclick = () => edit(a);
    r.oncontextmenu = (e) => { e.preventDefault(); menu(alertItems(a), e.clientX, e.clientY); }; // right-click, or a long tap on a phone
    return r;
  }
  function logRow(e) {
    const r = el('div', 'al-row'), info = el('div', 'al-ri');
    r.style.cursor = 'default';
    info.append(el('b', '', e.name || e.symbol), el('span', 'al-st', e.text), el('span', 'al-sub', dtf.format(e.t)));
    info.children[1].style.color = '#dbdbdb'; info.children[1].style.whiteSpace = 'normal';
    r.append(info); return r;
  }
  /* Filters. symF: '' every symbol, '@' the chart's symbol (follows the chart), else a symbol name on any source */
  const STATS = { all: ['All', () => true], active: ['Active', (a) => a.status === 'active'], stopped: ['Stopped', (a) => a.status !== 'active'] };
  if (!STATS[statF]) statF = 'all';
  const inSym = (a) => !symF || (symF === '@' ? here(a) : a.symbol === symF);
  const inText = (a) => {
    const hay = [a.symbol, a.name, a.message, a.text, sources.find((s) => s.id === a.src)?.label || a.src].join(' ').toLowerCase();
    return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
  };
  const items = () => (view === 'log' ? logList : list);
  const shownAlerts = () => list.filter((a) => inSym(a) && inText(a) && STATS[statF][1](a)).sort(SORTS[sortBy][1]);
  const shownLog = () => logList.filter((e) => inSym(e) && inText(e));
  const setSym = (v) => { symF = v; write('al.sym', v); renderList(); };
  const setStat = (v) => { statF = v; write('al.stat', v); renderList(); };
  const clearFilters = () => { query = $('al-q').value = ''; symF = ''; write('al.sym', ''); setStat('all'); };
  const link = (text, fn) => { const b = el('button', 'al-pill', text, fn); b.type = 'button'; return b; };
  function renderList() {
    for (const b of panel.querySelectorAll('.al-tabs button')) b.setAttribute('aria-selected', String(b.dataset.v === view));
    $('al-sort').style.display = view === 'log' ? 'none' : '';
    $('al-sym').textContent = `${symF === '@' ? 'Chart symbol' : symF || 'All symbols'} \u25be`;
    $('al-sym').setAttribute('aria-pressed', String(!!symF));
    $('al-seg').hidden = view === 'log';
    $('al-seg').style.display = view === 'log' ? 'none' : '';
    const pool = list.filter((a) => inSym(a) && inText(a));
    $('al-seg').replaceChildren(...Object.entries(STATS).map(([k, [name, test]]) => {
      const b = link(`${name} ${pool.filter(test).length}`, () => setStat(k));
      b.setAttribute('aria-pressed', String(k === statF)); return b;
    }));
    const shown = view === 'log' ? shownLog() : shownAlerts();
    const rows = shown.map(view === 'log' ? logRow : row), hidden = items().length - shown.length;
    if (!rows.length) rows.push(el('div', 'al-empty', hidden ? 'Nothing matches these filters.' : view === 'log' ? 'No alerts have fired yet.' : 'No alerts yet. Tap + above to create one.'));
    if (hidden) { const n = el('div', 'al-n', `${hidden} hidden by filters`); n.append(link('Clear filters', clearFilters)); rows.push(n); }
    $('al-list').replaceChildren(...rows);
  }
  $('al-q').oninput = (e) => { query = e.target.value.trim(); renderList(); };
  $('al-sym').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), count = new Map();
    for (const a of items()) count.set(a.symbol, (count.get(a.symbol) || 0) + 1);
    if (symF && symF !== '@' && !count.has(symF)) count.set(symF, 0);
    const opt = (v, label) => ({ checked: symF === v, label, fn: () => setSym(v) });
    menu([opt('', `All symbols (${items().length})`), opt('@', `Chart symbol (${items().filter(here).length})`), '-',
      ...[...count].sort((a, b) => a[0].localeCompare(b[0])).map(([s, n]) => opt(s, `${s} (${n})`))], r.right - 200, r.bottom + 4);
  };
  /* Bulk actions work on exactly what the filters show */
  async function removeMany(some) {
    const gone = [];
    for (const a of some) if (await send('DELETE', a.id)) gone.push(a);
    if (gone.length) toast(`${gone.length} alert${gone.length > 1 ? 's' : ''} deleted`, 'Undo', async () => { for (const a of gone) await restore(a); });
  }
  function exportLog() {
    const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const lines = [['Time', 'Symbol', 'Source', 'Name', 'Message'], ...shownLog().map((e) => [new Date(e.t).toISOString(), e.symbol, e.src, e.name, e.text])];
    const a = el('a'); a.href = URL.createObjectURL(new Blob([lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = 'alerts-log.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  panel.querySelectorAll('.al-tabs button').forEach((b) => { b.onclick = () => { view = b.dataset.v; renderList(); if (view === 'log') refreshLog(); }; });
  $('al-sort').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    menu([{ head: 'Sort by' }, ...Object.entries(SORTS).map(([k, [name]]) => ({ checked: k === sortBy, label: name, fn: () => { sortBy = k; write('al.sort', k); renderList(); } }))], r.right - 200, r.bottom + 4);
  };
  $('al-more').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (view === 'log') return menu([{ label: 'Export shown to CSV', disabled: !shownLog().length, fn: exportLog }, '-', { icon: 'trash', label: 'Clear whole log', danger: true, disabled: !logList.length, fn: async () => { try { await api('/api/alerts?log=1', { method: 'DELETE' }); } catch (x) { toast(x.message); } refreshLog(); } }], r.right - 200, r.bottom + 4);
    menu(bulk(), r.right - 200, r.bottom + 4);
  };
  /* Always all three, greyed out when nothing qualifies, so the person can see what the menu offers */
  function bulk() {
    const some = shownAlerts(), on = some.filter((a) => a.status === 'active'), off = some.filter((a) => a.status !== 'active');
    const item = (icon, verb, list, fn) => ({ icon, label: `${verb} shown (${list.length})`, disabled: !list.length, fn });
    return [
      item('stop', 'Stop', on, async () => { for (const a of on) await stop(a); }),
      item('play', 'Restart', off, async () => { for (const a of off) await restart(a); }),
      '-',
      { ...item('trash', 'Delete', some, () => removeMany(some)), danger: true },
    ];
  }

  /* ---------- chart lines and marks (the active alerts of the chart's symbol) ----------
     A price alert has one mark at its price. A technical alert has one for every fixed level it compares with, on the scale
     that level belongs to: the price scale for Price, the indicator's pane for an indicator that is on the chart with the
     same inputs and interval. Moving alerts and comparisons of two lines have no level, so no mark (as on TradingView). */
  const lineOpts = (price) => ({ price, color: S.alertColor, lineStyle: 2, lineWidth: 1, lineVisible: S.alertLines, axisLabelVisible: true, title: '' });
  function levelsOf(a) {
    if (!a.conds) return [{ key: a.id, a, value: a.price, ser: cs, inst: null }];
    const out = [];
    a.conds.forEach((c, i) => {
      if (R.kindOf(c.op) === 'moving') return;
      let ser = cs, inst = null;
      if (c.left.k === 'ind') {
        const id = canon(c.left);
        inst = (window.Ind?.items || []).find((x) => x.on && x.built && canon(R.snapshot(x)) === id && (c.left.tf || c.tf) === (x.p.tf || st.tf) && x.ser[c.left.plot]);
        if (!inst) return;
        ser = inst.ser[c.left.plot];
      }
      for (const f of ['right', 'right2']) if (c[f]?.k === 'value') out.push({ key: `${a.id}:${i}:${f}`, a, value: c[f].v, ser, inst, i, f });
    });
    return out;
  }
  const paneTop = (inst) => (inst?.pane ? (inst.pane.getHTMLElement()?.getBoundingClientRect().top ?? 0) - layer.getBoundingClientRect().top : 0);
  const paneH = (inst) => (inst?.pane ? inst.pane.getHeight() : chart.paneSize().height);
  const round = (t, v) => (t.inst ? +v.toFixed(t.inst.def.dec ?? dataPrec) : +v.toFixed(dataPrec));
  const unline = (t) => { try { t.ser.removePriceLine(t.line); } catch {} }; // its indicator may be gone already
  let blinkT = 0;
  function render() {
    const now = Date.now();
    for (const [id, until] of blink) if (until <= now) blink.delete(id);
    const want = new Map();
    for (const a of list) if (here(a) && (a.status === 'active' || blink.has(a.id) || !S.alertsOnlyActive)) for (const l of levelsOf(a)) want.set(l.key, l);
    for (const [id, t] of marks) if (want.get(id)?.ser !== t.ser) { unline(t); t.el.remove(); marks.delete(id); if (drag?.t === t) drag = null; }
    for (const [id, l] of want) {
      let t = marks.get(id);
      if (!t) {
        t = { el: el('div', 'al-mk al-ui'), ser: l.ser, line: l.ser.createPriceLine(lineOpts(l.value)) };
        const chip = el('i', 'al-chip'); chip.innerHTML = svg(I.bell, 20); t.el.append(chip);
        layer.append(t.el); marks.set(id, t); dragging(t);
      }
      Object.assign(t, l);
      t.el.classList.toggle('blink', blink.has(l.a.id));
      t.el.classList.toggle('stopped', l.a.status !== 'active'); // shown only while "Only active alerts" is off
      t.line.applyOptions({ color: l.a.status === 'active' ? S.alertColor : '#787b86' });
      if (drag?.t !== t) t.line.applyOptions({ price: l.value });
    }
    const active = list.filter((a) => a.status === 'active').length;
    const nb = $('al-n'); nb.textContent = active || ''; nb.hidden = !active;
    if (panel.classList.contains('open') && view === 'alerts') renderList();
    clearTimeout(blinkT);
    if (blink.size) blinkT = setTimeout(render, Math.max(50, Math.min(...blink.values()) - now + 20));
    place();
  }
  let syncT = 0;
  const sync = () => { syncT ||= requestAnimationFrame(() => { syncT = 0; if (!drag) render(); }); }; // the chart's indicators changed
  function restyle() {
    layer.style.setProperty('--alc', S.alertColor);
    for (const t of marks.values()) t.line.applyOptions({ color: t.a.status === 'active' ? S.alertColor : '#787b86', lineVisible: S.alertLines });
    render(); // "Only active alerts" may have changed which marks there are
  }
  /* The + chip: a square as tall as the scale's crosshair label, in its colour, just left of the scale */
  function sizePlus() {
    const g = geo(), d = Math.round(g.h * 0.78);
    plus.style.width = plus.style.height = `${g.h}px`; plus.style.marginTop = `${-g.h / 2}px`;
    plus.style.right = `${psw() + 1}px`; plus.style.background = g.bg;
    const sv = plus.firstChild; if (sv) { sv.setAttribute('width', d); sv.setAttribute('height', d); }
  }
  function place() {
    const right = psw(), used = [];
    for (const t of marks.values()) {
      const value = drag?.t === t ? drag.price : t.value, y0 = t.ser.priceToCoordinate(value);
      const seen = candles.length && y0 !== null && y0 >= 0 && y0 <= paneH(t.inst);
      t.el.style.display = seen ? '' : 'none';
      if (!seen) continue;
      const y = y0 + paneTop(t.inst);
      let col = 0; // marks close together step further left, so each stays grabbable
      while (used.some((u) => u.col === col && Math.abs(u.y - y) < 40)) col++;
      used.push({ y, col });
      t.el.style.top = `${y}px`; t.el.style.right = `${right + geo().h + 10 + col * 36}px`; // clear of the + chip
      t.el.title = `${t.a.name ? t.a.name + ' · ' : ''}${t.a.conds ? R.text(t.a) : `${OP[t.a.cond]} ${value.toFixed(prec)}`}${t.a.message ? ' · ' + t.a.message : ''}`;
    }
    sizePlus();
  }
  async function moveLevel(t, value) {
    if (!t.a.conds) return move(t.a, value);
    const a = t.a, old = JSON.parse(JSON.stringify(a.conds)), conds = JSON.parse(JSON.stringify(a.conds));
    conds[t.i][t.f].v = value;
    a.conds = conds; render();
    if (await send('PATCH', a.id, { conds, trigger: a.trigger })) toast(`Alert moved to ${value}`, 'Undo', () => send('PATCH', a.id, { conds: old, trigger: a.trigger }));
  }
  /* A mouse drags through the mark's own pointer events, a finger through touch events (below): one finger moves the alert,
     a second one makes it a zoom, which puts the alert back. Nothing is saved before the finger lifts. */
  function tapped(t) { // a tap opens the menu; a second one soon after edits
    const now = Date.now();
    if (now - t.tapAt < 350) { t.tapAt = 0; closeMenu(); return edit(t.a); }
    t.tapAt = now;
    menu(alertItems(t.a), 0, 0, t.el.getBoundingClientRect()); // under the mark, so the mark stays free to drag
  }
  function markAt(x, y) {
    let hit = null; // the last one is on top
    for (const t of marks.values()) {
      const r = t.el.getBoundingClientRect();
      if (r.width && x >= r.left && x < r.right && y >= r.top && y < r.bottom) hit = t;
    }
    return hit;
  }
  function startDrag(t, y, id, touch) {
    closeMenu();
    drag = { t, id, y, from: t.ser.priceToCoordinate(t.value), price: t.value, moved: false, touch };
  }
  function moveDrag(y) {
    const { t } = drag, dy = y - drag.y;
    if (!drag.moved && Math.abs(dy) < 5) return;
    drag.moved = true; t.el.classList.add('drag'); hidePlus();
    const p = t.ser.coordinateToPrice(Math.max(0, Math.min(paneH(t.inst), drag.from + dy)));
    if (p !== null && (p > 0 || t.inst)) { drag.price = round(t, p); t.line.applyOptions({ price: drag.price }); place(); }
  }
  function endDrag(cancel) {
    const d = drag, { t } = d;
    drag = null; t.el.classList.remove('drag');
    if (cancel) { t.line.applyOptions({ price: t.value }); place(); }
    else if (d.moved) { if (d.price !== t.value) moveLevel(t, d.price); }
    else if (d.touch) tapped(t);
  }
  /* The finger's drag. Its events are stopped here, so the chart does not pan with it; listened to only while it lasts. */
  const mine = (e) => drag?.touch && [...e.changedTouches].find((x) => x.identifier === drag.id);
  function onTouchMove(e) {
    const f = mine(e);
    if (!f) return;
    e.stopPropagation(); if (e.cancelable) e.preventDefault();
    moveDrag(f.clientY);
  }
  function onTouchEnd(e) {
    if (mine(e)) {
      touchAt = performance.now();
      if (e.cancelable) e.preventDefault(); // no emulated mouse click after it
      endDrag(e.type === 'touchcancel');
    }
    if (!drag?.touch) untrackTouch();
  }
  const CAP = { capture: true, passive: false };
  function trackTouch() { addEventListener('touchmove', onTouchMove, CAP); addEventListener('touchend', onTouchEnd, CAP); addEventListener('touchcancel', onTouchEnd, CAP); }
  function untrackTouch() { removeEventListener('touchmove', onTouchMove, CAP); removeEventListener('touchend', onTouchEnd, CAP); removeEventListener('touchcancel', onTouchEnd, CAP); }
  /* A drag moves the mark and its line; release saves. A double-click edits. */
  function dragging(t) {
    const g = t.el;
    g.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); menu(alertItems(t.a), e.clientX, e.clientY); };
    g.ondblclick = () => edit(t.a);
    g.onpointerdown = (e) => {
      if (drag || e.pointerType !== 'mouse' || e.button > 0 || t.a.status !== 'active') return; // a stopped alert's mark cannot be dragged: moving it would set it again
      g.setPointerCapture(e.pointerId);
      startDrag(t, e.clientY, e.pointerId, false);
    };
    const own = (e) => drag?.t === t && !drag.touch && e.pointerId === drag.id;
    g.onpointermove = (e) => { if (own(e)) moveDrag(e.clientY); };
    g.onpointerup = (e) => { if (own(e)) endDrag(false); };
    g.onpointercancel = (e) => { if (own(e)) endDrag(true); };
  }
  /* Redraws (scroll, zoom, price-scale drag, new ticks) move the marks with their lines */
  let frame = 0;
  cs.attachPrimitive({ updateAllViews() { frame ||= requestAnimationFrame(() => { frame = 0; place(); }); } });

  /* ---------- the + beside the price scale, the context menu and the shortcut ----------
     Read on the window in the capture phase: a drawing under the finger takes the touch for itself (it stops the event
     before the chart sees it), but never before these listeners, so the + and the menu work over any drawing. */
  let plusT = 0;
  const skip = (t) => !!t?.closest?.('.al-ui, .dw-ui, .rp-ui, .ev-ui, #tools, #legend button, #l-pop, #jl, #sc, #ap, dialog, #al-pops');
  /* Where a point is: x, y in the layer; inst = the indicator whose own pane it is in (null: the main pane); inside = in a pane */
  const at = (cx, cy) => {
    const r = layer.getBoundingClientRect(), z = chart.paneSize(), p = { x: cx - r.left, y: cy - r.top, w: z.width, inst: null, inside: false };
    if (p.y >= 0 && p.y < z.height) p.inside = true;
    else for (const i of window.Ind?.items || []) {
      if (!i.on || !i.built || !i.pane) continue;
      const top = paneTop(i);
      if (p.y >= top + 2 && p.y < top + i.pane.getHeight()) { p.inside = true; p.inst = i; break; }
    }
    return p;
  };
  /* The value on the scale under a point of the layer, as text, or null */
  function valueAt(y, inst) {
    if (!inst) { const v = cs.coordinateToPrice(y); return v > 0 ? v.toFixed(dataPrec) : null; }
    const s = Object.values(inst.ser)[0], v = s?.coordinateToPrice(y - paneTop(inst));
    return Number.isFinite(v) ? v.toFixed(inst.def.dec ?? dataPrec) : null;
  }
  let plusInst = null;
  let crossOn = false;
  let held = false; // a press and hold put the crosshair up: the + goes with it until it is dismissed
  /* TradingView puts the crosshair where a finger taps and the + beside its price label: the chart's own crosshair does it,
     set after the chart's own touch handling has run (which would otherwise clear it). */
  function cross(x, y) {
    requestAnimationFrame(() => {
      if (plus.style.display === 'none') return;
      try {
        const t = chart.timeScale().coordinateToTime(x) ?? candles[candles.length - 1].time, s = plusInst ? Object.values(plusInst.ser)[0] : cs;
        chart.setCrosshairPosition(s.coordinateToPrice(y - paneTop(plusInst)), t, s); crossOn = true;
      } catch {}
    });
  }
  function showPlus(y, hideAfter, x, inst = null) {
    if (!candles.length || window.Replay?.on() || window.Replay?.selecting()) return; // as TradingView: no new alerts during Bar Replay
    const value = valueAt(y, inst);
    if (value === null) return;
    plus.dataset.price = value; plusInst = inst;
    sizePlus(); plus.style.top = `${y}px`; plus.style.display = 'grid';
    if (x !== undefined) cross(x, y);
    plus.title = `Add alert on ${inst ? titleOf(inst) : key(st.sym)} at ${value}`;
    clearTimeout(plusT); if (hideAfter) plusT = setTimeout(hidePlus, hideAfter);
  }
  function hidePlus() { held = false; plus.style.display = 'none'; clearTimeout(plusT); if (crossOn) { crossOn = false; try { chart.clearCrosshairPosition(); } catch {} } }
  /* As on TradingView: a finger moves the crosshair after a press and hold, and the + stays beside its price */
  chart.subscribeCrosshairMove((p) => {
    if (!held) return;
    if (!p.point) return hidePlus();
    const inst = (window.Ind?.items || []).find((i) => i.on && i.built && i.pane && i.pane.paneIndex() === p.paneIndex) || null;
    showPlus(p.point.y + paneTop(inst), 0, undefined, inst);
  });
  plus.onclick = () => {
    if (!Number.isFinite(+plus.dataset.price)) return;
    menu([addItem(plus.dataset.price, plusInst)], 0, 0, plus.getBoundingClientRect());
  };
  function chartMenu(cx, cy) {
    const { y, inst } = at(cx, cy), value = valueAt(y, inst);
    if (value === null || !candles.length || window.Replay?.on() || window.Replay?.selecting()) return;
    menu([addItem(value, inst), '-', linesItem(), ...(window.Tree ? ['-', { label: 'Object tree', icon: 'tree', fn: () => window.Tree.open('tree') }] : [])], cx, cy);
  }

  addEventListener('pointermove', (e) => { // a mouse: the + follows the cursor over the chart and the price scale
    if (e.pointerType !== 'mouse' || drag || skip(e.target) || busy()) return;
    const p = at(e.clientX, e.clientY);
    if (p.inside && p.x >= 0 && p.x < p.w + psw()) showPlus(p.y, 0, undefined, p.inst); else hidePlus();
  }, { capture: true, passive: true });
  wrap.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !e.relatedTarget?.closest?.('.al-ui')) hidePlus(); });

  layer.classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
  for (const ev of ['pointerdown', 'pointermove']) addEventListener(ev, (e) => layer.classList.toggle('touch', e.pointerType !== 'mouse'), { capture: true, passive: true }); // a laptop with both, or a mouse on a phone

  let press = null; // one finger on a stopped alert's mark that may turn out to be a tap
  let tp = null; // the touch in progress: a press and hold shows the crosshair and the + (never the menu: that is the +'s), a tap hides them, a move is the chart's or a drawing's
  addEventListener('touchstart', (e) => {
    touchAt = performance.now(); if (tp) clearTimeout(tp.lp); tp = null; press = null;
    if (e.touches.length !== 1) { if (drag) endDrag(true); return hidePlus(); } // a second finger is a zoom: the alert goes back
    const t = e.touches[0];
    if ($('chart').contains(e.target) || e.target.closest?.('.al-mk')) {
      const mark = busy() || drag ? null : markAt(t.clientX, t.clientY);
      if (mark?.a.status === 'active') { // the alert takes this finger: neither the chart nor a drawing under it
        e.stopPropagation(); hidePlus();
        startDrag(mark, t.clientY, t.identifier, true); trackTouch();
        return;
      }
      if (mark) { press = { x: t.clientX, y: t.clientY, at: touchAt, mark }; e.alMark = true; } // the drawing layer leaves this touch alone
    }
    if (skip(e.target) || busy() || drag) return;
    const p = at(t.clientX, t.clientY);
    if (!p.inside || p.x < 0 || p.x >= p.w) return;
    tp = { cx: t.clientX, cy: t.clientY, x: p.x, y: p.y, inst: p.inst, moved: false, shown: false };
    tp.lp = setTimeout(() => { if (tp && !tp.moved) { tp.shown = held = true; showPlus(tp.y, 0, tp.x, tp.inst); } }, 250); // as on TradingView: hold to get the crosshair and the +
  }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (press && t && Math.hypot(t.clientX - press.x, t.clientY - press.y) >= 8) press = null;
    if (!tp || !t || tp.moved || Math.hypot(t.clientX - tp.cx, t.clientY - tp.cy) < 8) return;
    tp.moved = true; clearTimeout(tp.lp); if (!held) hidePlus(); // a held crosshair is being moved: keep the +
  }, { capture: true, passive: true });
  const touchEnd = (e) => {
    touchAt = performance.now();
    const h = press; press = null;
    if (h && e.type === 'touchend' && !e.touches.length && touchAt - h.at < 450) {
      if (e.cancelable) e.preventDefault(); // no emulated mouse click after it
      tapped(h.mark);
    }
    if (!tp) return;
    const k = tp; clearTimeout(k.lp); tp = null;
    if (k.shown && !k.moved) cross(k.x, k.y); // lifting the finger must not take the crosshair away
    else if (e.type === 'touchend' && !k.moved) hidePlus(); // a plain tap dismisses it
  };
  addEventListener('touchend', touchEnd, { capture: true, passive: false });
  addEventListener('touchcancel', touchEnd, { capture: true, passive: true });

  addEventListener('contextmenu', (e) => { // a mouse's right button; a long press on a phone fires this too, and opens nothing
    if (skip(e.target)) return;
    const p = at(e.clientX, e.clientY);
    if (!p.inside || p.x < 0 || p.x >= p.w + psw()) return;
    e.preventDefault();
    if (tp || performance.now() - touchAt < 1000 || busy()) return; // from a finger: no menu
    chartMenu(e.clientX, e.clientY);
  }, true);

  addEventListener('keydown', (e) => {
    if (!(e.altKey && e.code === 'KeyA') || dlg.open) return;
    e.preventDefault();
    const v = +plus.dataset.price, on = plus.style.display !== 'none' && Number.isFinite(v);
    edit(null, on && plusInst ? { inst: plusInst, value: v } : on && v > 0 ? v : undefined); // at the cursor, else the last price
  });

  /* ---------- a firing: pop-up, sound, blinking mark ---------- */
  let ac;
  function beep() {
    try {
      ac ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime, peak = 0.3 * (S.alertVolume / 100); // the Alerts tab's volume; 50 is the level this beep always had
      if (!(peak > 0)) return; // muted
      [880, 1175].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain(), s = t0 + i * 0.2;
        o.frequency.value = f; g.gain.setValueAtTime(peak, s); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
        o.connect(g).connect(ac.destination); o.start(s); o.stop(s + 0.19);
      });
    } catch {}
  }
  function popup(a, text) {
    const p = el('div', 'al-pop'), ic = el('i'), body = el('div'), x = el('button', 'al-ib', '', () => p.remove());
    ic.innerHTML = svg(I.bell, 18); x.type = 'button'; x.innerHTML = svg(I.x, 16); x.setAttribute('aria-label', 'Dismiss'); x.style.color = '#8c8c8c';
    body.append(el('b', '', a.name || 'Alert triggered'), el('span', '', text));
    p.append(ic, body, x); pops.prepend(p);
    while (pops.children.length > 3) pops.lastChild.remove();
    if (S.alertAutoHide) setTimeout(() => p.remove(), 20000); // 20 s, as TradingView; with the option off it stays until closed
  }
  function fired(m) {
    const a = m.alert || {};
    if (a.id) blink.set(a.id, Date.now() + 6000); // the mark blinks, as on TradingView
    if (a.popup !== false) popup(a, m.text); else if (m.text) toast('🔔 ' + m.text);
    if (a.sound !== false) beep();
    refresh();
  }

  const toggle = (open) => { if (open) { window.Watch?.close(); window.Tree?.close(); } panel.classList.toggle('open', open); $('al').classList.toggle('on', open); if (open) { refresh(); renderList(); } };
  $('al').onclick = () => toggle(!panel.classList.contains('open'));
  $('al-x').onclick = () => toggle(false);
  $('al-new').onclick = () => edit();
  setInterval(() => { if (panel.classList.contains('open') && !document.hidden && !drag) refresh(); }, 5000); // distances
  restyle();
  refresh();
  /* the quick wheel leaves a tap on an alert alone: its mark, or close to its line */
  const claims = (cx, cy) => !!markAt(cx, cy) || [...marks.values()].some((t) => { const y = t.ser === cs ? cs.priceToCoordinate(t.value) : null; return y !== null && Math.abs(cy - $('chart').getBoundingClientRect().top - y) < 16; });
  return { claims, refresh, restyle, fired, sync, forIndicator: (inst) => edit(null, { inst }), forDrawing: (d) => edit(null, { draw: d }), close: () => panel.classList.contains('open') && toggle(false) };
})();
