'use strict';
/* Alerts UI, modelled on TradingView's Supercharts (research and decisions: alerts_ui in chart_project_rules_and_context.json).
   - Ways in: the + that follows the cursor beside the price scale, right-click on the chart with a mouse ("Add alert on
     EURUSD at 1.10623"; a long press on a phone does nothing), Alt+A, the Alerts panel. All of them open the Create alert dialog (Settings, Message, Notifications).
   - On the chart: a dashed line and a bell mark per active alert. Drag the mark to move the alert, double-click it to edit,
     right-click or tap it for the menu. A fired alert's mark blinks.
   - The panel is TradingView's manager: status text, stop / restart / edit / delete, sorting, and the Log of firings.
   Every control here sits in the .al-ui layer, which the drawing tools never hit-test, and touches are read on the window in
   the capture phase, ahead of the drawing layer, so a drawing under the finger or the + can never block an alert.
   Uses the page's globals (chart, cs, st, S, api, toast ...). All user text goes through textContent. */
window.Alerts = (() => {
  const el = (tag, cls, text, on) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '', onclick: on || null });
  const svg = (d, w = 18, vb = '0 0 24 24', sw = 1.8) => `<svg viewBox="${vb}" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const icon = (name, w) => (name === 'alarm' ? svg(I.alarm, w, '-0.9 -0.9 25.8 25.8', 1.3) : svg(I[name], w));
  const I = {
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
  const OP = { cross: 'Crossing', up: 'Crossing Up', down: 'Crossing Down' };
  /* TradingView's alert states and their colours */
  const STATUS = { active: ['Active', '#089981'], triggered: ['Stopped — Triggered', '#f57c00'], paused: ['Stopped manually', '#8c8c8c'], expired: ['Stopped — Expired', '#f23645'] };
  const SORTS = {
    ticker: ['Ticker', (a, b) => a.symbol.localeCompare(b.symbol)],
    name: ['Name', (a, b) => (a.name || a.symbol).localeCompare(b.name || b.symbol)],
    message: ['Message', (a, b) => (a.message || '').localeCompare(b.message || '')],
    created: ['Date created', (a, b) => (b.created || 0) - (a.created || 0)],
    triggered: ['Time triggered', (a, b) => (b.firedAt || 0) - (a.firedAt || 0)],
  };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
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
.al-empty{padding:28px 20px;text-align:center;color:var(--mut)}
#al-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4;--alc:#f5a623}
.al-ui{pointer-events:auto}
.al-mk{position:absolute;width:40px;height:40px;margin-top:-20px;display:grid;place-items:center;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:ns-resize}
.al-chip{display:grid;place-items:center;width:22px;height:22px;color:var(--alc);filter:drop-shadow(0 0 1px var(--chart-bg,#0f0f0f)) drop-shadow(0 0 2px var(--chart-bg,#0f0f0f));transition:transform .1s}
.al-chip svg{display:block;fill:currentColor;stroke:currentColor;stroke-width:1.4}
.al-mk:hover .al-chip,.al-mk.drag .al-chip{transform:scale(1.12)}
.al-mk.blink .al-chip{animation:al-blink .5s steps(2,jump-none) infinite}
@keyframes al-blink{50%{opacity:.2}}
#al-plus{position:absolute;display:none;place-items:center;padding:0;border:0;border-radius:3px 0 0 3px;background:#363a45;color:#fff;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#al-plus::before{content:'';position:absolute;inset:-6px 0 -6px -10px} /* the grab area is larger than the chip: TradingView's chip is small, a finger is not */
#al-plus svg{display:block}
@media (hover:hover){#al-plus:hover{filter:brightness(1.25)}}#al-plus:active{filter:brightness(1.4)}
.al-menu{position:fixed;z-index:30;min-width:0;max-width:calc(100vw - 16px);padding:.3em 0;border:1px solid #212224;border-radius:.6em;background:#121212;color:#b8b8b8;box-shadow:0 .2em .9em #000a;line-height:1.2;-webkit-user-select:none;user-select:none}
.al-menu button{position:relative;display:flex;align-items:center;gap:.6em;width:100%;height:2.18em;padding:0 .85em 0 .86em;border:0;background:none;color:inherit;font:inherit;text-align:left;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent}
.al-menu button:active{background:#ffffff14}@media (hover:hover){.al-menu button:hover{background:#ffffff0f}}
.al-menu .dg{color:#f23645}.al-menu button span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
@media (pointer:coarse){.al-menu button::before{content:'';position:absolute;inset:-.4em 0}} /* rows keep TradingView's proportions; the touch area reaches past them */
.al-menu kbd{margin-left:1.4em;font:inherit;font-size:.9em;color:#787878}@media (pointer:coarse){.al-menu kbd{display:none}}
.al-menu hr{margin:.3em 0;border:0;border-top:1px solid #303030}
.al-menu .hd{padding:.4em .91em;font-size:.85em;color:#787878;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.al-menu i{display:grid;flex:none;width:1.47em;height:1.47em;place-items:center}.al-menu i svg{width:100%;height:100%}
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
  panel.innerHTML = `<div class="al-h"><b>Alerts</b><button class="al-ib" id="al-new" type="button" title="Create alert" aria-label="Create alert">${svg(I.plus)}</button><button class="al-ib" id="al-sort" type="button" title="Sorting" aria-label="Sorting">${svg(I.sort)}</button><button class="al-ib" id="al-x" type="button" title="Close" aria-label="Close">${svg(I.x)}</button></div>
