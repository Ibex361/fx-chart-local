/* Alerts on drawings: what a drawing is worth, as a price, at each bar. Pure: no DOM, no network, no clock. The page loads it
   as a plain script (globalThis.AlertDraw); the server (alerts-tech.js) and the tests import it.

   A drawing alert is an ordinary condition whose operand is { k: 'draw', id, part, tool, label }: the drawing's id and which of
   its lines to read, never its points. The points are read from the saved drawing each time, so moving the drawing moves the
   alert (TradingView: alerts on Fibonacci and position drawings follow the tool). See alerts-tech.js for the restart rule.

   The chart draws a line straight between two points in BAR-INDEX space (x is the bar number, not the time), so a line that
   crosses a weekend is not straight in time. The same index space is used here, on the bars of the alert's own interval:
   index(t) is where the chart would put time t. Inside the loaded bars that is exact; before them it continues at the loaded
   bars' average spacing, after them at the timeframe step, as the chart does for a drawing in the future.

   value(d, part, bars, span) returns { at(i), lo, hi } for a part, or null: at(i) is the price at bar index i (NaN where the
   drawing is not there), lo..hi the indexes where it exists (a segment, or a ray). Parts per tool:
     trend, ray, extended  line      hline, hray  line      vline  none
     channel               a (first line), b (second line), mid
     rect                  top, bottom, mid
     fib                   one per level shown: the level's coefficient as text ("0.618") */
