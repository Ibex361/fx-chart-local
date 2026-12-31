/* Quick wheel: a tap on empty chart opens it. It only changes what is on screen. Outer ring: the 12 timeframes on a
   clock face, each at a fixed place. Inner ring: the first 3 favourites (their order is set in the Favourites tab), All
   symbols, and 2 recent symbols that are not already somewhere on the wheel (nor the chart's own). Centre: back to the
   previous chart, so a double tap flips between two charts.
   Loaded before every other script that listens for touches, so it sees the page as it was when the finger landed. */
(() => {
  'use strict';
  const R0 = 46, R1 = 98, R2 = 146, FAVS = 3;
  const TF = [['M1', '1m'], ['M2', '2m'], ['M3', '3m'], ['M5', '5m'], ['M15', '15m'], ['M30', '30m'],
    ['H1', '1h'], ['H2', '2h'], ['H4', '4h'], ['D1', '1D'], ['W1', '1W'], ['MN1', '1M']];
  // inner sectors, clockwise from 12 o'clock: 0-2 favourites, 3 All symbols, 4-5 recent (the left side)
  /* which part of the wheel an offset from its centre is in; null = outside (close) */
  function hit(dx, dy) {
    const r = Math.hypot(dx, dy), a = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    if (r > R2 + 6) return null;
    if (r <= R0) return { k: 'hub' };
    return r <= R1 ? { k: 'act', i: Math.round(a / 60) % 6 } : { k: 'tf', i: Math.round(a / 30) % 12 };
  }
  const keyOf = (c) => `${c.src}|${c.sym}`;
  /* h: {list, shown, cur, prev} -> the history after `c` = {src, sym, tf} is on screen; list: symbols, newest first */
  function note(h, c) {
    const same = h.cur && keyOf(h.cur) === keyOf(c) && h.cur.tf === c.tf;
    const old = h.list || Object.keys(h.used || {}).sort((a, b) => h.used[b] - h.used[a]); // the first version's record
    const list = [keyOf(c), ...old.filter((k) => k !== keyOf(c))].slice(0, 12);
    return { list, shown: h.shown || [], cur: c, prev: same ? h.prev : h.cur };
  }
  /* The two recent places: the newest symbols that nothing else on the wheel shows. One that stays keeps its place. */
  function recents(h, favs) {
    const skip = new Set([...favs.slice(0, FAVS), h.cur && keyOf(h.cur), h.prev && keyOf(h.prev)]);
    const next = h.list.filter((k) => !skip.has(k)).slice(0, 2);
    const out = [0, 1].map((i) => (next.includes(h.shown[i]) ? h.shown[i] : null));
    for (const k of next) if (!out.includes(k)) out[out.indexOf(null)] = k;
    return out;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { hit, note, recents, TF, R0, R1, R2 }; return; }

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
.qw-rec>path{fill:#232323}
.qw-rec g{stroke:#8c8c8c;stroke-width:2.4}
.qw-rec.hot g,.qw-rec:focus-visible g{stroke:#0f0f0f}
.qw-rec.hot>path,.qw-rec:focus-visible>path{fill:#f2f2f2}
.qw-rec.qw-none{cursor:default;opacity:.6}
.qw-gap{stroke:#0f0f0f;stroke-width:6}
.qw-rim{fill:none;stroke:#3d3d3d}
.qw-hub{cursor:pointer}.qw-hub circle{fill:#0f0f0f;stroke:#3d3d3d}.qw-hub.hot circle{fill:#2e2e2e}
.qw-hub text{text-anchor:middle;fill:#f2f2f2;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.qw-hub text.sub{font-size:11px;font-weight:500;fill:#8c8c8c}
.qw-hub path{fill:none;stroke:#8c8c8c;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}`;
  document.head.append(css);

  let dlg, svg, o = null, host; // o: the open wheel's centre, scale, slots and previous chart
  const json = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  const hist = () => { // without symbols of a source that is no longer set up
    const h = json('qwr', {});
    if (h.list) h.list = h.list.filter((k) => usable(k.split('|')[0]));
    return h;
  };
  const usable = (src) => App.sources().some((x) => x.id === src && x.configured);
  const favs = () => json('favs', []).filter((k) => usable(k.split('|')[0]));
  const now = () => ({ src: st.src, sym: st.sym, tf: st.tf });
  const seen = () => { // called when a chart has loaded
    const h = note(hist(), now());
    h.shown = recents(h, favs());
    Store.save('qwr', JSON.stringify(h));
  };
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
    const { prev, slots } = o, k = slots[h.i];
    if (h.k === 'act' && !k && h.i > 3) return; // no recent symbol yet: stays open
    dlg.close();
    if (h.k === 'hub') return void (prev && go(prev));
    if (!k) return window.Pickers.openSym(); // All symbols, or a free favourite place
    const [src, sym] = k.split('|'); go({ src, sym });
  }
  const cut = (t) => (t.length > 9 ? `${t.slice(0, 8)}…` : t).replace(/[<>&"]/g, '');
  function open(x, y) { // x, y: pixels in the chart
    const r = host.getBoundingClientRect(), pane = chart.paneSize(0);
    const s = Math.min(1, (pane.width - 8) / (2 * R2), (r.height - 8) / (2 * R2));
    if (s < 0.72) return; // a small cell of a layout: the targets would be too small
    if (!dlg) build();
    const R = R2 * s + 4, clamp = (v, max) => Math.max(R, Math.min(max - R, v));
    const h = note(hist(), now()), fav = favs(), rec = recents(h, fav);
    const slots = [fav[0], fav[1], fav[2], null, rec[0], rec[1]];
    const prev = h.prev && usable(h.prev.src) ? h.prev : null, have = App.tfs();
    o = { s, slots, prev, cx: r.left + clamp(x, pane.width), cy: r.top + clamp(y, r.height) };
    const text = (tx, ty, t, cls = '') => `<text class="${cls}" x="${tx}" y="${ty}">${t}</text>`;
    const tfs = TF.map(([, l], i) => { const [px, py] = at((R1 + R2) / 2, i * 30); return item('tf', i, 30, R1, R2, `Interval ${l}`, text(px, +py + 5, l)); }).join('');
    const inner = [0, 1, 2, 3, 4, 5].map((i) => {
      const [px, py] = at((R0 + R1) / 2, i * 60), k = slots[i], recent = i > 3;
      if (i === 3) return item('act', i, 60, R0, R1, 'All symbols', `<g transform="translate(${px - 10} ${py - 17}) scale(.83)"><circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/></g>${text(px, +py + 15, 'All', 'sub')}`);
      const icon = (d, dy) => `<g transform="translate(${+px - 6} ${+py + dy}) scale(.5)">${d}</g>`;
      const clock = '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>', star = '<path d="M12 4l2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z"/>';
      let body, name;
      if (!k) { name = recent ? 'No recent symbol yet' : 'Add a favourite'; body = icon(recent ? clock : star, -6); }
      else {
        const [src, sym] = k.split('|'), other = src !== st.src, label = other ? App.sources().find((v) => v.id === src).label : '';
        name = `${recent ? 'Recent: ' : ''}${sym} ${label}`;
        body = (recent ? icon(clock, other ? -20 : -16) : '') + text(px, +py + (recent ? (other ? 3 : 8) : other ? 0 : 4), cut(sym)) + (other ? text(px, +py + (recent ? 15 : 13), cut(label), 'sub') : '');
      }
      const out = item('act', i, 60, R0, R1, name, body);
      return recent ? out.replace('qw-i qw-act', `qw-i qw-act qw-rec${k ? '' : ' qw-none'}`) : out;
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
    if (cur >= 0) svg.querySelector(`[data-k=act][data-i="${cur}"]`).classList.add('cur');
    const size = 2 * (R2 + 2) * s;
    svg.setAttribute('viewBox', `${-R2 - 2} ${-R2 - 2} ${2 * R2 + 4} ${2 * R2 + 4}`);
    Object.assign(svg.style, { width: `${size}px`, height: `${size}px`, left: `${o.cx - size / 2}px`, top: `${o.cy - size / 2}px` });
    dlg.showModal(); dlg.focus({ preventScroll: true });
  }

  /* The wheel is the last in line for a tap: it opens only if nothing else wants it.
     1. pointerdown (before anyone reacts): no pop-up, menu or panel was open and this chart was already the active one.
     2. touchstart: no tool, selection, drawing, alert or link under the finger, and no crosshair on screen (that tap
        dismisses it).
     3. a moment after the lift: nothing opened or got selected because of this tap. */
  const busy = () => {
    if (document.querySelector('dialog[open], .tv-menu.act, #tools.open, #ev-pop:not([hidden]), #l-pop:not([hidden])')) return true;
    const r = host.getBoundingClientRect(); // a side panel counts only while it covers part of the chart
    return [...document.querySelectorAll('#ap.open, #wl.open, #ot.open')].some((p) => { const q = p.getBoundingClientRect(); return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; });
  };
  function free(e, x, y) {
    const pane = chart.paneSize(0), D = window.Draw, t = e.touches[0];
    if (crossed || x < 0 || y < 0 || x >= pane.width || y >= pane.height || e.target.closest('a, button')) return false;
    if (crossUp || window.Replay?.selecting() || D?.state().tool || D?.selected().length || D?.pick(x, y, true)) return false;
    return !window.Alerts?.claims(t.clientX, t.clientY) && !$('al-plus')?.getClientRects().length;
  }
  let tap = null, movedAt = 0, crossed = false, calm = false, timer = 0, crossUp = false;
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
    if (!k || e.touches.length || performance.now() - k.at > 220) return;
    timer = setTimeout(() => { if (!busy() && !crossed && !window.Draw?.selected().length) open(k.x, k.y); }, 30);
  }, { capture: true, passive: true });
  addEventListener('touchcancel', () => { tap = null; }, { capture: true, passive: true });
  addEventListener('DOMContentLoaded', () => {
    host = document.getElementById('chart');
    // the chart's own crosshair stays up after its + has gone (dragged or timed out); (0,0) is a stray, not the person's
    chart.subscribeCrosshairMove((p) => { crossUp = !!p.point && (p.point.x > 1 || p.point.y > 1); });
    // (0, 0) is where a closing dialog can leave it: not a crosshair anyone put there
    chart.subscribeCrosshairMove((p) => { crossed = !!p.point && (p.point.x > 1 || p.point.y > 1); });
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => { movedAt = performance.now(); });
  });
})();
