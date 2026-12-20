/* Technical alerts (alerts on indicators, and price alerts with TradingView's other operators, triggers or several
   conditions): the model and the rules. Pure: no DOM, no network, no clock. The page loads it as a plain script after
   indicators.js (globalThis.AlertRules); the server (alerts-tech.js) and the tests import it.
   Sources and open points: docs/INDICATOR-ALERTS-RESEARCH.md.

   condition = { tf, left, op, right, right2?, bars? }
     tf      the condition's interval (a Candles timeframe key)
     left    { k: 'price' } | { k: 'ind', id, p, plot, tf?, wait? }
     right   { k: 'value', v } | { k: 'price' } | { k: 'ind', ... } | { k: 'draw', id, part, tool, label }
             (channels: upper bound; moving: the amount or the %; a drawing's line, see alert-draw.js: only against the price)
     tick    Greater / Less Than on the price: it must be past the level by at least this much (the symbol's minimum tick)
     right2  the lower bound of a channel
     bars    moving operators: within how many bars
   An indicator operand is a snapshot: id and inputs as they were when the alert was saved. An indicator calculated on
   another timeframe (Calculation > Timeframe) carries it as the operand's own tf, with wait = Wait for timeframe closes. */
(() => {
  'use strict';
  const I = () => globalThis.Indicators, C = () => globalThis.Candles, D = () => globalThis.AlertDraw;

  /* TradingView's operators, in its order and with its names */
  const OPS = [
    ['cross', 'Crossing'], ['up', 'Crossing Up'], ['down', 'Crossing Down'],
    ['gt', 'Greater Than'], ['lt', 'Less Than'],
    ['enter', 'Entering Channel'], ['exit', 'Exiting Channel'], ['inside', 'Inside Channel'], ['outside', 'Outside Channel'],
    ['mup', 'Moving Up'], ['mdown', 'Moving Down'], ['mupp', 'Moving Up %'], ['mdownp', 'Moving Down %'],
  ];
  const NAME = Object.fromEntries(OPS);
  const kindOf = (op) => (['enter', 'exit', 'inside', 'outside'].includes(op) ? 'channel' : op[0] === 'm' ? 'moving' : 'level');
  const TRIGGERS = [['once', 'Only once'], ['every', 'Every time'], ['bar', 'Once per bar'], ['close', 'Once per bar close'], ['minute', 'Once per minute']];
  const TRIGGER = Object.fromEntries(TRIGGERS);
  const MULTI_TRIGGERS = ['bar', 'close']; // several conditions fire at most once per bar, as on TradingView
  const MAX_CONDS = 5, MAX_BARS = 5000;

  const operandsOf = (c) => [c.left, c.right, c.right2].filter(Boolean);
  const bad = (msg = 'Bad alert') => { throw Object.assign(new Error(msg), { status: 400 }); };

  function operand(o, { value = true, draw = true } = {}) {
    if (!o || typeof o !== 'object') bad();
    if (o.k === 'price') return { k: 'price' };
    if (o.k === 'draw') { // a line of a drawing: only its id and which line, so moving the drawing moves the alert
      if (!draw || typeof o.id !== 'string' || !/^[A-Za-z0-9_-]{1,12}$/.test(o.id)) bad();
      if (!D() || !Object.hasOwn(D().TOOLS, o.tool)) bad('That drawing cannot have an alert');
      if (typeof o.part !== 'string' || !o.part || o.part.length > 24) bad();
      return { k: 'draw', id: o.id, part: o.part, tool: o.tool, label: String(o.label || D().TOOLS[o.tool]).slice(0, 80) };
    }
    if (o.k === 'value') {
      if (!value || typeof o.v !== 'number' || !Number.isFinite(o.v)) bad('Enter a value');
      return { k: 'value', v: o.v };
    }
    if (o.k !== 'ind') bad();
    const d = I().get(o.id);
    if (!d) bad('Unknown indicator');
    const p = I().sanitize(d, { p: o.p }).p;
    p.tf = ''; p.wait = true; // the timeframe lives on the operand
    if (!I().plotsOf(d, p).some((x) => x.k === o.plot)) bad('That indicator has no such line');
    const out = { k: 'ind', id: d.id, p, plot: o.plot };
    if (o.tf) { if (!C().SPAN[o.tf]) bad('Bad interval'); out.tf = o.tf; out.wait = o.wait !== false; }
    return out;
  }
  function condition(c) {
    if (!c || typeof c !== 'object' || !NAME[c.op]) bad();
    if (!C().SPAN[c.tf]) bad('Bad interval');
    const k = kindOf(c.op), out = { tf: c.tf, op: c.op, left: operand(c.left, { value: false, draw: false }), right: operand(c.right) };
    if (k === 'channel') out.right2 = operand(c.right2);
    if (operandsOf(out).some((o) => o.k === 'draw') && out.left.k !== 'price') bad('A drawing can only be compared with the price');
    if (out.left.k === 'price' && (c.op === 'gt' || c.op === 'lt') && typeof c.tick === 'number' && c.tick > 0 && Number.isFinite(c.tick)) out.tick = c.tick;
    if (k === 'moving') {
      if (out.right.k !== 'value' || !(out.right.v > 0)) bad('Enter an amount above 0');
      const n = Math.round(+c.bars);
      if (!(n >= 1 && n <= MAX_BARS)) bad('Enter a number of bars');
      out.bars = n;
    }
    return out;
  }
  /* Checks what a client sent. Returns { conds, trigger } or throws (status 400). */
  function sanitize(conds, trigger) {
    if (!Array.isArray(conds) || !conds.length || conds.length > MAX_CONDS) bad(`An alert has 1 to ${MAX_CONDS} conditions`);
    if (!TRIGGER[trigger]) bad('Bad trigger');
    if (conds.length > 1 && !MULTI_TRIGGERS.includes(trigger)) bad('Several conditions can fire once per bar or once per bar close');
    return { conds: conds.map(condition), trigger };
  }

  /* An indicator instance of the chart as an operand (the snapshot TradingView takes). */
  function snapshot(inst, plot) {
    const o = { k: 'ind', id: inst.type, p: { ...inst.p, tf: '', wait: true }, plot: plot || I().plotsOf(inst.def, inst.p)[0].k };
    if (inst.p.tf) { o.tf = inst.p.tf; o.wait = inst.p.wait !== false; }
    return o;
  }

  const tfOf = (o, c) => o.tf || c.tf;
  /* Every timeframe the alert reads, and the smallest of them: bars and bar closes are counted on that one. */
  function tfsOf(conds) {
    const s = new Set();
    for (const c of conds) { s.add(c.tf); for (const o of operandsOf(c)) if (o.tf) s.add(o.tf); }
    return [...s].sort((a, b) => C().SPAN[a] - C().SPAN[b]);
  }
  const baseTf = (conds) => [...new Set(conds.map((c) => c.tf))].sort((a, b) => C().SPAN[a] - C().SPAN[b])[0];

  /* How many bars of history an operand needs before its newest value can be trusted. Recursive averages (EMA, Wilder's
     RSI) depend on where they were seeded, so they get many times their length. */
  function warmup(o) {
    if (o.k !== 'ind') return 2;
    const p = o.p, n = Math.max(p.len || 0, p.slow || 0, p.fast || 0) + (p.ma && p.ma !== 'none' ? p.maLen || 0 : 0);
    if (o.id === 'sma') return n + 5;
    if (o.id === 'vwap') return 5; // by time instead: see historyStart
    return Math.min(5000, Math.max(1000, n * 12));
  }
  /* The earliest time (s) an operand needs bars from, whatever their number: a VWAP needs its whole session. */
  function historyStart(o, nowSec) {
    if (o.k !== 'ind' || o.id !== 'vwap') return Infinity;
    return nowSec - { day: 2, week: 9, month: 33 }[o.p.anchor] * 86400;
  }

  /* ---------- evaluation ----------
     A sample is what a condition's operands are worth at one moment: { l, r, r2, past }. met(c, prev, cur) says whether
     the condition holds at cur, given the sample before it. Crossings and channel entries / exits are events (they need
     prev); the others are states. close: the samples are two consecutive bar closes, where a crossing is Pine's
     ta.crossover / ta.crossunder; otherwise they are two consecutive live values, where reaching the level counts. */
  const ok = (x) => typeof x === 'number' && x === x;
  function met(c, prev, cur, close) {
    if (!cur || !ok(cur.l)) return false;
    const op = c.op, k = kindOf(op);
    if (k === 'moving') {
      if (!cur.past || !cur.past.length) return false;
      const up = op === 'mup' || op === 'mupp', pct = op.endsWith('p');
      for (const x of cur.past) { // "rises or falls by the amount within N bars": against any of the last N values
        if (!ok(x) || (pct && x === 0)) continue;
        const move = (up ? cur.l - x : x - cur.l) / (pct ? Math.abs(x) / 100 : 1);
        if (move >= c.right.v * (1 - 1e-12)) return true;
      }
      return false;
    }
    if (!ok(cur.r)) return false;
    if (k === 'channel') {
      if (!ok(cur.r2)) return false;
      const inside = (s) => s.l >= Math.min(s.r, s.r2) && s.l <= Math.max(s.r, s.r2);
      if (op === 'inside') return inside(cur);
      if (op === 'outside') return !inside(cur);
      if (!prev || !ok(prev.l) || !ok(prev.r) || !ok(prev.r2)) return false;
      return op === 'enter' ? !inside(prev) && inside(cur) : inside(prev) && !inside(cur);
    }
    if (op === 'gt' || op === 'lt') { // on the price, TradingView wants it past the level by at least one minimum tick
      const need = c.tick > 0 ? c.tick * (1 - 1e-6) : 0, d = op === 'gt' ? cur.l - cur.r : cur.r - cur.l;
      return need ? d >= need : d > 0;
    }
    if (!prev || !ok(prev.l) || !ok(prev.r)) return false;
    const a = prev.l - prev.r, b = cur.l - cur.r;
    const up = close ? a <= 0 && b > 0 : a < 0 && b >= 0, down = close ? a >= 0 && b < 0 : a > 0 && b <= 0;
    return op === 'up' ? up : op === 'down' ? down : up || down;
  }
  /* The sample to remember for the next call (without the look-back values). A live value resting exactly on the other
     operand is on neither side, so touching a level, staying on it and leaving is one crossing, not two. */
  const remember = (cur) => cur && { l: cur.l, r: cur.r, r2: cur.r2 };

  /* ---------- text ---------- */
  const num = (v, d) => (globalThis.Prices ? globalThis.Prices.plain(v) : String(d === undefined ? v : v.toFixed(d)));
  const tfShort = (tf) => I().TF.find((x) => x[0] === tf)?.[2] || tf;
  function operandText(o, c) {
    if (o.k === 'price') return 'Price';
    if (o.k === 'draw') return o.label;
    if (o.k === 'value') return num(o.v);
    const d = I().get(o.id), plots = I().plotsOf(d, o.p), pl = plots.find((x) => x.k === o.plot);
    const title = I().titleOf(d, { ...o.p, tf: o.tf && o.tf !== c.tf ? o.tf : '' });
    return plots.length > 1 ? `${title}: ${pl ? pl.label : o.plot}` : title;
  }
  function conditionText(c) {
    const l = operandText(c.left, c), k = kindOf(c.op);
    if (k === 'channel') return `${l} ${NAME[c.op]} ${operandText(c.right2, c)} – ${operandText(c.right, c)}`;
    if (k === 'moving') return `${l} ${NAME[c.op]} ${num(c.right.v)}${c.op.endsWith('p') ? '%' : ''} within ${c.bars} bar${c.bars > 1 ? 's' : ''}`;
    return `${l} ${NAME[c.op]} ${operandText(c.right, c)}`;
  }
  const text = (a) => a.conds.map((c) => `${conditionText(c)}${a.conds.length > 1 ? ` (${tfShort(c.tf)})` : ''}`).join(' and ');
  const describe = (a) => `${a.symbol}, ${tfShort(baseTf(a.conds))} ${text(a)}`;

  globalThis.AlertRules = { OPS, NAME, TRIGGERS, TRIGGER, MULTI_TRIGGERS, MAX_CONDS, kindOf, sanitize, snapshot, operandsOf, tfOf, tfsOf, baseTf, warmup, historyStart, met, remember, operandText, conditionText, text, describe, tfShort };
})();
