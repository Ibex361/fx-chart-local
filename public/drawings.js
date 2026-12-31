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
  /* Past the last bar, TradingView builds the time axis from the symbol's session. Brokers here send no session, so it is
     the FX week (closed Friday 17:00 to Sunday 17:00 New York) plus what the loaded bars show: a market with bars inside
     that window never closes, and an hour of the day with no bar at all is its daily break. */
  let yearFrom = 0, yearTo = 0, yearNow = 0;
  const usDst = new Map(); // year -> [start, end] of New York summer time
  function nyTime(t) {
    if (!(t >= yearFrom && t < yearTo)) { // making a Date for every future bar is most of the cost
      yearNow = new Date(t * 1000).getUTCFullYear();
      yearFrom = Date.UTC(yearNow, 0, 1) / 1000; yearTo = Date.UTC(yearNow + 1, 0, 1) / 1000;
    }
    const y = yearNow;
    let d = usDst.get(y);
    if (!d) {
      const sunday = (month, nth, hour) => { const first = Date.UTC(y, month, 1); return first / 1000 + ((7 - new Date(first).getUTCDay()) % 7 + 7 * (nth - 1)) * 86400 + hour * 3600; };
      usDst.set(y, (d = [sunday(2, 2, 7), sunday(10, 1, 6)]));
    }
    return t - (t >= d[0] && t < d[1] ? 4 : 5) * 3600;
  }
  const weekend = (t) => { const s = (nyTime(t) + 4 * 86400) % 604800; return s >= 5 * 86400 + 61200 || s < 61200; }; // s: since Sunday 00:00
  const hourOfDay = (t) => Math.floor((nyTime(t) % 86400) / 3600);
  /* bars.hours (market-hours.js, from Exness) says when the symbol really trades: is any of [a, b) open? */
  function openIn(h, a, b) {
    if (h.now && a >= h.now.from && a < h.now.to) return h.now.open.some(([x, y]) => x < b && y > a);
    if (h.closed.some(([x, y]) => a >= x && b <= y)) return false;
    const p = (nyTime(a) + 5 * 3600 + 4 * 86400) % 604800, e = p + b - a; // the week in winter UTC, so summer time moves it
    return h.week.some(([x, y]) => (x < e && y > p) || x + 604800 < e);
  }
  const calendars = new WeakMap();
  function calendar(bars, span) {
    const L = bars.length - 1, last = bars[L].time, h = bars.hours, key = `${L}|${last}|${span}|${h ? h.v : ''}`;
    let c = calendars.get(bars);
    if (c && c.key === key) return c;
    const from = Math.max(0, L - 3000), hours = new Set();
    let always = false;
    for (let i = from; i <= L && !h; i++) {
      if (span < 86400 && weekend(bars[i].time) && weekend(bars[i].time + span - 1)) always = true;
      if (span <= 3600) hours.add(hourOfDay(bars[i].time));
    }
    const breaks = span <= 3600 && last - bars[from].time >= 3 * 86400;
    const closed = (t) => (h ? !openIn(h, t, t + span) : !always && ((weekend(t) && weekend(t + span - 1)) || (breaks && !hours.has(hourOfDay(t)))));
    calendars.set(bars, (c = { key, closed, times: [last] })); // times: the future bars, made as they are asked for
    return c;
  }
  const projects = (bars, span) => span >= 60 && span < 604800 && bars[bars.length - 1].time > 1e9;
  const LIMIT = 20000; // bars ahead; further out is counted in clock time
  function grow(c, span, enough) {
    const a = c.times;
    while (!enough(a) && a.length <= LIMIT) {
      let t = a[a.length - 1] + span;
      for (let n = 0; n < 20000 && c.closed(t); n++) t += span;
      a.push(t);
    }
    return a;
  }

  function idxOf(bars, t, span) {
    const L = bars.length - 1;
    if (L < 0) return 0;
    if (t <= bars[0].time) return (t - bars[0].time) / span;
    if (t >= bars[L].time) {
      if (!projects(bars, span)) return L + (t - bars[L].time) / span;
      const a = grow(calendar(bars, span), span, (x) => x[x.length - 1] >= t), n = a.length - 1;
      if (t >= a[n]) return L + n + (t - a[n]) / span;
      let lo = 0, hi = n;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= t) lo = m; else hi = m; }
      return L + lo + (t - a[lo]) / (a[hi] - a[lo]);
    }
    let lo = 0, hi = L;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bars[m].time <= t) lo = m; else hi = m; }
    return lo + (t - bars[lo].time) / (bars[hi].time - bars[lo].time);
  }
  /* The bar a time belongs to, which is where the chart shows it: a point placed at 07:04 on a 2m chart sits on the 07:00
     bar of a 1H chart, as on TradingView. The stored time is never changed, so the finer chart shows 07:04 again. */
  const barAt = (bars, t, span) => Math.floor(idxOf(bars, t, span) + 1e-6);
  function timeAt(bars, i, span) {
    const L = bars.length - 1;
    if (L < 0) return 0;
    if (i <= 0) return bars[0].time + i * span;
    if (i >= L) {
      if (!projects(bars, span)) return bars[L].time + (i - L) * span;
      const k = i - L, w = Math.floor(k), a = grow(calendar(bars, span), span, (x) => x.length > w + 1), n = a.length - 1;
      return w < n ? a[w] + (k - w) * (a[w + 1] - a[w]) : a[n] + (k - n) * span;
    }
    const lo = Math.floor(i);
    return bars[lo].time + (i - lo) * (bars[lo + 1].time - bars[lo].time);
  }

  /* ---------- points in the future ----------
     Markets close, so "n bars ahead" is not a clock time. A point placed past the last bar keeps f = [that bar's time,
     seconds ahead, timeframe step, the t derived from them]; as bars arrive, t is worked out again by counting them.
     f[0..2] never change, so a chart with a hole in its bars corrects itself once the hole is filled.
     f counts only while t still equals f[3]: whatever moves a point by writing t drops the anchor. */
  const anchored = (q) => Array.isArray(q.f) && q.f.length === 4 && q.f[3] === q.t;
  function resolve(pts, bars, span) {
    for (const q of pts) {
      if (!anchored(q)) continue;
      const [a, ahead, step] = q.f;
      /* only on the timeframe it was placed on, or a finer one below D1 (a day is not 24 hours of bars); and the anchor bar must be loaded */
      if (!bars.length || a < bars[0].time || !(span === step || (span < step && step < 86400))) continue;
      q.t = q.f[3] = Math.round(timeAt(bars, idxOf(bars, a, span) + ahead / span, span));
    }
    return pts;
  }
  /* Called on saving. `prev` (t -> f) is what the drawing's points were last time: a point copied without its anchor gets it
     back, and only a time that was not there before is newly anchored, so older drawings stay as they are. */
  function anchor(pts, prev, bars, span) {
    for (const q of pts) {
      if (anchored(q) || !bars.length) continue;
      const last = bars[bars.length - 1].time, old = prev?.get(q.t);
      if (old) q.f = [...old];
      else if (!prev?.has(q.t) && q.t > last) q.f = [last, Math.round((idxOf(bars, q.t, span) - (bars.length - 1)) * span), span, q.t];
    }
    return new Map(pts.map((q) => [q.t, anchored(q) ? q.f : null]));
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
  const CATS = ['Trend line tools', 'Fibonacci tools', 'Geometric shapes', 'Forecasting and measurement tools', 'Annotation tools'];
  const reg = (t) => (TOOLS[t.id] = t);
  const O = () => ({ lines: [], polys: [], texts: [], handles: [], axis: [] });
  const TXT = () => ({ text: '', tc: '#2962FF', ts: 12, tb: false, ti: false, ha: 'center', va: 'middle' });
  const LINE = () => ({ color: '#2962FF', width: 2, dash: 0 });
  const stroke = (s) => ({ color: s.color, width: s.width, dash: s.dash });

  /* A text belongs to its shape: it is shown only while some part of the shape (the box xl..xr, yt..yb) is on the pane, so a label
     can never float on its own once its drawing has scrolled away. */
  const onPane = (c, xl, xr, yt, yb) => xr > 0 && xl < c.W && yb >= 0 && yt <= c.H;
  /* the middle of the part of [lo, hi] inside [0, size]; `off` when none of it is */
  const midShown = (lo, hi, size, off) => { const a = Math.max(lo, 0), b = Math.min(hi, size); return a <= b ? (a + b) / 2 : off; };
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
      /* A middle handle changes one value only (top and bottom the price, the sides the time), so it may sit anywhere along its edge:
         it takes the middle of the part on the pane, and stays in reach however far the corners have scrolled away. */
      const xm = midShown(xl, xr, c.W, (x1 + x2) / 2), ym = midShown(yt, yb, c.H, (y1 + y2) / 2);
      o.handles.push({ k: 'a', x: x1, y: y1 }, { k: 'b', x: x2, y: y1 }, { k: 'c', x: x2, y: y2 }, { k: 'd', x: x1, y: y2 },
        { k: 'ab', x: xm, y: y1 }, { k: 'bc', x: x2, y: ym }, { k: 'cd', x: xm, y: y2 }, { k: 'da', x: x1, y: ym });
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

  /* ---------- annotation tools: text, notes, callouts, price labels, signposts, arrows, flag ----------
     Defaults are TradingView's own, from the Advanced Charts docs (Drawings Overrides and each tool's LineToolOverrides page,
     latest version). Where the docs give a colour with its alpha and a separate transparency (callout, balloon, text), the
     transparency percent decides: opacity = 1 - transparency / 100. Text, anchored text and notes are documented only on the
     older (v26) overrides page, which is out of date for some other tools, so those colours are the least certain. Where the
     docs say nothing (the look of a shape, where a text box sits against its point, the pin's colours) the choice is ours and
     is marked "ours". The page supplies c.tw(text, size, bold, italic) to measure text; without it widths are estimated.
     Shapes are plain polygons (rounded boxes with a tail are one outline), so drawing and hit testing need no new code. */
  const LH = 1.3, PADX = 8, PADY = 6;
  const tw = (c, s, x) => (c.tw ? c.tw(x, s.ts, s.tb, s.ti) : x.length * s.ts * (s.tb ? 0.6 : 0.55));
  /* The lines of `text` that fit `max` px: words stay whole unless one alone is wider than a line; blank lines are kept. */
  function wrapText(text, max, measure) {
    const out = [];
    for (const para of String(text ?? '').split('\n')) {
      let cur = '';
      for (const word of para.split(' ')) {
        const joined = cur ? `${cur} ${word}` : word;
        if (measure(joined) <= max) { cur = joined; continue; }
        if (cur) { out.push(cur); cur = ''; }
        let w = word;
        while (w && measure(w) > max) { let n = w.length; while (n > 1 && measure(w.slice(0, n)) > max) n--; out.push(w.slice(0, n)); w = w.slice(n); }
        cur = w;
      }
      out.push(cur);
    }
    return out;
  }
  /* The text of a shape as lines, with the size they take. `raw` replaces the shape's own text (a price label shows the price). */
  function textBlock(s, c, raw = s.text) {
    const m = (x) => tw(c, s, x), src = String(raw ?? '');
    const lines = src ? (s.wrap ? wrapText(src, s.ww, m) : src.split('\n')) : [];
    return { lines, lh: s.ts * LH, w: lines.length ? Math.max(...lines.map(m)) : 0, h: lines.length * s.ts * LH };
  }
  const boxOf = (s, tb, min = 28) => ({ w: Math.max(tb.w + 2 * PADX, min), h: Math.max(tb.h, s.ts * LH) + 2 * PADY });
  function circle(cx, cy, r, n = 24) { const out = []; for (let i = 0; i < n; i++) out.push([cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]); return out; }
  /* A rounded box as one outline (clockwise from the top edge). With `tip` outside the box, a tail of width `base` runs from the
     nearest side to it, as in a speech bubble; the tail is part of the outline, so fill and border have no seam. */
  function bubble(x, y, w, h, r, tip, base = 14) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    const arc = (cx, cy, a0, out) => { if (!r) { out.push([cx, cy]); return; } for (let i = 0; i <= 4; i++) { const a = a0 + (Math.PI / 2) * (i / 4); out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
    let side = null;
    if (tip) {
      const dx = tip[0] - (x + w / 2), dy = tip[1] - (y + h / 2);
      if (Math.abs(dx) > w / 2 || Math.abs(dy) > h / 2) side = Math.abs(dx) * h > Math.abs(dy) * w ? (dx > 0 ? 'r' : 'l') : dy > 0 ? 'b' : 't';
    }
    const half = (len) => Math.min(base, len - 2 * r - 2) / 2;
    const pts = [];
    let hb = 0, m = 0;
    if (side === 't' && (hb = half(w)) > 1) { m = clamp(tip[0], x + r + hb, x + w - r - hb); pts.push([m - hb, y], tip, [m + hb, y]); }
    arc(x + w - r, y + r, -Math.PI / 2, pts);
    if (side === 'r' && (hb = half(h)) > 1) { m = clamp(tip[1], y + r + hb, y + h - r - hb); pts.push([x + w, m - hb], tip, [x + w, m + hb]); }
    arc(x + w - r, y + h - r, 0, pts);
    if (side === 'b' && (hb = half(w)) > 1) { m = clamp(tip[0], x + r + hb, x + w - r - hb); pts.push([m + hb, y + h], tip, [m - hb, y + h]); }
    arc(x + r, y + h - r, Math.PI / 2, pts);
    if (side === 'l' && (hb = half(h)) > 1) { m = clamp(tip[1], y + r + hb, y + h - r - hb); pts.push([x, m + hb], tip, [x, m - hb]); }
    arc(x + r, y + r, Math.PI, pts);
    return pts;
  }
  const rrect = (x, y, w, h, r) => bubble(x, y, w, h, r, null);
  /* Where the ray from a box's centre towards (px, py) leaves the box (or (px, py) itself when that is inside). */
  function toEdge(cx, cy, w, h, px, py) {
    const dx = px - cx, dy = py - cy;
    if (!dx && !dy) return [cx, cy];
    const k = Math.min(dx ? w / 2 / Math.abs(dx) : Infinity, dy ? h / 2 / Math.abs(dy) : Infinity);
    return k >= 1 ? [px, py] : [cx + dx * k, cy + dy * k];
  }
  /* A block arrow from tail to head: shaft, then a wider head ending in the tip. */
  function arrowPoly(tx, ty, hx, hy, sw, hw, hl) {
    const len = Math.hypot(hx - tx, hy - ty) || 1, ux = (hx - tx) / len, uy = (hy - ty) / len, nx = -uy, ny = ux;
    hl = Math.min(hl, len * 0.7);
    const nk = [hx - ux * hl, hy - uy * hl], P_ = (b, k, w) => [b[0] + nx * k * w / 2, b[1] + ny * k * w / 2];
    return [P_([tx, ty], 1, sw), P_(nk, 1, sw), P_(nk, 1, hw), [hx, hy], P_(nk, -1, hw), P_(nk, -1, sw), P_([tx, ty], -1, sw)];
  }
  /* The anchor in pixels: a time and price on the chart, or (for the anchored tools) a share of the pane's width and height. */
  const anchorPx = (d, c, i = 0) => (TOOLS[d.type].screen ? [d.pts[i].t * c.W, d.pts[i].p * c.H] : P(c, d.pts[i]));
  /* A box with its text: the outline (with `area` it is hit even when empty), the lines, and `edit`, where the text sits (the page puts its editor there). */
  function emitBox(o, d, tb, g, pts, align) {
    const s = d.s, ty = g.y + (g.h - tb.h) / 2, left = align === 'left';
    o.polys.push({ pts, fill: s.fill ? rgba(s.bg, s.op) : null, stroke: s.border ? { color: s.bc, width: s.bw, dash: s.bd || 0 } : null, area: true });
    if (tb.lines.length && !d.editing) o.texts.push({ x: left ? g.x + PADX : g.x + g.w / 2, y: ty, text: tb.lines, color: s.tc, size: s.ts, bold: s.tb, italic: s.ti, align, base: 'top' });
    o.edit = { x: left ? g.x + PADX : g.x + (g.w - tb.w) / 2, y: ty, w: tb.w, h: Math.max(tb.h, tb.lh), align };
  }
  const onBox = (c, g) => onPane(c, g.x, g.x + g.w, g.y, g.y + g.h);
  /* what every text-bearing annotation keeps in its style (the keys the settings rows read) */
  const ANN = (o) => ({ text: '', tc: '#FFFFFF', ts: 14, tb: false, ti: false, fill: true, bg: '#2962FF', op: 1, border: false, bc: '#2962FF', bw: 1, bd: 0, wrap: false, ww: 200, ...o });
  const ANN_TOOL = { cat: 4, n: 1, move: 'xy', fmt: true, editable: true, text: true, fillKey: 'bg' };
  const ONE = (o, a) => { o.handles.push({ k: 0, x: a[0], y: a[1] }); return o; };

  /* Text and Anchored text: a box whose top-left corner is the point (ours); no fill, no border unless switched on. The anchored one
     keeps its place in the window, the plain one sits on its time and price. */
  function shapeText(d, c) {
    const A = anchorPx(d, c);
    if (!A) return null;
    const s = d.s, tb = textBlock(s, c), g = { x: A[0], y: A[1], ...boxOf(s, tb) }, o = O();
    if (onBox(c, g)) emitBox(o, d, tb, g, rrect(g.x, g.y, g.w, g.h, s.fill || s.border ? 4 : 0), 'left');
    return ONE(o, A);
  }
  const TEXT_DEF = (bg) => () => ANN({ tc: '#157760', fill: false, bg, op: 0.3, border: false, bc: '#667B8B' });
  const TEXT_BOX = { ann: { fill: true, border: true, wrap: true }, ui: [], auto: true };
  reg({ ...ANN_TOOL, ...TEXT_BOX, id: 'text', name: 'Text', def: TEXT_DEF('#5B85BF'), shape: shapeText });
  reg({ ...ANN_TOOL, ...TEXT_BOX, id: 'textabs', name: 'Anchored text', screen: true, def: TEXT_DEF('#9BBED5'), shape: shapeText });

  /* Note, Anchored note and Pin: a marker on the point; the text shows in a bubble above it while the note is selected or the
     mouse is over it (a pin: only while selected, as TradingView's page says it opens on a click). The marker shapes are ours. */
  function shapeNote(pin) {
    return function (d, c) {
      const A = anchorPx(d, c);
      if (!A) return null;
      const s = d.s, o = O(), [ax, ay] = A;
      let top, cy = ay;
      if (pin) { // a teardrop whose point is the anchor
        const r = 8.5, L = 20, phi = Math.acos(r / L), pts = [[ax, ay]];
        cy = ay - L;
        for (let i = 0; i <= 22; i++) { const a = Math.PI / 2 + phi + ((2 * Math.PI - 2 * phi) * i) / 22; pts.push([ax + r * Math.cos(a), cy + r * Math.sin(a)]); }
        o.polys.push({ pts, fill: s.mk, stroke: null }, { pts: circle(ax, cy, 3, 12), fill: '#ffffff', stroke: null, nohit: true });
        top = cy - r;
      } else {
        o.polys.push({ pts: circle(ax, ay, 9), fill: s.mk, stroke: null });
        for (const k of [-3.5, 0, 3.5]) o.lines.push({ x1: ax - 4, y1: ay + k, x2: ax + 4, y2: ay + k, color: '#ffffff', width: 1.5, dash: 0 });
        top = ay - 9;
      }
      o.polys.push({ pts: circle(ax, cy, 17, 16), fill: null, stroke: null, area: true }); // a finger-sized target
      if (d.editing || (d.hot && s.text)) {
        const tb = textBlock(s, c), z = boxOf(s, tb), g = { x: ax - z.w / 2, y: top - 10 - z.h, ...z };
        emitBox(o, d, tb, g, bubble(g.x, g.y, g.w, g.h, 6, [ax, top]), 'center');
      }
      return ONE(o, A);
    };
  }
  const NOTE_DEF = () => ANN({ mk: '#157760', tc: '#FFFFFF', bg: '#2962FF', op: 1, border: true, bc: '#157760' });
  const NOTE_TOOL = { ...ANN_TOOL, ann: { fill: true, border: true, wrap: true }, main: 'mk', noLine: true, ui: [{ t: 'color', k: 'mk', l: 'Marker' }], auto: true, def: NOTE_DEF };
  reg({ ...NOTE_TOOL, id: 'note', name: 'Note', hover: true, shape: shapeNote(false) });
  reg({ ...NOTE_TOOL, id: 'noteabs', name: 'Anchored note', hover: true, screen: true, shape: shapeNote(false) });
  reg({ ...NOTE_TOOL, id: 'pin', name: 'Pin', auto: false, shape: shapeNote(true) });

  /* Callout: point 1 is what the pointer touches, point 2 the middle of the text box (ours). */
  reg({
    ...ANN_TOOL, id: 'callout', name: 'Callout', n: 2, ann: { fill: true, border: true, bw: true, wrap: true }, ui: [], auto: true,
    def: () => ANN({ bg: '#0097A7', op: 0.5, border: true, bc: '#0097A7', bw: 2 }),
    shape(d, c) {
      const a = P(c, d.pts[0]), b = P(c, d.pts[1]);
      if (!a || !b) return null;
      const s = d.s, tb = textBlock(s, c), z = boxOf(s, tb), g = { x: b[0] - z.w / 2, y: b[1] - z.h / 2, ...z }, o = O();
      if (onBox(c, g) || onPane(c, a[0], a[0], a[1], a[1])) emitBox(o, d, tb, g, bubble(g.x, g.y, g.w, g.h, 4, a), 'center');
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] });
      return o;
    },
  });
  /* Comment: the bubble stands up and to the right of the point, its tail at the lower left (ours). Balloon: centred above it. */
  function shapeBubble(dx, rad) {
    return function (d, c) {
      const A = P(c, d.pts[0]);
      if (!A) return null;
      const s = d.s, tb = textBlock(s, c), z = boxOf(s, tb), o = O();
      const g = { x: dx === null ? A[0] - z.w / 2 : A[0] + dx, y: A[1] - 12 - z.h, ...z };
      if (onBox(c, g)) emitBox(o, d, tb, g, bubble(g.x, g.y, g.w, g.h, rad(g), A), 'center');
      return ONE(o, A);
    };
  }
  reg({ ...ANN_TOOL, id: 'comment', name: 'Comment', ann: { fill: true, border: true }, ui: [], auto: true, def: () => ANN({ ts: 16, border: true }), shape: shapeBubble(-16, () => 6) });
  reg({ ...ANN_TOOL, id: 'balloon', name: 'Balloon', ann: { fill: true, border: true }, ui: [], auto: true, def: () => ANN({ bg: '#9C27B0', op: 0.7, border: false, bc: '#9C27B0' }), shape: shapeBubble(null, (g) => Math.min(g.h / 2, 12)) });

  /* Price label: a box with the price of its point, the tail on the point. No text of its own: the price is the text. */
  reg({
    ...ANN_TOOL, id: 'pricelabel', name: 'Price label', text: false, editable: false, auto: false, ann: {},
    ui: [{ t: 'font', l: 'Text', c: 'tc', s: 'ts', b: 'tb', i: 'ti' }, { t: 'fill', l: 'Background', c: 'bg', o: 'op', on: 'fill' }, { t: 'line', l: 'Border', on: 'border', c: 'bc' }],
    def: () => ANN({ tb: true, border: true }),
    shape(d, c) {
      const A = P(c, d.pts[0]);
      if (!A) return null;
      const s = d.s, tb = textBlock({ ...s, wrap: false }, c, c.fmt(d.pts[0].p)), z = boxOf(s, tb, 20), o = O(), g = { x: A[0] - z.w / 2, y: A[1] - 10 - z.h, ...z };
      if (onBox(c, g)) emitBox(o, d, tb, g, bubble(g.x, g.y, g.w, g.h, 3, A), 'center');
      return ONE(o, A);
    },
  });

  /* Price note: a dot on the price, a line to a small box that shows that price; optional text along the line. */
  reg({
    id: 'pricenote', name: 'Price note', cat: 4, n: 2, move: 'xy', main: 'color', text: true, editable: true, fmt: true,
    def: () => ({ color: '#157760', width: 1, dash: 0, pbg: '#157760', pbd: '#157760', ptc: '#FFFFFF', ps: 12, pb: false, pi: false, showLabel: false, ...TXT(), tc: '#157760', ts: 14, va: 'bottom' }),
    ui: [{ t: 'line', l: 'Line', c: 'color', w: 'width', d: 'dash' }, { t: 'font', l: 'Price text', c: 'ptc', s: 'ps', b: 'pb', i: 'pi' }, { t: 'color', k: 'pbg', l: 'Price background' }, { t: 'color', k: 'pbd', l: 'Price border' }],
    shape(d, c) {
      const a = P(c, d.pts[0]), b = P(c, d.pts[1]);
      if (!a || !b) return null;
      const s = d.s, o = O(), ps = { ts: s.ps, tb: s.pb, ti: s.pi, wrap: false }, tb = textBlock(ps, c, c.fmt(d.pts[0].p)), z = boxOf(ps, tb, 24), g = { x: b[0] - z.w / 2, y: b[1] - z.h / 2, ...z };
      const e = toEdge(b[0], b[1], z.w, z.h, a[0], a[1]);
      o.lines.push({ x1: a[0], y1: a[1], x2: e[0], y2: e[1], ...stroke(s) });
      o.polys.push({ pts: circle(a[0], a[1], 3.5, 12), fill: s.color, stroke: null });
      o.polys.push({ pts: rrect(g.x, g.y, g.w, g.h, 3), fill: s.pbg, stroke: { color: s.pbd, width: 1, dash: 0 }, area: true });
      o.texts.push({ x: g.x + g.w / 2, y: g.y + (g.h - tb.h) / 2, text: tb.lines, color: s.ptc, size: s.ps, bold: s.pb, italic: s.pi, align: 'center', base: 'top' });
      if (s.showLabel && s.text && !d.editing) label(o, s, Math.min(a[0], e[0]), Math.max(a[0], e[0]), (a[1] + e[1]) / 2, c);
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] });
      return o;
    },
  });

  /* Signpost: a stem from the point straight up or down to a plate with the text. Point 2 only sets how far (its time is the
     point's). The emoji at the point is off by default. */
  reg({
    ...ANN_TOOL, id: 'signpost', name: 'Signpost', n: 2, axes: ['xy', 'y'], ann: {}, ui: [{ t: 'color', k: 'bg', l: 'Plate' }, { t: 'emoji' }], auto: true,
    def: () => ANN({ ts: 12, emoji: '\u{1F642}', showImage: false }),
    fix(d) { d.pts[1].t = d.pts[0].t; },
    drag(d, k, pt) { // the anchor takes the plate along (its distance stays); the plate only moves up or down
      if (k === 0) { const dp = pt.p - d.pts[0].p; d.pts[0] = { t: pt.t, p: pt.p }; d.pts[1] = { t: pt.t, p: d.pts[1].p + dp }; } else d.pts[1] = { t: d.pts[0].t, p: pt.p };
    },
    shape(d, c) {
      const a = P(c, d.pts[0]), q = P(c, d.pts[1]);
      if (!a || !q) return null;
      const s = d.s, tb = textBlock(s, c), z = boxOf(s, tb, 36), o = O(), up = q[1] <= a[1], g = { x: a[0] - z.w / 2, y: up ? q[1] - z.h : q[1], ...z };
      o.lines.push({ x1: a[0], y1: a[1], x2: a[0], y2: q[1], color: s.bg, width: 2, dash: 0 });
      if (onBox(c, g) || onPane(c, a[0], a[0], Math.min(a[1], q[1]), Math.max(a[1], q[1]))) emitBox(o, d, tb, g, rrect(g.x, g.y, g.w, g.h, 4), 'center');
      if (s.showImage) { o.polys.push({ pts: circle(a[0], a[1], 12), fill: s.bg, stroke: null }); o.texts.push({ x: a[0], y: a[1], text: [s.emoji], color: '#ffffff', size: 14, bold: false, italic: false, align: 'center', base: 'middle' }); }
      else o.polys.push({ pts: circle(a[0], a[1], 4, 12), fill: s.bg, stroke: null });
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: a[0], y: q[1] });
      return o;
    },
  });

  /* Arrow marker (two points: tail and head) and the four one-click arrow marks (the tip on the point). All carry an optional
     label beyond the tail; colours and sizes are the documented defaults, the proportions are ours. */
  function arrowLabel(o, d, c, tail, u) {
    const s = d.s;
    if (!s.showLabel) return;
    const tb = textBlock({ ...s, wrap: false }, c), pad = 6, lx = tail[0] - u[0] * pad, ly = tail[1] - u[1] * pad;
    const align = u[0] > 0.5 ? 'right' : u[0] < -0.5 ? 'left' : 'center', base = u[1] > 0.5 ? 'bottom' : u[1] < -0.5 ? 'top' : 'middle';
    const w = Math.max(tb.w, 24), h = Math.max(tb.h, tb.lh);
    if (s.text && !d.editing) o.texts.push({ x: lx, y: ly, text: tb.lines, color: s.tc, size: s.ts, bold: s.tb, italic: s.ti, align, base });
    o.edit = { x: align === 'center' ? lx - w / 2 : align === 'right' ? lx - w : lx, y: base === 'top' ? ly : base === 'bottom' ? ly - h : ly - h / 2, w, h, align };
  }
  const ARROW = (color, ts, tb) => () => ({ color, text: '', tc: color, ts, tb, ti: false, showLabel: true });
  const ARROW_TOOL = { cat: 4, move: 'xy', main: 'color', noLine: true, text: true, editable: true, fmt: true, ann: {}, ui: [{ t: 'color', k: 'color', l: 'Arrow' }] };
  reg({
    ...ARROW_TOOL, id: 'arrow', name: 'Arrow marker', n: 2, def: ARROW('#1E53E5', 16, true),
    shape(d, c) {
      const a = P(c, d.pts[0]), b = P(c, d.pts[1]);
      if (!a || !b) return null;
      const o = O(), len = Math.hypot(b[0] - a[0], b[1] - a[1]), sw = clamp(len * 0.16, 4, 14);
      if (len > 1) { o.polys.push({ pts: arrowPoly(a[0], a[1], b[0], b[1], sw, sw * 2.4, sw * 2.2), fill: d.s.color, stroke: null }); arrowLabel(o, d, c, a, [(b[0] - a[0]) / len, (b[1] - a[1]) / len]); }
      o.handles.push({ k: 0, x: a[0], y: a[1] }, { k: 1, x: b[0], y: b[1] });
      return o;
    },
  });
  const ARROW_LEN = 30;
  const arrowMark = (id, name, ux, uy, color) => reg({
    ...ARROW_TOOL, id, name, n: 1, def: ARROW(color, 14, false),
    shape(d, c) {
      const A = P(c, d.pts[0]);
      if (!A) return null;
      const o = O(), t = [A[0] - ux * ARROW_LEN, A[1] - uy * ARROW_LEN];
      o.polys.push({ pts: arrowPoly(t[0], t[1], A[0], A[1], 9, 22, 13), fill: d.s.color, stroke: null });
      arrowLabel(o, d, c, t, [ux, uy]);
      return ONE(o, A);
    },
  });
  arrowMark('arrowup', 'Arrow mark up', 0, -1, '#089981');
  arrowMark('arrowdown', 'Arrow mark down', 0, 1, '#CC2F3C');
  arrowMark('arrowleft', 'Arrow mark left', -1, 0, '#2962FF');
  arrowMark('arrowright', 'Arrow mark right', 1, 0, '#2962FF');

  /* Flag mark: a pole standing on the point, a swallow-tailed flag at its top; the colour is the only setting. */
  reg({
    id: 'flag', name: 'Flag mark', cat: 4, n: 1, move: 'xy', main: 'color', noLine: true, ui: [{ t: 'color', k: 'color', l: 'Flag' }],
    def: () => ({ color: '#2962FF' }),
    shape(d, c) {
      const A = P(c, d.pts[0]);
      if (!A) return null;
      const o = O(), [x, y] = A, top = y - 34;
      o.lines.push({ x1: x, y1: y, x2: x, y2: top, color: d.s.color, width: 2, dash: 0 });
      o.polys.push({ pts: [[x, top], [x + 26, top], [x + 20, top + 8], [x + 26, top + 16], [x, top + 16]], fill: d.s.color, stroke: null });
      return ONE(o, A);
    },
  });

  /* ---------- long / short position (TradingView's risk/reward tools) ----------
     Points: 0 entry (its time is the left edge), 1 target, 2 stop, 3 the right edge. Formulas are those of TradingView's help article
     "How to use long and short position drawing tools"; defaults are RiskrewardlongLineToolOverrides (docs/POSITION-TOOL-RESEARCH.md).
     The instruments here have no point value, so it is 1.
     Simple mode (s.simple) is ours: the lot to trade = risk / |entry - stop| / the contract size the broker gives (c.contract()), cut
     (never rounded up) to 0.01; the account's leverage and the typed Lot size play no part. */
  const lotsFor = (risk, down, size) => (down > 0 && size > 0 ? Math.floor((risk / down / size) * 100 + 1e-7) / 100 : null);
  function positionStats(d, c) {
    const s = d.s, dir = d.type === 'long' ? 1 : -1;
    /* c.fine(d): finer bars covering the box, so a higher timeframe reports the same trade as the one it was planned on */
    const fine = c.fine?.(d), bars = fine || c.bars || [], L = bars.length - 1;
    const [E, T, S] = [d.pts[0].p, d.pts[1].p, d.pts[2].p], up = Math.abs(T - E), down = Math.abs(E - S);
    const lot = s.lotSize > 0 ? s.lotSize : 1, acct = Math.max(0, s.accountSize);
    const risk = Math.max(0, s.riskMode === 'money' ? s.risk : (s.risk / 100) * acct);
    const qtyRisk = down > 0 ? risk / down / lot : Infinity, qtyLvg = E > 0 ? (acct * Math.max(0, s.leverage)) / E / lot : Infinity;
    const q = Math.min(qtyRisk, qtyLvg), qty = Number.isFinite(q) ? q : 0;
    const out = { risk, qty, rr: down > 0 ? up / down : 0, up, down, upPct: E ? (up / Math.abs(E)) * 100 : 0, downPct: E ? (down / Math.abs(E)) * 100 : 0,
      upTicks: Math.round(up / c.tick), downTicks: Math.round(down / c.tick), targetAmount: acct + up * qty * lot, stopAmount: acct - down * qty * lot,
      pnl: 0, closed: null, entry: null, exit: null, exitPrice: E };
    if (L < 0) return out;
    let i0, end;
    if (fine) { i0 = bars.findIndex((b) => b.time >= d.pts[0].t); if (i0 < 0) i0 = bars.length; end = L; while (end >= 0 && bars[end].time > d.pts[3].t) end--; }
    else { i0 = Math.max(0, Math.ceil(c.idx(d.pts[0].t) - 1e-6)); end = Math.min(L, Math.floor(c.idx(d.pts[3].t) + 1e-6)); }
    /* The trade opens on the first bar in the box that trades at the entry; then the stop or the target closes it. A bar that
       reaches both counts as the stop: bars do not say which came first. */
    for (let i = i0; i <= end; i++) {
      const b = bars[i];
      if (out.entry == null) { if (b.low > E || b.high < E) continue; out.entry = i; out.entryT = b.time; }
      const hitS = dir > 0 ? b.low <= S : b.high >= S, hitT = dir > 0 ? b.high >= T : b.low <= T;
      if (hitS || hitT) { out.closed = hitS ? 'stop' : 'target'; out.exit = i; out.exitT = b.time; out.exitPrice = hitS ? S : T; out.pnl = hitS ? -down : up; return out; }
    }
    /* still open: the right edge's close, or the last price while the edge is in the future */
    const at = Math.max(0, end);
    out.pnl = (bars[at].close - E) * dir; out.exitPrice = bars[at].close;
    if (out.entry != null) { out.exit = at; out.exitT = bars[at].time; }
    return out;
  }
  const grouped = (v, dp) => { // separators in the whole part only
    const [int, frac] = Math.abs(v).toFixed(dp).split('.');
    return `${v < 0 ? '\u2212' : ''}${int.replace(/\B(?=(\d{3})+$)/g, ',')}${frac ? `.${frac}` : ''}`;
  };
  const trimmed = (v, dp) => String(+v.toFixed(dp)).replace('-', '\u2212');
  /* Simple mode's labels, in money. `contract` is { status: 'loading' | 'ok' | 'error', size, min, max, missing }. Risk, target and P&L are
     what the shown (cut) lot really loses or makes, so the risk can be a little under the budget typed in. */
  const cash = (v, sign) => { const x = Math.round(v * 100) / 100; return `${sign && x > 0 ? '+' : ''}${grouped(x, 2)}`; };
  function simpleText(d, r, c) {
    const s = d.s, k = c.contract?.() || { status: 'loading' };
    const ok = k.status === 'ok', lots = ok ? lotsFor(r.risk, r.down, k.size) : null, units = lots > 0 ? lots * k.size : 0;
    let lot = '\u2014';
    if (k.status === 'loading') lot = '\u2026';
    else if (!ok) lot = `\u2014 (${k.missing ? 'not on Exness' : 'no contract size'})`;
    else if (lots === 0) lot = 'below 0.01';
    else if (lots != null) lot = `${lots.toFixed(2)}${lots < k.min ? ` (below min ${k.min})` : lots > k.max ? ` (above max ${k.max})` : ''}`;
    const target = units ? cash(r.up * units) : '\u2014', risk = units ? cash(r.down * units) : '\u2014', rr = trimmed(r.rr, 2);
    const filled = r.entry != null, pnl = filled && units ? cash(r.pnl * units, true) : '\u2014';
    const state = `${r.closed ? 'Closed' : 'Open'} P&L: ${filled ? pnl : 'not filled'}`;
    return {
      lots, filled,
      target: s.compact ? target : `Target: ${target}`,
      stop: s.compact ? risk : `Risk: ${risk}`,
      middle: s.compact ? [`Lot: ${lot}`, `${pnl}, ${rr}`] : [`Lot: ${lot}`, `${state}, RR: ${rr}`],
    };
  }
  function positionText(d, r, c) {
    if (d.s.simple) return simpleText(d, r, c);
    const s = d.s, qty = trimmed(Math.floor(r.qty * 10 ** (s.qtyPrec < 0 ? 3 : s.qtyPrec) + 1e-7) / 10 ** (s.qtyPrec < 0 ? 3 : s.qtyPrec), 8);
    const side = (name, off, pct, ticks, amount) => `${s.compact ? '' : `${name}: `}${grouped(off, c.prec)} (${pct.toFixed(2)}%) ${grouped(ticks, 0)}, ${s.compact ? '' : 'Amount: '}${trimmed(amount, 2)}`;
    const pnl = grouped(r.pnl, c.prec);
    return {
      target: side('Target', r.up, r.upPct, r.upTicks, r.targetAmount),
      stop: side('Stop', r.down, r.downPct, r.downTicks, r.stopAmount),
      middle: s.compact ? [`${pnl}, ${qty}`, trimmed(r.rr, 2)] : [`${r.closed ? 'Closed' : 'Open'} P&L: ${pnl}, Qty: ${qty}`, `Risk/Reward Ratio: ${trimmed(r.rr, 2)}`],
    };
  }
  /* A label on a filled plate, centred on x; `y` is its top edge. */
  function plate(o, c, s, lines, x, y, bg, border) {
    if (c.tw) { // a box near either side of the pane (a phone's usual case) keeps its words on screen
      const half = Math.max(...lines.map((t) => c.tw(t, s.ts))) / 2 + 9;
      x = half * 2 > c.W ? c.W / 2 : clamp(x, half, c.W - half);
    }
    o.texts.push({ x, y: y + 5, text: lines, color: s.tc, size: s.ts, bold: false, italic: false, align: 'center', base: 'top', bg, pad: 6, border });
  }
  const position = (id, name, dir) => reg({
    id, name, cat: 3, n: 4, move: 'xy', hover: true, stats: true, inputs: true, priceTags: true,
    autoLock: false, // adjusted again and again while planning a trade: Auto-lock leaves it open (Lock still works)
    def: () => ({ color: '#808080', width: 1, stop: '#F23645', stopOp: 0.2, target: '#089981', targetOp: 0.2, tc: '#FFFFFF', ts: 12, showPrice: true, compact: false, simple: false, always: false,
      accountSize: 1000, lotSize: 1, risk: 25, riskMode: 'percents', leverage: 10000, qtyPrec: -1 }),
    ui: [{ t: 'line', l: 'Lines', c: 'color', w: 'width' }, { t: 'area', l: 'Stop color', c: 'stop', o: 'stopOp' }, { t: 'area', l: 'Target color', c: 'target', o: 'targetOp' },
      { t: 'textsize', l: 'Text', c: 'tc', s: 'ts' }, { t: 'bool', k: 'showPrice', l: 'Price labels' }, { t: 'bool', k: 'compact', l: 'Compact stats mode' }, { t: 'bool', k: 'simple', l: 'Simple mode' }, { t: 'bool', k: 'always', l: 'Always show stats' }],
    /* One click places it: equal reward and risk, sized from what is on screen. */
    born(pt, c) {
      const y = c.Y(pt.p), x = c.X(pt.t), i = c.idx(pt.t);
      const away = y == null ? 0 : Math.abs(c.price(y + c.H * 0.12) - pt.p);
      const h = Math.max(c.tick, Math.round((away || pt.p * 0.005) / c.tick) * c.tick);
      const spacing = x == null ? 0 : Math.abs(c.X(c.at(i + 1)) - x);
      const t1 = c.at(i + Math.max(3, Math.round((c.W * (c.W < 600 ? 0.4 : 0.22)) / (spacing || 8))));
      return [pt, { t: pt.t, p: pt.p + dir * h }, { t: pt.t, p: pt.p - dir * h }, { t: t1, p: pt.p }];
    },
    fix(d) { // the levels stay on their own side of the entry, the anchors share its time and price
      const [e, t, s, r] = d.pts;
      t.t = s.t = e.t; r.p = e.p;
      if ((t.p - e.p) * dir < 0) t.p = e.p;
      if ((e.p - s.p) * dir < 0) s.p = e.p;
      if (r.t <= e.t) r.t = e.t + 1;
    },
    drag(d, k, pt, c) {
      const [e, t, s, r] = d.pts, tick = c.tick, snapped = Math.round(pt.p / tick) * tick;
      if (k === 0) { // the entry moves between the two levels, and takes the left edge with it
        const lo = Math.min(t.p, s.p) + tick, hi = Math.max(t.p, s.p) - tick;
        if (hi >= lo) e.p = clamp(snapped, lo, hi);
        e.t = Math.min(pt.t, c.at(c.idx(r.t) - 1));
      } else if (k === 1) t.p = dir > 0 ? Math.max(snapped, e.p + tick) : Math.min(snapped, e.p - tick);
      else if (k === 2) s.p = dir > 0 ? Math.min(snapped, e.p - tick) : Math.max(snapped, e.p + tick);
      else r.t = Math.max(pt.t, c.at(c.idx(e.t) + 1));
    },
    shape(d, c) {
      const s = d.s, x0 = c.X(d.pts[0].t), x1 = c.X(d.pts[3].t), yE = c.Y(d.pts[0].p), yT = c.Y(d.pts[1].p), yS = c.Y(d.pts[2].p);
      if ([x0, x1, yE, yT, yS].some((v) => v == null)) return null;
      const o = O(), r = positionStats(d, c), box = (xa, xb, ya, yb) => [[xa, ya], [xb, ya], [xb, yb], [xa, yb]];
      o.polys.push({ pts: box(x0, x1, yT, yE), fill: rgba(s.target, s.targetOp), stroke: null, area: true },
        { pts: box(x0, x1, yE, yS), fill: rgba(s.stop, s.stopOp), stroke: null, area: true });
      if (r.entry != null) { // how far the trade went: a second layer of colour and a dashed path from entry to exit
        const xa = c.X(r.entryT ?? c.at(r.entry)), xb = c.X(r.exitT ?? c.at(r.exit)), y = c.Y(r.exitPrice), win = r.pnl >= 0;
        if (xa != null && xb != null && y != null && xb > xa) {
          o.polys.push({ pts: box(xa, xb, yE, y), fill: rgba(win ? s.target : s.stop, win ? s.targetOp : s.stopOp), stroke: null, nohit: true });
          o.lines.push({ x1: xa, y1: yE, x2: xb, y2: y, color: '#9598a1', width: 1, dash: 2 });
        }
      }
      o.lines.push({ x1: x0, y1: yE, x2: x1, y2: yE, color: s.color, width: s.width, dash: 0 });
      o.handles.push({ k: 0, x: x0, y: yE }, { k: 1, x: x0, y: yT, sq: true }, { k: 2, x: x0, y: yS, sq: true }, { k: 3, x: x1, y: yE, sq: true });
      if ((s.always || d.hot) && x1 > 0 && x0 < c.W) {
        const text = positionText(d, r, c), mid = (x0 + x1) / 2, h = (n) => n * s.ts * 1.3 + 10;
        const gap = c.hr ? c.hr + 7 : 3, outside = (y, above) => (above ? y - h(1) - gap : y + gap); // on touch, clear of the handles
        plate(o, c, s, [text.target], mid, outside(yT, dir > 0), s.target);
        plate(o, c, s, [text.stop], mid, outside(yS, dir < 0), s.stop);
        if (d.moving) return o; // the middle stats step aside while the tool is dragged, so the candles under them show
        /* it sits on the entry line, unless touch handles would cover its words: then just above the line, as on TradingView */
        const wide = c.tw ? Math.max(...text.middle.map((t) => c.tw(t, s.ts))) + 12 : 0, lifted = c.hr && d.hot && x1 - x0 < wide + c.hr * 2;
        plate(o, c, s, text.middle, mid, lifted ? yE - c.hr - 4 - h(2) : yE - h(2) / 2, s.simple && !text.filled ? s.color : r.pnl >= 0 ? s.target : s.stop, '#FFFFFF');
      }
      return o;
    },
  });
  position('long', 'Long position', 1);
  position('short', 'Short position', -1);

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
      else if (typeof dv === 'number') out[k] = typeof rv === 'number' && Number.isFinite(rv) ? (k === 'width' || k === 'lw' || k === 'mw' || k === 'bw' ? clamp(Math.round(rv), 1, 8) : k === 'op' ? clamp(rv, 0, 1) : k === 'ts' || k === 'ps' ? clamp(Math.round(rv), 8, 80) : k === 'ww' ? clamp(Math.round(rv), 40, 1000) : rv) : dv;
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
    pts.forEach((q, i) => { const f = r.pts[i].f; if (Array.isArray(f) && f.length === 4 && f.every(Number.isFinite) && f[2] > 0) q.f = [...f]; });
    const vis = Array.isArray(r.vis) ? migrateVis(r.vis, spans || {}) : cleanVis(r.vis);
    const d = { id: typeof r.id === 'string' && r.id ? r.id.slice(0, 12) : uid(), type: r.type, pts, s: mergeStyle(tl.def(), r.s), vis, lock: r.lock === true, name: typeof r.name === 'string' ? r.name.slice(0, 60) : '' };
    if (tl.screen) for (const p of d.pts) { p.t = clamp(p.t, 0, 1); p.p = clamp(p.p, 0, 1); }
    /* the object tree's fields (objtree.js): hidden, the source it sits beneath, its groups */
    if (r.hide === true) d.hide = true;
    if (typeof r.below === 'string' && r.below) d.below = r.below.slice(0, 12);
    const grp = globalThis.ObjTree?.cleanPath(r.grp);
    if (grp) d.grp = grp;
    settle(d);
    return d;
  }
  /* The points after moving the whole drawing by `di` bars and `dp` in price (only along the axes the tool moves on). */
  function moved(d, base, di, dp, c) {
    const tl = TOOLS[d.type], ax = tl.move || 'xy';
    if (tl.screen) return base.map((p) => ({ t: clamp(p.t + (di * 12) / (c.W || 1), 0, 1), p: p.p })); // an anchored tool sits in the window: a bar is 12 px here
    const out = base.map((p) => ({ t: ax.includes('x') ? c.at(c.idx(p.t) + di) : p.t, p: ax.includes('y') ? p.p + dp : p.p }));
    return out;
  }
  /* A tool's own rule after any point changed (the signpost keeps its second point on the first one's time). */
  function settle(d) { const tl = TOOLS[d.type]; if (tl && tl.fix) tl.fix(d); }
  function drag(d, k, pt, c) {
    const tl = TOOLS[d.type];
    if (tl.drag) tl.drag(d, k, pt, c); else d.pts[k] = { t: pt.t, p: pt.p };
    settle(d);
  }
  /* What is under (x, y): a handle (when the drawing is selected) or its body (lines, fills, outlines). */
  function hit(o, x, y, tol, handleR, withHandles) {
    if (!o) return null;
    if (withHandles) for (const h of o.handles) if (Math.hypot(h.x - x, h.y - y) <= handleR) return { handle: true, k: h.k };
    for (const l of o.lines) if (distSeg(x, y, l.x1, l.y1, l.x2, l.y2) <= Math.max(tol, l.width / 2 + 2)) return { body: true };
    for (const p of o.polys) {
      if ((p.fill || p.area) && !p.nohit && inPoly(x, y, p.pts)) return { body: true }; // `area`: a target even with nothing painted (text with no background)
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
     drawings across is the Import dialog's job (mergeImport). */
  const boardId = (src, sym) => {
    const a = String(src || '').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 30), b = String(sym || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
    return a && b ? `${a}.${b}` : '';
  };
  const parseBoard = (id) => { const m = /^([A-Z0-9_]{1,30})\.([A-Z0-9]{1,40})$/.exec(id || ''); return m ? { src: m[1], sym: m[2] } : null; };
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
      delete d.below; // the other chart's indicators mean nothing here
      have.add(sig(d)); added.push(d);
    }
    globalThis.ObjTree?.remap(added);
    return { added, skipped, dropped };
  }

  return { nyTime, resolve, anchor, positionStats, positionText, lotsFor, boardId, parseBoard, sameInstrument, mergeImport, angleSnap, squareSnap, visibleOn, cleanVis, visFull, VIS_UNITS, styleDelta, moveItem, TOOLS, CATS, NAMES, make, sanitize, mergeStyle, defaults, moved, drag, settle, wrapText, textBlock, bubble, toEdge, arrowPoly, hit, idxOf, barAt, timeAt, measureStats, fibPrice, FIB_LEVELS, fmtDur, dashArr, rgba, distSeg, inPoly, stretch, HEX };
})();
