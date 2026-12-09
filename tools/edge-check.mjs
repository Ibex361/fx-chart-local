/* Shows how the bars the chart builds from live ticks compare with the broker's own bars, minute by minute:
   the OPEN, HIGH, LOW and CLOSE. Use it when a candle looks like it gapped from the one before it while forming and
   then the gap disappears. It listens to the same live ticks the chart gets, builds M1 bars with the chart's own
   candle engine (before any broker sync repairs them), then fetches the broker's bars for the same minutes.
   Stop the chart server first (same keys and rate limits). Usage:
     npm run edge-check -- XAUUSD                          (cTrader, the default source)
     npm run edge-check -- XAUUSD --src oanda
     npm run edge-check -- XAUUSD --src capital --as GOLD
   --src exness|ctrader|oanda|capital|deriv   the source to check (default ctrader)
   --as NAME                                  the instrument's name on that source
   --minutes N                                full minutes to listen (2-15, default 6; about N+2 minutes in all)
   Run it while the market is moving, and paste the whole output back. */
import exness from '../providers/exness.js';
import { norm } from '../providers/util.js';
import { SOURCES } from './sources.mjs';
import { waitReady } from './history.mjs';
import { MODES, buildBars, compareEdges, continuity, openRule, timing, verdict } from './edge-analysis.mjs';

const MAKERS = { ...SOURCES, exness };
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const SRC = String(opt('src', 'ctrader')).toLowerCase();
if (!MAKERS[SRC]) { console.error(`Unknown --src ${SRC}. Choose one of: ${Object.keys(MAKERS).join(', ')}`); process.exit(1); }
const MINS = Math.min(15, Math.max(2, Math.round(+opt('minutes', 6)) || 6));
const SYM = norm(opt('as', pos[0] || 'XAUUSD'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hhmm = (sec) => new Date(sec * 1000).toISOString().slice(11, 16) + ' UTC';
const minuteOf = (ms) => Math.floor(ms / 60000) * 60; // seconds
const num = (x) => (x === undefined || Number.isNaN(x) ? '-' : String(+x.toFixed(5)));
const sgn = (x) => (x === undefined ? '-' : Math.abs(x) < 1e-7 ? '0' : (x > 0 ? '+' : '') + +x.toFixed(5));

const events = []; // ticks { arr, ts, b } and live bars { arr, bar }, in the order they arrived
const p = MAKERS[SRC]({
  env: process.env, status() {}, log: (...a) => console.log(...a),
  emit: (sym, b, a, ts) => { if (sym === SYM && b > 0) events.push({ arr: Date.now(), ts: Number.isFinite(ts) ? ts : undefined, b }); },
  emitBar: (sym, tf, bar) => { if (sym === SYM && tf === 'M1') events.push({ arr: Date.now(), bar }); },
});
if (!p.configured) { console.error(`${p.label} is not set up in .env`); process.exit(1); }
if (!p.tfs.includes('M1')) { console.error(`${p.label} has no M1 timeframe`); process.exit(1); }

try {
  await waitReady(p, 90);
  if (!(await p.symbols()).includes(SYM)) { console.error(`${p.label} has no symbol ${SYM}. Use --as NAME for the name it uses there.`); process.exit(1); }

  console.log(`\n=== Part 1: how ${p.label} opens its M1 bars for ${SYM} ===`);
  const hist = await p.bars(SYM, 'M1', Date.now(), 120);
  if (!hist.length) { console.log('No M1 bars came back.'); process.exit(1); }
  const co = continuity(hist);
  console.log(`In its newest ${hist.length} bars, a bar opens exactly at the previous bar's close in ${co.same} of ${co.pairs} cases.`);

  console.log(`\n=== Part 2: live ticks vs the broker's bars (${MINS} full minutes) ===`);
  p.watch(SYM);
  const start = Date.now(), firstFull = minuteOf(start) + 60;
  const endAt = (firstFull + MINS * 60) * 1000 + 8000;
  console.log(`Listening until about ${hhmm(endAt / 1000)}. Keep this running; do not close Termux.`);
  let shown = 0;
  while (Date.now() < endAt) {
    await sleep(1000);
    const el = Math.round((Date.now() - start) / 1000);
    if (el === 20 && !events.length) {
      console.log('No ticks in 20 s: the market is probably closed. Run this again when the market is open.');
      process.exit(0);
    }
    if (el - shown >= 60) { shown = el; console.log(`  ${el} s, ${events.filter((e) => !e.bar).length} ticks so far`); }
  }
  p.unwatch(SYM);
  const ticks = events.filter((e) => !e.bar), liveBars = events.length - ticks.length;

  const brokerBars = new Map((await p.bars(SYM, 'M1', Date.now(), MINS + 10)).map((b) => [b.time, b]));
  const cmp = {}, built = {};
  for (const mode of MODES) {
    built[mode] = buildBars(events, mode, firstFull);
    const rows = [];
    for (let k = 0; k < MINS; k++) { const m = firstFull + k * 60; rows.push({ minute: m, broker: brokerBars.get(m), local: built[mode].get(m) }); }
    cmp[mode] = compareEdges(rows);
  }

  console.log('\nBars built from live ticks only, before any broker sync (difference = chart - broker; 0 = match):');
  console.log('minute        open: broker    chart   diff |  close: broker    chart   diff |  high diff   low diff');
  for (const r of cmp.chart.rows) {
    if (r.missing) { console.log(`${hhmm(r.minute)}   (no bar from ${r.broker ? 'the chart' : 'the broker'})`); continue; }
    const b = r.broker, l = r.local, d = r.diff;
    console.log(`${hhmm(r.minute)}   ${[num(b.open), num(l.open), sgn(d.open)].map((x) => x.padStart(11)).join(' ')} | ${[num(b.close), num(l.close), sgn(d.close)].map((x) => x.padStart(11)).join(' ')} | ${sgn(d.high).padStart(9)} ${sgn(d.low).padStart(9)}`);
  }
  console.log('\nMinutes that differ from the broker (out of ' + cmp.chart.n + '), by how ticks are placed in a minute:');
  const names = { chart: 'ticks only (placed as now)', arrival: 'by arrival time only', broker: "by the broker's tick time", trendbar: "ticks + broker's live bar" };
  for (const mode of MODES) {
    const c = cmp[mode];
    console.log(`  ${names[mode].padEnd(28)} ${c.n ? `open ${c.open}   close ${c.close}   high ${c.high}   low ${c.low}` : '(nothing to compare)'}`);
  }
  console.log('');
  for (const l of verdict(cmp, timing(ticks), openRule(ticks, brokerBars, firstFull, MINS), liveBars)) console.log(l);
  process.exit(0);
} catch (e) {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
}
