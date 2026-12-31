/* Quick wheel: a tap on empty chart opens it. It only changes what is on screen. Outer ring: the 12 timeframes on a
   clock face, each at a fixed place. Inner ring: 5 symbols (favourites first, then recently used; a symbol keeps its slot
   until it is replaced) and All symbols. Centre: back to the previous chart, so a double tap flips between two charts.
   Loaded before every other script that listens for touches, so it sees the page as it was when the finger landed. */
(() => {
  'use strict';
  const R0 = 46, R1 = 98, R2 = 146, N = 5;
  const TF = [['M1', '1m'], ['M2', '2m'], ['M3', '3m'], ['M5', '5m'], ['M15', '15m'], ['M30', '30m'],
    ['H1', '1h'], ['H2', '2h'], ['H4', '4h'], ['D1', '1D'], ['W1', '1W'], ['MN1', '1M']];
  const ANGLE = [0, 1, 2, 4, 5]; // inner sectors that hold symbol slots; 3 (6 o'clock) is All symbols
  /* which part of the wheel an offset from its centre is in; null = outside (close) */
  function hit(dx, dy) {
    const r = Math.hypot(dx, dy), a = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    if (r > R2 + 6) return null;
    if (r <= R0) return { k: 'hub' };
    return r <= R1 ? { k: 'act', i: Math.round(a / 60) % 6 } : { k: 'tf', i: Math.round(a / 30) % 12 };
  }
  /* h: {slots, used, cur, prev} -> the history after `c` = {src, sym, tf} is on screen; favs: "source|SYMBOL" */
  function note(h, c, favs, now) {
    const same = (a) => a && a.src === c.src && a.sym === c.sym && a.tf === c.tf;
    const k = `${c.src}|${c.sym}`, slots = Array.from({ length: N }, (_, i) => h.slots?.[i] || null), used = { ...h.used, [k]: now };
    for (const want of [...favs.slice(0, N), k]) {
      if (slots.includes(want)) continue;
      let i = slots.indexOf(null);
      if (i < 0) slots.forEach((s, j) => { if (!favs.includes(s) && (i < 0 || (used[s] || 0) < (used[slots[i]] || 0))) i = j; });
      if (i >= 0) slots[i] = want;
    }
    for (const u in used) if (u !== k && !slots.includes(u)) delete used[u];
    return { slots, used, cur: c, prev: same(h.cur) ? h.prev : h.cur };
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { hit, note, TF, R0, R1, R2 }; return; }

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
.qw-act text{font-size:11.5px;font-weight:700}
.qw-act text.sub{font-size:9.5px;font-weight:500;fill:#8c8c8c}
.qw-act g{fill:none;stroke:#b8b8b8;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.qw-i.cur>path,.qw-i.hot>path,.qw-i:focus-visible>path{fill:#f2f2f2}
.qw-i.cur,.qw-i.hot,.qw-i:focus-visible,.qw-i.hot text,.qw-i:focus-visible text{fill:#0f0f0f}
.qw-act.hot g,.qw-act:focus-visible g{stroke:#0f0f0f}
.qw-act.cur text.sub,.qw-act.hot text.sub{fill:#4a4a4a}
.qw-i.cur.hot>path{fill:#c9c9c9}
.qw-i[aria-disabled=true]{fill:#5c5c5c;cursor:default}
.qw-i[aria-disabled=true]>path{fill:#1f1f1f}
.qw-gap{stroke:#0f0f0f;stroke-width:6}
.qw-rim{fill:none;stroke:#3d3d3d}
.qw-hub{cursor:pointer}.qw-hub circle{fill:#0f0f0f;stroke:#3d3d3d}.qw-hub.hot circle{fill:#2e2e2e}
.qw-hub text{text-anchor:middle;fill:#f2f2f2;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.qw-hub text.sub{font-size:11px;font-weight:500;fill:#8c8c8c}
.qw-hub path{fill:none;stroke:#8c8c8c;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}`;
  document.head.append(css);

  let dlg, svg, o = null, host; // o: the open wheel's centre, scale, slots and previous chart
  const json = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  const hist = () => json('qwr', { slots: [], used: {} });
  const usable = (src) => App.sources().some((x) => x.id === src && x.configured);
  const favs = () => json('favs', []).filter((k) => usable(k.split('|')[0]));
  const now = () => ({ src: st.src, sym: st.sym, tf: st.tf });
  const seen = () => Store.save('qwr', JSON.stringify(note(hist(), now(), favs(), Date.now()))); // called when a chart has loaded
  window.Wheel = { seen };

  function go(c) { // to a symbol, and to a timeframe when one is given
    if (c.src === st.src && c.sym === st.sym) return void (c.tf && App.setTf(c.tf));
    if (c.tf && !window.Replay?.on()) st.tf = c.tf; // one load, not two
    App.choose(c.src, c.sym);
  }
  function build() {
    dlg = document.createElement('dialog'); dlg.className = 'qw'; dlg.tabIndex = -1; dlg.setAttribute('aria-label', 'Quick wheel');
    dlg.innerHTML = '<svg></svg>';
    svg = dlg.firstChild; document.body.append(dlg);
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
    if (!h) return dlg.close();
    if (h.k === 'tf') {
      const id = TF[h.i][0];
      if (!App.tfs().includes(id)) return; // not offered by this source: stays open
      dlg.close(); return App.setTf(id);
    }
    const { prev, slots } = o; dlg.close();
    if (h.k === 'hub') return void (prev && go(prev));
    const k = slots[ANGLE.indexOf(h.i)];
    if (!k) return window.Pickers.openSym(); // All symbols, or an empty slot
    const [src, sym] = k.split('|'); go({ src, sym });
  }
  const cut = (t) => (t.length > 9 ? `${t.slice(0, 8)}…` : t).replace(/[<>&"]/g, '');
  function open(x, y) { // x, y: pixels in the chart
    const r = host.getBoundingClientRect(), pane = chart.paneSize(0);
    const s = Math.min(1, (pane.width - 8) / (2 * R2), (r.height - 8) / (2 * R2));
    if (s < 0.72) return; // a small cell of a layout: the targets would be too small
    if (!dlg) build();
    const R = R2 * s + 4, clamp = (v, max) => Math.max(R, Math.min(max - R, v));
    const h = note(hist(), now(), favs(), Date.now()), slots = h.slots.map((k) => (k && usable(k.split('|')[0]) ? k : null));
    const prev = h.prev && usable(h.prev.src) ? h.prev : null, have = App.tfs();
    o = { s, slots, prev, cx: r.left + clamp(x, pane.width), cy: r.top + clamp(y, r.height) };
    const text = (tx, ty, t, cls = '') => `<text class="${cls}" x="${tx}" y="${ty}">${t}</text>`;
    const tfs = TF.map(([, l], i) => { const [px, py] = at((R1 + R2) / 2, i * 30); return item('tf', i, 30, R1, R2, `Interval ${l}`, text(px, +py + 5, l)); }).join('');
    const inner = [0, 1, 2, 3, 4, 5].map((i) => {
      const [px, py] = at((R0 + R1) / 2, i * 60), k = slots[ANGLE.indexOf(i)];
      if (i === 3) return item('act', i, 60, R0, R1, 'All symbols', `<g transform="translate(${px - 10} ${py - 17}) scale(.83)"><circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/></g>${text(px, +py + 15, 'All', 'sub')}`);
      if (!k) return item('act', i, 60, R0, R1, 'Add a symbol', `<g><path d="M${+px - 6} ${py}h12M${px} ${+py - 6}v12"/></g>`);
      const [src, sym] = k.split('|'), other = src !== st.src;
      const label = other ? App.sources().find((v) => v.id === src).label : '';
      return item('act', i, 60, R0, R1, `${sym} ${label}`, text(px, +py + (other ? 0 : 4), cut(sym)) + (other ? text(px, +py + 13, cut(label), 'sub') : ''));
    }).join('');
    const gaps = [-15, 165, 255].map((a) => `<path class="qw-gap" d="M${xy(R1, a)}L${xy(R2 + 1, a)}"/>`).join(''); // minutes | hours | days and longer
    const tfl = prev && TF.find(([id]) => id === prev.tf)?.[1];
    const hub = prev
      ? `<path d="M-6 -20l-5 5 5 5M-11 -15h13a7 7 0 0 1 7 7"/>${text(0, 8, cut(prev.sym))}${text(0, 23, tfl || prev.tf, 'sub')}`
      : '<path d="M-6 -6l12 12M6 -6l-12 12"/>';
    svg.innerHTML = `${tfs}${gaps}${inner}<circle class="qw-rim" r="${R2 + 1}"/><g class="qw-hub" role="button" tabindex="0" aria-label="${prev ? `Back to ${cut(prev.sym)} ${tfl}` : 'Close'}"><circle r="${R0 - 2}"/>${hub}</g>`;
    TF.forEach(([id], i) => {
      const n = svg.querySelector(`[data-k=tf][data-i="${i}"]`);
      if (!have.includes(id)) n.setAttribute('aria-disabled', 'true');
      if (id === st.tf) { n.classList.add('cur'); n.setAttribute('aria-current', 'true'); }
    });
    const cur = slots.indexOf(`${st.src}|${st.sym}`);
    if (cur >= 0) svg.querySelector(`[data-k=act][data-i="${ANGLE[cur]}"]`).classList.add('cur');
    const size = 2 * (R2 + 2) * s;
    svg.setAttribute('viewBox', `${-R2 - 2} ${-R2 - 2} ${2 * R2 + 4} ${2 * R2 + 4}`);
    Object.assign(svg.style, { width: `${size}px`, height: `${size}px`, left: `${o.cx - size / 2}px`, top: `${o.cy - size / 2}px` });
    dlg.showModal(); dlg.focus({ preventScroll: true });
  }

  /* The wheel is the last in line for a tap: it opens only if nothing else wants it.
     1. pointerdown (before anyone reacts): no pop-up, menu or panel was open and this chart was already the active one.
     2. touchstart: no tool, selection, drawing, alert, crosshair or link under the finger.
     3. a moment after the lift: nothing opened or got selected because of this tap. */
  const busy = () => {
    if (document.querySelector('dialog[open], .tv-menu.act, #tools.open, #ev-pop:not([hidden]), #l-pop:not([hidden])')) return true;
    const r = host.getBoundingClientRect(); // a side panel counts only while it covers part of the chart
    return [...document.querySelectorAll('#ap.open, #wl.open, #ot.open')].some((p) => { const q = p.getBoundingClientRect(); return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; });
  };
  function free(e, x, y) {
    const pane = chart.paneSize(0), D = window.Draw, t = e.touches[0];
    if (x < 0 || y < 0 || x >= pane.width || y >= pane.height || e.target.closest('a, button')) return false;
    if (window.Replay?.selecting() || D?.state().tool || D?.selected().length || D?.pick(x, y, true)) return false;
    return !window.Alerts?.claims(t.clientX, t.clientY) && !$('al-plus')?.getClientRects().length;
  }
  let tap = null, movedAt = 0, calm = false, timer = 0;
  addEventListener('pointerdown', () => {
    clearTimeout(timer);
    const c = document.documentElement.classList;
    calm = !!host && !busy() && !(c.contains('ml-multi') && !c.contains('ml-active'));
  }, true);
  addEventListener('touchstart', (e) => {
    tap = null;
    if (!calm || e.touches.length !== 1 || !host.contains(e.target) || performance.now() - movedAt < 80) return; // a touch that stops a fling is not a tap
    const t = e.touches[0], r = host.getBoundingClientRect(), x = t.clientX - r.left, y = t.clientY - r.top;
    if (free(e, x, y)) tap = { x, y, cx: t.clientX, cy: t.clientY, at: performance.now() };
  }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (tap && (e.touches.length > 1 || Math.hypot(t.clientX - tap.cx, t.clientY - tap.cy) > 8)) tap = null;
  }, { capture: true, passive: true });
  addEventListener('touchend', (e) => {
    const k = tap; tap = null;
    if (!k || e.touches.length || performance.now() - k.at > 300) return;
    timer = setTimeout(() => { if (!busy() && !window.Draw?.selected().length) open(k.x, k.y); }, 30);
  }, { capture: true, passive: true });
  addEventListener('touchcancel', () => { tap = null; }, { capture: true, passive: true });
  addEventListener('DOMContentLoaded', () => {
    host = document.getElementById('chart');
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => { movedAt = performance.now(); });
  });
})();
