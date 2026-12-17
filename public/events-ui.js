'use strict';
/* Economic events on the chart, as TradingView's Android app draws them (sizes and colours measured from it, dark theme):
   upcoming High-impact events of the symbol's currencies as circles along the bottom of the chart, a flag for one event
   and the count for several. A tap opens the "Economic events" card and drops a dashed line on the marker.
   The logic (currencies, bars, layout) is in events.js; the events come from /api/calendar (calendar.js).
   Uses the page's globals (chart, cs, candles, st, S, A, TFS, synced, api). */
window.Econ = (() => {
  const E = EconEvents, wrap = document.getElementById('wrap'), RED = '#f23645';
  /* Round flags: circle-flags by HatScripts, MIT licence (github.com/HatScripts/circle-flags). */
  const FLAGS = {
    USD: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#eee\" d=\"M256 0h256v64l-32 32 32 32v64l-32 32 32 32v64l-32 32 32 32v64l-256 32L0 448v-64l32-32-32-32v-64z\"/><path fill=\"#d80027\" d=\"M224 64h288v64H224Zm0 128h288v64H256ZM0 320h512v64H0Zm0 128h512v64H0Z\"/><path fill=\"#0052b4\" d=\"M0 0h256v256H0Z\"/><path fill=\"#eee\" d=\"m187 243 57-41h-70l57 41-22-67zm-81 0 57-41H93l57 41-22-67zm-81 0 57-41H12l57 41-22-67zm162-81 57-41h-70l57 41-22-67zm-81 0 57-41H93l57 41-22-67zm-81 0 57-41H12l57 41-22-67Zm162-82 57-41h-70l57 41-22-67Zm-81 0 57-41H93l57 41-22-67zm-81 0 57-41H12l57 41-22-67Z\"/></g></svg>",
    EUR: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#0052b4\" d=\"M0 0h512v512H0z\"/><path fill=\"#ffda44\" d=\"m256 100.2 8.3 25.5H291l-21.7 15.7 8.3 25.6-21.7-15.8-21.7 15.8 8.3-25.6-21.7-15.7h26.8zm-110.2 45.6 24 12.2 18.9-19-4.2 26.5 23.9 12.2-26.5 4.2-4.2 26.5-12.2-24-26.5 4.3 19-19zM100.2 256l25.5-8.3V221l15.7 21.7 25.6-8.3-15.8 21.7 15.8 21.7-25.6-8.3-15.7 21.7v-26.8zm45.6 110.2 12.2-24-19-18.9 26.5 4.2 12.2-23.9 4.2 26.5 26.5 4.2-24 12.2 4.3 26.5-19-19zM256 411.8l-8.3-25.5H221l21.7-15.7-8.3-25.6 21.7 15.8 21.7-15.8-8.3 25.6 21.7 15.7h-26.8zm110.2-45.6-24-12.2-18.9 19 4.2-26.5-23.9-12.2 26.5-4.2 4.2-26.5 12.2 24 26.5-4.3-19 19zM411.8 256l-25.5 8.3V291l-15.7-21.7-25.6 8.3 15.8-21.7-15.8-21.7 25.6 8.3 15.7-21.7v26.8zm-45.6-110.2-12.2 24 19 18.9-26.5-4.2-12.2 23.9-4.2-26.5-26.5-4.2 24-12.2-4.3-26.5 19 19z\"/></g></svg>",
    GBP: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#eee\" d=\"m0 0 8 22-8 23v23l32 54-32 54v32l32 48-32 48v32l32 54-32 54v68l22-8 23 8h23l54-32 54 32h32l48-32 48 32h32l54-32 54 32h68l-8-22 8-23v-23l-32-54 32-54v-32l-32-48 32-48v-32l-32-54 32-54V0l-22 8-23-8h-23l-54 32-54-32h-32l-48 32-48-32h-32l-54 32L68 0H0z\"/><path fill=\"#0052b4\" d=\"M336 0v108L444 0Zm176 68L404 176h108zM0 176h108L0 68ZM68 0l108 108V0Zm108 512V404L68 512ZM0 444l108-108H0Zm512-108H404l108 108Zm-68 176L336 404v108z\"/><path fill=\"#d80027\" d=\"M0 0v45l131 131h45L0 0zm208 0v208H0v96h208v208h96V304h208v-96H304V0h-96zm259 0L336 131v45L512 0h-45zM176 336 0 512h45l131-131v-45zm160 0 176 176v-45L381 336h-45z\"/></g></svg>",
    JPY: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#eee\" d=\"M0 0h512v512H0z\"/><circle cx=\"256\" cy=\"256\" r=\"111.3\" fill=\"#d80027\"/></g></svg>",
    AUD: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#0052b4\" d=\"M0 0h512v512H0z\"/><path fill=\"#eee\" d=\"m154 300 14 30 32-8-14 30 25 20-32 7 1 33-26-21-26 21 1-33-33-7 26-20-14-30 32 8zm222-27h47l-38 27 15-44 14 44zm7-162 7 15 16-4-7 15 12 10-15 3v17l-13-11-13 11v-17l-15-3 12-10-7-15 16 4zm57 67 7 15 16-4-7 15 12 10-15 3v16l-13-10-13 11v-17l-15-3 12-10-7-15 16 4zm-122 22 7 15 16-4-7 15 12 10-15 3v16l-13-10-13 11v-17l-15-3 12-10-7-15 16 4zm65 156 7 15 16-4-7 15 12 10-15 3v17l-13-11-13 11v-17l-15-3 12-10-7-15 16 4zM0 0v32l32 32L0 96v160h32l32-32 32 32h32v-83l83 83h45l-8-16 8-15v-14l-83-83h83V96l-32-32 32-32V0H96L64 32 32 0Z\"/><path fill=\"#d80027\" d=\"M32 0v32H0v64h32v160h64V96h160V32H96V0Zm96 128 128 128v-31l-97-97z\"/></g></svg>",
    NZD: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#0052b4\" d=\"M256 0h256v512H0V256Z\"/><path fill=\"#eee\" d=\"M0 0v32l32 32L0 96v160h32l32-32 32 32h32v-83l83 83h45l-8-16 8-15v-14l-83-83h83V96l-32-32 32-32V0H96L64 32 32 0Zm382 92-11 35h-37l30 21-12 35 30-22 30 22-12-35 30-21h-37l-11-35Zm61 72-11 35h-37l30 21-11 35 29-21 30 21-12-35 30-21h-37Zm-123 10-11 35h-37l30 22-11 35 29-22 30 22-11-35 29-22h-36zm59 130-11 35h-37l30 21-11 35 29-21 30 21-11-35 29-21h-36z\"/><path fill=\"#d80027\" d=\"M32 0v32H0v64h32v160h64V96h160V32H96V0Zm96 128 128 128v-31l-97-97zm251 201-5 18h-19l15 10-6 18 15-11 15 11-5-18 14-10h-18Zm-59-129-5 17h-19l15 11-6 17 15-11 15 11-6-17 15-11h-18l-6-17zm123-11-6 18h-18l15 11-6 17 15-11 15 11-6-17 15-11h-18l-6-18zm-61-72-6 17h-18l15 11-6 17 15-10 15 10-6-17 15-11h-18z\"/></g></svg>",
    CAD: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#d80027\" d=\"M0 0v512h144l112-64 112 64h144V0H368L256 64 144 0Z\"/><path fill=\"#eee\" d=\"M144 0h224v512H144Z\"/><path fill=\"#d80027\" d=\"m301 289 44-22-22-11v-22l-45 22 23-44h-23l-22-34-22 33h-23l23 45-45-22v22l-22 11 45 22-12 23h45v33h22v-33h45z\"/></g></svg>",
    CHF: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#d80027\" d=\"M0 0h512v512H0z\"/><path fill=\"#eee\" d=\"M389.6 211.5h-89v-89h-89.1v89h-89v89h89v89h89v-89h89z\"/></g></svg>",
    CNY: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><mask id=\"a\"><circle cx=\"256\" cy=\"256\" r=\"256\" fill=\"#fff\"/></mask><g mask=\"url(#a)\"><path fill=\"#d80027\" d=\"M0 0h512v512H0z\"/><path fill=\"#ffda44\" d=\"m140.1 155.8 22.1 68h71.5l-57.8 42.1 22.1 68-57.9-42-57.9 42 22.2-68-57.9-42.1H118zm163.4 240.7-16.9-20.8-25 9.7 14.5-22.5-16.9-20.9 25.9 6.9 14.6-22.5 1.4 26.8 26 6.9-25.1 9.6zm33.6-61 8-25.6-21.9-15.5 26.8-.4 7.9-25.6 8.7 25.4 26.8-.3-21.5 16 8.6 25.4-21.9-15.5zm45.3-147.6L370.6 212l19.2 18.7-26.5-3.8-11.8 24-4.6-26.4-26.6-3.8 23.8-12.5-4.6-26.5 19.2 18.7zm-78.2-73-2 26.7 24.9 10.1-26.1 6.4-1.9 26.8-14.1-22.8-26.1 6.4 17.3-20.5-14.2-22.7 24.9 10.1z\"/></g></svg>",
  };
  const flagSrc = (c) => (FLAGS[c] ? 'data:image/svg+xml,' + encodeURIComponent(FLAGS[c]) : null);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  const css = el('style');
  css.textContent = `
#ev-layer{position:absolute;left:0;top:0;z-index:2;overflow:hidden;pointer-events:none}
.ev-m{position:absolute;left:0;bottom:0;width:19px;height:32px;padding:0;border:0;border-radius:0;background:none;pointer-events:auto;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;outline:none}
.ev-m i{position:absolute;left:-.75px;bottom:.75px;box-sizing:border-box;width:20.5px;height:20.5px;border:1.75px solid ${RED};border-radius:50%;background:#000;display:grid;place-items:center;font:700 11px/1 -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;font-style:normal;color:${RED}}
.ev-m.n i{border-width:1.5px}
.ev-m img{display:block;width:15.5px;height:15.5px;border-radius:50%}
.ev-m.on{background:none;border:0}
.ev-m.on i{border-color:#f2f2f2}
.ev-m.n.on i{border-color:${RED};background:${RED};color:#0f0f0f}
.ev-m:focus-visible i{outline:2px solid #2962ff;outline-offset:1px}
#ev-line{position:absolute;top:0;left:0;width:1px;background:repeating-linear-gradient(to bottom,#535353 0 4px,transparent 4px 8.25px);pointer-events:none}
#ev-pop{position:absolute;z-index:8;box-sizing:border-box;width:300px;border-radius:9px;background:#131313;color:#b9b9b9;box-shadow:0 2px 10px #000a;overflow:hidden;display:flex;flex-direction:column;font:400 13px/16px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;font-variant-numeric:tabular-nums}
#ev-pop::before{content:'';position:absolute;left:0;top:0;bottom:0;width:4px;background:${RED}}
#ev-pop .ev-s{min-height:0;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;padding:16px 16px 10px 20px}
#ev-pop h3{margin:0;font-size:16px;line-height:22px;font-weight:600}
#ev-pop .ev-e{padding:13px 0 8px}
#ev-pop .ev-e+.ev-e{border-top:1px solid #222}
#ev-pop .ev-d{display:flex;align-items:center;justify-content:space-between;margin-right:4px;height:16px;font-size:12px}
#ev-pop .ev-d em{font-style:normal;color:#8d8d8d}
#ev-pop .ev-t{display:flex;align-items:flex-start;gap:6px;margin-top:8px;font-size:14px;line-height:18px;font-weight:600}
#ev-pop .ev-t img{flex:none;width:18px;height:18px;border-radius:50%}
#ev-pop .ev-v{display:grid;grid-template-columns:repeat(3,91px);margin-top:8px;line-height:18px}
#ev-pop .ev-v span{color:#8d8d8d}
#ev-pop .ev-v b{margin-top:2px;font-size:14px;font-weight:400;overflow-wrap:anywhere}`;
  document.head.append(css);

  const layer = el('div'); layer.id = 'ev-layer';
  const line = el('div'); line.id = 'ev-line'; line.hidden = true; layer.append(line);
  const pop = el('div', 'ev-ui'); pop.id = 'ev-pop'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Economic events');
  wrap.append(layer, pop);

  let events = [], sel = null, shown = [], popKey = '', ccySym = null, ccys = [];
  const id = (e) => `${e.t}|${e.c}|${e.title}`;
  const pool = [];
  function marker(k) {
    if (pool[k]) return pool[k];
    const b = el('button', 'ev-m ev-ui'); b.type = 'button'; b.append(el('i'));
    b.onclick = () => {
      const d = window.Draw?.state(); if (d && (d.tool || d.draft)) return;
      const m = shown[k]; if (!m) return;
      sel = m.events.some((e) => id(e) === sel) ? null : id(m.events[0]);
      draw();
    };
    layer.append(b);
    return (pool[k] = b);
  }

  const BARS = '<svg viewBox="0 0 11 12" width="11" height="12" fill="#2962ff" aria-hidden="true"><rect y="7" width="3" height="5" rx="1"/><rect x="4" y="3.5" width="3" height="8.500" rx="1"/><rect x="8" width="3" height="12" rx="1"/></svg>';
  function fill(list) {
    const s = el('div', 'ev-s'); s.append(el('h3', '', 'Economic events'));
    for (const e of list) {
      const p = A.parts(e.t, S.timezone), box = el('div', 'ev-e');
      const d = el('div', 'ev-d'), when = el('span', '', A.date(p, S.dateFormat, false));
      when.append(el('em', '', ` · ${A.clock(p, S.hours)}`));
      d.append(when); d.insertAdjacentHTML('beforeend', BARS);
      const t = el('div', 'ev-t'), src = flagSrc(e.c);
      if (src) { const f = el('img'); f.src = src; f.alt = e.c; t.append(f); }
      t.append(el('span', '', e.title));
      const v = el('div', 'ev-v');
      /* only upcoming events are shown, so there is no actual figure yet */
      for (const x of ['Actual', 'Forecast', 'Prior']) v.append(el('span', '', x));
      for (const x of ['', e.f, e.p]) v.append(el('b', '', E.value(x)));
      box.append(d, t, v); s.append(box);
    }
    pop.replaceChildren(s);
  }

  /* Runs with every frame the chart draws (see the primitive below), so markers move with pans and zooms. */
  function draw() {
    const ts = chart.timeScale(), W = ts.width(), H = wrap.clientHeight - ts.height();
    if (ccySym !== st.sym) { ccySym = st.sym; ccys = E.currencies(st.sym); sel = null; }
    shown = [];
    if (S.econEvents && synced && !window.Replay?.on() && candles.length && events.length && ccys.length && W > 0) {
      const L = candles.length - 1, groups = E.groups(events, ccys, Date.now() / 1000, candles, TFS[st.tf], E.roundTheClock(st.sym));
      const items = [];
      for (const g of groups) { const x = ts.logicalToCoordinate(g.bar); if (x !== null) items.push({ x, events: g.events }); }
      shown = E.layout(items);
    }
    layer.style.width = W + 'px'; layer.style.height = H + 'px';
    let on = null;
    shown.forEach((m, k) => {
      const b = marker(k), n = m.events.length, hit = sel !== null && m.events.some((e) => id(e) === sel);
      if (hit) on = m;
      b.hidden = m.x < -20 || m.x > W + 20;
      b.style.transform = `translateX(${m.x - 9.5}px)`;
      const what = n > 1 ? String(n) : m.events[0].c;
      if (b.dataset.what !== what) {
        b.dataset.what = what;
        const i = b.firstChild, src = n > 1 ? null : flagSrc(what);
        if (src) { const f = el('img'); f.src = src; f.alt = ''; i.replaceChildren(f); } else i.textContent = what;
        b.classList.toggle('n', !src);
      }
      b.classList.toggle('on', hit);
      b.setAttribute('aria-label', n > 1 ? `${n} economic events` : `${m.events[0].c} ${m.events[0].title}`);
      b.setAttribute('aria-expanded', String(hit));
    });
    for (let k = shown.length; k < pool.length; k++) pool[k].hidden = true;
    if (!on || on.x < 0 || on.x > W) { sel = null; line.hidden = pop.hidden = true; popKey = ''; return; }
    line.hidden = false;
    line.style.transform = `translateX(${Math.round(on.x)}px)`; line.style.height = Math.max(0, H - 21) + 'px';
    const key = on.events.map(id).join('\n') + S.timezone + S.hours + S.dateFormat;
    if (key !== popKey) { popKey = key; fill(on.events); pop.hidden = false; pop.firstChild.scrollTop = 0; }
    pop.hidden = false;
    const full = wrap.clientWidth, w = Math.min(300, full - 12);
    pop.style.width = w + 'px';
    pop.style.left = Math.min(full - w - 4, Math.max(4, on.x - w / 2)) + 'px';
    pop.style.bottom = ts.height() + 37 + 'px';
    pop.style.maxHeight = Math.max(120, H - 45) + 'px';
  }
  function close() { if (sel !== null) { sel = null; draw(); } }
  addEventListener('pointerdown', (e) => { if (sel !== null && !e.target.closest?.('.ev-ui')) close(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  cs.attachPrimitive({ updateAllViews() { draw(); } });
  chart.timeScale().subscribeVisibleLogicalRangeChange(draw);
  new ResizeObserver(draw).observe(document.getElementById('chart'));

  let timer = 0, gen = 0;
  async function load() {
    clearTimeout(timer);
    const g = ++gen;
    let wait = 600000;
    if (S.econEvents && !document.hidden) {
      try {
        const r = await api('/api/calendar');
        if (g !== gen) return;
        events = r.events; if (r.pending) wait = 20000;
        draw();
      } catch { wait = 60000; }
    }
    if (g === gen) timer = setTimeout(load, wait);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) draw(); }, 5000); // an event leaves the chart once its time has passed, ticks or not
  load();

  return { settings: () => { load(); draw(); } };
})();
