/* Step 3: can Exness's H4 / D1 / W1 bars be REBUILT from cTrader's H1 bars (shifted by the price offset)? And how
   much worse is simply using cTrader's own D1? Both are tested over the period where Exness really exists, so the
   answer is measured, not assumed. Read-only. Server stopped:
     node --env-file=.env tools/rebuild-check.mjs XAUUSD --offset 0.065 */
import { mkdirSync, writeFileSync } from 'node:fs';
import ctrader from '../providers/ctrader.js';
import exness from '../providers/exness.js';
import { norm } from '../providers/util.js';
import { history, waitReady } from './history.mjs';
import * as F from './feed-analysis.mjs';
import '../public/candles.js';

const { Candles } = globalThis;
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const SYM = norm(argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--')) || 'XAUUSD');
const SYM_A = norm(opt('ct', SYM)), SYM_B = norm(opt('ex', SYM)), OFFSET = +opt('offset', 0.065);
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const mk = (make) => make({ env: process.env, emit() {}, status() {}, log: say });
const A = mk(ctrader), B = mk(exness);
for (const [p, n] of [[A, 'cTrader'], [B, 'Exness']]) if (!p.configured) { console.error(`${n} is not set up in .env`); process.exit(1); }
if (!Number.isFinite(OFFSET)) { console.error('--offset must be a number, e.g. 0.065'); process.exit(1); }

const SPAN = { H4: 14400, D1: 86400, W1: 604800 };
const r4 = (x) => (Number.isFinite(x) ? +x.toPrecision(3) : x);
const iso = (s) => new Date(s * 1000).toISOString();
const NOW = Math.floor(Date.now() / 1000);

/* Compare candidate bars (a) with Exness bars (b) that share the same key. Errors are in units of Exness's bar range. */
function compare(a, b, keyA, keyB = (x) => x.time) {
  const mb = new Map(b.map((x) => [keyB(x), x])), p = [];
  for (const x of a) { const y = mb.get(keyA(x)); if (y) p.push({ a: x, b: y }); }
  const rel = (f) => F.median(p.map((q) => Math.abs(f(q.a) - f(q.b)) / (q.b.high - q.b.low || NaN)).filter(Number.isFinite));
  const close = p.filter((q) => Math.abs(q.a.close - q.b.close) < 0.1 * (q.b.high - q.b.low)).length;
  return {
    exnessBars: b.length, matched: p.length, coverage: p.length / b.length,
    open: rel((x) => x.open), high: rel((x) => x.high), low: rel((x) => x.low), close: rel((x) => x.close),
    closeWithin10pct: p.length ? close / p.length : NaN,
  };
}
const modal = (bars, f) => { const c = new Map(); for (const b of bars) c.set(f(b), (c.get(f(b)) || 0) + 1); return [...c].sort((x, y) => y[1] - x[1])[0]?.[0]; };
const wd = (b) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(b.time * 1000).getUTCDay()] + ' ' + iso(b.time).slice(11, 16);

(async () => {
  say(`Rebuild check for ${SYM_A} (cTrader) vs ${SYM_B} (Exness), offset ${OFFSET}`);
  await Promise.all([waitReady(A), waitReady(B)]);
  const ex = {};
  for (const tf of Object.keys(SPAN)) { say(`Exness ${tf}`); ex[tf] = await history(B, SYM_B, tf, 0, NOW); }
  const from = ex.D1[0].time, start = from - 10 * 86400;
  say(`overlap from ${iso(from).slice(0, 10)}; cTrader H1 and D1`);
  const h1 = await history(A, SYM_A, 'H1', start, NOW), d1raw = await history(A, SYM_A, 'D1', start, NOW);
  say(`${h1.length} H1 bars, ${d1raw.length} D1 bars`);

  const res = { symbol: SYM, offset: OFFSET, generated: new Date().toISOString(), rebuilt: {}, raw: {}, grid: {} };
  const shifted = Candles.shift(h1, -OFFSET);
  for (const [tf, span] of Object.entries(SPAN)) {
    const anchor = ex[tf][ex[tf].length >> 1].time, onGrid = ex[tf].filter((b) => (b.time - anchor) % span === 0).length;
    const agg = Candles.aggregate(shifted, anchor, span).filter((b) => b.time >= from);
    res.grid[tf] = { exnessOnFixedGrid: onGrid / ex[tf].length, exnessModalOpenUTC: tf === 'W1' ? modal(ex[tf], wd) : modal(ex[tf], (b) => iso(b.time).slice(11, 16)) };
    res.rebuilt[tf] = compare(agg, ex[tf], (b) => b.time);
  }
  // Baseline for the years before cTrader's intraday history: cTrader's own D1, matched to the Exness day it mostly covers
  const dayKey = (t) => Math.floor((t + 12 * 3600) / 86400) * 86400;
  res.raw.D1_shifted = compare(Candles.shift(d1raw, -OFFSET).filter((b) => dayKey(b.time) >= from), ex.D1, (b) => dayKey(b.time));
  res.raw.D1_unshifted = compare(d1raw.filter((b) => dayKey(b.time) >= from), ex.D1, (b) => dayKey(b.time));
  mkdirSync(new URL('../reports/', import.meta.url), { recursive: true });
  const f = `reports/rebuild-check-${SYM}-${new Date().toISOString().slice(0, 10)}.json`;
  writeFileSync(new URL('../' + f, import.meta.url), JSON.stringify(res, null, 1));

  console.log(`\n=== Exness bars vs candidates, error as a share of the bar range (median) ===`);
  console.log('candidate                 matched   cover  open    high    low     close   close<10%');
  const row = (n, r) => console.log(`${n.padEnd(25)} ${String(r.matched).padEnd(9)} ${String(r4(r.coverage)).padEnd(6)} ${[r.open, r.high, r.low, r.close].map((x) => String(r4(x)).padEnd(7)).join(' ')} ${r4(r.closeWithin10pct)}`);
  for (const tf of Object.keys(SPAN)) row(`rebuilt ${tf} from H1`, res.rebuilt[tf]);
  row('cTrader own D1, shifted', res.raw.D1_shifted);
  row('cTrader own D1, as is', res.raw.D1_unshifted);
  console.log('\nExness bars on one fixed grid:', Object.entries(res.grid).map(([k, v]) => `${k} ${r4(v.exnessOnFixedGrid)} (opens ${v.exnessModalOpenUTC} UTC)`).join(', '));
  console.log('Full report:', f);
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
