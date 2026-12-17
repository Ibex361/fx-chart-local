/* Multi-chart engine: pure functions, no DOM and no page globals (globalThis.Multi), tested in Node by
   test/multichart.test.mjs. The page part comes later; research and sources: docs/MULTICHART-RESEARCH.md.

   Layouts. Ids are TradingView's own (Trading Platform docs, "Multiple-chart layout"): s, <n>h, <n>v, <a>-<b>, <n>,
   <n>c, <n>s, <n>s-l, 3r, <a>-<b>-l, <a>-<b>-r. A layout is a tree of splits: {x: [...]} puts children side by side,
   {y: [...]} stacks them, a number is a chart index. Sizes are fractions per split, saved as { path: [fractions] };
   a missing path means equal shares. Every position is a share of the whole chart area (0..1), so the page only
   multiplies by pixels. */
(() => {
  'use strict';

  const MAX = 8; // the Trading Platform / Advanced Charts layout limit (Supercharts goes to 16 on top plans)

  /* ---------- layout catalog ---------- */
  const range = (a, n) => Array.from({ length: n }, (_, i) => a + i);
  const X = (...k) => ({ x: k });
  const Y = (...k) => ({ y: k });
  const IDS = [
    's',
    '2h', '2v',
    '3h', '3s', '3r', '2-1', '1-2', '3v',
    '4', '4h', '1-3', '3-1', '4s', '4s-l', '2-2-l', '2-2-r', '2-2', '4v',
    '1-4', '5h', '4-1', '2-3', '3-2', '5s', '5s-l', '2-3-l', '2-3-r', '5v',
    '6', '6h', '6c', '2-4', '4-2', '6v',
    '4-3', '7h', '7s',
    '8', '8c', '8h', '8v',
  ];

  function tree(id) {
    let m;
    if (id === 's') return 0;
    if ((m = /^(\d)h$/.exec(id))) return X(...range(0, +m[1]));
    if ((m = /^(\d)v$/.exec(id))) return Y(...range(0, +m[1]));
    if ((m = /^(\d)s(-l)?$/.exec(id))) { const n = +m[1], col = Y(...range(1, n - 1)); return m[2] ? X(col, 0) : X(0, col); }
    if (id === '3r') return X(Y(0, 1), 2);
    if ((m = /^(\d)-(\d)-([lr])$/.exec(id))) { // a full-height charts and one column of b
      const a = +m[1], b = +m[2];
      return m[3] === 'l' ? X(...range(0, a), Y(...range(a, b))) : X(Y(...range(0, b)), ...range(b, a));
    }
    if ((m = /^(\d)-(\d)$/.exec(id))) { const a = +m[1], b = +m[2]; return Y(X(...range(0, a)), X(...range(a, b))); } // a on top, b below
    if ((m = /^(\d)c$/.exec(id))) { // two columns, filled row by row
      const n = +m[1], l = [], r = [];
      for (let i = 0; i < n; i++) (i % 2 ? r : l).push(i);
      return X(Y(...l), Y(...r));
    }
    if ((m = /^(\d)$/.exec(id))) { // two rows, filled column by column
      const n = +m[1], t = [], b = [];
      for (let i = 0; i < n; i++) (i % 2 ? b : t).push(i);
      return Y(X(...t), X(...b));
    }
    return null;
  }

  const valid = (id) => IDS.includes(id);
  const treeOf = (id) => (valid(id) ? tree(id) : tree('s'));
  const leaves = (t) => (typeof t === 'number' ? [t] : (t.x || t.y).flatMap(leaves));
  const count = (id) => leaves(treeOf(id)).length;
  const ids = () => IDS.slice();
  const byCount = (n) => IDS.filter((id) => count(id) === n);

  /* ---------- geometry ---------- */
  const share = (kids, sizes, path) => {
    const s = sizes && sizes[path];
    return Array.isArray(s) && s.length === kids.length ? s : kids.map(() => 1 / kids.length);
  };

  /* Rectangle of every chart: out[index] = {x, y, w, h}. */
  function rects(id, sizes) {
    const out = [];
    (function walk(t, r, path) {
      if (typeof t === 'number') { out[t] = r; return; }
      const dir = t.x ? 'x' : 'y', kids = t[dir], s = share(kids, sizes, path);
      let at = dir === 'x' ? r.x : r.y;
      kids.forEach((k, i) => {
        const len = s[i] * (dir === 'x' ? r.w : r.h);
        walk(k, dir === 'x' ? { x: at, y: r.y, w: len, h: r.h } : { x: r.x, y: at, w: r.w, h: len }, `${path}${dir}${i}.`);
        at += len;
      });
    })(treeOf(id), { x: 0, y: 0, w: 1, h: 1 }, '');
    return out;
  }

  /* The borders between charts. A splitter id is "<path of its split>|<k>": the border after child k of that split.
     dir 'x' is a vertical line (it moves along x); pos is its place along that axis, from/to its extent on the other. */
  function splitters(id, sizes) {
    const out = [];
    (function walk(t, r, path) {
      if (typeof t === 'number') return;
      const dir = t.x ? 'x' : 'y', kids = t[dir], s = share(kids, sizes, path), horiz = dir === 'x';
      let at = horiz ? r.x : r.y;
      kids.forEach((k, i) => {
        const len = s[i] * (horiz ? r.w : r.h), kr = horiz ? { x: at, y: r.y, w: len, h: r.h } : { x: r.x, y: at, w: r.w, h: len };
        walk(k, kr, `${path}${dir}${i}.`);
        at += len;
        if (i < kids.length - 1) out.push({ id: `${path}|${i}`, path, k: i, dir, pos: at, from: horiz ? r.y : r.x, to: horiz ? r.y + r.h : r.x + r.w, lo: horiz ? r.x : r.y, hi: horiz ? r.x + r.w : r.y + r.h });
      });
    })(treeOf(id), { x: 0, y: 0, w: 1, h: 1 }, '');
    return out;
  }

  /* Drag a border to `pos` (a share of the whole area). Neighbours keep at least `min` of the area's width or height.
     With shift, every other border on the same line moves with it (TradingView: hold Shift to move several borders;
     which ones it takes is not documented, collinear ones are our reading). Returns new sizes; the input is untouched. */
  function drag(id, sizes, splitId, pos, opts = {}) {
    const min = opts.min ?? 0.08, all = splitters(id, sizes), me = all.find((s) => s.id === splitId);
    if (!me) return sizes || {};
    const group = opts.shift ? all.filter((s) => s.dir === me.dir && Math.abs(s.pos - me.pos) < 1e-9) : [me];
    let lo = -Infinity, hi = Infinity;
    for (const g of group) {
      const s = share(kids(id, g.path), sizes, g.path), len = g.hi - g.lo;
      let left = g.lo;
      for (let i = 0; i < g.k; i++) left += s[i] * len;
      lo = Math.max(lo, left + min); hi = Math.min(hi, left + (s[g.k] + s[g.k + 1]) * len - min);
    }
    if (lo > hi) return sizes || {};
    const p = Math.min(hi, Math.max(lo, pos)), next = { ...(sizes || {}) };
    for (const g of group) {
      const s = share(kids(id, g.path), sizes, g.path).slice(), len = g.hi - g.lo, both = s[g.k] + s[g.k + 1];
      let left = g.lo;
      for (let i = 0; i < g.k; i++) left += s[i] * len;
      s[g.k] = (p - left) / len; s[g.k + 1] = both - s[g.k];
      next[g.path] = s;
    }
    return next;
  }
  function kids(id, path) { // the children of the split at `path`
    let t = treeOf(id);
    for (const m of path.matchAll(/([xy])(\d+)\./g)) t = t[m[1]][+m[2]];
    return t.x || t.y;
  }

  /* A double click or tap on any border brings every chart back to its default place. */
  const reset = () => ({});

  /* Saved sizes are checked on load: only splits that exist, right count, finite and positive, then made to sum to 1. */
  function sanitizeSizes(id, raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    (function walk(t, path) {
      if (typeof t === 'number') return;
      const k = t.x || t.y, dir = t.x ? 'x' : 'y', s = raw[path];
      if (Array.isArray(s) && s.length === k.length && s.every((v) => Number.isFinite(v) && v > 0)) {
        const sum = s.reduce((a, b) => a + b, 0);
        out[path] = s.map((v) => v / sum);
      }
      k.forEach((c, i) => walk(c, `${path}${dir}${i}.`));
    })(treeOf(id), '');
    return out;
  }

  /* ---------- maximise and active chart ---------- */
  /* Alt+Enter, Alt+click or the Maximize button: one chart fills the area, the others are hidden (null). */
  function view(id, sizes, maxIdx) {
    const r = rects(id, sizes);
    if (!Number.isInteger(maxIdx) || !r[maxIdx]) return r;
    return r.map((_, i) => (i === maxIdx ? { x: 0, y: 0, w: 1, h: 1 } : null));
  }
  /* Tab moves the active chart on, Shift+Tab back; it wraps. */
  const cycle = (n, active, back) => (n <= 1 ? 0 : (active + (back ? n - 1 : 1)) % n);
  /* A layout with fewer charts keeps the active one in range. */
  const clampActive = (n, active) => (Number.isInteger(active) && active >= 0 && active < n ? active : 0);

  /* ---------- what is synced ---------- */
  /* Sync in layout: Symbol, Interval, Crosshair, Time, Date range. On a fresh layout only Crosshair is on
     (observed on TradingView by a third party; not in its docs). */
  const SYNC_KEYS = ['symbol', 'interval', 'crosshair', 'time', 'range'];
  const SYNC_DEFAULT = { symbol: false, interval: false, crosshair: true, time: false, range: false };
  function sanitizeSync(raw) {
    const out = { ...SYNC_DEFAULT };
    if (raw && typeof raw === 'object') for (const k of SYNC_KEYS) if (typeof raw[k] === 'boolean') out[k] = raw[k];
    return out;
  }
  const groupOf = (g) => (typeof g === 'string' && g.length > 0 && g.length <= 8 ? g : '');

  /* Which other charts follow chart `from` when `kind` changes. Symbol and interval follow the chart's group (the
     emoji in the status line; no emoji is its own shared group); the other three go to every chart. */
  function targets(sync, groups, from, kind, n) {
    if (!sync || !sync[kind]) return [];
    const out = [];
    for (let i = 0; i < n; i++) {
      if (i === from) continue;
      if ((kind === 'symbol' || kind === 'interval') && groupOf(groups && groups[i]) !== groupOf(groups && groups[from])) continue;
      out.push(i);
    }
    return out;
  }

  /* ---------- time across timeframes ---------- */
  /* Index of the bar that holds time t: the last bar starting at or before t; -1 before the first bar. */
  function barAt(times, t) {
    let lo = 0, hi = times.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (times[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
  /* The crosshair of another chart goes to the bar that holds t, or nowhere (null) when t is outside its data. */
  function crosshairBar(times, span, t) {
    const i = barAt(times, t);
    return i < 0 || t >= times[times.length - 1] + span ? null : i;
  }
  /* Time <-> logical position (a fractional bar index, as the chart's time scale uses), for Date range and Time sync
     between charts of different timeframes. Past either end the position continues at one bar per `span`. */
  function toLogical(times, span, t) {
    const n = times.length;
    if (!n) return null;
    const i = barAt(times, t);
    if (i < 0) return (t - times[0]) / span;
    if (i >= n - 1) return n - 1 + (t - times[n - 1]) / span;
    return i + Math.min((t - times[i]) / span, 1);
  }
  function toTime(times, span, x) {
    const n = times.length;
    if (!n) return null;
    if (x < 0) return times[0] + x * span;
    if (x >= n - 1) return times[n - 1] + (x - (n - 1)) * span;
    const i = Math.floor(x);
    return times[i] + (x - i) * span;
  }
  /* The visible logical range of chart A as a logical range on chart B. */
  function mapRange(fromTimes, fromSpan, toTimes, toSpan, r) {
    const a = toTime(fromTimes, fromSpan, r.from), b = toTime(fromTimes, fromSpan, r.to);
    if (a === null || b === null) return null;
    const f = toLogical(toTimes, toSpan, a), t = toLogical(toTimes, toSpan, b);
    return f === null || t === null ? null : { from: f, to: t };
  }
  /* Time sync: chart B scrolls so the clicked time sits where it sat on chart A (a share of the width, 0..1). */
  function mapTime(toTimes, toSpan, t, shareX, barsVisible) {
    const x = toLogical(toTimes, toSpan, t);
    return x === null ? null : { from: x - shareX * barsVisible, to: x + (1 - shareX) * barsVisible };
  }

  /* One handler's changes must not come back as the other's: run work through a guard and nested calls are dropped. */
  function guard() {
    let busy = false;
    return (fn) => { if (busy) return false; busy = true; try { fn(); } finally { busy = false; } return true; };
  }


  /* ---------- saved state (localStorage "ml", kept in this browser) ---------- */
  /* cells[i] is chart i's own symbol, source and timeframe; chart 0 is the page's own chart (key "fx"), so cells[0] stays null.
     Entries beyond the layout's chart count are kept, so a bigger layout later brings those charts back. */
  const word = (v, re) => (typeof v === 'string' && re.test(v) ? v : '');
  function sanitizeCell(c) {
    if (!c || typeof c !== 'object') return null;
    const src = word(c.src, /^[A-Za-z0-9_]{1,30}$/), sym = word(c.sym, /^[A-Za-z0-9._-]{1,40}$/), tf = word(c.tf, /^[A-Z0-9]{1,4}$/);
    return src && sym && tf ? { src, sym: sym.toUpperCase(), tf } : null;
  }
  function sanitizeState(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}, layout = valid(r.layout) ? r.layout : 's';
    return {
      layout,
      sizes: sanitizeSizes(layout, r.sizes),
      sync: sanitizeSync(r.sync),
      groups: Array.from({ length: MAX }, (_, i) => groupOf(Array.isArray(r.groups) ? r.groups[i] : '')),
      cells: Array.from({ length: MAX }, (_, i) => (i === 0 || !Array.isArray(r.cells) ? null : sanitizeCell(r.cells[i]))),
    };
  }

  /* ---------- pixels ---------- */
  /* A chart's box inside the area (W x H px): `gap` px between charts, none against the area's own edge. */
  function box(r, W, H, gap) {
    const e = 1e-6, g = gap / 2, l = r.x * W + (r.x > e ? g : 0), t = r.y * H + (r.y > e ? g : 0);
    const rr = (r.x + r.w) * W - (r.x + r.w < 1 - e ? g : 0), bb = (r.y + r.h) * H - (r.y + r.h < 1 - e ? g : 0);
    return { left: Math.round(l), top: Math.round(t), width: Math.max(0, Math.round(rr) - Math.round(l)), height: Math.max(0, Math.round(bb) - Math.round(t)) };
  }
  /* The same times array every time for the same bars: the crosshair asks on every pointer move. */
  const seen = new WeakMap();
  function timesOf(bars) {
    let e = seen.get(bars);
    if (!e || e.n !== bars.length || e.last !== (bars.length ? bars[bars.length - 1].time : 0)) { e = { n: bars.length, last: bars.length ? bars[bars.length - 1].time : 0, t: bars.map((b) => b.time) }; seen.set(bars, e); }
    return e.t;
  }

  /* A chart of a layout that is not the active one reads its data as background work (its periodic broker polls go out as
     pri=low): what the person is waiting on, the active chart's first paint, timeframe change and own poll, is served first. A
     single chart is never in the background. */
  const background = (multi, active) => !!multi && !active;

  globalThis.Multi = { background, MAX, ids, byCount, count, valid, tree, rects, splitters, drag, reset, sanitizeSizes, view, cycle, clampActive, SYNC_KEYS, SYNC_DEFAULT, sanitizeSync, groupOf, targets, barAt, crosshairBar, toLogical, toTime, mapRange, mapTime, guard, sanitizeCell, sanitizeState, box, timesOf };
})();
