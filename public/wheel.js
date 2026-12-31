/* Quick wheel: a tap on empty chart opens it. Outer ring: the 12 timeframes on a clock face (1m at 12, clockwise), each at
   a fixed place whatever the source offers. Inner ring: 6 actions; Alert and Line use the tapped price, shown in the
   centre and as a dashed line. A tap or a slide-and-release picks; the centre or outside closes. Touch and pen only. */
(() => {
  'use strict';
  const R0 = 46, R1 = 98, R2 = 146;
  const TF = [['M1', '1m'], ['M2', '2m'], ['M3', '3m'], ['M5', '5m'], ['M15', '15m'], ['M30', '30m'],
    ['H1', '1h'], ['H2', '2h'], ['H4', '4h'], ['D1', '1D'], ['W1', '1W'], ['MN1', '1M']];
  const ACT = [ // clockwise from 12 o'clock
    ['alert', 'Alert', '<path d="M6 17h12l-1.5-2V10a4.5 4.5 0 0 0-9 0v5z"/><path d="M10 20a2 2 0 0 0 4 0"/>'],
    ['ind', 'Indicators', '<path d="M3 17l5-6 4 3 5-7 4 4"/>'],
    ['watch', 'Watchlist', '<path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1"/>'],
    ['sym', 'Symbol', '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>'],
    ['draw', 'Draw', '<path d="M4 20l3-.8L19 7.2a1.9 1.9 0 0 0-2.7-2.7L4.8 16.5z"/>'],
    ['line', 'Line', '<path d="M3 12h6M15 12h6"/><circle cx="12" cy="12" r="3"/>'],
  ];
  /* which part of the wheel an offset from its centre is in; null = outside (close) */
  function hit(dx, dy) {
    const r = Math.hypot(dx, dy), a = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    if (r > R2 + 6) return null;
    if (r <= R0) return { k: 'hub' };
    return r <= R1 ? { k: 'act', i: Math.round(a / 60) % 6 } : { k: 'tf', i: Math.round(a / 30) % 12 };
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { hit, TF, ACT, R0, R1, R2 }; return; }

  const xy = (r, a) => `${(r * Math.sin(a * Math.PI / 180)).toFixed(2)} ${(-r * Math.cos(a * Math.PI / 180)).toFixed(2)}`;
  const sector = (r0, r1, a, b) => `M${xy(r1, a)}A${r1} ${r1} 0 0 1 ${xy(r1, b)}L${xy(r0, b)}A${r0} ${r0} 0 0 0 ${xy(r0, a)}Z`;
  const at = (r, a) => xy(r, a).split(' ');
  const item = (k, i, step, r0, r1, name, inner) => `<g class="qw-i qw-${k}" data-k="${k}" data-i="${i}" role="button" tabindex="0" aria-label="${name}"><path d="${sector(r0, r1, i * step - step / 2, i * step + step / 2)}"/>${inner}</g>`;

  const css = document.createElement('style');
  css.textContent = `
dialog.qw{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;border-radius:0;background:none;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;outline:none;font-family:var(--tv-font)}
dialog.qw::backdrop{background:#0006}
.qw svg{position:absolute;overflow:visible;-webkit-tap-highlight-color:transparent}
.qw-i{cursor:pointer;outline:none;fill:#dbdbdb}
.qw-i>path{fill:#1f1f1f;stroke:#0f0f0f;stroke-width:1.5}
.qw-act>path{fill:#2e2e2e}
.qw-i text{text-anchor:middle;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
.qw-act text{font-size:10px;font-weight:500;fill:#b8b8b8}
.qw-act g{fill:none;stroke:#f2f2f2;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.qw-i.cur>path,.qw-i.hot>path,.qw-i:focus-visible>path{fill:#f2f2f2}
.qw-i.cur,.qw-i.hot,.qw-i:focus-visible,.qw-i.hot text,.qw-i:focus-visible text{fill:#0f0f0f}
.qw-act.hot g,.qw-act:focus-visible g{stroke:#0f0f0f}
.qw-i.cur.hot>path{fill:#c9c9c9}
.qw-i[aria-disabled=true]{fill:#5c5c5c;cursor:default}
.qw-i[aria-disabled=true]>path{fill:#1f1f1f}
.qw-gap{stroke:#0f0f0f;stroke-width:6}
.qw-rim{fill:none;stroke:#3d3d3d}
.qw-hub{cursor:pointer}.qw-hub circle{fill:#0f0f0f;stroke:#3d3d3d}.qw-hub.hot circle{fill:#2e2e2e}
.qw-hub text{text-anchor:middle;fill:#f2f2f2;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.qw-hub path{stroke:#8c8c8c;stroke-width:1.6;stroke-linecap:round}
.qw-line{position:absolute;height:0;border-top:1px dashed #2962ff;pointer-events:none}
.qw-tag{position:absolute;height:20px;padding:0 4px;background:#2962ff;color:#fff;font:12px/20px var(--tv-font);white-space:nowrap;pointer-events:none;font-variant-numeric:tabular-nums}`;
  document.head.append(css);

  let dlg, svg, o = null; // o: the open wheel's tap point and centre
  const host = $('chart');
  function build() {
    dlg = document.createElement('dialog'); dlg.className = 'qw'; dlg.tabIndex = -1; dlg.setAttribute('aria-label', 'Quick wheel'); dlg.setAttribute('autofocus', '');
    dlg.innerHTML = '<div class="qw-line"></div><div class="qw-tag"></div><svg></svg>';
    svg = dlg.lastChild; document.body.append(dlg);
    let down = false;
    const spot = (e) => hit((e.clientX - o.cx) / o.s, (e.clientY - o.cy) / o.s);
    const node = (h) => h && svg.querySelector(h.k === 'hub' ? '.qw-hub' : `[data-k="${h.k}"][data-i="${h.i}"]`);
    const hot = (n) => { svg.querySelector('.hot')?.classList.remove('hot'); if (n && n.getAttribute('aria-disabled') !== 'true') n.classList.add('hot'); };
    dlg.addEventListener('pointerdown', (e) => { down = true; hot(node(spot(e))); try { dlg.setPointerCapture(e.pointerId); } catch {} });
    dlg.addEventListener('pointermove', (e) => down && hot(node(spot(e))));
    dlg.addEventListener('pointercancel', () => { down = false; hot(null); });
    dlg.addEventListener('pointerup', (e) => { if (!down) return; down = false; hot(null); pick(spot(e)); });
    dlg.addEventListener('touchend', (e) => e.cancelable && e.preventDefault()); // no emulated click on whatever opens next
    dlg.addEventListener('keydown', (e) => {
      const n = e.target.closest?.('.qw-i');
      if (n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick({ k: n.dataset.k, i: +n.dataset.i }); }
    });
    addEventListener('resize', () => dlg.open && dlg.close());
  }
  function pick(h) {
    if (!h || h.k === 'hub') return dlg.close();
    if (h.k === 'tf') {
      const id = TF[h.i][0];
      if (!App.tfs().includes(id)) return; // not offered by this source: stays open
      dlg.close(); return App.setTf(id);
    }
    const p = o; dlg.close();
    ({
      alert: () => window.Alerts.at(p.price),
      line: () => window.Draw.lineAt(p.x, p.y),
      ind: () => $('indbtn').click(),
      draw: () => window.Draw.open(),
      sym: () => window.Pickers.openSym(),
      watch: () => $('wlbtn').click(),
    })[ACT[h.i][0]]();
  }
  function open(x, y) { // x, y: pixels in the chart
    const price = cs.coordinateToPrice(y), r = host.getBoundingClientRect(), pane = chart.paneSize(0);
    if (price === null) return;
    const s = Math.min(1, (pane.width - 8) / (2 * R2), (r.height - 8) / (2 * R2));
    if (s < 0.72) return; // a small cell of a layout: the targets would be too small
    if (!dlg) build();
    const R = R2 * s + 4, clamp = (v, max) => Math.max(R, Math.min(max - R, v));
    o = { x, y, s, price: +price.toFixed(dataPrec), cx: r.left + clamp(x, pane.width), cy: r.top + clamp(y, r.height) };
    const have = App.tfs(), text = price.toFixed(prec);
    const tfs = TF.map(([id, l], i) => { const [px, py] = at((R1 + R2) / 2, i * 30); return item('tf', i, 30, R1, R2, `Interval ${l}`, `<text x="${px}" y="${+py + 5}">${l}</text>`); }).join('');
    const acts = ACT.map(([, l, d], i) => { const [px, py] = at((R0 + R1) / 2, i * 60); return item('act', i, 60, R0, R1, l, `<g transform="translate(${px - 10} ${py - 16}) scale(.83)">${d}</g><text x="${px}" y="${+py + 15}">${l}</text>`); }).join('');
    const gaps = [-15, 165, 255].map((a) => `<path class="qw-gap" d="M${xy(R1, a)}L${xy(R2 + 1, a)}"/>`).join(''); // minutes | hours | days and longer
    svg.innerHTML = `${tfs}${gaps}${acts}<circle class="qw-rim" r="${R2 + 1}"/><g class="qw-hub" role="button" tabindex="0" aria-label="Close. Tapped price ${text}"><circle r="${R0 - 2}"/><text y="-2">${text}</text><path d="M-4 10l8 8M4 10l-8 8"/></g>`;
    TF.forEach(([id], i) => {
      const n = svg.querySelector(`[data-k=tf][data-i="${i}"]`);
      if (!have.includes(id)) n.setAttribute('aria-disabled', 'true');
      if (id === st.tf) { n.classList.add('cur'); n.setAttribute('aria-current', 'true'); }
    });
    const size = 2 * (R2 + 2) * s;
    svg.setAttribute('viewBox', `${-R2 - 2} ${-R2 - 2} ${2 * R2 + 4} ${2 * R2 + 4}`);
    Object.assign(svg.style, { width: `${size}px`, height: `${size}px`, left: `${o.cx - size / 2}px`, top: `${o.cy - size / 2}px` });
    Object.assign(dlg.children[0].style, { left: `${r.left}px`, width: `${pane.width}px`, top: `${r.top + y}px` });
    const tag = dlg.children[1]; tag.textContent = text;
    Object.assign(tag.style, { left: `${r.left + pane.width}px`, top: `${r.top + y - 10}px` });
    dlg.showModal(); dlg.focus({ preventScroll: true });
  }

  /* A tap counts only when nothing else wants it: no tool, selection, drawing under the finger, alert crosshair, open
     pop-up, or another chart of a layout to activate. All of that is read as the finger lands, before it changes. */
  function free(x, y) {
    const root = document.documentElement.classList, pane = chart.paneSize(0), D = window.Draw;
    if (x < 0 || y < 0 || x >= pane.width || y >= pane.height) return false;
    if (root.contains('ml-multi') && !root.contains('ml-active')) return false;
    if (window.Replay?.selecting() || D?.state().tool || D?.selected().length || D?.pick(x, y, true)) return false;
    if ($('al-plus')?.getClientRects().length) return false;
    return !document.querySelector('dialog[open], .tv-menu.act, #tools.open, #ev-pop:not([hidden]), #l-pop:not([hidden])');
  }
  let tap = null, movedAt = 0;
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => { movedAt = performance.now(); });
  addEventListener('touchstart', (e) => {
    tap = null;
    if (e.touches.length !== 1 || !host.contains(e.target) || performance.now() - movedAt < 80) return; // a touch that stops a fling is not a tap
    const t = e.touches[0], r = host.getBoundingClientRect(), x = t.clientX - r.left, y = t.clientY - r.top;
    if (free(x, y)) tap = { x, y, cx: t.clientX, cy: t.clientY, at: performance.now() };
  }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (tap && (e.touches.length > 1 || Math.hypot(t.clientX - tap.cx, t.clientY - tap.cy) > 8)) tap = null;
  }, { capture: true, passive: true });
  addEventListener('touchend', (e) => {
    const k = tap; tap = null;
    if (!k || e.touches.length || performance.now() - k.at > 300) return;
    if (e.cancelable) e.preventDefault();
    open(k.x, k.y);
  }, { capture: true, passive: false });
  addEventListener('touchcancel', () => { tap = null; }, { capture: true, passive: true });
})();
