'use strict';
/* Alerts UI: draggable handles on the chart, a "+" beside the price scale, the alerts panel and the editor.
   Uses the page's globals (chart, cs, st, api, toast ...). All user text goes through textContent. */
window.Alerts = (() => {
  const el = (tag, cls, text, on) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '', onclick: on || null });
  const COND = { cross: 'Crossing', up: 'Crossing up', down: 'Crossing down' };
  const ICON = { cross: '↕', up: '↑', down: '↓' };
  document.head.append(el('style', '', `
#main{display:flex;flex:1;min-height:0;flex-direction:column}
#ap{display:none;flex-direction:column;height:42%;border-top:1px solid var(--ln);background:#131720}
#ap.open{display:flex}
@media (min-width:760px){#main{flex-direction:row}#ap{height:auto;width:320px;border:0;border-left:1px solid var(--ln)}}
.ah{display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--ln)}.ah b{flex:1}
#al-list{overflow:auto;flex:1}
.row{display:flex;gap:4px;align-items:center;padding:7px 8px;border-bottom:1px solid var(--ln);cursor:pointer}
.row>div{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row small{display:block;color:var(--mut);overflow:hidden;text-overflow:ellipsis}
.row.off>div{opacity:.5}.row button{min-width:36px;height:36px;background:none;border:0}
.empty{padding:20px;text-align:center;color:var(--mut)}
#al-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4}
.dot,#al-plus{position:absolute;pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none}
.dot{width:36px;height:36px;margin-top:-18px;display:grid;place-items:center;cursor:ns-resize}
.dot::after{content:'';width:10px;height:10px;border-radius:50%;background:#f5a623;box-shadow:0 0 0 2px var(--bg);transition:transform .1s}
.dot:hover::after,.dot.sel::after{transform:scale(1.3)}.dot.drag::after{transform:scale(1.6)}
#al-menu{position:absolute;display:none;pointer-events:auto;align-items:center;gap:2px;padding:3px 3px 3px 10px;background:#1b1f27;border:1px solid var(--ln);border-radius:8px;box-shadow:0 4px 14px #0008;white-space:nowrap}
#al-menu span{max-width:150px;overflow:hidden;text-overflow:ellipsis;margin-right:6px}#al-menu button{width:36px;height:34px;border:0;background:none}
#al-plus{display:none;width:28px;height:28px;margin-top:-14px;padding:0;border-radius:50%;background:#2962ff;border:0;font-size:18px}
#al-dlg label>*:last-child{width:170px}#al-dlg select{background:#1b1f27;color:var(--fg);border:1px solid var(--ln);border-radius:6px;padding:6px}
#al-dlg .ah{border:0;padding:8px 0 0;justify-content:flex-end}`));

  const wrap = $('wrap'), main = el('div'), panel = el('div'), layer = el('div'), plus = el('button', '', '+');
  main.id = 'main'; panel.id = 'ap'; layer.id = 'al-layer'; plus.id = 'al-plus'; plus.title = 'Add alert at this price';
  wrap.before(main); main.append(wrap, panel); layer.append(plus); wrap.append(layer);
  panel.innerHTML = `<div class="ah"><b>Alerts</b><button id="al-scope"></button><button id="al-new">+ New</button><button id="al-x" aria-label="Close">✕</button></div><div id="al-list"></div>`;
  const dlg = el('dialog'); dlg.id = 'al-dlg';
  dlg.innerHTML = `<b></b>
<label>Condition<select name="cond">${Object.entries(COND).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
<label>Price<input name="price" type="number" step="any" inputmode="decimal"></label>
<label>Trigger<select name="repeat"><option value="">Only once</option><option value="1">Every time (max 1/min)</option></select></label>
<label>Note<input name="note" maxlength="140" placeholder="Optional"></label>
<div class="ah"><button data-a="no">Cancel</button><button data-a="ok" class="on">Save</button></div>`;
  document.body.append(dlg);
  const menu = el('div'), about = el('span'); menu.id = 'al-menu'; layer.append(menu);
  let picked = null; // the dot whose toolbar is open
  const pick = (t) => { picked?.tag.classList.remove('sel'); picked = t; t?.tag.classList.add('sel'); place(); };
  const tool = (icon, title, fn) => { const b = el('button', '', icon, () => { const a = picked.a; pick(null); fn(a); }); b.title = title; b.setAttribute('aria-label', title); return b; };
  menu.append(about, tool('✎', 'Edit alert', (a) => edit(a)), tool('⏸', 'Pause alert', (a) => send('PATCH', a.id, { status: 'paused' })), tool('🗑', 'Delete alert', (a) => remove(a)));
  addEventListener('pointerdown', (e) => { if (picked && !menu.contains(e.target) && e.target !== picked.tag) pick(null); }, true);
  const field = (n) => dlg.querySelector(`[name=${n}]`);

  let list = [], all = false, drag = null, seq = 0;
  const tags = new Map(); // id -> { a, line, tag }
  const here = (a) => a.src === st.src && a.symbol === key(st.sym);
  const fmt = (a, p = a.price) => (here(a) && candles.length ? p.toFixed(prec) : String(p));

  /* ---------- server ---------- */
  async function refresh() {
    const n = ++seq;
    try { const l = await api('/api/alerts'); if (n === seq) { list = l; render(); } } catch {}
  }
  async function send(method, id, body) {
    try {
      await api('/api/alerts' + (id ? `?id=${id}` : ''), { method, body: body && JSON.stringify(body) });
      return true;
    } catch (e) { toast(e.message); return false; } finally { await refresh(); }
  }
  async function create(a) {
    if (await send('POST', '', a)) toast(`Alert set: ${a.symbol} ${a.price}`);
  }
  async function remove(a) {
    if (await send('DELETE', a.id)) toast('Alert deleted', 'Undo', async () => {
      if (!(await send('POST', '', a))) return;
      if (a.status !== 'active') send('PATCH', list[list.length - 1].id, { status: 'paused' });
    });
  }
  async function move(a, price) {
    const old = a.price;
    a.price = price; render();
    if (await send('PATCH', a.id, { price })) toast(`Alert moved to ${price}`, 'Undo', () => send('PATCH', a.id, { price: old }));
  }

  /* ---------- editor ---------- */
  function edit(a) {
    const price = a?.price ?? candles[candles.length - 1]?.close;
    if (!price) return toast('Wait for the chart to load');
    const t = a || { src: st.src, symbol: key(st.sym), cond: 'cross', repeat: false, note: '' };
    dlg.querySelector('b').textContent = `${a ? 'Edit' : 'New'} alert · ${t.symbol}`;
    field('cond').value = t.cond; field('price').value = a ? price : price.toFixed(dataPrec);
    field('repeat').value = t.repeat ? '1' : ''; field('note').value = t.note;
    dlg.querySelector('[data-a=no]').onclick = () => dlg.close();
    dlg.querySelector('[data-a=ok]').onclick = () => {
      const o = { cond: field('cond').value, price: +field('price').value, repeat: !!field('repeat').value, note: field('note').value.trim() };
      if (!(o.price > 0)) return toast('Enter a price');
      dlg.close();
      if (a) send('PATCH', a.id, o); else create({ src: t.src, symbol: t.symbol, ...o });
    };
    dlg.showModal();
  }

  /* ---------- panel ---------- */
  function goto(a) {
    if (here(a)) return;
    if (!sources.some((s) => s.id === a.src && s.configured)) return toast('That source is not set up');
    st.sym = a.symbol;
    if (a.src !== st.src) return setSource(a.src);
    save(); candles = []; load(); subscribe();
  }
  function row(a) {
    const r = el('div', `row${a.status === 'active' ? '' : ' off'}`, '', () => goto(a)), info = el('div');
    const now = here(a) && candles.length ? candles[candles.length - 1].close : a.bid;
    const state = a.status === 'triggered' ? `Triggered ${dt.format(a.firedAt)}` : a.status === 'paused' ? 'Paused'
      : now ? `${((a.price / now - 1) * 100).toFixed(2)}% away` : 'Active';
    const source = sources.find((s) => s.id === a.src)?.label || a.src;
    info.append(el('b', '', `${a.symbol} ${ICON[a.cond]} ${fmt(a)}`),
      el('small', '', [state, a.repeat && 'repeats', all && source, a.note].filter(Boolean).join(' · ')));
    const btn = (icon, title, fn) => {
      const b = el('button', '', icon, (e) => { e.stopPropagation(); fn(); });
      b.title = title; b.setAttribute('aria-label', title);
      return b;
    };
    const on = a.status === 'active';
    r.append(info,
      btn(on ? '⏸' : '▶', on ? 'Pause' : 'Restart', () => send('PATCH', a.id, { status: on ? 'paused' : 'active' })),
      btn('✎', 'Edit', () => edit(a)), btn('🗑', 'Delete', () => remove(a)));
    return r;
  }
  function renderList() {
    $('al-scope').textContent = all ? 'All symbols' : 'This symbol';
    const rows = list.filter((a) => all || here(a)).reverse().sort((a, b) => (b.status === 'active') - (a.status === 'active'));
    $('al-list').replaceChildren(...(rows.length ? rows.map(row) : [el('div', 'empty', 'No alerts. Tap the chart, then the blue + button.')]));
  }

  /* ---------- chart lines and handles (active alerts of the chart's symbol) ---------- */
  function render() {
    const want = new Map(list.filter((a) => here(a) && a.status === 'active').map((a) => [a.id, a]));
    for (const [id, t] of tags) if (!want.has(id)) { cs.removePriceLine(t.line); t.tag.remove(); tags.delete(id); if (drag?.t === t) drag = null; if (picked === t) picked = null; }
    for (const [id, a] of want) {
      let t = tags.get(id);
      if (!t) {
        t = { tag: el('div', 'dot'), line: cs.createPriceLine({ price: a.price, color: '#f5a623', lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: '' }) };
        layer.append(t.tag); tags.set(id, t); dragging(t);
      }
      t.a = a;
      if (drag?.t !== t) t.line.applyOptions({ price: a.price });
    }
    const active = list.filter((a) => a.status === 'active').length;
    const nb = $('al-n'); nb.textContent = active || ''; nb.hidden = !active;
    if (panel.classList.contains('open')) renderList();
    place();
  }
  function place() {
    const right = chart.priceScale('right').width(), height = chart.paneSize().height, used = [];
    for (const t of tags.values()) {
      const price = drag?.t === t ? drag.price : t.a.price, y = cs.priceToCoordinate(price);
      const seen = candles.length && y !== null && y >= 0 && y <= height;
      t.tag.style.display = seen ? '' : 'none';
      if (!seen) continue;
      let col = 0; // dots close in price step further left, so each stays grabbable
      while (used.some((u) => u.col === col && Math.abs(u.y - y) < 36)) col++;
      used.push({ y, col });
      t.tag.style.top = `${y}px`; t.tag.style.right = `${right + 34 + col * 36}px`; // clear of the + button
      t.tag.title = `${COND[t.a.cond]} ${price.toFixed(prec)}`;
    }
    const open = picked && picked.tag.style.display !== 'none';
    menu.style.display = open ? 'flex' : 'none';
    if (open) {
      const y = parseFloat(picked.tag.style.top);
      about.textContent = [COND[picked.a.cond], picked.a.note].filter(Boolean).join(' · ');
      menu.style.right = `${parseFloat(picked.tag.style.right)}px`;
      menu.style.top = `${y > 70 ? y - 62 : y + 20}px`;
    }
    plus.style.right = `${right + 2}px`;
  }
  /* A drag moves the handle and its line; release saves. A tap without movement opens the toolbar. */
  function dragging(t) {
    const g = t.tag;
    g.oncontextmenu = (e) => e.preventDefault();
    g.onpointerdown = (e) => {
      if (drag) return;
      g.setPointerCapture(e.pointerId);
      drag = { t, y: e.clientY, from: cs.priceToCoordinate(t.a.price), price: t.a.price, moved: false };
    };
    g.onpointermove = (e) => {
      if (drag?.t !== t) return;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 5) return;
      drag.moved = true; pick(null); g.classList.add('drag'); plus.style.display = 'none';
      const p = cs.coordinateToPrice(Math.max(0, Math.min(chart.paneSize().height, drag.from + dy)));
      if (p > 0) { drag.price = +p.toFixed(dataPrec); t.line.applyOptions({ price: drag.price }); place(); }
    };
    const end = (cancel) => () => {
      if (drag?.t !== t) return;
      const d = drag;
      drag = null; g.classList.remove('drag');
      if (cancel) { t.line.applyOptions({ price: t.a.price }); place(); }
      else if (!d.moved) pick(picked === t ? null : t);
      else if (d.price !== t.a.price) move(t.a, d.price);
    };
    g.onpointerup = end(false); g.onpointercancel = end(true);
  }
  /* Redraws (scroll, zoom, price-scale drag, new ticks) move the handles with their lines */
  let frame = 0;
  cs.attachPrimitive({ updateAllViews() { frame ||= requestAnimationFrame(() => { frame = 0; place(); }); } });

  /* ---------- "+" beside the price scale: follows the crosshair (mouse), or appears where you tap (touch) ---------- */
  let hide = 0;
  const showPlus = (p) => {
    if (!p.point || drag || !candles.length) return;
    const price = cs.coordinateToPrice(p.point.y);
    if (!(price > 0) || p.paneIndex > 0) return;
    plus.dataset.price = price.toFixed(dataPrec); plus.style.top = `${p.point.y}px`; plus.style.display = 'block';
    clearTimeout(hide); hide = setTimeout(() => (plus.style.display = 'none'), 4000);
  };
  chart.subscribeCrosshairMove(showPlus); chart.subscribeClick(showPlus);
  plus.onclick = () => { plus.style.display = 'none'; create({ src: st.src, symbol: key(st.sym), price: +plus.dataset.price }); };

  const toggle = (open) => { if (open) window.Watch?.close(); panel.classList.toggle('open', open); $('al').classList.toggle('on', open); if (open) refresh(); };
  $('al').onclick = () => toggle(!panel.classList.contains('open'));
  $('al-x').onclick = () => toggle(false);
  $('al-new').onclick = () => edit();
  $('al-scope').onclick = () => { all = !all; renderList(); };
  addEventListener('keydown', (e) => { if (e.altKey && e.code === 'KeyA') { e.preventDefault(); if (!dlg.open) edit(); } });
  setInterval(() => { if (panel.classList.contains('open') && !document.hidden && !drag) refresh(); }, 5000); // distances
  refresh();
  return { refresh, close: () => panel.classList.contains('open') && toggle(false) };
})();