(() => {
  'use strict';
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);
  const EPS = 1e-9;

  const TOOLS = { trend: 'Trend line', ray: 'Ray', extended: 'Extended line', hline: 'Horizontal line', hray: 'Horizontal ray', channel: 'Parallel channel', rect: 'Rectangle', fib: 'Fib retracement' };
  const supports = (d) => !!d && typeof d === 'object' && Object.hasOwn(TOOLS, d.type) && Array.isArray(d.pts) && d.pts.every((p) => p && fin(p.t) && fin(p.p));
  const nameOf = (d) => (d.name && String(d.name).trim()) || TOOLS[d.type] || d.type;

  /* where time t is, as a (fractional) bar index of `bars` */
  function indexOf(bars, t, span) {
    const L = bars.length - 1;
    if (L < 0) return 0;
    if (t >= bars[L].time) return L + (t - bars[L].time) / span;
    if (t <= bars[0].time) {
      const avg = L > 0 ? (bars[L].time - bars[0].time) / L : span;
      return (t - bars[0].time) / avg;
    }
    let lo = 0, hi = L;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bars[m].time <= t) lo = m; else hi = m; }
    return lo + (t - bars[lo].time) / (bars[hi].time - bars[lo].time);
  }

  /* The lines a drawing offers: [{ k, label }]. Fib levels carry their coefficient ("0.618"), in ascending order. */
  function parts(d) {
    if (!supports(d)) return [];
    switch (d.type) {
      case 'channel': return [{ k: 'a', label: 'First line' }, { k: 'b', label: 'Second line' }, { k: 'mid', label: 'Middle line' }];
      case 'rect': return [{ k: 'top', label: 'Top' }, { k: 'bottom', label: 'Bottom' }, { k: 'mid', label: 'Middle' }];
      case 'fib': {
        const lv = (d.s && Array.isArray(d.s.lv) ? d.s.lv : []).filter((l) => l && l.on && fin(l.c)).map((l) => l.c).sort((a, b) => a - b);
        return [...new Set(lv)].map((c) => ({ k: String(+c.toFixed(4)), label: String(+c.toFixed(3)) }));
      }
      default: return [{ k: 'line', label: 'Line' }];
    }
  }
  /* The same, with the drawing's prices (what the person sees beside a Fib level) */
  const priceOf = (d, part) => {
    const v = value(d, part, [{ time: 0 }, { time: 1 }], 1);
    return v ? v.at(Number.isFinite(v.lo) ? v.lo : Number.isFinite(v.hi) ? v.hi : 0) : NaN; // a level is flat: any index inside it will do
  };

  /* A line through points a and b (in index space) with its extension flags, as the chart's stretch() draws it: the part of the
     line from parameter 0 (point a) to 1 (point b), plus past a when extL and past b when extR. */
  function through(a, b, extL, extR) {
    const di = b.i - a.i;
    if (!(Math.abs(di) > EPS)) return null; // a vertical line is never crossed by a price
    const slope = (b.p - a.p) / di;
    let lo = Math.min(a.i, b.i), hi = Math.max(a.i, b.i);
    const fwd = di > 0; // b is to the right of a
    if (extL) { if (fwd) lo = -Infinity; else hi = Infinity; }
    if (extR) { if (fwd) hi = Infinity; else lo = -Infinity; }
    return { slope, lo, hi, at: (i) => a.p + slope * (i - a.i) };
  }
  const flat = (p, lo, hi) => ({ lo, hi, at: (i) => (i >= lo - EPS && i <= hi + EPS ? p : NaN) });
  const clip = (f, lo, hi) => ({ lo, hi, at: (i) => (i >= lo - EPS && i <= hi + EPS ? f(i) : NaN) });

  /* null when the drawing (or that part of it) cannot be read as a price */
  function value(d, part, bars, span) {
    if (!supports(d) || !bars || !bars.length) return null;
    const s = d.s || {}, now = d.pts.map((p) => ({ ...p, f: p.f && [...p.f] })); // a copy: reading an alert never edits the drawing
    globalThis.Drawings?.resolve(now, bars, span);
    const pts = now.map((p) => ({ i: indexOf(bars, p.t, span), p: p.p }));
    switch (d.type) {
      case 'trend': case 'ray': case 'extended': {
        if (part !== 'line' || pts.length < 2) return null;
        const l = through(pts[0], pts[1], !!s.extL, !!s.extR);
        return l && clip(l.at, l.lo, l.hi);
      }
      case 'hline': return part === 'line' && pts.length ? flat(pts[0].p, -Infinity, Infinity) : null;
      case 'hray': return part === 'line' && pts.length ? flat(pts[0].p, pts[0].i, Infinity) : null;
      case 'channel': {
        if (pts.length < 3) return null;
        const l = through(pts[0], pts[1], !!s.extL, !!s.extR);
        if (!l) return null;
        const off = pts[2].p - l.at(pts[2].i);
        const f = part === 'a' ? l.at : part === 'b' ? (i) => l.at(i) + off : part === 'mid' ? (i) => l.at(i) + off / 2 : null;
        return f && clip(f, l.lo, l.hi);
      }
      case 'rect': {
        if (pts.length < 2) return null;
        const hi = Math.max(pts[0].p, pts[1].p), lo = Math.min(pts[0].p, pts[1].p);
        const p = part === 'top' ? hi : part === 'bottom' ? lo : part === 'mid' ? (hi + lo) / 2 : NaN;
        if (!fin(p)) return null;
        return flat(p, s.extL ? -Infinity : Math.min(pts[0].i, pts[1].i), s.extR ? Infinity : Math.max(pts[0].i, pts[1].i));
      }
      case 'fib': {
        if (pts.length < 2) return null;
        const c = +part;
        if (!fin(c) || !parts(d).some((x) => +x.k === c)) return null;
        const [A, B] = pts, p = s.rev ? A.p + (B.p - A.p) * c : B.p + (A.p - B.p) * c; // level 0 on the second point, as the chart draws it
        return flat(p, s.extL ? -Infinity : Math.min(A.i, B.i), s.ext ? Infinity : Math.max(A.i, B.i));
      }
    }
    return null;
  }

  /* The earliest time (s) a drawing needs bars from: its first point */
  const startOf = (d) => (supports(d) ? Math.min(...d.pts.map((p) => p.t)) : Infinity);

  /* Changes when what an alert reads from the drawing changes: its points, and the style that moves a line (extensions, Fib levels).
     Colour, width and text are not part of it, so restyling a drawing never restarts its alerts. */
  function signature(d) {
    if (!supports(d)) return '';
    const s = d.s || {};
    return JSON.stringify([d.type, d.pts.map((p) => (p.f && p.f[3] === p.t ? [p.f[0], p.f[1], p.p] : [p.t, p.p])) /* an anchored point's t follows the bars: not a move */, s.extL === true, s.extR === true, s.ext === true, s.rev === true,
      d.type === 'fib' && Array.isArray(s.lv) ? s.lv.filter((l) => l && l.on).map((l) => l.c).sort((a, b) => a - b) : null]);
  }

  /* What to compare with for a new alert on a drawing: { op, right, right2? } as a condition (the page adds tf and left).
     A rectangle and a channel are zones (entering them is the alert), a Fib level is a line to cross; `price` picks the level. */
  function suggest(d, price) {
    const mk = (part) => ({ k: 'draw', id: d.id, part, tool: d.type, label: `${nameOf(d)}${parts(d).length > 1 ? `: ${(parts(d).find((x) => x.k === part) || {}).label}` : ''}` });
    if (d.type === 'rect') return { op: 'enter', right: mk('top'), right2: mk('bottom') };
    if (d.type === 'channel') return { op: 'enter', right: mk('a'), right2: mk('b') };
    if (d.type === 'fib') {
      const ps = parts(d);
      let best = ps[0];
      if (fin(price)) for (const x of ps) if (Math.abs(priceOf(d, x.k) - price) < Math.abs(priceOf(d, best.k) - price)) best = x;
      return best ? { op: 'cross', right: mk(best.k) } : null;
    }
    return { op: 'cross', right: mk('line') };
  }

  globalThis.AlertDraw = { TOOLS, supports, nameOf, indexOf, parts, priceOf, value, startOf, signature, suggest };
})();
