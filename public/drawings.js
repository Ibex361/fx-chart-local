'use strict';
/* Drawing tools: registry and maths. Pure functions, no DOM, no network: the page loads it as a plain script
   (globalThis.Drawings) and the tests import it in Node. drawings-ui.js only reads what is described here, so a new
   tool is one reg() call: its points, its style, its settings rows and a shape() that turns it into plain geometry.

   Points are { t: unix seconds, p: price }. Everything between the chart and a point goes through a context `c`
   (built by the page each frame): c.X(t) / c.Y(p) to pixels, c.idx(t) / c.at(i) between time and a fractional bar
   index (bars outside the data continue at the timeframe's step, so a drawing may sit in the future), c.W / c.H the
   pane size, c.fmt(price), c.tick (the smallest price step). Because a point is a time, not a bar number, a drawing
   survives a change of timeframe.

   shape(d, c) -> { lines, polys, texts, handles, axis } in pixels; drawing, hit testing and handles all read it.
   Defaults follow TradingView's own drawing overrides (Charting Library docs): horizontal line / ray #2962FF width 2,
   rectangle #9c27b0 with a 0.2 fill, fib retracement levels and options. */
globalThis.Drawings = (() => {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fin = (v, d) => (Number.isFinite(v) ? v : d);
  const uid = () => Math.random().toString(36).slice(2, 8);
  const sgn = (v) => (v > 0 ? '+' : v < 0 ? '\u2212' : '');
  const HEX = /^#[0-9a-f]{6}$/i;
  const rgba = (hex, a) => (HEX.test(hex) ? `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})` : hex);
  /* TradingView line style ids: 0 solid, 1 dotted, 2 dashed */
  const dashArr = (style, w) => (style === 1 ? [w, w * 2 + 1] : style === 2 ? [w * 4 + 2, w * 2 + 2] : []);

  /* ---------- time <-> fractional bar index ---------- */
  function idxOf(bars, t, span) {
    const L = bars.length - 1;
    if (L < 0) return 0;
    if (t <= bars[0].time) return (t - bars[0].time) / span;
    if (t >= bars[L].time) return L + (t - bars[L].time) / span;
    let lo = 0, hi = L;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bars[m].time <= t) lo = m; else hi = m; }
    return lo + (t - bars[lo].time) / (bars[hi].time - bars[lo].time);
  }
  function timeAt(bars, i, span) {
    const L = bars.length - 1;
    if (L < 0) return 0;
    if (i <= 0) return bars[0].time + i * span;
    if (i >= L) return bars[L].time + (i - L) * span;
    const lo = Math.floor(i);
    return bars[lo].time + (i - lo) * (bars[lo + 1].time - bars[lo].time);
  }

  /* ---------- small geometry ---------- */
  function distSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 ? clamp(((px - x1) * dx + (py - y1) * dy) / l2, 0, 1) : 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  function inPoly(px, py, pts) {
    let r = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) r = !r;
    }
    return r;
  }
  /* A segment stretched far past one or both ends; the canvas clips it to the pane. */
  function stretch(x1, y1, x2, y2, left, right) {
    const dx = x2 - x1, dy = y2 - y1, k = 1e4 / (Math.hypot(dx, dy) || 1);
    return [left ? x1 - dx * k : x1, left ? y1 - dy * k : y1, right ? x2 + dx * k : x2, right ? y2 + dy * k : y2];
  }
  function arrow(x1, y1, x2, y2, color, w) {
    const a = Math.atan2(y2 - y1, x2 - x1), h = 7, o = [{ x1, y1, x2, y2, color, width: w, dash: 0 }];
    for (const s of [-1, 1]) o.push({ x1: x2, y1: y2, x2: x2 - h * Math.cos(a + s * 0.45), y2: y2 - h * Math.sin(a + s * 0.45), color, width: w, dash: 0 });
    return o;
  }
  const fmtDur = (s) => {
    s = Math.abs(Math.round(s));
    if (s < 60) return `${s}s`;
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).slice(0, 2).join(' ') || '0m';
  };

  /* ---------- 45 degrees and squares (Shift on a keyboard, the 45° button on a phone) ---------- */
  /* The point (x, y) moved to the nearest multiple of 45° around the anchor, keeping its distance; squareSnap makes the box square. */
  function angleSnap(ax, ay, x, y) {
    const dx = x - ax, dy = y - ay, len = Math.hypot(dx, dy);
    if (!len) return [x, y];
    const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return [ax + len * Math.cos(a), ay + len * Math.sin(a)];
  }
  function squareSnap(ax, ay, x, y) {
    const dx = x - ax, dy = y - ay, m = Math.max(Math.abs(dx), Math.abs(dy));
    return [ax + (dx < 0 ? -m : m), ay + (dy < 0 ? -m : m)];
  }

  /* ---------- where a drawing is shown (TradingView's Visibility tab) ---------- */
  /* One row per unit of interval; a unit with a range (from 1 to max) shows the drawing on intervals whose multiple is inside it. */
  const VIS_UNITS = [{ k: 'ticks', l: 'Ticks' }, { k: 'seconds', l: 'Seconds', max: 59 }, { k: 'minutes', l: 'Minutes', max: 59 }, { k: 'hours', l: 'Hours', max: 24 },
    { k: 'days', l: 'Days', max: 366 }, { k: 'weeks', l: 'Weeks', max: 52 }, { k: 'months', l: 'Months', max: 12 }, { k: 'ranges', l: 'Ranges' }];
  const visFull = () => { const o = {}; for (const u of VIS_UNITS) o[u.k] = u.max ? { on: true, min: 1, max: u.max } : true; return o; };
  const spanUnit = (sp) => (sp < 60 ? ['seconds', sp] : sp < 3600 ? ['minutes', sp / 60] : sp < 86400 ? ['hours', sp / 3600] : sp < 604800 ? ['days', sp / 86400] : sp < 2592000 ? ['weeks', sp / 604800] : ['months', sp / 2592000]);
  function visibleOn(vis, span) {
    if (!vis) return true;
    const [u, m] = spanUnit(span), v = vis[u];
    return !v || (v.on && m >= v.min && m <= v.max);
  }
  /* A stored visibility made safe; null when the drawing shows everywhere. */
  function cleanVis(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = visFull();
    let all = true;
    for (const u of VIS_UNITS) {
      const r = raw[u.k];
      if (!u.max) { if (typeof r === 'boolean') out[u.k] = r; if (out[u.k] !== true) all = false; continue; }
      if (r && typeof r === 'object') {
        const lo = clamp(Math.round(fin(r.min, 1)), 1, u.max), hi = clamp(Math.round(fin(r.max, u.max)), 1, u.max);
        out[u.k] = { on: r.on !== false, min: Math.min(lo, hi), max: Math.max(lo, hi) };
      }
      const o = out[u.k];
      if (!o.on || o.min !== 1 || o.max !== u.max) all = false;
    }
    return all ? null : out;
  }
  /* The old format was a list of interval ids: the units that hold one of them stay on. */
  function migrateVis(list, spans) {
    const keys = list.filter((k) => spans[k]);
    if (!keys.length || Object.keys(spans).every((k) => keys.includes(k))) return null;
    const on = new Set(keys.map((k) => spanUnit(spans[k])[0])), out = visFull();
    for (const u of VIS_UNITS) if (u.max && !on.has(u.k)) out[u.k].on = false;
    return out;
  }

  /* ---------- fibonacci ---------- */
  /* Level 0 sits on the second point and level 1 on the first, as on TradingView; `rev` swaps them. */
  const fibPrice = (p1, p2, c, rev) => (rev ? p1 + (p2 - p1) * c : p2 + (p1 - p2) * c);
  const LV = (c, col, on = true) => ({ c, col, on });
  const FIB_LEVELS = () => [
    LV(0, '#808080'), LV(0.236, '#F23645'), LV(0.382, '#FF9800'), LV(0.5, '#4CAF50'), LV(0.618, '#089981'), LV(0.786, '#00BCD4'),
    LV(1, '#808080'), LV(1.618, '#2962FF'), LV(2.618, '#F23645'), LV(3.618, '#9C27B0'), LV(4.236, '#E91E63'),
    LV(1.272, '#FF9800', false), LV(1.414, '#F23645', false), LV(2, '#089981', false), LV(2.272, '#FF9800', false), LV(2.414, '#089981', false),
    LV(3, '#00BCD4', false), LV(3.272, '#808080', false), LV(3.414, '#2962FF', false), LV(4, '#F23645', false), LV(4.272, '#9C27B0', false),
    LV(4.414, '#E91E63', false), LV(4.618, '#FF9800', false), LV(4.764, '#4CAF50', false),
  ];

  /* ---------- measuring ---------- */
  function measureStats(a, b, c) {
    const diff = b.p - a.p, pct = a.p ? (diff / a.p) * 100 : 0, bars = Math.round(c.idx(b.t) - c.idx(a.t));
    return {
      diff, pct, bars, ticks: Math.round(diff / c.tick),
      lines: [`${sgn(diff)}${Math.abs(diff).toFixed(c.prec)} (${sgn(pct)}${Math.abs(pct).toFixed(2)}%) ${sgn(diff)}${Math.abs(Math.round(diff / c.tick))}`, `${bars < 0 ? '\u2212' : ''}${Math.abs(bars)} bars, ${fmtDur(b.t - a.t)}`],
    };
  }

  /* ---------- the registry ---------- */
  const TOOLS = {};
  const CATS = ['Trend line tools', 'Fibonacci tools', 'Geometric shapes', 'Forecasting and measurement tools'];
  const reg = (t) => (TOOLS[t.id] = t);
  const O = () => ({ lines: [], polys: [], texts: [], handles: [], axis: [] });
  const TXT = () => ({ text: '', tc: '#2962FF', ts: 12, tb: false, ti: false, ha: 'center', va: 'middle' });
  const LINE = () => ({ color: '#2962FF', width: 2, dash: 0 });
  const stroke = (s) => ({ color: s.color, width: s.width, dash: s.dash });

  /* A text belongs to its shape: it is shown only while some part of the shape (the box xl..xr, yt..yb) is on the pane, so a label
     can never float on its own once its drawing has scrolled away. */
  const onPane = (c, xl, xr, yt, yb) => xr > 0 && xl < c.W && yb >= 0 && yt <= c.H;
  /* a text label placed on a span [xa, xb] of the line at height y (horizontal / vertical alignment as in TradingView) */
  function label(o, s, xa, xb, y, c) {
    if (!s.text || !onPane(c, xa, xb, y, y)) return;
    const x = s.ha === 'left' ? xa + 6 : s.ha === 'right' ? xb - 6 : (xa + xb) / 2;
    const ty = s.va === 'top' ? y - 4 : s.va === 'bottom' ? y + 4 : y;
    o.texts.push({ x, y: ty, text: s.text.split('\n'), color: s.tc, size: s.ts, bold: s.tb, italic: s.ti, align: s.ha, base: s.va === 'top' ? 'bottom' : s.va === 'bottom' ? 'top' : 'middle' });
  }
  const P = (c, p) => { const x = c.X(p.t), y = c.Y(p.p); return x == null || y == null ? null : [x, y]; };

  reg({
    id: 'trend', name: 'Trend line', cat: 0, n: 2, main: 'color', move: 'xy', angle: 'line',
    def: () => ({ ...LINE(), extL: false, extR: false }),
    ui: [{ t: 'line', l: 'Line', c: 'color', w: 'width', d: 'dash' }, { t: 'bool', k: 'extL', l: 'Extend left' }, { t: 'bool', k: 'extR', l: 'Extend right' }],
    shape(d, c) {
      const a = P(c, d.pts[0]), b = P(c, d.pts[1]);
      if (!a || !b) return null;
      const o = O(), e = stretch(a[0], a[1], b[0], b[1], d.s.extL, d.s.extR);
      o.lines.push({ x1: e[0], y1: e[1], x2: e[2], y2: e[3], ...stroke(d.s) });
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] });
      return o;
    },
  });
  reg({ ...{ id: 'ray', name: 'Ray', cat: 0, n: 2, main: 'color', move: 'xy', angle: 'line' }, def: () => ({ ...LINE(), extL: false, extR: true }), ui: TOOLS.trend.ui, shape: TOOLS.trend.shape });
  reg({ ...{ id: 'extended', name: 'Extended line', cat: 0, n: 2, main: 'color', move: 'xy', angle: 'line' }, def: () => ({ ...LINE(), extL: true, extR: true }), ui: TOOLS.trend.ui, shape: TOOLS.trend.shape });

  reg({
    id: 'hline', name: 'Horizontal line', cat: 0, n: 1, main: 'color', move: 'y', text: true,
    def: () => ({ ...LINE(), showPrice: true, ...TXT() }),
    ui: [{ t: 'line', l: 'Line', c: 'color', w: 'width', d: 'dash' }, { t: 'bool', k: 'showPrice', l: 'Price label' }],
    shape(d, c) {
      const y = c.Y(d.pts[0].p);
      if (y == null) return null;
      const o = O();
      o.lines.push({ x1: 0, y1: y, x2: c.W, y2: y, ...stroke(d.s) });
      label(o, d.s, 0, c.W, y, c);
      if (d.s.showPrice) o.axis.push({ y, text: c.fmt(d.pts[0].p), color: d.s.color });
      o.handles.push({ k: 0, x: c.W / 2, y });
      return o;
    },
    drag(d, k, pt) { d.pts[0].p = pt.p; },
  });
  reg({
    id: 'hray', name: 'Horizontal ray', cat: 0, n: 1, main: 'color', move: 'xy', text: true,
    def: () => ({ ...LINE(), showPrice: true, ...TXT(), va: 'top' }),
    ui: TOOLS.hline.ui,
    shape(d, c) {
      const x = c.X(d.pts[0].t), y = c.Y(d.pts[0].p);
      if (x == null || y == null) return null;
      const o = O();
      o.lines.push({ x1: x, y1: y, x2: c.W + 10, y2: y, ...stroke(d.s) });
      label(o, d.s, x, c.W, y, c);
      if (d.s.showPrice) o.axis.push({ y, text: c.fmt(d.pts[0].p), color: d.s.color });
      o.handles.push({ k: 0, x, y });
      return o;
    },
  });
  reg({
    id: 'vline', name: 'Vertical line', cat: 0, n: 1, main: 'color', move: 'x',
    def: () => LINE(),
    ui: [{ t: 'line', l: 'Line', c: 'color', w: 'width', d: 'dash' }],
    shape(d, c) {
      const x = c.X(d.pts[0].t);
      if (x == null) return null;
      const o = O();
      o.lines.push({ x1: x, y1: 0, x2: x, y2: c.H, ...stroke(d.s) });
      o.handles.push({ k: 0, x, y: c.H / 2 });
      return o;
    },
    drag(d, k, pt) { d.pts[0].t = pt.t; },
  });

  /* Parallel channel: points 1 and 2 give the first line, point 3 the height of the parallel one. Handle 2 is the middle of the second line. */
  reg({
    id: 'channel', name: 'Parallel channel', cat: 0, n: 3, main: 'color', fillKey: 'bg', move: 'xy', angle: 'line',
    def: () => ({ ...LINE(), fill: true, bg: '#2962FF', op: 0.2, mid: true, extL: false, extR: false }),
    ui: [{ t: 'line', l: 'Lines', c: 'color', w: 'width', d: 'dash' }, { t: 'bool', k: 'mid', l: 'Middle line' }, { t: 'fill', l: 'Background', c: 'bg', o: 'op', on: 'fill' }, { t: 'bool', k: 'extL', l: 'Extend left' }, { t: 'bool', k: 'extR', l: 'Extend right' }],
    shape(d, c) {
      const a = P(c, d.pts[0]), b = P(c, d.pts[1]), q = P(c, d.pts[2]);
      if (!a || !b || !q) return null;
      const dx = b[0] - a[0], slope = Math.abs(dx) > 1 ? (b[1] - a[1]) / dx : 0, off = q[1] - (a[1] + (q[0] - a[0]) * slope);
      const o = O(), s = d.s, a2 = [a[0], a[1] + off], b2 = [b[0], b[1] + off];
      const e1 = stretch(a[0], a[1], b[0], b[1], s.extL, s.extR), e2 = stretch(a2[0], a2[1], b2[0], b2[1], s.extL, s.extR);
      if (s.fill) o.polys.push({ pts: [[e1[0], e1[1]], [e1[2], e1[3]], [e2[2], e2[3]], [e2[0], e2[1]]], fill: rgba(s.bg, s.op), stroke: null });
      o.lines.push({ x1: e1[0], y1: e1[1], x2: e1[2], y2: e1[3], ...stroke(s) }, { x1: e2[0], y1: e2[1], x2: e2[2], y2: e2[3], ...stroke(s) });
      if (s.mid) o.lines.push({ x1: (e1[0] + e2[0]) / 2, y1: (e1[1] + e2[1]) / 2, x2: (e1[2] + e2[2]) / 2, y2: (e1[3] + e2[3]) / 2, color: s.color, width: 1, dash: 2 });
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] }, { k: 2, x: (a2[0] + b2[0]) / 2, y: (a2[1] + b2[1]) / 2 });
      return o;
    },
    drag(d, k, pt, c) {
      if (k < 2) { d.pts[k] = { t: pt.t, p: pt.p }; return; }
      d.pts[2] = { t: c.at(Math.round((c.idx(d.pts[0].t) + c.idx(d.pts[1].t)) / 2)), p: pt.p };
    },
  });

  reg({
    id: 'rect', name: 'Rectangle', cat: 2, n: 2, main: 'color', fillKey: 'bg', move: 'xy', text: true, angle: 'box',
    def: () => ({ border: true, color: '#9C27B0', width: 2, dash: 0, fill: true, bg: '#9C27B0', op: 0.2, extL: false, extR: false, mid: false, mc: '#9C27B0', mw: 1, md: 2, ...TXT(), tc: '#9C27B0', ts: 14 }),
    ui: [{ t: 'extend' }, { t: 'line', l: 'Border', c: 'color', w: 'width', d: 'dash' }, { t: 'line', l: 'Middle line', c: 'mc', w: 'mw', d: 'md', on: 'mid' }, { t: 'fill', l: 'Background', c: 'bg', o: 'op', on: 'fill' }],
    shape(d, c) {
      const a = P(c, d.pts[0]), b = P(c, d.pts[1]);
      if (!a || !b) return null;
      const s = d.s, o = O(), yt = Math.min(a[1], b[1]), yb = Math.max(a[1], b[1]);
      const xl = s.extL ? -10 : Math.min(a[0], b[0]), xr = s.extR ? c.W + 10 : Math.max(a[0], b[0]);
      o.polys.push({ pts: [[xl, yt], [xr, yt], [xr, yb], [xl, yb]], fill: s.fill ? rgba(s.bg, s.op) : null, stroke: s.border ? stroke(s) : null });
      if (s.mid) o.lines.push({ x1: xl, y1: (yt + yb) / 2, x2: xr, y2: (yt + yb) / 2, color: s.mc, width: s.mw, dash: s.md });
      if (s.text && onPane(c, xl, xr, yt, yb)) { // as on TradingView: Top sits above the shape, Bottom below it, only Middle is inside
        const lx = Math.max(xl, 0), rx = Math.min(xr, c.W), inset = s.va === 'middle' ? 6 : 0;
        o.texts.push({ x: s.ha === 'left' ? lx + inset : s.ha === 'right' ? rx - inset : (lx + rx) / 2, y: s.va === 'top' ? yt - 4 : s.va === 'bottom' ? yb + 4 : (yt + yb) / 2, text: s.text.split('\n'), color: s.tc, size: s.ts, bold: s.tb, italic: s.ti, align: s.ha, base: s.va === 'top' ? 'bottom' : s.va === 'bottom' ? 'top' : 'middle' });
      }
      const [x1, y1, x2, y2] = [a[0], a[1], b[0], b[1]];
      o.handles.push({ k: 'a', x: x1, y: y1 }, { k: 'b', x: x2, y: y1 }, { k: 'c', x: x2, y: y2 }, { k: 'd', x: x1, y: y2 },
        { k: 'ab', x: (x1 + x2) / 2, y: y1 }, { k: 'bc', x: x2, y: (y1 + y2) / 2 }, { k: 'cd', x: (x1 + x2) / 2, y: y2 }, { k: 'da', x: x1, y: (y1 + y2) / 2 });
      return o;
    },
    drag(d, k, pt) {
      const [a, b] = d.pts;
      if (k === 'a') { a.t = pt.t; a.p = pt.p; } else if (k === 'c') { b.t = pt.t; b.p = pt.p; }
      else if (k === 'b') { b.t = pt.t; a.p = pt.p; } else if (k === 'd') { a.t = pt.t; b.p = pt.p; }
      else if (k === 'ab') a.p = pt.p; else if (k === 'bc') b.t = pt.t; else if (k === 'cd') b.p = pt.p; else if (k === 'da') a.t = pt.t;
    },
  });

  reg({
    id: 'fib', name: 'Fib retracement', cat: 1, n: 2, move: 'xy',
    def: () => ({ tl: { on: true, color: '#808080', width: 1, dash: 2 }, lw: 1, lv: FIB_LEVELS(), fill: true, op: 0.2, ext: false, extL: false, rev: false, coeffs: true, prices: true, pct: false, ha: 'left', va: 'middle', ts: 12, tb: false, ti: false }),
    ui: [{ t: 'fib' }],
    shape(d, c) {
      const [A, B] = d.pts, a = P(c, A), b = P(c, B);
      if (!a || !b) return null;
      const s = d.s, o = O();
      const xl = s.extL ? -10 : Math.min(a[0], b[0]), xr = s.ext ? c.W + 10 : Math.max(a[0], b[0]);
      const rows = [];
      for (const l of s.lv.filter((v) => v.on).sort((p, q) => p.c - q.c)) {
        const price = fibPrice(A.p, B.p, l.c, s.rev), y = c.Y(price);
        if (y != null) rows.push({ l, price, y });
      }
      if (s.fill) for (let i = 1; i < rows.length; i++) o.polys.push({ pts: [[xl, rows[i - 1].y], [xr, rows[i - 1].y], [xr, rows[i].y], [xl, rows[i].y]], fill: rgba(rows[i].l.col, s.op), stroke: null, nohit: true });
      if (s.tl.on) o.lines.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...s.tl });
      for (const r of rows) {
        o.lines.push({ x1: xl, y1: r.y, x2: xr, y2: r.y, color: r.l.col, width: s.lw, dash: 0 });
        const parts = [];
        if (s.coeffs) parts.push(s.pct ? `${+(r.l.c * 100).toFixed(1)}%` : String(+r.l.c.toFixed(3)));
        if (s.prices) parts.push(s.coeffs ? `(${c.fmt(r.price)})` : c.fmt(r.price));
        if (!parts.length || !onPane(c, xl, xr, r.y, r.y)) continue;
        const left = s.ha === 'left', right = s.ha === 'right';
        o.texts.push({ x: left ? xl - 6 : right ? xr + 6 : (xl + xr) / 2, y: s.va === 'top' ? r.y - 4 : s.va === 'bottom' ? r.y + 4 : r.y, text: [parts.join(' ')], color: r.l.col, size: s.ts, bold: s.tb, italic: s.ti, align: left ? 'right' : right ? 'left' : 'center', base: s.va === 'top' ? 'bottom' : s.va === 'bottom' ? 'top' : 'middle' });
      }
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] });
      return o;
    },
  });

  /* Measure (temporary, gone with the next tap) and Date and price range (kept): a box with the change in price, bars and time. */
  function shapeMeasure(keep) {
    return function (d, c) {
      const [A, B] = d.pts, a = P(c, A), b = P(c, B);
      if (!a || !b) return null;
      const s = d.s, up = B.p >= A.p, col = up ? s.up : s.dn, o = O();
      const xl = Math.min(a[0], b[0]), xr = Math.max(a[0], b[0]), yt = Math.min(a[1], b[1]), yb = Math.max(a[1], b[1]), xm = (a[0] + b[0]) / 2, ym = (a[1] + b[1]) / 2;
      o.polys.push({ pts: [[xl, yt], [xr, yt], [xr, yb], [xl, yb]], fill: rgba(col, s.op), stroke: keep ? { color: col, width: 1, dash: 0 } : null });
      if (Math.abs(b[0] - a[0]) > 12) o.lines.push(...arrow(a[0], ym, b[0], ym, col, 1));
      if (Math.abs(b[1] - a[1]) > 12) o.lines.push(...arrow(xm, a[1], xm, b[1], col, 1));
      if (onPane(c, xl, xr, yt, yb)) o.texts.push({ x: xm, y: up ? yt - 8 : yb + 8, text: measureStats(A, B, c).lines, color: '#ffffff', size: 12, bold: false, italic: false, align: 'center', base: up ? 'bottom' : 'top', bg: col, pad: 6 });
      if (keep) o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] });
      return o;
    };
  }
  const MEASURE_DEF = () => ({ up: '#2962FF', dn: '#F23645', op: 0.2 });
  const MEASURE_UI = [{ t: 'color', k: 'up', l: 'Up colour' }, { t: 'color', k: 'dn', l: 'Down colour' }];
  reg({ id: 'measure', name: 'Measure', cat: 3, n: 2, move: 'xy', temp: true, def: MEASURE_DEF, ui: MEASURE_UI, shape: shapeMeasure(false) });
  reg({ id: 'dpr', name: 'Date and price range', cat: 3, n: 2, move: 'xy', def: MEASURE_DEF, ui: MEASURE_UI, shape: shapeMeasure(true) });

  /* ---------- items ---------- */
  const NAMES = Object.keys(TOOLS);
  const defaults = (type, saved) => mergeStyle(TOOLS[type].def(), saved);
  function make(type, pts, saved) {
    const copy = pts.map((p) => ({ t: p.t, p: p.p }));
    return { id: uid(), type, pts: copy, s: defaults(type, saved), vis: null, lock: false, name: '' };
  }
  /* Takes a style from storage and keeps only what has the right kind of value, so a damaged entry can never reach the canvas. */
  function mergeStyle(def, raw) {
    const out = {};
    for (const k of Object.keys(def)) {
      const dv = def[k], rv = raw && typeof raw === 'object' ? raw[k] : undefined;
      if (rv === undefined) { out[k] = Array.isArray(dv) ? dv.map((x) => ({ ...x })) : dv && typeof dv === 'object' ? { ...dv } : dv; continue; }
      if (Array.isArray(dv)) out[k] = Array.isArray(rv) ? rv.filter((x) => x && Number.isFinite(x.c) && HEX.test(x.col) && typeof x.on === 'boolean').slice(0, 40).map((x) => ({ c: x.c, col: x.col, on: x.on })) : dv;
      else if (dv && typeof dv === 'object') out[k] = mergeStyle(dv, rv);
      else if (typeof dv === 'number') out[k] = typeof rv === 'number' && Number.isFinite(rv) ? (k === 'width' || k === 'lw' || k === 'mw' ? clamp(Math.round(rv), 1, 8) : k === 'op' ? clamp(rv, 0, 1) : rv) : dv;
      else if (typeof dv === 'string') out[k] = typeof rv === 'string' && (dv.startsWith('#') ? HEX.test(rv) : true) ? rv.slice(0, 200) : dv;
      else out[k] = typeof rv === typeof dv ? rv : dv;
    }
    return out;
  }
  function sanitize(r, spans) { // spans: interval id -> seconds (to read the old list of intervals)
    const tl = r && TOOLS[r.type];
    if (!tl || !Array.isArray(r.pts) || r.pts.length !== tl.n) return null;
    const pts = r.pts.map((p) => ({ t: fin(p && p.t, NaN), p: fin(p && p.p, NaN) }));
    if (pts.some((p) => !Number.isFinite(p.t) || !Number.isFinite(p.p))) return null;
    const vis = Array.isArray(r.vis) ? migrateVis(r.vis, spans || {}) : cleanVis(r.vis);
    return { id: typeof r.id === 'string' && r.id ? r.id.slice(0, 12) : uid(), type: r.type, pts, s: mergeStyle(tl.def(), r.s), vis, lock: r.lock === true, name: typeof r.name === 'string' ? r.name.slice(0, 60) : '' };
  }
  /* The points after moving the whole drawing by `di` bars and `dp` in price (only along the axes the tool moves on). */
  function moved(d, base, di, dp, c) {
    const ax = TOOLS[d.type].move || 'xy';
    return base.map((p) => ({ t: ax.includes('x') ? c.at(c.idx(p.t) + di) : p.t, p: ax.includes('y') ? p.p + dp : p.p }));
  }
  function drag(d, k, pt, c) {
    const tl = TOOLS[d.type];
    if (tl.drag) tl.drag(d, k, pt, c); else d.pts[k] = { t: pt.t, p: pt.p };
  }
  /* What is under (x, y): a handle (when the drawing is selected) or its body (lines, fills, outlines). */
  function hit(o, x, y, tol, handleR, withHandles) {
    if (!o) return null;
    if (withHandles) for (const h of o.handles) if (Math.hypot(h.x - x, h.y - y) <= handleR) return { handle: true, k: h.k };
    for (const l of o.lines) if (distSeg(x, y, l.x1, l.y1, l.x2, l.y2) <= Math.max(tol, l.width / 2 + 2)) return { body: true };
    for (const p of o.polys) {
      if (p.fill && !p.nohit && inPoly(x, y, p.pts)) return { body: true };
      if (p.stroke) for (let i = 0; i < p.pts.length; i++) { const u = p.pts[i], v = p.pts[(i + 1) % p.pts.length]; if (distSeg(x, y, u[0], u[1], v[0], v[1]) <= Math.max(tol, p.stroke.width / 2 + 2)) return { body: true }; }
    }
    return null;
  }

  /* The settings of `next` that differ from `prev`: what the user just tweaked. The drawing's own text is never one of them. */
  function styleDelta(prev, next, skip = ['text']) {
    const out = {};
    for (const k of Object.keys(next)) if (!skip.includes(k) && JSON.stringify(prev ? prev[k] : undefined) !== JSON.stringify(next[k])) out[k] = JSON.parse(JSON.stringify(next[k]));
    return out;
  }

  /* A copy of the list with the item at `from` moved to `to` (both clamped to the list). */
  function moveItem(list, from, to) {
    const out = list.slice();
    if (!out.length) return out;
    from = clamp(from, 0, out.length - 1); to = clamp(to, 0, out.length - 1);
    out.splice(to, 0, out.splice(from, 1)[0]);
    return out;
  }

  /* ---------- boards: which set of drawings a chart shows ----------
     A board is one symbol on one source ("OANDA.XAUUSD"), so Exness XAUUSD and OANDA XAUUSD have their own drawings; bringing
     drawings across is the Import dialog's job (mergeImport). Older versions kept one set per symbol for every source ("XAUUSD"):
     that "shared" board is only read, to be adopted once or imported from. */
  const boardId = (src, sym) => {
    const a = String(src || '').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 30), b = String(sym || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
    return a && b ? `${a}.${b}` : '';
  };
  const parseBoard = (id) => { const m = /^(?:([A-Z0-9_]{1,30})\.)?([A-Z0-9]{1,40})$/.exec(id || ''); return m ? { src: m[1] || null, sym: m[2] } : null; };
  /* Brokers name the same instrument differently (USTEC, NAS100USD, US100). These groups let the Import dialog suggest the likely match
     first; it is only a hint, every board stays selectable. Names are compared as upper-case letters and digits. */
  const SAME = [
    ['USTEC', 'USTECH', 'USTEC100', 'NAS100', 'NAS100USD', 'US100', 'NAS', 'NDX', 'NDX100', 'NQ100', 'NASDAQ', 'NASDAQ100'],
    ['US500', 'US500USD', 'SPX500', 'SPX500USD', 'SP500', 'SPX', 'USSPX500', 'SPC'],
    ['US30', 'US30USD', 'DJ30', 'DJI', 'DJIA', 'WS30', 'DOW', 'DOW30', 'WALLSTREET30', 'USDOW'],
    ['US2000', 'US2000USD', 'RUSSELL2000', 'RUT', 'RTY'],
    ['DE40', 'DE30', 'DE40EUR', 'DE30EUR', 'GER40', 'GER30', 'GERMANY40', 'GERMANY30', 'DAX', 'DAX40', 'GDAXI'],
    ['UK100', 'UK100GBP', 'GB100', 'FTSE', 'FTSE100'],
    ['FR40', 'FR40EUR', 'FRA40', 'FRANCE40', 'CAC40', 'FCHI'],
    ['EU50', 'EU50EUR', 'EUSTX50', 'STOXX50', 'EUROSTOXX50', 'SX5E', 'ES50'],
    ['ES35', 'ES35EUR', 'SPAIN35', 'IBEX35', 'SP35', 'ESPIX', 'ESPIXEUR'],
    ['NL25', 'NL25EUR', 'NETH25', 'AEX'], ['CH20', 'CH20CHF', 'SW20', 'SWI20', 'SSMI'],
    ['JP225', 'JP225USD', 'JPN225', 'JPN225USD', 'NIKKEI', 'NIKKEI225', 'NIK225', 'N225', 'J225', 'JP225YJPY'],
    ['AUS200', 'AUS200AUD', 'AU200', 'ASX200', 'AS51'],
    ['HK50', 'HK50HKD', 'HK33', 'HKG33', 'HKG50', 'HSI', 'HONGKONG50'],
    ['CN50', 'CN50USD', 'CHINA50', 'CHINAA50'],
    ['USOIL', 'USOUSD', 'WTI', 'WTICO', 'WTICOUSD', 'XTIUSD', 'CLUSD', 'OILUSD', 'USCRUDE', 'CRUDEOIL', 'OILWTI', 'OILCRUDE'],
    ['UKOIL', 'BRENT', 'BRENTUSD', 'BCO', 'BCOUSD', 'XBRUSD', 'OILBRENT'],
    ['NATGAS', 'NATGASUSD', 'NGAS', 'XNGUSD', 'NATURALGAS'], ['COPPER', 'XCUUSD'],
    ['XAUUSD', 'GOLD', 'GOLDUSD'], ['XAGUSD', 'SILVER', 'SILVERUSD'], ['XPTUSD', 'PLATINUM'], ['XPDUSD', 'PALLADIUM'],
    ['BTCUSD', 'BTCUSDT', 'BTCUSDC', 'BITCOIN'], ['ETHUSD', 'ETHUSDT', 'ETHUSDC', 'ETHEREUM'], ['LTCUSD', 'LTCUSDT'], ['XRPUSD', 'XRPUSDT'],
    ['DXY', 'USDX', 'USDOLLAR', 'USDINDEX', 'DOLLARINDEX'],
  ];
  const sameOf = new Map();
  SAME.forEach((g, i) => g.forEach((n) => sameOf.set(n, i)));
  const nameKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  /* Some brokers decorate a name (Exness XAUUSDm, Deriv OTC_NDX, cryBTCUSD). The decoration is dropped only when what is left is a
     listed name or a currency pair, so a real name that merely ends in M or C stays itself. */
  const CCY = '(?:USD|EUR|GBP|JPY|CHF|AUD|NZD|CAD|SEK|NOK|DKK|SGD|HKD|CNH|ZAR|MXN|TRY|PLN)';
  const PAIR = new RegExp(`^${CCY}${CCY}$`);
  const plain = (s) => {
    const k = nameKey(s), known = (n) => sameOf.has(n) || PAIR.test(n);
    if (known(k)) return k;
    return [k.replace(/^(FRX|CRY|OTC)/, ''), k.replace(/[MC]$/, '')].find(known) || k;
  };
  const sameInstrument = (a, b) => { const x = plain(a), y = plain(b); return !!x && (x === y || (sameOf.has(x) && sameOf.get(x) === sameOf.get(y))); };
  const MAX_ITEMS = 300;
  /* Copies of `incoming` (another board's saved drawings) added after `current`. Always new ids; a drawing identical to one already
     here (same tool, points and style) is skipped, so importing twice adds nothing; the per-board cap is kept. Unknown or damaged
     entries are dropped, as when loading. Returns { added, skipped, dropped }. */
  function mergeImport(current, incoming, spans) {
    const sig = (d) => JSON.stringify([d.type, d.pts, d.s]);
    const have = new Set(current.map(sig));
    const added = []; let skipped = 0, dropped = 0;
    for (const r of Array.isArray(incoming) ? incoming.slice(0, MAX_ITEMS) : []) {
      const d = sanitize({ ...r, id: null }, spans);
      if (!d) { dropped++; continue; }
      if (have.has(sig(d))) { skipped++; continue; }
      if (current.length + added.length >= MAX_ITEMS) { dropped++; continue; }
      have.add(sig(d)); added.push(d);
    }
    return { added, skipped, dropped };
  }

  return { boardId, parseBoard, sameInstrument, mergeImport, angleSnap, squareSnap, visibleOn, cleanVis, visFull, VIS_UNITS, styleDelta, moveItem, TOOLS, CATS, NAMES, make, sanitize, mergeStyle, defaults, moved, drag, hit, idxOf, timeAt, measureStats, fibPrice, FIB_LEVELS, fmtDur, dashArr, rgba, distSeg, inPoly, stretch, HEX };
})();
