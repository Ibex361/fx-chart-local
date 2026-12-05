/* Step 1 of "extend Exness history with cTrader": MEASURE how the two feeds differ. Read-only: it never touches
   the chart, alerts or server. Run it in the repo (Termux) with the server stopped:

     node --env-file=.env tools/feed-compare.mjs XAUUSD
     node --env-file=.env tools/feed-compare.mjs US100 --ex USTEC --m5-weeks 6
     node --env-file=.env tools/feed-compare.mjs XAUUSD --src oanda
     node --env-file=.env tools/feed-compare.mjs USTEC --src oanda --as NAS100USD --ex USTEC

   A = the source (default cTrader/Pepperstone; --src ctrader|oanda|capital|deriv), B = Exness. --as names the
   instrument on the source (--ct is the old spelling of the same option). Report goes to reports/ (git-ignored) and a summary to the screen. */
import { mkdirSync, writeFileSync } from 'node:fs';
import ctrader from '../providers/ctrader.js';
import oanda from '../providers/oanda.js';
import capital from '../providers/capital.js';
import deriv from '../providers/deriv.js';
import exness from '../providers/exness.js';
import { norm } from '../providers/util.js';
import * as F from './feed-analysis.mjs';

const argv = process.argv.slice(2), pos = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const SOURCES = { ctrader, oanda, capital, deriv }, SRC = opt('src', 'ctrader').toLowerCase();
if (!SOURCES[SRC]) { console.error(`Unknown --src ${SRC}. Choose one of: ${Object.keys(SOURCES).join(', ')}`); process.exit(1); }
const SYM = norm(pos[0] || 'XAUUSD'), SYM_A = norm(opt('as', opt('ct', SYM))), SYM_B = norm(opt('ex', SYM));
const BATCH = +opt('batch', 1000), M5_WEEKS = +opt('m5-weeks', 8), MAX_CALLS = +opt('max-calls', 120);
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const nope = () => {};

const mk = (make) => make({ env: process.env, emit: nope, status: nope, log: (...a) => say(...a) });
const A = mk(SOURCES[SRC]), B = mk(exness), LA = A.label, LB = B.label;
for (const p of [A, B]) if (!p.configured) { console.error(`${p.label} is not set up in .env`); process.exit(1); }

async function ready(p) {
  p.start();
  for (let i = 0; i < 120 && !p.ready(); i++) await new Promise((r) => setTimeout(r, 500));
  if (!p.ready()) throw new Error(`${p.label} did not become ready in 60 s`);
}

/* Page backwards from `toSec` until `fromSec` or the start of the broker's history (empty / no progress). */
async function history(p, sym, tf, fromSec, toSec) {
  const out = new Map(); let to = toSec * 1000;
  for (let call = 0; call < MAX_CALLS; call++) {
    let bars;
    for (let tries = 0; ; tries++) {
      try { bars = await p.bars(sym, tf, to, BATCH); break; } catch (e) {
        if (tries >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1500 * (tries + 1)));
      }
    }
    if (!bars.length) break;
    const before = out.size;
    for (const b of bars) out.set(b.time, b);
    if (out.size === before || bars[0].time <= fromSec) break;
    to = bars[0].time * 1000 - 1;
  }
  return [...out.values()].filter((b) => b.time >= fromSec && b.time < toSec).sort((x, y) => x.time - y.time);
}

const iso = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const r4 = (x) => (Number.isFinite(x) ? +x.toPrecision(4) : x);
const NOW = Math.floor(Date.now() / 1000);