<div class="al-tabs" role="tablist"><button type="button" role="tab" data-v="alerts">Alerts</button><button type="button" role="tab" data-v="log">Log</button></div><div id="al-list"></div>`;
  const pops = el('div'); pops.id = 'al-pops'; document.body.append(pops);

  let list = [], logList = [], view = 'alerts', drag = null, seq = 0, onlyHere = false, sortBy = read('al.sort', 'created');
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
  const cond = (a) => `${OP[a.cond] || OP.cross} ${fmt(a)}`;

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
  const FIELDS = ['cond', 'price', 'repeat', 'expires', 'name', 'message', 'push', 'popup', 'sound'];
  const copy = (a) => Object.fromEntries(FIELDS.map((k) => [k, a[k]]));
  async function create(a) {
    if (await send('POST', '', a)) toast(`Alert created: ${a.symbol} ${OP[a.cond] || OP.cross} ${Prices.plain(a.price)}`);
  }
  async function remove(a) {
    if (await send('DELETE', a.id)) toast('Alert deleted', 'Undo', async () => {
      if (!(await send('POST', '', { src: a.src, symbol: a.symbol, ...copy(a), expires: a.expires > Date.now() ? a.expires : null }))) return;
      if (a.status === 'paused') send('PATCH', list[list.length - 1].id, { status: 'paused' });
    });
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

  /* ---------- menus (TradingView's context menu look) ---------- */
  let menuEl = null, touchAt = 0; // touchAt: the last touch event (a phone's long press makes the browser fire a contextmenu, which is not a right-click)
  function closeMenu() { menuEl?.remove(); menuEl = null; }
  /* items: { label, hint, icon, danger, fn } | { head } | '-'; x, y in viewport pixels */
  /* The menu is TradingView's: its text is the size of the price scale's, everything else in em. Given an anchor (the +
     chip) it opens right-aligned under it, or above it when there is no room; otherwise at x, y. */
  function menu(items, x, y, from) {
    closeMenu();
    const g = geo(), m = el('div', 'al-menu al-ui'); m.setAttribute('role', 'menu');
    m.style.font = `${g.f}px/1.2 ${g.font || 'system-ui, sans-serif'}`;
    for (const it of items) {
      if (it === '-') { m.append(el('hr')); continue; }
      if (it.head) { m.append(el('div', 'hd', it.head)); continue; }
      const b = el('button', it.danger ? 'dg' : '', '', () => { closeMenu(); it.fn(); });
      b.type = 'button'; b.setAttribute('role', 'menuitem');
      const ic = el('i'); if (it.icon) ic.innerHTML = icon(it.icon, 24);
      b.append(ic, el('span', '', it.label)); if (it.hint) b.append(el('kbd', '', it.hint));
      m.append(b);
    }
    document.body.append(m);
    const mw = m.offsetWidth, mh = m.offsetHeight;
    if (from) { x = from.right - mw; y = from.bottom + mh > innerHeight - 8 ? from.top - mh : from.bottom; }
    m.style.left = `${Math.max(8, Math.min(x, innerWidth - mw - 8))}px`;
    m.style.top = `${Math.max(8, Math.min(y, innerHeight - mh - 8))}px`;
    menuEl = m;
  }
  addEventListener('pointerdown', (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  addEventListener('resize', closeMenu);
  const alertItems = (a) => [
    { head: `${a.name || a.symbol} · ${cond(a)}` },
    { icon: 'edit', label: 'Edit alert…', fn: () => edit(a) },
    a.status === 'active' ? { icon: 'stop', label: 'Stop alert', fn: () => stop(a) } : { icon: 'play', label: 'Restart alert', fn: () => restart(a) },
    '-',
    { icon: 'trash', label: 'Delete alert', danger: true, fn: () => remove(a) },
  ];
  const addItem = (price) => ({ icon: 'alarm', label: `Add alert on ${key(st.sym)} at ${price}`, hint: fine ? 'Alt + A' : '', fn: () => edit(null, +price) });

  /* ---------- Create / Edit alert dialog: tabs Settings, Message, Notifications ---------- */
  const dlg = el('dialog', 'ad'); dlg.id = 'al-dlg';
  dlg.innerHTML = `<div class="ad-h"><h2></h2><button type="button" class="ad-x" aria-label="Close">${svg(I.x)}</button></div>
