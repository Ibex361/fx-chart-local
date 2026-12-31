'use strict';
/* Toolbar pickers: the interval dialog and the symbol sheet (tabs per source + favourites, searchable).
   Nothing here runs at start: the DOM is built on the first tap, and no request is made except the symbol list of a
   source tab the person opens (the chart's own source reuses the list the page already fetched).
   The search helpers at the top are pure functions, so test/pickers.test.mjs can run them in Node. */
(() => {
  /* ---------- pure helpers ---------- */
  const CUR = { USD: 'U.S. Dollar', EUR: 'Euro', GBP: 'British Pound', JPY: 'Japanese Yen', CHF: 'Swiss Franc', AUD: 'Australian Dollar', CAD: 'Canadian Dollar', NZD: 'New Zealand Dollar', SEK: 'Swedish Krona', NOK: 'Norwegian Krone', DKK: 'Danish Krone', PLN: 'Polish Zloty', CZK: 'Czech Koruna', HUF: 'Hungarian Forint', TRY: 'Turkish Lira', MXN: 'Mexican Peso', ZAR: 'South African Rand', SGD: 'Singapore Dollar', HKD: 'Hong Kong Dollar', CNH: 'Chinese Yuan', CNY: 'Chinese Yuan', THB: 'Thai Baht', ILS: 'Israeli Shekel', XAU: 'Gold', XAG: 'Silver', XPT: 'Platinum', XPD: 'Palladium' };
  const CRYPTO = { BTC: 'Bitcoin', ETH: 'Ethereum', LTC: 'Litecoin', XRP: 'Ripple', BCH: 'Bitcoin Cash', SOL: 'Solana', ADA: 'Cardano', DOGE: 'Dogecoin', DOT: 'Polkadot', LINK: 'Chainlink', BNB: 'BNB', AVAX: 'Avalanche' };
  /* A readable name only where it is certain: a pair of known currencies / metals, or a known coin against one. */
  function describe(s) {
    if (/^[A-Z]{6}$/.test(s) && CUR[s.slice(0, 3)] && CUR[s.slice(3)]) return `${CUR[s.slice(0, 3)]} / ${CUR[s.slice(3)]}`;
    for (const c in CRYPTO) if (s.startsWith(c)) { const q = s.slice(c.length); if (CUR[q] || q === 'USDT') return `${CRYPTO[c]} / ${CUR[q] || 'Tether'}`; }
    return '';
  }
  const entry = (s, src = '') => { const d = describe(s); return { s, d, dl: d.toLowerCase(), src }; };
  /* Best matches first: exact symbol, symbol prefix, symbol contains, name contains. Order inside a group is kept. */
  function rank(list, text) {
    const q = String(text).trim().toLowerCase(), Q = q.replace(/[^a-z0-9]/g, '').toUpperCase();
    if (!Q) return list;
    const g = [[], [], [], []];
    for (const e of list) {
      if (e.s === Q) g[0].push(e);
      else if (e.s.startsWith(Q)) g[1].push(e);
      else if (e.s.includes(Q)) g[2].push(e);
      else if (e.dl && e.dl.includes(q)) g[3].push(e);
    }
    return g[0].concat(g[1], g[2], g[3]);
  }
  const TF_INFO = { M1: '1 minute', M2: '2 minutes', M3: '3 minutes', M5: '5 minutes', M15: '15 minutes', M30: '30 minutes', H1: '1 hour', H2: '2 hours', H4: '4 hours', D1: '1 day', W1: '1 week', MN1: '1 month' };
  const TF_GROUPS = [['Minutes', ['M1', 'M2', 'M3', 'M5', 'M15', 'M30']], ['Hours', ['H1', 'H2', 'H4']], ['Days', ['D1', 'W1', 'MN1']]]; // TradingView's menu: weeks and months sit under Days

  /* The label TradingView shows for an interval: M5 -> 5m, H4 -> 4h, D1 -> 1D, MN1 -> 1M. */
  const short = (k) => { const [, u, n] = /^(MN|M|H|D|W)(\d+)$/.exec(k) || []; return u ? n + { M: 'm', H: 'h', D: 'D', W: 'W', MN: 'M' }[u] : k; };

  if (typeof module !== 'undefined' && module.exports) { module.exports = { short, describe, entry, rank, TF_GROUPS }; return; }

  /* ---------- browser part ---------- */
  window.describeSym = describe; // the legend's title (Settings > Status line)
  const A = window.App; // bridge from index.html: st, sources, tfs(), setTf, choose, symList, dots, key
  const $ = (id) => document.getElementById(id);
  const ICON = {
    star: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.4 6.9 19.3 8 13.6 3.7 9.6l5.8-.7z"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h14v14H5zM5 10h14M9 4v4M15 4v4"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const fav = new Set(read('favs', [])); // "source|SYMBOL"
  const favKey = (src, s) => `${src}|${s}`;
  const saveFav = () => Store.write('favs', [...fav]); // synced to the server (store.js)
  const labelOf = (id) => A.sources().find((x) => x.id === id)?.label || id;

  /* A dialog that opens as a floating card centred on the screen, on a phone and on a wide screen alike (CSS decides). */
  function sheet(id, cls, html) {
    const d = document.createElement('dialog');
    d.id = id; d.className = 'sheet ' + cls; d.innerHTML = html;
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // tap on the dimmed area
    d.querySelector('[data-x]').setAttribute('autofocus', ''); // opening focuses the close button, so a phone's keyboard stays down until the search box is tapped
    document.body.append(d);
    return d;
  }

  /* ---------- interval dialog ---------- */
  let tfd;
  function openTf() {
    const have = A.tfs();
    if (!tfd) {
      tfd = sheet('tf-dlg', 'tf', `<div class="sh-h"><button class="x" data-x aria-label="Close">${ICON.close}</button></div><div class="sh-b" id="tf-b"></div>`);
      tfd.setAttribute('aria-label', 'Interval');
      tfd.querySelector('[data-x]').onclick = () => tfd.close();
      tfd.addEventListener('keydown', (e) => { // arrows move between tiles
        const h = { ArrowLeft: -1, ArrowRight: 1 }[e.key], v = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!h && !v) return;
        const t = [...tfd.querySelectorAll('.tile')], i = t.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        if (h) return t[Math.max(0, Math.min(t.length - 1, i + h))].focus();
        // up and down: the tile on the nearest row above or below that sits closest to this one (the groups differ in size)
        const r = t[i].getBoundingClientRect(), mid = r.left + r.width / 2;
        let best = null, bd = Infinity, bx = Infinity;
        for (const o of t) {
          const q = o.getBoundingClientRect(), dy = (q.top - r.top) * v;
          if (dy < 2) continue;
          const dx = Math.abs(q.left + q.width / 2 - mid);
          if (dy < bd - 2 || (Math.abs(dy - bd) <= 2 && dx < bx)) { best = o; bd = dy; bx = dx; }
        }
        best?.focus();
      });
      $('tf-b').onclick = (e) => {
        const b = e.target.closest('.tile');
        if (!b) return;
        if (b.id === 'tf-go') { tfd.close(); return void window.GoTo.open(); }
        if (b.dataset.range) window.GoTo.range(b.dataset.range);
        else A.setTf(b.dataset.tf); // starts the load first,
        tfd.close();           // then the dialog goes
      };
    }
    const body = $('tf-b'), frag = document.createDocumentFragment();
    const section = (title, cls, tiles) => {
      const g = document.createElement('div'); g.className = 'tg ' + cls;
      g.innerHTML = `<div class="tl"></div><div class="tt"></div>`;
      g.firstChild.textContent = title; g.lastChild.append(...tiles);
      frag.append(g);
    };
    const tile = (text, name) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'tile'; b.textContent = text; b.setAttribute('aria-label', name); return b; };
    const ranges = window.GoTo.ranges().map((id) => { const b = tile(id, `Date range ${id}`); b.dataset.range = id; return b; });
    const go = tile('', 'Go to');
    go.id = 'tf-go'; go.innerHTML = `${ICON.search}<span>Go to</span>`;
    section('Date range', 'dr', [...ranges, go]);
    frag.append(Object.assign(document.createElement('h2'), { textContent: 'Interval' }));
    for (const [name, list] of TF_GROUPS) {
      const row = list.filter((k) => have.includes(k));
      if (!row.length) continue;
      section(name, '', row.map((k) => {
        const b = tile(short(k), TF_INFO[k] || k);
        b.classList.toggle('on', k === A.st.tf); b.dataset.tf = k; b.setAttribute('aria-pressed', k === A.st.tf);
        return b;
      }));
    }
    body.replaceChildren(frag);
    tfd.showModal();
    (body.querySelector('.tile.on') || body.querySelector('[data-tf]'))?.focus({ preventScroll: true });
  }

  /* ---------- symbol sheet ---------- */
  const ROW = 56, OVER = 6, FAVS = '*';
  let dlg, listEl, inner, input, tabsEl, stateEl, pool = [], tab = FAVS, items = [], ver = 0, hi = -1, hiOn = false, tabGen = 0, frame = 0;
  const built = new Map(); // source -> entries (built once from the cached symbol list)
  const tpl = document.createElement('template');
  tpl.innerHTML = `<div class="r" role="option"><button class="gr" tabindex="-1" aria-label="Move. Drag, or use the arrow keys" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 6h2v2H8zm6 0h2v2h-2zM8 11h2v2H8zm6 0h2v2h-2zM8 16h2v2H8zm6 0h2v2h-2z"/></svg></button><span class="rt"><b></b><small></small></span><span class="rs"></span><button class="st" tabindex="-1" aria-label="Favourite">${ICON.star}</button></div>`;

  let mode = null; // adding to a watchlist: { label, has(src, s), toggle(src, s) }; the sheet then stays open
  function openSym(add) {
    mode = add || null;
    if (!dlg) buildSym();
    input.placeholder = mode ? `Add symbol to ${mode.label}` : 'Search symbol or name';
    input.value = ''; hiOn = false; hi = -1;
    tab = A.st.src; // opens on the chart's own source
    dlg.showModal(); // open first: the list needs its real height to centre the current symbol
    drawTabs(); show();
    if (matchMedia('(pointer:fine)').matches) input.focus(); // on a phone the keyboard would cover the list
  }
  function buildSym() {
    dlg = sheet('sym-dlg', 'sym', `
      <div class="sh-s"><label class="sf">${ICON.search}<input type="text" id="sy-q" placeholder="Search symbol or name" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-expanded="true" aria-controls="sy-l" aria-label="Search symbols"><button class="x" id="sy-c" aria-label="Clear" hidden>${ICON.close}</button></label><button class="x" data-x aria-label="Close">${ICON.close}</button></div>
      <div class="tabs" id="sy-t" role="tablist"></div>
      <div class="sl" id="sy-l" role="listbox" aria-label="Symbols"><div id="sy-in"></div></div>
      <div class="sy-m" id="sy-m" hidden></div>`);
    listEl = $('sy-l'); inner = $('sy-in'); input = $('sy-q'); tabsEl = $('sy-t'); stateEl = $('sy-m');
    dlg.querySelector('[data-x]').onclick = () => dlg.close();
    $('sy-c').onclick = () => { input.value = ''; input.focus(); onQuery(); };
    input.oninput = onQuery;
    input.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!items.length) return;
        hiOn = true; hi = Math.max(0, Math.min(items.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1)));
        const top = hi * ROW; if (top < listEl.scrollTop) listEl.scrollTop = top; else if (top + ROW > listEl.scrollTop + listEl.clientHeight) listEl.scrollTop = top + ROW - listEl.clientHeight;
        draw();
      } else if (e.key === 'Enter') { const it = items[hi >= 0 ? hi : 0]; if (it && (hiOn || input.value)) (mode ? toggleAdd : pick)(it); }
    };
    listEl.addEventListener('scroll', () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); }, { passive: true });
    new ResizeObserver(() => dlg.open && draw()).observe(listEl);
    listEl.addEventListener('pointerdown', dragStart);
    listEl.addEventListener('keydown', (e) => {
      const r = e.target.closest('.gr')?.parentNode, d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!r || !d) return;
      e.preventDefault(); const to = move(r.idx, r.idx + d); saveFav(); pool.find((x) => x.idx === to)?.querySelector('.gr').focus();
    });
    listEl.onclick = (e) => {
      const r = e.target.closest('.r'); if (!r || e.target.closest('.gr')) return;
      const it = items[r.idx];
      if (!it) return;
      if (mode) return toggleAdd(it);
      if (e.target.closest('.st')) return toggleFav(it);
      pick(it);
    };
    listEl.onpointerdown = () => { hiOn = false; };
    tabsEl.onclick = (e) => { const b = e.target.closest('.tab'); if (b) { tab = b.dataset.id; input.value = ''; hiOn = false; drawTabs(); show(); } };
    tabsEl.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { tabsEl.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false }); // a mouse wheel scrolls the tabs sideways
    tabsEl.onkeydown = (e) => { // arrows move between tabs
      const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return;
      const t = [...tabsEl.children], i = t.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault(); t[Math.max(0, Math.min(t.length - 1, i + d))].focus();
    };
    $('sy-m').onclick = (e) => { if (e.target.closest('[data-retry]')) show(); };
  }
  const onQuery = () => { $('sy-c').hidden = !input.value; hiOn = true; hi = 0; fill(true); };

  function drawTabs() {
    const src = A.sources(), ok = src.filter((s) => s.configured), no = src.filter((s) => !s.configured);
    const mk = (id, html, cls = '') => `<button class="tab${id === tab ? ' on' : ''}${cls}" role="tab" aria-selected="${id === tab}" data-id="${id}">${html}</button>`;
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const order = [...ok, ...no].sort((a, b) => (b.id === 'exness') - (a.id === 'exness')); // Exness sits beside Favourites
    tabsEl.innerHTML = mk(FAVS, `<span class="ts">${ICON.star}</span>Favourites`) +
      order.map((s) => mk(s.id, `<i class="td${A.up(s.id) ? ' up' : ''}"></i>${esc(s.label)}`, s.configured ? '' : ' off')).join('');
    tabsEl.querySelector('.tab.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  A.onDots = () => { dlg?.open && drawTabs(); };

  /* Fill the list for the current tab. Favourites need nothing; a source needs its symbol list (cached, or fetched once). */
  let all = []; // entries of the tab, before the search text is applied
  const favEntries = () => [...fav].map((k) => { const i = k.indexOf('|'); return entry(k.slice(i + 1), k.slice(0, i)); });
  async function show() {
    const g = ++tabGen;
    $('sy-c').hidden = !input.value;
    if (tab === FAVS) { all = favEntries(); return fill(true); }
    const s = A.sources().find((x) => x.id === tab);
    if (!s?.configured) return note(`${s ? s.label : 'This source'} is not set up`, 'Add its keys to .env and restart the server.');
    if (!built.has(tab)) {
      all = []; items = []; note(`Connecting to ${s.label}…`, 'Loading its symbols.', true);
      try {
        const list = await A.symList(tab);
        if (g !== tabGen) return;
        built.set(tab, list.map((n) => entry(n, tab)));
      } catch (e) {
        if (g !== tabGen) return;
        return note(`Could not load ${s.label} symbols`, e.message || '', false, true);
      }
    }
    all = built.get(tab); fill(true); toCurrent();
  }
  function toCurrent() { // the chart's own symbol, centred, when its source's tab opens
    if (input.value || tab !== A.st.src) return;
    const i = items.findIndex((e) => e.s === A.st.sym);
    if (i >= 0) { listEl.scrollTop = Math.max(0, i * ROW - (listEl.clientHeight - ROW) / 2); draw(); }
  }
  function note(title, text, busy, retry) {
    listEl.hidden = true; stateEl.hidden = false;
    stateEl.innerHTML = `<div class="nb${busy ? ' busy' : ''}"><b></b><span></span>${retry ? '<button data-retry class="on">Try again</button>' : ''}</div>`;
    stateEl.querySelector('b').textContent = title; stateEl.querySelector('span').textContent = text;
  }
  /* The order of the favourites is the person's: the first three are on the quick wheel. A row is moved by its grip. */
  const sortable = () => tab === FAVS && !mode && !input.value;
  let held = -1; // the row being moved
  function move(from, to) {
    to = Math.max(0, Math.min(all.length - 1, to));
    if (to === from) return from;
    all.splice(to, 0, all.splice(from, 1)[0]);
    fav.clear(); for (const e of all) fav.add(favKey(e.src, e.s));
    if (held === from) held = to;
    fill(false);
    return to;
  }
  function dragStart(e) {
    const grip = e.target.closest('.gr');
    if (!grip || !sortable()) return;
    e.preventDefault();
    held = grip.parentNode.idx; ver++; draw();
    let y = e.clientY, raf = 0, changed = false;
    const step = () => {
      const box = listEl.getBoundingClientRect();
      if (y < box.top + 30) listEl.scrollTop -= 8; else if (y > box.bottom - 30) listEl.scrollTop += 8;
      const from = held;
      if (move(from, Math.floor((y - box.top + listEl.scrollTop) / ROW)) !== from) changed = true;
      raf = requestAnimationFrame(step);
    };
    const onMove = (ev) => { y = ev.clientY; };
    const end = () => {
      cancelAnimationFrame(raf); removeEventListener('pointermove', onMove); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      held = -1; ver++; draw(); if (changed) saveFav();
    };
    addEventListener('pointermove', onMove); addEventListener('pointerup', end); addEventListener('pointercancel', end);
    raf = requestAnimationFrame(step);
  }
  /* Apply the search text to the tab's entries and draw; reset = jump back to the top. */
  function fill(reset) {
    items = rank(all, input.value); ver++;
    if (hi >= items.length) hi = items.length - 1;
    inner.style.height = `${items.length * ROW}px`;
    if (items.length) { stateEl.hidden = true; listEl.hidden = false; if (reset) listEl.scrollTop = 0; return draw(); }
    const q = input.value.trim();
    if (q) note(`No match for “${q}”`, tab === FAVS ? 'Searching your favourites.' : `Searching ${labelOf(tab)}.`);
    else if (tab === FAVS) { note('No favourites yet', 'Tap the star beside a symbol to keep it here, whichever source it comes from.'); stateEl.firstChild.insertAdjacentHTML('afterbegin', `<span class="big">${ICON.star}</span>`); }
    else note(`${labelOf(tab)} has no symbols`, '');
  }

  const onWheel = (i) => sortable() && i < 3;
  /* Virtual list: only the rows in view (plus a few) exist as DOM nodes, so thousands of symbols cost the same as ten. */
  function draw() {
    if (!dlg?.open || listEl.hidden) return;
    const top = listEl.scrollTop, h = listEl.clientHeight || 400;
    const a = Math.max(0, Math.floor(top / ROW) - OVER), b = Math.min(items.length, Math.ceil((top + h) / ROW) + OVER), n = Math.max(0, b - a);
    while (pool.length < n) { const r = tpl.content.firstChild.cloneNode(true); r.id = `sy-r${pool.length}`; r.idx = -1; r.eb = r.querySelector('b'); r.es = r.querySelector('small'); r.ec = r.querySelector('.rs'); r.ef = r.querySelector('.st'); inner.append(r); pool.push(r); }
    let active = '';
    for (let k = 0; k < pool.length; k++) {
      const r = pool[k];
      if (k >= n) { if (r.idx !== -1) { r.style.display = 'none'; r.idx = -1; } continue; }
      const i = a + k, it = items[i];
      const on = !mode && it.s === A.st.sym && (it.src || tab) === A.st.src, f = mode ? mode.has(it.src || tab, it.s) : fav.has(favKey(it.src || tab, it.s)), h2 = hiOn && i === hi;
      if (r.idx !== i || r.ver !== ver || r.on !== on || r.f !== f || r.h !== h2) {
        if (r.idx !== i || r.ver !== ver) {
          r.style.display = ''; r.style.transform = `translateY(${i * ROW}px)`;
          r.eb.textContent = it.s; r.es.textContent = it.d;
          r.classList.toggle('nd', !it.d);
          r.ec.textContent = tab === FAVS ? (onWheel(i) ? 'Wheel · ' : '') + labelOf(it.src) : ''; r.ec.hidden = tab !== FAVS;
          r.firstChild.hidden = !sortable(); r.classList.toggle('mv', i === held);
        }
        r.classList.toggle('cur', on); r.classList.toggle('hi', h2); r.setAttribute('aria-selected', on);
        r.ef.classList.toggle('on', f); r.ef.setAttribute('aria-pressed', f); const icon = mode ? (f ? ICON.check : ICON.plus) : ICON.star;
        if (r.icon !== icon) { r.ef.innerHTML = icon; r.icon = icon; r.ef.classList.toggle('add', !!mode); }
        r.ef.setAttribute('aria-label', f ? `Remove ${it.s} from ${mode ? mode.label : 'favourites'}` : `Add ${it.s} to ${mode ? mode.label : 'favourites'}`);
        r.idx = i; r.ver = ver; r.on = on; r.f = f; r.h = h2;
      }
      if (h2) active = r.id;
    }
    if (active) input.setAttribute('aria-activedescendant', active); else input.removeAttribute('aria-activedescendant');
  }

  function toggleFav(it) {
    const k = favKey(it.src || tab, it.s);
    if (!fav.delete(k)) fav.add(k);
    saveFav();
    if (tab === FAVS) { all = favEntries(); fill(false); } else draw(); // a removed favourite leaves the list where you are
  }
  function toggleAdd(it) { mode.toggle(it.src || tab, it.s); draw(); }
  function pick(it) {
    A.choose(it.src || tab, it.s); // the chart starts loading before the sheet goes away
    dlg.close();
  }

  $('symbtn').onclick = $('srcbtn').onclick = () => openSym();
  $('tfbtn').onclick = openTf;
  addEventListener('keydown', (e) => { // desktop: "/" or Ctrl/Cmd+K opens the symbol search, like most chart tools
    if (e.target.closest?.('input,textarea,select,dialog[open]') && !(e.key === 'k' && (e.ctrlKey || e.metaKey))) return;
    if ((e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.key === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); if (!document.querySelector('dialog[open]')) openSym(); }
  });
  window.Pickers = { openSym, openTf };
})();
