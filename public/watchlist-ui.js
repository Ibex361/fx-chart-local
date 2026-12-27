'use strict';
/* The watchlist panel, after TradingView's: Symbol / Last / Chg / Chg%, several lists, sections, colour flags, sorting,
   drag to reorder, swipe or right-click for actions, TradingView list files. A panel under the chart on a phone, where a
   tap on a row goes to that chart and puts the list away (a change behind an open list was easy to miss); a column beside
   it on a wide screen, where the list stays.
   Costs the broker nothing while closed. Open: live prices for the rows shown (watchfeed.js on the server) and, once per
   symbol and day, 3 daily bars for the previous close. Model: watchlist.js. Text from lists only goes to textContent. */
window.Watch = (() => {
  const W = window.Watchlist;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text, on) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '', onclick: on || null });
  const svg = (d, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="2.6"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'), more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 18), chev: svg('<path d="M6 9l6 6 6-6"/>', 14),
  };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => Store.save(k, JSON.stringify(v)); // store.js: survives a full browser quota
  const COLS = [['sym', 'Symbol'], ['last', 'Last'], ['chg', 'Chg'], ['pct', 'Chg%']];
  const FAST = 300; // ms between two daily-bar reads of one source (cTrader allows 5 history requests a second)

  document.head.append(el('style', '', `
#wl{display:none;flex:0 1 auto;flex-direction:column;position:relative;height:var(--wlh,45%);min-height:0;min-width:0;border-top:1px solid #2e2e2e;background:#0f0f0f;color:#dbdbdb;font:400 13px/18px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;container:wl/inline-size}
#wl.open{display:flex}
#wl button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.wl-grip{height:16px;flex:none;display:grid;place-items:center;cursor:ns-resize;touch-action:none;position:relative}.wl-grip::before{content:'';position:absolute;left:0;right:0;top:-18px;bottom:0} /* a finger-sized target, reaching up over the chart's bottom edge */.wl-grip::after{content:'';width:36px;height:4px;border-radius:2px;background:#4a4a4a}
.wl-h{display:flex;align-items:center;flex:none;gap:2px;height:36px;padding:0 4px 0 8px}
#wl .wl-name{display:flex;align-items:center;gap:6px;min-width:0;height:32px;padding:0 6px;border-radius:6px;font-size:16px;font-weight:600}.wl-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wl-name i{width:10px;height:10px;border-radius:2px;flex:none}
.wl-h .gap{flex:1}
#wl .wl-ib{width:36px;height:34px;flex:none;display:grid;place-items:center;border-radius:6px;color:#b8b8b8}
#wl .wl-ib:active,#wl .wl-name:active{background:#80808040}
.wl-cols,.wr-c{display:grid;grid-template-columns:22px minmax(58px,1fr) minmax(0,84px) minmax(0,76px) 62px;align-items:center;column-gap:6px;padding:0 10px 0 12px}
.wl-cols{flex:none;height:26px;border-bottom:1px solid #2e2e2e;color:#8c8c8c;font-size:11px}
#wl .wl-cols button{height:26px;text-align:right;color:inherit;white-space:nowrap}#wl .wl-cols button:first-child{grid-column:1/3;text-align:left}#wl .wl-cols button.on{color:#dbdbdb}
.wl-l{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;position:relative;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;padding-bottom:env(safe-area-inset-bottom)}
.wr{position:relative;overflow:hidden;border-bottom:1px solid #1c1c1c;cursor:pointer;outline:none}
.wr-c{position:relative;height:42px;background:#0f0f0f;font-variant-numeric:tabular-nums}
.wr-c>.wf{position:absolute;left:0;top:6px;bottom:6px;width:4px;border-radius:0 3px 3px 0}
.wr-logo{width:22px;height:22px;border-radius:50%;background:#222;color:#8c8c8c;font-size:11px;font-weight:700;line-height:22px;text-align:center}
.wn{display:flex;flex-direction:column;min-width:0}.wn b{font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wn small{display:none;font-size:11px;line-height:13px;color:#8c8c8c;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wv{text-align:right;white-space:nowrap;overflow:hidden;border-radius:2px}
.wv.up,.wl-up{color:var(--wup,#089981)}.wv.dn{color:var(--wdn,#f23645)}
.wv.fu{animation:wfu .5s}.wv.fd{animation:wfd .5s}
@keyframes wfu{from{background:#08998155}to{background:transparent}}@keyframes wfd{from{background:#f2364555}to{background:transparent}}
.wr.cur .wr-c{background:#2e2e2e}.wr.cur .wr-c::after{content:'';position:absolute;inset:0;border:1px solid #2962ff;pointer-events:none}
.wr:focus-visible .wr-c{background:#2e2e2e}
@media (hover:hover){.wr:hover .wr-c,.ws:hover{background:#1c1c1c}.wr:hover .wx{display:grid}}
#wl .wx{display:none;position:absolute;right:2px;top:9px;width:24px;height:24px;place-items:center;border-radius:4px;background:#2e2e2e}
.wr-a{position:absolute;right:0;top:0;bottom:0;display:flex;visibility:hidden}.wr.sw .wr-a{visibility:visible}
#wl .wr-a button{width:72px;color:#fff;font-size:12px;font-weight:600}.wr-a button:first-child{background:#2962ff!important}.wr-a button:last-child{background:#f23645!important}
.wr:not(.sm) .wr-c{transition:transform .14s}
.wr.lift{z-index:2;overflow:visible;cursor:grabbing}.wr.lift .wr-c,.ws.lift{background:#262b36;box-shadow:0 6px 16px #000b}
.ws{display:flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-bottom:1px solid #1c1c1c;color:#8c8c8c;font-size:11px;font-weight:600;letter-spacing:.6px;text-transform:uppercase;cursor:pointer;background:#0f0f0f;position:relative;outline:none}
.ws b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:inherit}.ws svg{flex:none;transition:transform .12s}.ws.shut svg{transform:rotate(-90deg)}
.ws.lift{z-index:2}
.wl-drop{position:absolute;left:0;right:0;height:2px;background:#2962ff;z-index:3;pointer-events:none}
.wl-empty{display:flex;flex-direction:column;align-items:center;gap:10px;padding:24px 16px;text-align:center;color:#8c8c8c}
#wl .wl-empty button{padding:8px 18px;border-radius:8px;background:#f2f2f2;color:#0f0f0f;font-weight:600}
@container wl (min-width:460px){.wn small{display:block}.wl-cols,.wr-c{grid-template-columns:22px minmax(0,1fr) 92px 84px 70px}}
@container wl (max-width:340px){.wr-logo{display:none}.wl-cols,.wr-c{grid-template-columns:minmax(56px,1fr) minmax(0,80px) minmax(0,70px) 58px;column-gap:4px}#wl .wl-cols button:first-child{grid-column:1}}
@media (min-width:760px){#wl{height:auto;width:340px;flex:none;border-top:0;border-left:1px solid #2e2e2e}.wl-grip{display:none}.wl-h{padding-top:4px;height:42px}}
dialog.wm{padding:6px 0;width:min(320px,calc(100vw - 32px));max-height:min(560px,calc(100dvh - 32px));border:0;border-radius:8px;background:#1f1f1f;color:#dbdbdb;box-shadow:0 0 0 1px #3d3d3d,0 8px 24px #000a;overflow:auto}
dialog.wm::backdrop{background:#0009}
.wm h2{margin:6px 16px 8px;font-size:12px;font-weight:600;color:var(--mut);text-transform:uppercase;letter-spacing:.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wm hr{border:0;border-top:1px solid var(--ln);margin:6px 0}
.wm .mi{display:flex;align-items:center;gap:12px;width:100%;min-height:44px;padding:0 16px;border:0;border-radius:0;background:none;color:inherit;text-align:left;font-size:14px}
.wm .mi:hover,.wm .mi:active{background:#2e2e2e}.wm .mi.dg{color:#f23645}.wm .mi span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wm .mi small{color:var(--mut)}
.wm .mi i{width:12px;height:12px;border-radius:3px;flex:none}.wm .mi.on{background:#f2f2f2;color:#0f0f0f}.wm .mi.on small{color:#5c5c5c}
.wm .sw{display:flex;justify-content:space-between;padding:2px 12px 6px}.wm .sw button{width:36px;height:36px;padding:0;border:0;border-radius:8px;background:none;display:grid;place-items:center}
.wm .sw button::after{content:'';width:18px;height:18px;border-radius:4px;background:var(--c)}.wm .sw button.on{box-shadow:inset 0 0 0 2px #dbdbdb}
.wm .sw button.no::after{background:none;border:2px solid var(--mut);width:14px;height:14px}
.wm form{display:flex;flex-direction:column;gap:12px;padding:6px 16px 10px}.wm input[type=text],.wm textarea{width:100%;padding:9px 10px;border:1px solid var(--ln);border-radius:8px;background:#0f0f0f;color:inherit;font:inherit}
.wm textarea{height:120px;resize:vertical;font-size:13px}.wm input[type=file]{width:100%;font-size:13px}
.wm .ok{display:flex;justify-content:flex-end;gap:8px}.wm .ok button{min-width:80px;height:38px}.wm p{margin:0;color:var(--mut);font-size:13px}
`));

  /* ---------- state ---------- */
  const me = Math.random().toString(36).slice(2, 8); // so this tab ignores the news of its own saves
  const prefs = { open: false, h: 45, sort: null, flag: null, color: 'red', ...read('wlui', {}) };
  const savePrefs = () => write('wlui', prefs);
  let doc = null, synced = false; // synced: the server's copy has been read, so ours may be written
  const meta = new Map(Object.entries(read('wlm', {})).map(([k, m]) => [k, { ...m, at: 0 }])); // saved prices paint first, then are re-read
  const live = new Map(), streamed = new Set(), rows = new Map(); // key -> live price, keys the server streams, key -> row element
  const list = () => doc.lists.find((l) => l.id === doc.active) || doc.lists[0];
  const items = () => (prefs.flag ? W.flagged(doc, prefs.flag) : list().items);
  const chartKey = () => W.key(st.src, key(st.sym));
  const labelOf = (id) => App.sources().find((s) => s.id === id)?.label || id;
  const isOpen = () => panel.classList.contains('open');

  /* ---------- panel ---------- */
  const main = $('main'), panel = el('div'), button = el('button', 'tb');
  panel.id = 'wl'; panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Watchlist');
  panel.innerHTML = `<div class="wl-grip" role="separator" aria-label="Resize watchlist"></div>
<div class="wl-h"><button type="button" class="wl-name" aria-haspopup="dialog"><i hidden></i><span></span>${ICON.chev}</button><span class="gap"></span>
<button type="button" class="wl-ib" data-a="add" aria-label="Add symbol" title="Add symbol">${ICON.plus}</button><button type="button" class="wl-ib" data-a="menu" aria-label="List options" title="List options">${ICON.more}</button><button type="button" class="wl-ib" data-a="close" aria-label="Close watchlist">${ICON.close}</button></div>
<div class="wl-cols">${COLS.map(([c, t]) => `<button type="button" data-c="${c}">${t}</button>`).join('')}</div>
<div class="wl-l" role="listbox" aria-label="Symbols"></div>`;
  main.append(panel);
  const body = panel.querySelector('.wl-l'), nameBtn = panel.querySelector('.wl-name'), grip = panel.querySelector('.wl-grip');
  button.id = 'wlbtn'; button.type = 'button'; button.title = 'Watchlist (w)'; button.setAttribute('aria-label', 'Watchlist'); button.innerHTML = ICON.list;
  $('tools-l').prepend(button);
  panel.style.setProperty('--wlh', `${prefs.h}%`);

  /* ---------- saving ---------- */
  let putT = 0;
  function save() {
    write('wl', doc);
    if (!synced) return;
    clearTimeout(putT);
    putT = setTimeout(async () => {
      putT = 0;
      try { await api('/api/watchlists', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc, from: me }) }); }
      catch (e) { toast(`Watchlist not saved: ${e.message}`); }
    }, 300);
  }
  function seed() { // first run: the favourites and the chart's symbol, so the list is not empty
    const d = W.sanitize(null), l = d.lists[0];
    for (const f of read('favs', [])) { const i = String(f).indexOf('|'); W.add(l, f.slice(0, i), f.slice(i + 1)); }
    W.add(l, st.src, key(st.sym));
    return d;
  }
  async function pull() {
    const { doc: theirs } = await api('/api/watchlists');
    if (putT) return; // a change made meanwhile is about to be saved: ours is newer
    synced = true;
    if (theirs) { doc = W.sanitize(theirs); write('wl', doc); }
    else { doc ||= seed(); save(); }
    if (isOpen()) { render(); sync(); }
  }
  async function load() {
    if (synced) return;
    const c = read('wl', null);
    if (c) { doc ||= W.sanitize(c); render(); }
    try { await pull(); } catch { setTimeout(() => isOpen() && load(), 3000); }
  }

  /* ---------- prices ---------- */
  const price = (k) => live.get(k) ?? meta.get(k)?.last ?? null;
  const change = (k) => { const m = meta.get(k), p = price(k); return m && p !== null ? Candles.dayChange(m.close, p) : null; };
  const valueOf = (r, col) => {
    if (col === 'sym') return r.s;
    const k = W.key(r.src, r.s), c = change(k);
    return col === 'last' ? price(k) : c ? (col === 'chg' ? c.abs : c.pct) : null;
  };
  let metaT = 0;
  const saveMeta = () => { metaT ||= setTimeout(() => { metaT = 0; write('wlm', Object.fromEntries([...meta].slice(-600))); }, 2000); };

  const shown = () => (doc && isOpen() && !document.hidden ? W.view(items(), prefs.sort, valueOf).filter((r) => r.type === 'sym') : []);
  /* Is this symbol's daily reference due? Once per visit, then after the broker's day has ended (every 10 minutes while
     nothing newer comes), and every minute for a row without a live stream. */
  function due(k) {
    const m = meta.get(k), now = Date.now();
    if (!m || !m.at) return true;
    if (m.bad) return now - m.at > 600000;
    if (!streamed.has(k) && now - m.at > 60000) return true;
    return now / 1000 >= m.start + 86400 && now - m.at > (m.same ? 600000 : 60000);
  }
  /* A row's decimals: the broker's own when it says (fixed: ticks never change them), else the most seen so far */
  const rowDecimals = (digits, old, bars) => {
    const d = Prices.valid(digits);
    return d !== null ? { dec: d, fixed: true } : { dec: Math.max(old?.dec || 0, W.decimals(bars.flatMap((b) => [b.open, b.close]))) };
  };
  const busy = new Set();
  async function read1(src) {
    if (busy.has(src)) return;
    busy.add(src);
    try {
      for (let r; (r = shown().find((x) => x.src === src && due(W.key(x.src, x.s)))); ) {
        const k = W.key(src, r.s), old = meta.get(k);
        try {
          const { bars, digits } = await api(`/api/bars?src=${src}&symbol=${r.s}&tf=D1&count=3&pri=low`);
          const ref = Candles.dayRef(bars);
          if (!ref) throw Object.assign(new Error('no daily bars'), { status: 404 });
          const last = bars[bars.length - 1].close;
          meta.set(k, { start: ref.start, close: ref.close, last, same: old?.start === ref.start, at: Date.now(), ...rowDecimals(digits, old, bars) });
          if (!streamed.has(k)) live.delete(k);
          saveMeta(); paintRow(k);
        } catch (e) {
          if (!e.status || e.status >= 500) break; // the source is connecting or unreachable: the timer tries again
          meta.set(k, { bad: true, at: Date.now() }); paintRow(k);
        }
        await new Promise((ok) => setTimeout(ok, FAST));
      }
    } finally { busy.delete(src); }
  }
  /* Tell the server which rows to stream (nothing while closed or hidden) and start the daily reads. */
  let sent = '[]';
  function sync(force = false) {
    const rs = shown(), usable = new Set(App.sources().filter((s) => s.configured).map((s) => s.id));
    const want = rs.filter((r) => usable.has(r.src) && !meta.get(W.key(r.src, r.s))?.bad).map((r) => [r.src, r.s]);
    const text = JSON.stringify(want);
    if ((text !== sent || (force && want.length)) && App.send({ watch: want })) sent = text;
    for (const src of new Set(want.map((w) => w[0]))) read1(src);
  }
  function quotes(q) {
    for (const [src, s, b] of q) {
      const k = W.key(src, s), was = price(k), m = meta.get(k);
      live.set(k, b);
      if (m && !m.bad) { if (!m.fixed) m.dec = Math.max(m.dec || 0, W.decimals([b])); m.last = b; }
      if (was !== b) paintRow(k, was === null ? 0 : b - was);
    }
    saveMeta(); resort();
  }
  function watching(w) { streamed.clear(); for (const [src, s] of w) streamed.add(W.key(src, s)); }

  /* ---------- drawing ---------- */
  function paintRow(k, move = 0) {
    const row = rows.get(k);
    if (!row) return;
    const m = meta.get(k), p = price(k), c = change(k), dec = m?.dec ?? (p === null ? 0 : W.decimals([p]));
    const [last, chg, pct] = row.vals;
    last.textContent = p === null ? '—' : Legend.num(p, dec);
    chg.textContent = c ? Legend.signed(c.abs, dec) : '—';
    pct.textContent = c ? `${Legend.signed(c.pct, 2)}%` : '—';
    const cls = !c || !+c.abs.toFixed(dec) ? 'wv' : c.abs > 0 ? 'wv up' : 'wv dn';
    chg.className = pct.className = cls;
    if (move) { last.className = 'wv'; void last.offsetWidth; last.className = move > 0 ? 'wv fu' : 'wv fd'; }
    row.title = m?.bad ? `No data for this symbol on ${labelOf(row.src)}` : '';
  }
  function symRow(r, mixed) {
    const k = W.key(r.src, r.s), row = el('div', 'wr');
    row.innerHTML = `<div class="wr-a"><button type="button" data-a="flag">Flag</button><button type="button" data-a="del">Remove</button></div>
<div class="wr-c"><i class="wf"></i><span class="wr-logo" aria-hidden="true"></span><span class="wn"><b></b><small></small></span><span class="wv"></span><span class="wv"></span><span class="wv"></span><button type="button" class="wx" data-a="del" aria-label="Remove">${ICON.close}</button></div>`;
    Object.assign(row, { tabIndex: -1, s: r.s, src: r.src, idx: r.i, k, vals: [...row.querySelectorAll('.wv')] });
    row.setAttribute('role', 'option');
    row.querySelector('.wr-logo').textContent = r.s[0];
    row.querySelector('b').textContent = r.s;
    row.querySelector('small').textContent = mixed ? labelOf(r.src) : window.describeSym?.(r.s) || labelOf(r.src);
    row.querySelector('.wf').style.background = W.COLORS[doc.flags[k]] || '';
    return row;
  }
  function secRow(r) {
    const row = el('div', `ws${r.collapsed ? ' shut' : ''}`);
    row.innerHTML = `${ICON.chev}<b></b>`;
    row.querySelector('b').textContent = r.name;
    Object.assign(row, { tabIndex: 0, idx: r.i, sec: true });
    row.setAttribute('role', 'button'); row.setAttribute('aria-expanded', !r.collapsed);
    return row;
  }
  let gesture = null, open = null, cur = '', order = ''; // open: the row swiped open
  function render() {
    if (!doc || !isOpen()) return;
    if (prefs.flag && !W.flagged(doc, prefs.flag).length) prefs.flag = null;
    const view = W.view(items(), prefs.sort, valueOf), mixed = new Set(items().filter((i) => i.src).map((i) => i.src)).size > 1;
    const up = A.split(colOf(true)).hex, dn = A.split(colOf(false)).hex; // the chart's candle colours, as in the header
    panel.style.setProperty('--wup', up); panel.style.setProperty('--wdn', dn);
    const tag = nameBtn.querySelector('i');
    tag.hidden = !prefs.flag; tag.style.background = W.COLORS[prefs.flag] || '';
    nameBtn.querySelector('span').textContent = prefs.flag ? `${prefs.flag[0].toUpperCase()}${prefs.flag.slice(1)} list` : list().name;
    for (const b of panel.querySelectorAll('.wl-cols button')) {
      const on = prefs.sort?.col === b.dataset.c;
      b.classList.toggle('on', on);
      b.textContent = COLS.find((c) => c[0] === b.dataset.c)[1] + (on ? (prefs.sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
    }
    const at = body.scrollTop;
    rows.clear(); open = null;
    body.replaceChildren(...view.map((r) => {
      if (r.type === 'sec') return secRow(r);
      const row = symRow(r, mixed); rows.set(row.k, row); return row;
    }));
    if (!view.length) {
      const e = el('div', 'wl-empty', 'No symbols in this list yet.');
      e.append(el('button', '', 'Add symbol', addSymbols));
      body.append(e);
    }
    body.scrollTop = at;
    for (const k of rows.keys()) paintRow(k);
    order = view.map((r) => r.i).join();
    cur = ''; current();
    const first = body.querySelector('.wr.cur') || body.querySelector('.wr');
    if (first) first.tabIndex = 0;
  }
  /* While sorted by a price column the order follows the prices, at most every 2 s and never under a finger. */
  let sortT = 0;
  function resort() {
    if (!prefs.sort || prefs.sort.col === 'sym' || sortT) return;
    sortT = setTimeout(() => {
      sortT = 0;
      if (gesture || open || !prefs.sort) return;
      if (W.view(items(), prefs.sort, valueOf).map((r) => r.i).join() !== order) render();
    }, 2000);
  }
  /* Highlight the chart's symbol. Also called by the page whenever the chart's symbol or a source's state changes. */
  let known = 0;
  function current() {
    if (!isOpen() || !doc) return;
    if (App.sources().length !== known) { known = App.sources().length; render(); sync(); return; } // names and streams need the sources
    const k = chartKey();
    if (k === cur) return;
    cur = k;
    for (const [rk, row] of rows) { row.classList.toggle('cur', rk === k); row.setAttribute('aria-selected', rk === k); }
    rows.get(k)?.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- actions ---------- */
  const narrow = () => matchMedia('(max-width:759px)').matches; // the list is under the chart, not beside it
  function choose(row) {
    if (narrow() && prefs.h > 70) setHeight(45); // make room for the chart just picked
    App.choose(row.src, row.s);
    current();
  }
  /* A tap or Enter on a row means "show me this chart". (Up / Down / Space only walk the list, so they leave it open.) */
  let leave = false; // a tap closes on its click, not before: else the click would land on the chart uncovered under it
  function pick(row) {
    if (!narrow()) return choose(row);
    App.choose(row.src, row.s);
    leave = true;
  }
  const leaveNow = () => { if (leave) { leave = false; close(); } };
  function step(d) {
    const all = [...body.querySelectorAll('.wr')];
    if (!all.length) return;
    const i = all.findIndex((r) => r.k === chartKey()), row = all[i < 0 ? (d > 0 ? 0 : all.length - 1) : (i + d + all.length) % all.length];
    choose(row); row.scrollIntoView({ block: 'nearest' });
  }
  const changed_ = () => { save(); render(); sync(); };
  function removeSym(row) {
    const k = row.k;
    if (prefs.flag) { const c = doc.flags[k]; delete doc.flags[k]; changed_(); return toast(`${row.s} unflagged`, 'Undo', () => { doc.flags[k] = c; changed_(); }); }
    const l = list(), i = W.indexOf(l, row.src, row.s);
    if (i < 0) return;
    l.items.splice(i, 1); changed_();
    toast(`${row.s} removed`, 'Undo', () => { W.add(l, row.src, row.s, i); changed_(); });
  }
  function flag(k, color) {
    if (color) { doc.flags[k] = color; prefs.color = color; savePrefs(); } else delete doc.flags[k];
    changed_();
  }
  function addSymbols() {
    if (!doc) return;
    if (prefs.flag) { prefs.flag = null; savePrefs(); render(); }
    const l = list();
    window.Pickers.openSym({
      label: l.name,
      has: (src, s) => W.indexOf(l, src, s) >= 0,
      toggle(src, s) {
        const i = W.indexOf(l, src, s);
        if (i >= 0) l.items.splice(i, 1);
        else if (!W.add(l, src, s)) toast(`A list holds ${W.MAX_ITEMS} symbols`);
        changed_();
      },
    });
  }

  /* ---------- menus ---------- */
  let dlg = null, armed = false;
  function popup(title, fill) {
    if (!dlg) {
      dlg = el('dialog', 'wm');
      /* Lifting the finger after a long press sends a click to what has just appeared under it. So a pointer click counts
         only when its press also began in the dialog (keyboard clicks have detail 0). */
      dlg.addEventListener('pointerdown', () => (armed = true));
      dlg.addEventListener('click', (e) => {
        if (e.detail && !armed) { e.preventDefault(); e.stopPropagation(); }
        else if (e.target === dlg) dlg.close();
      }, true);
      document.body.append(dlg);
    }
    armed = false;
    dlg.replaceChildren(el('h2', '', title));
    fill(dlg);
    if (!dlg.open) dlg.showModal();
  }
  const item = (label, fn, { cls = '', hint, color } = {}) => {
    const b = el('button', `mi ${cls}`, '', () => { dlg.close(); fn(); });
    b.type = 'button';
    if (color) { const i = el('i'); i.style.background = color; b.append(i); }
    b.append(el('span', '', label));
    if (hint !== undefined) b.append(el('small', '', String(hint)));
    return b;
  };
  function form(title, fill, ok, label = 'Save') {
    popup(title, (d) => {
      const f = el('form');
      fill(f);
      const bar = el('div', 'ok'), no = el('button', '', 'Cancel', () => d.close()), yes = el('button', 'on', label);
      no.type = 'button'; bar.append(no, yes); f.append(bar);
      f.onsubmit = (e) => { e.preventDefault(); d.close(); ok(); };
      d.append(f);
    });
  }
  function ask(title, value, ok) {
    const input = Object.assign(el('input'), { type: 'text', value, maxLength: 40, required: true });
    input.setAttribute('aria-label', title);
    form(title, (f) => f.append(input), () => input.value.trim() && ok(input.value.trim()));
    input.select();
  }
  function newList(name, its = []) {
    if (doc.lists.length >= W.MAX_LISTS) return toast(`At most ${W.MAX_LISTS} lists`);
    const l = W.newList(name, its);
    doc.lists.push(l); doc.active = l.id; prefs.flag = null; savePrefs(); body.scrollTop = 0; changed_();
  }
  function listMenu() {
    if (!doc) return;
    const l = list();
    popup('Watchlists', (d) => {
      for (const x of doc.lists) d.append(item(x.name, () => { doc.active = x.id; prefs.flag = null; savePrefs(); body.scrollTop = 0; changed_(); }, { cls: !prefs.flag && x === l ? 'on' : '', hint: W.symbols(x).length }));
      for (const [c, hex] of Object.entries(W.COLORS)) {
        const n = W.flagged(doc, c).length;
        if (n) d.append(item(`${c[0].toUpperCase()}${c.slice(1)} list`, () => { prefs.flag = c; savePrefs(); body.scrollTop = 0; changed_(); }, { cls: prefs.flag === c ? 'on' : '', hint: n, color: hex }));
      }
      d.append(el('hr'), item('Create new list…', () => ask('New list', '', (name) => newList(name))), item('Import list…', importList));
    });
  }
  function optionsMenu() {
    if (!doc) return;
    const l = list();
    popup(prefs.flag ? nameBtn.textContent : l.name, (d) => {
      if (!prefs.flag) {
        if (W.indexOf(l, st.src, key(st.sym)) < 0) d.append(item(`Add ${key(st.sym)} (on chart)`, () => { W.add(l, st.src, key(st.sym)); changed_(); }, { hint: 'Alt W' }));
        d.append(
          item('Add section…', () => ask('New section', '', (name) => { l.items.push({ h: name }); changed_(); })),
          item('Rename list…', () => ask('Rename list', l.name, (name) => { l.name = name; changed_(); })),
          item('Make a copy…', () => ask('Copy list', `${l.name} copy`, (name) => newList(name, l.items.map((x) => ({ ...x }))))),
        );
      }
      d.append(item('Export list…', exportList));
      if (prefs.sort) d.append(item('Back to my own order', () => { prefs.sort = null; savePrefs(); render(); }));
      if (!prefs.flag && doc.lists.length > 1) d.append(el('hr'), item('Delete list…', () => form('Delete list', (f) => f.append(el('p', '', `“${l.name}” and its ${W.symbols(l).length} symbols will be removed.`)), () => {
        doc.lists = doc.lists.filter((x) => x !== l); doc.active = doc.lists[0].id; changed_();
      }, 'Delete'), { cls: 'dg' }));
    });
  }
  function swatches(k) {
    const box = el('div', 'sw');
    const mk = (c) => {
      const b = el('button', (doc.flags[k] || '') === c ? 'on' : c ? '' : 'no', '', () => { dlg.close(); flag(k, c); });
      b.type = 'button'; b.setAttribute('aria-label', c ? `Flag ${c}` : 'No flag');
      if (c) b.style.setProperty('--c', W.COLORS[c]); else b.classList.add('no');
      return b;
    };
    box.append(mk(''), ...Object.keys(W.COLORS).map(mk));
    return box;
  }
  function rowMenu(row) {
    if (row.sec) {
      const l = list(), it = l.items[row.idx];
      return popup(it.h, (d) => d.append(
        item('Rename section…', () => ask('Rename section', it.h, (name) => { it.h = name; changed_(); })),
        item('Remove section (keeps symbols)', () => { l.items.splice(l.items.indexOf(it), 1); changed_(); }, { cls: 'dg' })));
    }
    popup(`${row.s} · ${labelOf(row.src)}`, (d) => {
      d.append(swatches(row.k), el('hr'));
      if (!prefs.flag) d.append(item('Add section above…', () => ask('New section', '', (name) => { list().items.splice(row.idx, 0, { h: name }); changed_(); })));
      const others = doc.lists.filter((x) => prefs.flag || x !== list());
      if (others.length) d.append(item('Add to another list…', () => popup(`Add ${row.s} to`, (d2) => {
        for (const x of others) d2.append(item(x.name, () => { toast(W.add(x, row.src, row.s) ? `${row.s} added to ${x.name}` : `${row.s} is already in ${x.name}`); changed_(); }, { hint: W.symbols(x).length }));
      })));
      d.append(item(prefs.flag ? 'Unflag' : 'Remove from list', () => removeSym(row), { cls: 'dg' }));
    });
  }

  /* ---------- TradingView list files ---------- */
  function exportList() {
    const name = prefs.flag ? `${prefs.flag} list` : list().name, text = W.exportText(items());
    popup(`Export ${name}`, (d) => {
      const f = el('form'), t = Object.assign(el('textarea'), { value: text, readOnly: true });
      t.setAttribute('aria-label', 'List as text');
      const bar = el('div', 'ok');
      const copy = el('button', '', 'Copy', () => { t.select(); navigator.clipboard?.writeText(text).then(() => toast('Copied'), () => document.execCommand('copy')); });
      const file = el('button', 'on', 'Save .txt', () => {
        const a = Object.assign(el('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: `${name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'watchlist'}.txt` });
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); d.close();
      });
      copy.type = file.type = 'button'; bar.append(copy, file); f.append(t, bar); d.append(f);
    });
  }
  function importList() {
    const t = el('textarea'), file = Object.assign(el('input'), { type: 'file', accept: '.txt,text/plain' });
    let name = 'Imported';
    t.placeholder = '###Forex,OANDA:EURUSD,OANDA:GBPUSD'; t.setAttribute('aria-label', 'List as text');
    file.onchange = async () => { const f = file.files[0]; if (f) { name = f.name.replace(/\.txt$/i, ''); t.value = (await f.text()).slice(0, 100000); } };
    form('Import list', (f) => f.append(el('p', '', 'A TradingView list file, or symbols separated by commas. Symbols without a matching source use the chart’s.'), file, t), () => addParsed(name, W.parseText(t.value)), 'Import');
  }
  async function addParsed(name, parsed) {
    const ids = App.sources().filter((s) => s.configured).map((s) => s.id), out = [], missed = [], have = new Map();
    for (const p of parsed) {
      if (p.h !== undefined) { out.push(p); continue; }
      const src = W.sourceFor(p.ex, ids, st.src);
      if (!have.has(src)) have.set(src, await App.symList(src).then((l) => new Set(l), () => null));
      const set = have.get(src);
      if (!set) return toast(`Could not reach ${labelOf(src)}. Try the import again.`);
      if (set.has(p.s)) out.push({ s: p.s, src }); else missed.push(p.s);
    }
    const n = out.filter((x) => x.s).length;
    if (!n) return toast('None of those symbols exist on your sources');
    newList(name, W.sanitize({ lists: [{ items: out }] }).lists[0].items);
    toast(`Imported ${n}${missed.length ? `. Not found: ${missed.slice(0, 6).join(', ')}${missed.length > 6 ? '…' : ''}` : ''}`);
  }

  /* ---------- touch and mouse on the list: tap, hold (menu or drag), swipe ---------- */
  const closeSwipe = () => { if (!open) return; open.classList.remove('sw'); open.querySelector('.wr-c').style.transform = ''; open = null; };
  const rowAt = (t) => t.closest?.('.wr,.ws');
  const canDrag = () => !prefs.sort && !prefs.flag;
  function endGesture() {
    const g = gesture;
    if (!g) return;
    clearTimeout(g.timer); clearInterval(g.scroller);
    g.row.classList.remove('lift', 'sm'); g.line?.remove();
    if (g.mode === 'drag') { g.row.style.transform = ''; }
    gesture = null;
  }
  function dragTo(y) {
    const g = gesture, box = body.getBoundingClientRect();
    g.row.style.transform = `translateY(${y - g.y + body.scrollTop - g.top}px)`;
    const others = [...body.querySelectorAll('.wr,.ws')].filter((r) => r !== g.row);
    const before = others.find((r) => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
    g.to = before ? before.idx : list().items.length;
    const edge = before || others[others.length - 1];
    if (edge) { const b = edge.getBoundingClientRect(); g.line.style.top = `${(before ? b.top : b.bottom) - box.top + body.scrollTop - 1}px`; }
  }
  body.addEventListener('pointerdown', (e) => {
    leave = false;
    if (e.button || e.target.closest('button')) return;
    const row = rowAt(e.target);
    if (gesture) endGesture();
    if (open && row !== open) { closeSwipe(); return; } // the first tap elsewhere only closes
    if (!row) return;
    const g = (gesture = { row, x: e.clientX, y: e.clientY, last: e.clientY, id: e.pointerId, mode: null, top: body.scrollTop, mouse: e.pointerType === 'mouse', was: open === row });
    if (!g.mouse) g.timer = setTimeout(() => { if (gesture === g && !g.mode) { g.mode = 'held'; row.classList.add('lift'); navigator.vibrate?.(12); } }, 420);
  });
  body.addEventListener('pointermove', (e) => {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    g.last = e.clientY;
    if (!g.mode) {
      if (!g.row.sec && !g.mouse && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { g.mode = 'swipe'; clearTimeout(g.timer); body.setPointerCapture(e.pointerId); g.row.classList.add('sm', 'sw'); }
      else if (g.mouse && Math.abs(dy) > 6 && canDrag()) g.mode = 'held';
      else if (Math.hypot(dx, dy) > 10) { g.mode = 'scroll'; clearTimeout(g.timer); }
    }
    if (g.mode === 'held' && Math.abs(dy) > 6) {
      if (!canDrag()) return;
      g.mode = 'drag'; g.line = el('div', 'wl-drop'); body.append(g.line); g.row.classList.add('lift'); body.setPointerCapture(e.pointerId);
      g.scroller = setInterval(() => { // near an edge the list moves under the dragged row
        const b = body.getBoundingClientRect(), v = g.last < b.top + 30 ? -8 : g.last > b.bottom - 30 ? 8 : 0;
        if (v) { body.scrollTop += v; dragTo(g.last); }
      }, 30);
    }
    if (g.mode === 'drag') dragTo(e.clientY);
    if (g.mode === 'swipe') g.row.querySelector('.wr-c').style.transform = `translateX(${Math.max(-144, Math.min(0, dx + (g.was ? -144 : 0)))}px)`;
  });
  body.addEventListener('pointerup', (e) => {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    const { row, mode, to } = g, dx = e.clientX - g.x + (g.was ? -144 : 0);
    endGesture();
    if (mode === 'drag') { if (W.move(list(), row.idx, to)) changed_(); return; }
    if (mode === 'held') return rowMenu(row);
    if (mode === 'swipe') {
      const stay = dx < -60;
      row.querySelector('.wr-c').style.transform = stay ? 'translateX(-144px)' : '';
      row.classList.toggle('sw', stay); open = stay ? row : null;
      return;
    }
    if (mode) return;
    if (open) return closeSwipe();
    if (row.sec) { if (!prefs.flag) { const it = list().items[row.idx]; if (it.c) delete it.c; else it.c = true; changed_(); } return; }
    pick(row);
  });
  body.addEventListener('pointercancel', endGesture);
  body.addEventListener('touchmove', (e) => { if (gesture?.mode === 'held' || gesture?.mode === 'drag') e.preventDefault(); }, { passive: false });
  body.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const row = rowAt(e.target);
    if (row && (e.pointerType === 'mouse' || !gesture)) { endGesture(); rowMenu(row); }
  });
  body.addEventListener('click', (e) => {
    leaveNow();
    const a = e.target.closest('button[data-a]'), row = rowAt(e.target);
    if (!a || !row) return;
    closeSwipe();
    if (a.dataset.a === 'del') removeSym(row);
    else flag(row.k, doc.flags[row.k] ? '' : prefs.color);
  });
  body.addEventListener('keydown', (e) => {
    const row = rowAt(e.target);
    if (!row) return;
    if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); if (row.sec) { const it = list().items[row.idx]; if (it.c) delete it.c; else it.c = true; changed_(); } else { pick(row); leaveNow(); } }
    else if (e.key === 'Delete' && !row.sec) removeSym(row);
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); rowMenu(row); }
  });

  /* ---------- size, open and close ---------- */
  function setHeight(h) { prefs.h = Math.round(Math.max(20, Math.min(90, h))); panel.style.setProperty('--wlh', `${prefs.h}%`); savePrefs(); }
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const total = main.clientHeight, y0 = e.clientY, h0 = panel.offsetHeight;
    let pct = prefs.h;
    grip.onpointermove = (m) => { pct = ((h0 + y0 - m.clientY) / total) * 100; panel.style.setProperty('--wlh', `${Math.max(8, Math.min(90, pct))}%`); };
    grip.onpointerup = grip.onpointercancel = () => {
      grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
      if (pct < 15) { setHeight(45); close(); } else setHeight(pct); // dragged to the bottom: put away
    };
  });
  let timer = 0, beat = 0;
  function show(yes) {
    if (yes) window.Tree?.close();
    panel.classList.toggle('open', yes); button.classList.toggle('on', yes); button.setAttribute('aria-pressed', yes);
    prefs.open = yes; savePrefs();
    clearInterval(timer);
    if (yes) {
      window.Alerts?.close();
      for (const m of meta.values()) m.at = 0; // prices may have moved while it was closed
      live.clear();
      render(); load(); sync(true);
      timer = setInterval(() => { if (++beat % 6 === 0) sync(true); else sync(); }, 5000); // every 30 s the server is asked again, for sources that were not ready
    } else { endGesture(); sync(); }
  }
  const close = () => isOpen() && show(false);
  button.onclick = () => show(!isOpen());
  panel.querySelector('[data-a=close]').onclick = close;
  panel.querySelector('[data-a=add]').onclick = addSymbols;
  panel.querySelector('[data-a=menu]').onclick = optionsMenu;
  nameBtn.onclick = listMenu;
  panel.querySelector('.wl-cols').onclick = (e) => { const b = e.target.closest('button'); if (b) { prefs.sort = W.cycle(prefs.sort, b.dataset.c); savePrefs(); render(); sync(); } };
  document.addEventListener('visibilitychange', () => isOpen() && sync());
  /* TradingView's keys: w shows the list, Up / Down / Space walk it, Alt+W adds the chart's symbol, Alt+Enter flags it. */
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input,textarea,select,dialog[open]') || document.querySelector('dialog[open]')) return;
    if (e.code === 'KeyW' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (!e.altKey) return show(!isOpen());
      if (doc && W.add(list(), st.src, key(st.sym))) { changed_(); toast(`${key(st.sym)} added to ${list().name}`); }
      return;
    }
    if (!isOpen() || !doc) return;
    if (e.altKey && e.key === 'Enter') { e.preventDefault(); return flag(chartKey(), doc.flags[chartKey()] ? '' : prefs.color); }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.key === ' ' && !e.target.closest?.('button'))) {
      e.preventDefault(); step(e.key === 'ArrowUp' || (e.key === ' ' && e.shiftKey) ? -1 : 1);
    }
  });

  if (prefs.open) show(true);

  return {
    close, current, quotes, watching,
    online() { sent = '[]'; streamed.clear(); if (isOpen()) { load(); sync(true); } }, // a new socket knows nothing
    saved(from) { if (from !== me && synced && !putT) pull().catch(() => {}); }, // another tab changed the lists
    redraw: render,
  };
})();