<div class="ad-tabs" role="tablist"><button type="button" role="tab" data-t="s">Settings</button><button type="button" role="tab" data-t="m">Message</button><button type="button" role="tab" data-t="n">Notifications</button></div>
<div class="ad-c">
<div data-p="s">
<div class="ad-r"><label>Symbol</label><div class="ad-v"><span data-f="sym"></span><small data-f="src"></small></div></div>
<div class="ad-r"><label for="ad-cond">Condition</label><div class="ad-v"><select id="ad-cond" name="cond">${Object.entries(OP).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></div></div>
<div class="ad-r"><label for="ad-price">Value</label><div class="ad-v"><input id="ad-price" name="price" type="number" step="any" inputmode="decimal"></div></div>
<div class="ad-r"><label for="ad-trig">Trigger</label><div class="ad-v"><select id="ad-trig" name="repeat"><option value="">Only once</option><option value="1">Once per minute</option></select></div></div>
<div class="ad-r"><label>Expiration</label><div class="ad-v"><label class="ad-ck"><input type="checkbox" name="open"><span>Open-ended alert</span></label><input type="datetime-local" name="expires" aria-label="Expiration date and time"></div></div>
</div>
<div data-p="m" hidden>
<div class="ad-r col"><label for="ad-name">Alert name</label><input id="ad-name" name="name" type="text" maxlength="100" autocomplete="off"></div>
<div class="ad-r col"><label for="ad-msg">Message</label><textarea id="ad-msg" name="message" maxlength="500"></textarea><p class="ad-hint">Placeholders: {{ticker}} {{close}} {{exchange}} {{time}}</p></div>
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
  const tabTo = (t) => {
    for (const b of dlg.querySelectorAll('.ad-tabs button')) b.setAttribute('aria-selected', String(b.dataset.t === t));
    for (const p of dlg.querySelectorAll('[data-p]')) p.hidden = p.dataset.p !== t;
  };
  for (const b of dlg.querySelectorAll('.ad-tabs button')) b.onclick = () => tabTo(b.dataset.t);
  const localInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 16); };
  const syncExp = () => { F('expires').disabled = F('open').checked; };
  F('open').onchange = () => {
    syncExp();
    if (!F('open').checked && !F('expires').value) F('expires').value = localInput(Date.now() + 7 * 864e5); // a week, until the user picks
  };
  dlg.querySelector('.ad-x').onclick = dlg.querySelector('[data-a=no]').onclick = () => dlg.close();
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  function edit(a, price) {
    const last = candles[candles.length - 1]?.close, p = a ? a.price : price ?? last;
    if (!(p > 0)) return toast('Wait for the chart to load');
    if (!a && window.Replay?.on()) return toast('Alerts can\u2019t be created during Bar Replay');
    closeMenu();
    const t = a || { src: st.src, symbol: key(st.sym), cond: 'cross', repeat: false, name: '', message: '', push: true, popup: true, sound: true, expires: null };
    dlg.querySelector('h2').textContent = `${a ? 'Edit' : 'Create'} alert on ${t.symbol}`;
    dlg.querySelector('[data-a=ok]').textContent = a ? 'Save' : 'Create';
    T('sym').textContent = t.symbol; T('src').textContent = sources.find((s) => s.id === t.src)?.label || t.src;
    F('cond').value = t.cond; F('price').value = a ? Prices.plain(p) : p.toFixed(dataPrec);
    F('repeat').value = t.repeat ? '1' : '';
    F('open').checked = !t.expires; F('expires').value = t.expires ? localInput(t.expires) : ''; syncExp();
    F('name').value = t.name || ''; F('message').value = t.message || '';
    F('name').placeholder = `${t.symbol} ${OP[t.cond]} ${Prices.plain(p)}`; F('message').placeholder = F('name').placeholder;
    F('push').checked = t.push !== false; F('popup').checked = t.popup !== false; F('sound').checked = t.sound !== false;
    err.textContent = ''; tabTo('s');
    const submit = () => {
      const price = +F('price').value, ms = F('open').checked ? null : new Date(F('expires').value).getTime();
      if (!(price > 0)) { tabTo('s'); err.textContent = 'Enter a price'; return F('price').focus(); }
      if (ms !== null && !(ms > Date.now())) { tabTo('s'); err.textContent = 'The expiration must be in the future'; return F('expires').focus(); }
      const o = { cond: F('cond').value, price, repeat: !!F('repeat').value, expires: ms, name: F('name').value.trim(), message: F('message').value.trim(),
        push: F('push').checked, popup: F('popup').checked, sound: F('sound').checked };
      dlg.close();
      if (!a) return create({ src: t.src, symbol: t.symbol, ...o });
      if (a.status === 'triggered' || a.status === 'expired') o.status = 'active'; // saving a stopped alert sets it again
      send('PATCH', a.id, o);
    };
    dlg.querySelector('[data-a=ok]').onclick = submit;
    dlg.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); submit(); } };
    dlg.showModal();
    if (fine) { F('price').focus(); F('price').select(); }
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
    const [label, color] = STATUS[a.status] || STATUS.paused;
    const title = el('span'); title.append(el('b', '', a.name || a.symbol), el('span', 'c', a.name ? `${a.symbol} ${cond(a)}` : cond(a)));
    const st1 = el('span', 'al-st', label); st1.style.color = color;
    const source = sources.find((s) => s.id === a.src)?.label || a.src;
    const bits = [a.status === 'triggered' && a.firedAt && dtf.format(a.firedAt), a.status === 'active' && now && `${((a.price / now - 1) * 100).toFixed(2)}% away`,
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
  function renderList() {
    for (const b of panel.querySelectorAll('.al-tabs button')) b.setAttribute('aria-selected', String(b.dataset.v === view));
    $('al-sort').title = view === 'log' ? 'Log options' : 'Sorting';
    let rows;
    if (view === 'log') rows = logList.length ? logList.map(logRow) : [el('div', 'al-empty', 'No alerts have fired yet.')];
    else {
      const shown = list.filter((a) => !onlyHere || here(a)).sort(SORTS[sortBy][1]);
      rows = shown.length ? shown.map(row) : [el('div', 'al-empty', onlyHere ? 'No alerts on this symbol.' : 'No alerts yet. Hover the price scale and click +, or right-click the chart.')];
    }
    $('al-list').replaceChildren(...rows);
  }
  panel.querySelectorAll('.al-tabs button').forEach((b) => { b.onclick = () => { view = b.dataset.v; renderList(); if (view === 'log') refreshLog(); }; });
  $('al-sort').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (view === 'log') return menu([{ icon: 'trash', label: 'Clear log', danger: true, fn: async () => { try { await api('/api/alerts?log=1', { method: 'DELETE' }); } catch (x) { toast(x.message); } refreshLog(); } }], r.right - 200, r.bottom + 4);
    menu([{ head: 'Sort by' }, ...Object.entries(SORTS).map(([k, [name]]) => ({ icon: k === sortBy ? 'check' : '', label: name, fn: () => { sortBy = k; write('al.sort', k); renderList(); } })),
      '-', { icon: onlyHere ? 'check' : '', label: 'Only this symbol', fn: () => { onlyHere = !onlyHere; renderList(); } }], r.right - 200, r.bottom + 4);
  };

  /* ---------- chart lines and marks (the active alerts of the chart's symbol) ---------- */
  const lineOpts = (price) => ({ price, color: S.alertColor, lineStyle: 2, lineWidth: 1, lineVisible: S.alertLines, axisLabelVisible: true, title: '' });
  let blinkT = 0;
  function render() {
    const now = Date.now();
    for (const [id, until] of blink) if (until <= now) blink.delete(id);
    const want = new Map(list.filter((a) => here(a) && (a.status === 'active' || blink.has(a.id))).map((a) => [a.id, a]));
    for (const [id, t] of marks) if (!want.has(id)) { cs.removePriceLine(t.line); t.el.remove(); marks.delete(id); if (drag?.t === t) drag = null; }
    for (const [id, a] of want) {
      let t = marks.get(id);
      if (!t) {
        t = { el: el('div', 'al-mk al-ui'), line: cs.createPriceLine(lineOpts(a.price)) };
        const chip = el('i', 'al-chip'); chip.innerHTML = svg(I.bell, 20); t.el.append(chip);
        layer.append(t.el); marks.set(id, t); dragging(t);
      }
      t.a = a;
      t.el.classList.toggle('blink', blink.has(id));
      if (drag?.t !== t) t.line.applyOptions({ price: a.price });
    }
    const active = list.filter((a) => a.status === 'active').length;
    const nb = $('al-n'); nb.textContent = active || ''; nb.hidden = !active;
    if (panel.classList.contains('open') && view === 'alerts') renderList();
    clearTimeout(blinkT);
    if (blink.size) blinkT = setTimeout(render, Math.max(50, Math.min(...blink.values()) - now + 20));
    place();
  }
  function restyle() {
    layer.style.setProperty('--alc', S.alertColor);
    for (const t of marks.values()) t.line.applyOptions({ color: S.alertColor, lineVisible: S.alertLines });
  }
  /* The + chip: a square as tall as the scale's crosshair label, in its colour, just left of the scale */
  function sizePlus() {
    const g = geo(), d = Math.round(g.h * 0.78);
    plus.style.width = plus.style.height = `${g.h}px`; plus.style.marginTop = `${-g.h / 2}px`;
    plus.style.right = `${psw() + 1}px`; plus.style.background = g.bg;
    const sv = plus.firstChild; if (sv) { sv.setAttribute('width', d); sv.setAttribute('height', d); }
  }
  function place() {
    const right = psw(), height = chart.paneSize().height, used = [];
    for (const t of marks.values()) {
      const price = drag?.t === t ? drag.price : t.a.price, y = cs.priceToCoordinate(price);
      const seen = candles.length && y !== null && y >= 0 && y <= height;
      t.el.style.display = seen ? '' : 'none';
      if (!seen) continue;
      let col = 0; // marks close in price step further left, so each stays grabbable
      while (used.some((u) => u.col === col && Math.abs(u.y - y) < 40)) col++;
      used.push({ y, col });
      t.el.style.top = `${y}px`; t.el.style.right = `${right + geo().h + 10 + col * 36}px`; // clear of the + chip
      t.el.title = `${t.a.name ? t.a.name + ' · ' : ''}${OP[t.a.cond]} ${price.toFixed(prec)}${t.a.message ? ' · ' + t.a.message : ''}`;
    }
    sizePlus();
  }
  /* A drag moves the mark and its line; release saves. A tap on a phone opens the menu, a double-click edits. */
  function dragging(t) {
    const g = t.el;
    let lastTap = 0;
    g.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); menu(alertItems(t.a), e.clientX, e.clientY); };
    g.ondblclick = () => edit(t.a);
    g.onpointerdown = (e) => {
      if (drag || e.button > 0) return;
      closeMenu(); g.setPointerCapture(e.pointerId);
      drag = { t, y: e.clientY, from: cs.priceToCoordinate(t.a.price), price: t.a.price, moved: false, touch: e.pointerType !== 'mouse' };
    };
    g.onpointermove = (e) => {
      if (drag?.t !== t) return;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 5) return;
      drag.moved = true; g.classList.add('drag'); hidePlus();
      const p = cs.coordinateToPrice(Math.max(0, Math.min(chart.paneSize().height, drag.from + dy)));
      if (p > 0) { drag.price = +p.toFixed(dataPrec); t.line.applyOptions({ price: drag.price }); place(); }
    };
    const end = (cancel) => (e) => {
      if (drag?.t !== t) return;
      const d = drag;
      drag = null; g.classList.remove('drag');
      if (cancel) { t.line.applyOptions({ price: t.a.price }); place(); }
      else if (d.moved) { if (d.price !== t.a.price) move(t.a, d.price); }
      else if (d.touch) { // a tap: the menu; a second tap soon after edits
        const now = Date.now();
        if (now - lastTap < 350) { lastTap = 0; closeMenu(); edit(t.a); }
        else { lastTap = now; const r = g.getBoundingClientRect(); menu(alertItems(t.a), r.left - 150, r.top - 8); }
      }
    };
    g.onpointerup = end(false); g.onpointercancel = end(true);
  }
  /* Redraws (scroll, zoom, price-scale drag, new ticks) move the marks with their lines */
  let frame = 0;
  cs.attachPrimitive({ updateAllViews() { frame ||= requestAnimationFrame(() => { frame = 0; place(); }); } });

  /* ---------- the + beside the price scale, the context menu and the shortcut ----------
     Read on the window in the capture phase: a drawing under the finger takes the touch for itself (it stops the event
     before the chart sees it), but never before these listeners, so the + and the menu work over any drawing. */
  let plusT = 0;
  const skip = (t) => !!t?.closest?.('.al-ui, .dw-ui, .rp-ui, .ev-ui, #tools, #legend button, #l-pop, #jl, #sc, #ap, dialog, #al-pops');
  const at = (cx, cy) => { const r = layer.getBoundingClientRect(), z = chart.paneSize(); return { x: cx - r.left, y: cy - r.top, w: z.width, h: z.height }; };
  let crossOn = false;
  /* TradingView puts the crosshair where a finger taps and the + beside its price label: the chart's own crosshair does it,
     set after the chart's own touch handling has run (which would otherwise clear it). */
  function cross(x, y) {
    requestAnimationFrame(() => {
      if (plus.style.display === 'none') return;
      try {
        const t = chart.timeScale().coordinateToTime(x) ?? candles[candles.length - 1].time;
        chart.setCrosshairPosition(cs.coordinateToPrice(y), t, cs); crossOn = true;
      } catch {}
    });
  }
  function showPlus(y, hideAfter, x) {
    if (!candles.length || window.Replay?.on() || window.Replay?.selecting()) return; // as TradingView: no new alerts during Bar Replay
    const price = cs.coordinateToPrice(y);
    if (!(price > 0)) return;
    plus.dataset.price = price.toFixed(dataPrec);
    sizePlus(); plus.style.top = `${y}px`; plus.style.display = 'grid';
    if (x !== undefined) cross(x, y);
    plus.title = `Add alert on ${key(st.sym)} at ${plus.dataset.price}`;
    clearTimeout(plusT); if (hideAfter) plusT = setTimeout(hidePlus, hideAfter);
  }
  function hidePlus() { plus.style.display = 'none'; clearTimeout(plusT); if (crossOn) { crossOn = false; try { chart.clearCrosshairPosition(); } catch {} } }
  plus.onclick = () => {
    const price = plus.dataset.price;
    if (!(+price > 0)) return;
    menu([addItem(price)], 0, 0, plus.getBoundingClientRect());
  };
  function chartMenu(cx, cy) {
    const { y } = at(cx, cy), price = cs.coordinateToPrice(y);
    if (!(price > 0) || !candles.length || window.Replay?.on() || window.Replay?.selecting()) return;
    menu([addItem(price.toFixed(dataPrec))], cx, cy);
  }

  addEventListener('pointermove', (e) => { // a mouse: the + follows the cursor over the chart and the price scale
    if (e.pointerType !== 'mouse' || drag || skip(e.target) || busy()) return;
    const p = at(e.clientX, e.clientY);
    if (p.x >= 0 && p.x < p.w + psw() && p.y >= 0 && p.y < p.h) showPlus(p.y); else hidePlus();
  }, { capture: true, passive: true });
  wrap.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !e.relatedTarget?.closest?.('.al-ui')) hidePlus(); });

  let tp = null; // the touch in progress: a press and hold shows the crosshair and the + (never the menu: that is the +'s), a tap hides them, a move is the chart's or a drawing's
  addEventListener('touchstart', (e) => {
    touchAt = performance.now(); if (tp) clearTimeout(tp.lp); tp = null;
    if (e.touches.length !== 1) return hidePlus();
    if (skip(e.target) || busy() || drag) return;
    const t = e.touches[0], p = at(t.clientX, t.clientY);
    if (p.x < 0 || p.y < 0 || p.x >= p.w || p.y >= p.h) return;
    tp = { cx: t.clientX, cy: t.clientY, x: p.x, y: p.y, moved: false, shown: false };
    tp.lp = setTimeout(() => { if (tp && !tp.moved) { tp.shown = true; showPlus(tp.y, 6000, tp.x); } }, 450); // as on TradingView: hold to get the crosshair and the +
  }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (!tp || !t || tp.moved || Math.hypot(t.clientX - tp.cx, t.clientY - tp.cy) < 8) return;
    tp.moved = true; clearTimeout(tp.lp); hidePlus();
  }, { capture: true, passive: true });
  const touchEnd = (e) => {
    touchAt = performance.now();
    if (!tp) return;
    const k = tp; clearTimeout(k.lp); tp = null;
    if (k.shown) cross(k.x, k.y); // lifting the finger must not take the crosshair away
    else if (e.type === 'touchend' && !k.moved) hidePlus(); // a plain tap dismisses it
  };
  addEventListener('touchend', touchEnd, { capture: true, passive: true });
  addEventListener('touchcancel', touchEnd, { capture: true, passive: true });

  addEventListener('contextmenu', (e) => { // a mouse's right button; a long press on a phone fires this too, and opens nothing
    if (skip(e.target)) return;
    const p = at(e.clientX, e.clientY);
    if (p.x < 0 || p.y < 0 || p.x >= p.w + psw() || p.y >= p.h) return;
    e.preventDefault();
    if (tp || performance.now() - touchAt < 1000 || busy()) return; // from a finger: no menu
    chartMenu(e.clientX, e.clientY);
  }, true);

  addEventListener('keydown', (e) => {
    if (!(e.altKey && e.code === 'KeyA') || dlg.open) return;
    e.preventDefault();
    edit(null, plus.style.display !== 'none' && +plus.dataset.price > 0 ? +plus.dataset.price : undefined); // at the cursor, else the last price
  });

  /* ---------- a firing: pop-up, sound, blinking mark ---------- */
  let ac;
  function beep() {
    try {
      ac ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime;
      [880, 1175].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain(), s = t0 + i * 0.2;
        o.frequency.value = f; g.gain.setValueAtTime(0.15, s); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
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
    setTimeout(() => p.remove(), 10000);
  }
  function fired(m) {
    const a = m.alert || {};
    if (a.id) blink.set(a.id, Date.now() + 6000); // the mark blinks, as on TradingView
    if (a.popup !== false) popup(a, m.text); else if (m.text) toast('🔔 ' + m.text);
    if (a.sound !== false) beep();
    refresh();
  }

  const toggle = (open) => { if (open) window.Watch?.close(); panel.classList.toggle('open', open); $('al').classList.toggle('on', open); if (open) { refresh(); renderList(); } };
  $('al').onclick = () => toggle(!panel.classList.contains('open'));
  $('al-x').onclick = () => toggle(false);
  $('al-new').onclick = () => edit();
  setInterval(() => { if (panel.classList.contains('open') && !document.hidden && !drag) refresh(); }, 5000); // distances
  restyle();
  refresh();
  return { refresh, restyle, fired, close: () => panel.classList.contains('open') && toggle(false) };
})();