(async () => {
  say(`Comparing ${SYM_A} (${LA}) with ${SYM_B} (${LB})`);
  await Promise.all([ready(A), ready(B)]);
  for (const [p, s] of [[A, SYM_A], [B, SYM_B]]) if (!(await p.symbols()).includes(s)) throw new Error(`${p.label} has no symbol ${s} (use --ct / --ex to name it)`);

  say('1/4 daily history (finds where each feed starts, and the day-open times)');
  const [d1A, d1B] = [await history(A, SYM_A, 'D1', 0, NOW), await history(B, SYM_B, 'D1', 0, NOW)];
  if (!d1A.length || !d1B.length) throw new Error('no daily bars returned by one of the feeds');
  const startA = d1A[0].time, startB = d1B[0].time, from = Math.max(startA, startB);
  say(`   ${LA} from ${iso(startA)}, ${LB} from ${iso(startB)} -> overlap from ${iso(from)}`);

  say('2/4 hourly history over the overlap (the main sample)');
  const [h1A, h1B] = [await history(A, SYM_A, 'H1', from, NOW), await history(B, SYM_B, 'H1', from, NOW)];
  say(`   ${h1A.length} / ${h1B.length} hourly bars`);

  say(`3/4 five-minute windows (${M5_WEEKS} weeks spread over the overlap)`);
  const m5 = [], span = NOW - from - 7 * 86400;
  for (let i = 0; i < M5_WEEKS; i++) {
    const w0 = Math.floor(from + (span * (i + 0.5)) / M5_WEEKS), w1 = w0 + 7 * 86400;
    const [a, b] = [await history(A, SYM_A, 'M5', w0, w1), await history(B, SYM_B, 'M5', w0, w1)];
    m5.push({ from: w0, a, b });
  }

  say('4/4 analysing');
  const lagH1 = F.bestLag(h1A, h1B, 3600);
  const m5A = m5.flatMap((w) => w.a), m5B = m5.flatMap((w) => w.b), lagM5 = F.bestLag(m5A, m5B, 300, 4);
  const lagSec = lagH1.clear ? lagH1.bestLagSec : 0;
  const pairs = F.pair(h1A, h1B, lagSec), pm5 = F.pair(m5A, m5B, lagM5.clear ? lagM5.bestLagSec : 0);
  const dayA = F.dayOpen(d1A), dayB = F.dayOpen(d1B);
  const holdout = F.backwardHoldout(pairs), dr = F.drift(pairs), ex = F.extremes(pairs);
  const v = F.verdict({ lag: lagH1, dayA, dayB, holdout, driftInfo: dr, medRange: ex.medRange });

  const report = {
    source: SRC, symbol: { [LA]: SYM_A, [LB]: SYM_B }, generated: new Date().toISOString(), thresholds: F.THRESHOLDS,
    history: { [LA + 'From']: iso(startA), [LB + 'From']: iso(startB), overlapFrom: iso(from) },
    dayOpenUTC: { [LA]: dayA, [LB]: dayB },
    lag: { H1: { bars: lagH1.best, clear: lagH1.clear, scores: lagH1.scores }, M5: { bars: lagM5.best, clear: lagM5.clear, scores: lagM5.scores } },
    pairs: { H1: pairs.length, M5: pm5.length },
    closeDiff: F.summarize(pairs.map((p) => p.a.close - p.b.close)),
    extremes: ex, drift: dr, byYear: F.byYear(pairs), byHour: F.byHour(pairs),
    m5: pm5.length ? { diff: F.summarize(pm5.map((p) => p.a.close - p.b.close)), ...F.extremes(pm5) } : null,
    holdout, verdict: v,
  };
  mkdirSync(new URL('../reports/', import.meta.url), { recursive: true });
  const file = new URL(`../reports/feed-compare-${SRC === 'ctrader' ? '' : SRC + '-'}${SYM}-${new Date().toISOString().slice(0, 10)}.json`, import.meta.url);
  writeFileSync(file, JSON.stringify(report, null, 1));

  console.log(`\n=== ${SYM_A} (${LA}) vs ${SYM_B} (${LB}) ===`);
  console.log(`History: ${LA} ${iso(startA)}, ${LB} ${iso(startB)}; overlap ${pairs.length} H1 bars, ${pm5.length} M5 bars`);
  console.log(`Time shift: H1 ${lagH1.best} bar(s)${lagH1.clear ? '' : ' (not clear = none)'}; M5 ${lagM5.best} bar(s)`);
  console.log(`D1 opens (UTC winter/summer): ${LA} ${dayA.winter}/${dayA.summer}, ${LB} ${dayB.winter}/${dayB.summer}`);
  console.log(`Close diff (${LA} - ${LB}): median ${r4(report.closeDiff.median)}, MAD ${r4(report.closeDiff.mad)}, p95|d| ${r4(report.closeDiff.p95abs)}; typical H1 range ${r4(ex.medRange)}`);
  console.log(`High/Low mismatch vs range: ${r4(ex.highRatio)} / ${r4(ex.lowRatio)}   Drift: ${r4(dr.slopePerYear)} per year, scale ${r4(dr.scaleSlope)}`);
  console.log('Year   median   MAD     noise/range');
  for (const y of report.byYear) console.log(`${y.year}  ${String(r4(y.median)).padEnd(8)} ${String(r4(y.mad)).padEnd(7)} ${r4(y.noiseRatio)}`);
  console.log('Backward holdout (error / bar range): year identity offset linear');
  for (const h of holdout) console.log(`  ${h.year}  ${r4(h.identity)}  ${r4(h.offset)}  ${r4(h.linear)}`);
  console.log(`\nVERDICT: ${v.model}`);
  for (const n of v.notes) console.log(' -', n);
  console.log(`\nFull report: reports/${file.pathname.split('/').pop()}`);
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
