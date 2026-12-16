/* Indicator registry and maths: pure functions, no DOM, no network. The page loads it as a plain script
   (globalThis.Indicators) and the tests import it in Node. The UI (indicators-ui.js) only reads what is described here,
   so a new indicator is one register() call: its inputs, its plots and a compute function.

   Accuracy (matches TradingView's built-ins on the same bars)
   - EMA / SMA / RMA start with the SMA of the first `length` values, so nothing is drawn before bar length-1 (an
     EMA seeded from the first close would show values that are not yet meaningful).
   - RSI is Wilder's: RMA (alpha = 1/length) of gains and losses, seeded with their SMA; RSI = 100 when there is no
     loss, 0 when there is no gain.
   - VWAP restarts every session (day / week / month); sums are kept as a running weighted mean and variance (West's
     update), so the bands (weighted standard deviation) stay exact even for large prices. A bar without volume adds nothing.

   Speed
   - compute(bars, p, st, from, ctx) fills the arrays in st from bar `from` on. A full pass is from = 0; a live tick
     is from = last index, which costs O(1) per indicator (running sums / previous values are kept in st).
   - Hidden indicators are never computed. Nothing here allocates per tick. */
(() => {
  'use strict';

  /* ---------- price sources ---------- */
  const SRC = {
    close: (b) => b.close, open: (b) => b.open, high: (b) => b.high, low: (b) => b.low,
    hl2: (b) => (b.high + b.low) / 2, hlc3: (b) => (b.high + b.low + b.close) / 3,
    ohlc4: (b) => (b.open + b.high + b.low + b.close) / 4, hlcc4: (b) => (b.high + b.low + 2 * b.close) / 4,
  };
  const SRC_OPTIONS = [['close', 'Close'], ['open', 'Open'], ['high', 'High'], ['low', 'Low'], ['hl2', '(H+L)/2'], ['hlc3', '(H+L+C)/3'], ['ohlc4', '(O+H+L+C)/4'], ['hlcc4', '(H+L+C+C)/4']];

  /* ---------- timeframes ----------
     The Calculation > Timeframe input (TradingView: indicator(timeframe, timeframe_gaps) adds "Timeframe" and "Wait for
     timeframe closes"). [key, label in the dropdown, the short form TradingView puts in the legend title: minutes, 1D, 1W]. */
  const TF = [['M1', '1 minute', '1'], ['M2', '2 minutes', '2'], ['M3', '3 minutes', '3'], ['M5', '5 minutes', '5'], ['M15', '15 minutes', '15'], ['M30', '30 minutes', '30'], ['H1', '1 hour', '60'], ['H2', '2 hours', '120'], ['H4', '4 hours', '240'], ['D1', '1 day', '1D'], ['W1', '1 week', '1W'], ['MN1', '1 month', '1M']];
  const TF_KEYS = TF.map((t) => t[0]);
  const tfTag = (p) => { const t = p.tf && TF.find((x) => x[0] === p.tf); return t ? ` · ${t[2]}` : ''; };

  /* ---------- state helpers ---------- */
  /* Resize an array to n, new slots NaN (an array that already holds valid values keeps them). */
  const fit = (o, k, n) => {
    const a = o[k] || (o[k] = []);
    if (a.length > n) a.length = n;
    while (a.length < n) a.push(NaN);
    return a;
  };
  const fresh = () => ({ n: 0, off: '', o: {}, x: {} }); // o: plotted outputs, x: working arrays

  /* ---------- moving-average kernel ----------
     kind: 'sma' | 'ema' | 'rma'. inp holds valid values from index `first` on. out[i] is NaN before first + n - 1, the
     SMA of the first n values at that index, then the recursion. sum (sma only) is the running window sum. Only
     indices >= from are written, so a live tick costs one step. */
  function run(kind, inp, out, sum, n, first, from) {
    const len = inp.length, seed = first + n - 1, a = kind === 'ema' ? 2 / (n + 1) : 1 / n;
    for (let i = from < first ? first : from; i < len; i++) {
      if (i < seed) out[i] = NaN;
      else if (i === seed) { let s = 0; for (let j = first; j <= i; j++) s += inp[j]; sum[i] = s; out[i] = s / n; }
      else if (kind === 'sma') { const s = sum[i - 1] + inp[i] - inp[i - n]; sum[i] = s; out[i] = s / n; }
      else out[i] = a * inp[i] + (1 - a) * out[i - 1];
    }
  }
  /* The source series of an indicator, kept so a live tick only writes the newest value. */
  function source(bars, st, from, key) {
    const f = SRC[key] || SRC.close, a = fit(st.x, 'src', bars.length);
    for (let i = from; i < bars.length; i++) a[i] = f(bars[i]);
    return a;
  }

  /* ---------- registry ---------- */
  const defs = new Map();
  function register(d) {
    if (!d || !d.id || typeof d.compute !== 'function') throw new Error('Bad indicator');
    d.inputs = d.inputs || []; d.plots = d.plots || []; d.fills = d.fills || []; d.pane = d.pane || 'price';
    defs.set(d.id, d);
    return d;
  }
  const get = (id) => defs.get(id);
  const list = () => [...defs.values()];

  const PALETTE = ['#2962ff', '#ff6d00', '#e91e63', '#9c27b0', '#00bcd4', '#f5a623', '#26a69a', '#8bc34a'];
  const HEX = /^#[0-9a-fA-F]{6}$/;

  /* Settings of a new instance: every input and style at its default. `n` = how many of this type already exist; a
     moving average takes the next colour of the palette so two of them never start identical. */
  function defaults(d, n = 0) {
    const p = {}, s = {};
    for (const i of d.inputs) p[i.k] = i.def;
    for (const pl of d.plots) s[pl.k] = { color: pl.color, width: pl.width || 1, dash: pl.dash || 0, on: true };
    if (d.palette && d.plots[0]) s[d.plots[0].k].color = PALETTE[n % PALETTE.length];
    for (const f of d.fills) s[f.k] = f.two ? { up: f.up, dn: f.dn, op: f.op, on: true } : { color: f.color, op: f.op, on: true };
    for (const l of d.lines || []) s[l.k] = { color: l.color, width: 1, dash: l.dash ?? 2, on: true };
    s.tag = !!d.tag; // value tag on the price axis
    return { p, s };
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  /* Whatever was saved (or typed) becomes a valid value again: numbers clamped, unknown options and colours defaulted. */
  function sanitize(d, v, n = 0) {
    v = v && typeof v === 'object' ? v : {};
    const base = defaults(d, n), p = {}, s = {}, vp = v.p && typeof v.p === 'object' ? v.p : {}, vs = v.s && typeof v.s === 'object' ? v.s : {};
    for (const i of d.inputs) {
      let x = vp[i.k];
      if (i.type === 'int' || i.type === 'float') {
        x = Number(x);
        if (!Number.isFinite(x)) x = i.def;
        x = i.type === 'int' ? Math.round(x) : x;
        p[i.k] = clamp(x, i.min ?? -Infinity, i.max ?? Infinity);
      } else if (i.type === 'tf') p[i.k] = TF_KEYS.includes(x) ? x : '';
      else if (i.type === 'select') p[i.k] = i.options.some((o) => o[0] === x) ? x : i.def;
      else p[i.k] = x === undefined ? i.def : !!x;
    }
    const col = (c, dflt) => (typeof c === 'string' && HEX.test(c) ? c : dflt);
    for (const k in base.s) {
      const b = base.s[k], x = vs[k];
      if (k === 'tag') { s.tag = x === undefined ? b : !!x; continue; }
      const o = { ...b };
      if (x && typeof x === 'object') {
        for (const f of ['color', 'up', 'dn']) if (f in b) o[f] = col(x[f], b[f]);
        if ('width' in b) o.width = clamp(Math.round(Number(x.width)) || b.width, 1, 4);
        if ('dash' in b) o.dash = [0, 1, 2].includes(x.dash) ? x.dash : b.dash;
        if ('op' in b) o.op = Number.isFinite(+x.op) ? clamp(+x.op, 0, 1) : b.op;
        if ('on' in b) o.on = x.on === undefined ? b.on : !!x.on;
      }
      s[k] = o;
    }
    return { p, s };
  }

  /* The plots / fills that exist for these inputs (a def may hide some, e.g. RSI smoothing off). */
  const plotsOf = (d, p) => d.plots.filter((x) => !x.when || x.when(p));
  const fillsOf = (d, p) => d.fills.filter((x) => !x.when || x.when(p));
  const titleOf = (d, p) => (d.title ? d.title(p) : d.short);

  /* ---------- another timeframe ----------
     With p.tf set (and not the chart's own timeframe) the indicator is computed on that timeframe's bars (ctx.mtf =
     { bars, span, ready, err, from }, from = first changed index, kept by mtf.js) and each chart bar takes a value from
     it, by TradingView's request.security rules (lookahead off):
     - A higher-timeframe bar is confirmed once it has closed. Chart bar i gets the newest bar j that closed by the close
       of chart bar i, so a value appears on the last chart bar of the period. A lower timeframe works the same way: the
       chart bar shows the last intrabar value.
     - "Wait for timeframe closes" on (timeframe_gaps): only the chart bar where a new bar confirms gets a value, the
       others are NaN (the chart joins the points). Off: the gaps are filled with the last confirmed value.
     - The newest chart bar (ctx.live) is realtime: off shows the developing value of the newest bar of that timeframe on
       every tick; on shows nothing until a bar confirms (by ctx.now).
     Computing is incremental like everything else: a live tick passes from = the last chart bar minus one (the bar before
     it may just have been confirmed) and ctx.mtf.from = the first higher-timeframe bar that changed. */
  function mapMtf(d, p, bars, st, from, ctx) {
    const m = ctx.mtf, n = bars.length, hb = m.bars, H = hb.length, cs = ctx.span, hs = m.span;
    const endC = (t) => (ctx.end ? ctx.end(t) : t + cs), endH = (t) => (m.end ? m.end(t) : t + hs); // the close of a bar: a month is not a fixed length
    const none = (why) => { for (const k of d.outs) fit(st.o, k, n).fill(NaN); st.off = why; };
    if (!m.ready || !H) return none(m.err ? 'No data for this timeframe' : 'Loading…');
    const h = (st.h = calc(d, { ...p, tf: '' }, hb, from === 0 ? null : st.h, from === 0 ? 0 : m.from, { span: hs, volume: ctx.volume }));
    if (h.off) return none(h.off);
    const mj = fit(st.x, 'mj', n), brk = d.brk ? fit(st.x, 'brk', n) : null, hbrk = d.brk ? h.x.brk : null;
    const src = d.outs.map((k) => h.o[k]), dst = d.outs.map((k) => fit(st.o, k, n)), wait = p.wait !== false, last = n - 1;
    let j = from > 0 ? mj[from - 1] : -1;
    for (let i = from; i < n; i++) {
      const live = !!ctx.live && i === last;
      let close = endC(bars[i].time);
      if (live && ctx.now < close) close = ctx.now; // the realtime bar has not closed: only what has closed by now is confirmed
      while (j + 1 < H && endH(hb[j + 1].time) <= close) j++;
      mj[i] = j;
      const fresh = j >= 0 && (i > 0 ? j !== mj[i - 1] : endH(hb[j].time) > bars[0].time), q = live && !wait ? H - 1 : j; // the first loaded bar has no bar before it: it is fresh only if a bar closed during it
      for (let o = 0; o < dst.length; o++) dst[o][i] = (wait ? fresh : q >= 0) ? src[o][q] : NaN;
      if (brk) brk[i] = fresh && hbrk[j] ? 1 : 0;
    }
  }

  /* Run an indicator. st = its state from the last call (or null); from = first bar that changed. Returns the state.
     Anything computed before st.n is trusted, so the live path passes from = last index. A state that is longer than the
     bars, or a from of 0, starts over. When the indicator cannot be drawn here (ctx), every output is NaN and st.off says why.
     ctx: span (chart bar seconds), tf (chart timeframe key), tfs (keys the source offers), volume, live, now (s), mtf (above). */
  function calc(d, p, bars, st, from, ctx = {}) {
    const n = bars.length;
    if (!st || from <= 0 || n < st.n) { st = fresh(); from = 0; }
    from = Math.min(from, st.n);
    const other = !!p.tf && p.tf !== ctx.tf;
    st.off = other ? (ctx.tfs && !ctx.tfs.includes(p.tf) ? 'Not on this source' : ctx.mtf ? '' : 'Loading…') : d.avail ? d.avail(p, ctx) : '';
    if (st.off || n === 0) {
      for (const k of d.outs) fit(st.o, k, n).fill(NaN);
      st.n = n;
      return st;
    }
    if (other) mapMtf(d, p, bars, st, from, ctx); else d.compute(bars, p, st, from, ctx);
    st.n = n;
    return st;
  }

  /* ---------- the indicators ---------- */
  const LEN = (def) => ({ k: 'len', label: 'Length', type: 'int', def, min: 1, max: 500 });
  const SRCIN = { k: 'src', label: 'Source', type: 'select', def: 'close', options: SRC_OPTIONS };
  const srcTag = (p) => (p.src === 'close' ? '' : ` ${p.src}`);
  /* The Calculation group every indicator ends with (TradingView's order: after the indicator's own inputs). */
  const CALC = [
    { k: 'tf', label: 'Timeframe', type: 'tf', def: '', group: 'Calculation', tip: 'Calculate on another timeframe, whatever the chart shows. A lower one than the chart gives only its last value in each chart bar.' },
    { k: 'wait', label: 'Wait for timeframe closes', type: 'bool', box: true, def: true, group: 'Calculation', enabled: (p) => !!p.tf, tip: 'On: a value appears only when a bar of that timeframe closes. Off: the last value is carried forward and the open bar updates live.' },
  ];

  for (const [id, name, short, kind, desc] of [
    ['ema', 'Moving Average Exponential', 'EMA', 'ema', 'Exponential moving average: recent bars weigh more'],
    ['sma', 'Moving Average Simple', 'SMA', 'sma', 'Simple moving average: the plain mean of the last bars'],
  ]) {
    register({
      id, name, short, group: 'Moving averages', desc, pane: 'price', palette: true,
      inputs: [LEN(9), SRCIN, ...CALC], outs: ['ma'],
      plots: [{ k: 'ma', label: short, color: PALETTE[0], width: 1 }],
      title: (p) => `${short}${tfTag(p)} ${p.len}${srcTag(p)}`,
      compute(bars, p, st, from) {
        const s = source(bars, st, from, p.src);
        run(kind, s, fit(st.o, 'ma', bars.length), fit(st.x, 'sum', bars.length), p.len, 0, from);
      },
    });
  }

  register({
    id: 'emacloud', name: 'EMA Cloud', short: 'EMA Cloud', group: 'Moving averages', pane: 'price',
    desc: 'Two EMAs with the space between them filled: green when the fast one is on top, red when it is below',
    inputs: [{ ...LEN(9), k: 'fast', label: 'Fast length' }, { ...LEN(21), k: 'slow', label: 'Slow length' }, SRCIN, ...CALC], outs: ['fast', 'slow'],
    plots: [{ k: 'fast', label: 'Fast line', color: '#2962ff', width: 1 }, { k: 'slow', label: 'Slow line', color: '#ff6d00', width: 1 }],
    fills: [{ k: 'cloud', label: 'Cloud', two: true, up: '#26a69a', dn: '#ef5350', op: 0.18, a: 'fast', b: 'slow' }],
    title: (p) => `EMA Cloud${tfTag(p)} ${p.fast} ${p.slow}${srcTag(p)}`,
    compute(bars, p, st, from) {
      const s = source(bars, st, from, p.src), n = bars.length;
      run('ema', s, fit(st.o, 'fast', n), fit(st.x, 'sf', n), p.fast, 0, from);
      run('ema', s, fit(st.o, 'slow', n), fit(st.x, 'ss', n), p.slow, 0, from);
    },
  });

  register({
    id: 'rsi', name: 'Relative Strength Index', short: 'RSI', group: 'Oscillators', pane: 'own', dec: 2,
    desc: 'Momentum oscillator from 0 to 100; above 70 is overbought, below 30 oversold', tag: true,
    inputs: [
      LEN(14), SRCIN,
      { k: 'ma', label: 'Smoothing line', type: 'select', def: 'none', options: [['none', 'None'], ['sma', 'SMA'], ['ema', 'EMA']] },
      { k: 'maLen', label: 'Smoothing length', type: 'int', def: 14, min: 1, max: 500, when: (p) => p.ma !== 'none' },
      { k: 'ob', label: 'Overbought', type: 'float', step: 1, def: 70, min: 1, max: 100 },
      { k: 'os', label: 'Oversold', type: 'float', step: 1, def: 30, min: 0, max: 99 },
      ...CALC,
    ],
    outs: ['rsi', 'ma'],
    plots: [{ k: 'rsi', label: 'RSI', color: '#7e57c2', width: 1 }, { k: 'ma', label: 'Smoothing', color: '#f5a623', width: 1, when: (p) => p.ma !== 'none' }],
    range: [0, 100], // the scale never moves
    lines: [{ k: 'lv', label: 'Levels', color: '#787b86', dash: 2 }],
    levels: (p) => [{ v: p.ob, tag: true }, { v: 50, tag: false }, { v: p.os, tag: true }],
    fills: [{ k: 'bg', label: 'Background', color: '#7e57c2', op: 0.1, band: true }],
    title: (p) => `RSI${tfTag(p)} ${p.len}${srcTag(p)}${p.ma !== 'none' ? ` ${p.ma.toUpperCase()} ${p.maLen}` : ''}`,
    compute(bars, p, st, from) {
      const n = bars.length, s = source(bars, st, from, p.src), up = fit(st.x, 'up', n), dn = fit(st.x, 'dn', n);
      for (let i = from < 1 ? 1 : from; i < n; i++) { const c = s[i] - s[i - 1]; up[i] = c > 0 ? c : 0; dn[i] = c < 0 ? -c : 0; }
      const au = fit(st.x, 'au', n), ad = fit(st.x, 'ad', n), r = fit(st.o, 'rsi', n);
      run('rma', up, au, fit(st.x, 'su', n), p.len, 1, from);
      run('rma', dn, ad, fit(st.x, 'sd', n), p.len, 1, from);
      for (let i = from; i < n; i++) r[i] = i < p.len ? NaN : ad[i] === 0 ? 100 : au[i] === 0 ? 0 : 100 - 100 / (1 + au[i] / ad[i]);
      const m = fit(st.o, 'ma', n);
      if (p.ma === 'none') m.fill(NaN);
      else run(p.ma, r, m, fit(st.x, 'sm', n), p.maLen, p.len, from);
    },
  });

  const WEEK = 604800, DAY = 86400;
  /* The session a bar belongs to, as a number that changes when a new session starts. offset = UTC hour the session
     begins (a broker's day may not start at 00:00 UTC). Weeks start on Sunday, as forex weeks do. */
  function session(t, anchor, hour) {
    const u = t - hour * 3600;
    if (anchor === 'week') return Math.floor((u - 3 * DAY) / WEEK);
    if (anchor === 'month') { const d = new Date(u * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
    return Math.floor(u / DAY);
  }
  register({
    id: 'vwap', name: 'Volume Weighted Average Price', short: 'VWAP', group: 'Volume', pane: 'price',
    desc: 'Average price weighted by volume, restarting every session; optional standard-deviation bands',
    inputs: [
      { k: 'anchor', label: 'Anchor period', type: 'select', def: 'day', options: [['day', 'Session (day)'], ['week', 'Week'], ['month', 'Month']] },
      { k: 'hour', label: 'Session starts (UTC hour)', type: 'int', def: 0, min: 0, max: 23 },
      { k: 'src', label: 'Source', type: 'select', def: 'hlc3', options: SRC_OPTIONS },
      { k: 'bands', label: 'Bands', type: 'bool', def: true },
      { k: 'mult', label: 'Bands multiplier', type: 'float', step: 0.1, def: 1, min: 0.1, max: 10, when: (p) => p.bands },
      ...CALC,
    ],
    outs: ['vwap', 'upper', 'lower'],
    plots: [
      { k: 'vwap', label: 'VWAP', color: '#2962ff', width: 1 },
      { k: 'upper', label: 'Upper band', color: '#4caf50', width: 1, when: (p) => p.bands },
      { k: 'lower', label: 'Lower band', color: '#4caf50', width: 1, when: (p) => p.bands },
    ],
    fills: [{ k: 'band', label: 'Bands fill', color: '#4caf50', op: 0.1, a: 'upper', b: 'lower', when: (p) => p.bands }],
    brk: 'vwap', // the line is not joined across sessions: x.brk[i] = 1 on the first bar of a session
    title: (p) => `VWAP${tfTag(p)}${p.anchor === 'day' ? '' : ' ' + p.anchor}${p.src === 'hlc3' ? '' : ' ' + p.src}`,
    avail: (p, ctx) => (ctx.volume === false ? 'No volume on this source'
      : (p.anchor === 'day' && ctx.span >= DAY) || (p.anchor === 'week' && ctx.span >= WEEK) ? 'Not available on this interval' : ''),
    compute(bars, p, st, from) {
      const n = bars.length, f = SRC[p.src] || SRC.hlc3;
      const key = fit(st.x, 'key', n), W = fit(st.x, 'W', n), M = fit(st.x, 'M', n), S = fit(st.x, 'S', n), brk = fit(st.x, 'brk', n);
      const v = fit(st.o, 'vwap', n), u = fit(st.o, 'upper', n), l = fit(st.o, 'lower', n);
      for (let i = from; i < n; i++) {
        const b = bars[i], k = session(b.time, p.anchor, p.hour), w = b.volume > 0 ? b.volume : 0, x = f(b);
        let cw = 0, cm = 0, cs = 0;
        if (i > 0 && key[i - 1] === k) { cw = W[i - 1]; cm = M[i - 1]; cs = S[i - 1]; }
        brk[i] = i > 0 && key[i - 1] !== k ? 1 : 0;
        if (w > 0) { cw += w; const d = x - cm; cm += (d * w) / cw; cs += w * d * (x - cm); }
        key[i] = k; W[i] = cw; M[i] = cm; S[i] = cs;
        if (cw > 0) {
          const sd = Math.sqrt(cs / cw > 0 ? cs / cw : 0) * p.mult;
          v[i] = cm; u[i] = p.bands ? cm + sd : NaN; l[i] = p.bands ? cm - sd : NaN;
        } else v[i] = u[i] = l[i] = NaN;
      }
    },
  });

  globalThis.Indicators = { register, get, list, defaults, sanitize, calc, plotsOf, fillsOf, titleOf, PALETTE, SRC, run, session, TF, tfTag };
})();
