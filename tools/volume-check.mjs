/* Finds out what a source's candle "volume" means, so we know how the live chart should treat it.
   Part 1 (works any time): describes the volumes of the newest stored M1 bars.
   Part 2 (needs an open market): counts live ticks for a few full minutes, the same way the chart does, then
   compares each minute with the volume the source stores for it.
   Stop the chart server first (same keys and rate limits). Usage:
     npm run volume-check -- BTCUSD --src exness
     npm run volume-check -- XAUUSD --src oanda
     npm run volume-check -- XAUUSD --src capital --as GOLD
     npm run volume-check -- XAUUSD                       (cTrader, the default source)
   --src exness|ctrader|oanda|capital|deriv   the source to check (default ctrader)
   --as NAME                                  the instrument's name on that source
   --minutes N                                full minutes to listen (1-10, default 3; about N+2 minutes in all)
   Paste the whole output back; the last lines say which case it is. Deriv has no volume, so it just says so. */
import exness from '../providers/exness.js';
import { norm } from '../providers/util.js';
import { SOURCES } from './sources.mjs';
import { waitReady } from './history.mjs';
import { describeVolumes, compareVolumes, fitRules } from './volume-analysis.mjs';

const MAKERS = { ...SOURCES, exness };
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const SRC = String(opt('src', 'ctrader')).toLowerCase();
if (!MAKERS[SRC]) { console.error(`Unknown --src ${SRC}. Choose one of: ${Object.keys(MAKERS).join(', ')}`); process.exit(1); }
const MINS = Math.min(10, Math.max(1, Math.round(+opt('minutes', 3)) || 3));
const SYM = norm(opt('as', pos[0] || 'XAUUSD'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hhmm = (sec) => new Date(sec * 1000).toISOString().slice(11, 16) + ' UTC';
const minuteOf = (ms) => Math.floor(ms / 60000) * 60; // seconds

if (SRC === 'exness') process.env.EXNESS_RAW = '1'; // the Exness provider then prints a few candles exactly as sent
const ticks = new Map(); // minute start (s) -> ticks the chart would count (n per update, default 1)
const seen = new Map();  // minute start (s) -> { events, bid, ask } updates that carried a bid and / or an ask
let total = 0;
const p = MAKERS[SRC]({
  env: process.env, status() {}, log: (...a) => console.log(...a),
  // counted exactly like the server and the chart do: broker tick time if it is plausibly "now", else arrival time
  emit: (sym, b, a, ts, n, kind) => {
    if (sym !== SYM) return;
    const now = Date.now(), t = Math.abs(ts - now) < 120000 ? ts : now, m = minuteOf(t);
    ticks.set(m, (ticks.get(m) || 0) + (n ?? 1)); total++;
    const s = seen.get(m) || { events: 0, bid: 0, ask: 0 };
    s.events++;
    if (kind) { if (kind.includes('b')) s.bid++; if (kind.includes('a')) s.ask++; } else s.bid++; // no kind: every update is a bid update
    seen.set(m, s);
  },
});
if (!p.configured) { console.error(`${p.label} is not set up in .env`); process.exit(1); }
if (!p.volume) { console.log(`${p.label} reports no volume at all, so there is nothing to check.`); process.exit(0); }
if (!p.tfs.includes('M1')) { console.error(`${p.label} has no M1 timeframe`); process.exit(1); }

try {
  await waitReady(p, 90);
  if (!(await p.symbols()).includes(SYM)) { console.error(`${p.label} has no symbol ${SYM}. Use --as NAME for the name it uses there.`); process.exit(1); }

  console.log(`\n=== Part 1: stored M1 volumes for ${SYM} on ${p.label} ===`);
  const hist = await p.bars(SYM, 'M1', Date.now(), 60);
  if (!hist.length) { console.log('No M1 bars came back.'); process.exit(1); }
  const d = describeVolumes(hist);
  console.log(`${d.n} bars, volume min ${d.min} / typical ${d.median} / max ${d.max}, zeros: ${d.zeros}, all whole numbers: ${d.allInteger ? 'yes' : 'NO (has decimals)'}`);
  console.log('newest bars: ' + hist.slice(-5).map((b) => `${hhmm(b.time)} v=${b.volume}`).join(' | '));
  console.log('newest bar as parsed: ' + JSON.stringify(hist.at(-1)));

  console.log(`\n=== Part 2: live ticks vs stored volume (${MINS} full minutes) ===`);
  p.watch(SYM);
  const start = Date.now(), firstFull = minuteOf(start) + 60; // first minute we see from its very beginning
  const endAt = (firstFull + MINS * 60) * 1000 + 8000;         // plus a margin so the source has closed the last bar
  console.log(`Listening until about ${hhmm(endAt / 1000)}. Keep this running; do not close Termux.`);
  let shown = 0;
  while (Date.now() < endAt) {
    await sleep(1000);
    const el = Math.round((Date.now() - start) / 1000);
    if (el === 20 && total === 0) {
      console.log('No ticks in 20 s: the market is probably closed. Part 1 above still has the stored volumes.');
      console.log('Run this again when the market is open.');
      process.exit(0);
    }
    if (el - shown >= 30) { shown = el; console.log(`  ${el} s, ${total} ticks so far`); }
  }
  p.unwatch(SYM);

  const bars = new Map((await p.bars(SYM, 'M1', Date.now(), MINS + 10)).map((b) => [b.time, b]));
  const rows = [];
  for (let k = 0; k < MINS; k++) {
    const minute = firstFull + k * 60;
    const s = seen.get(minute) || { events: 0, bid: 0, ask: 0 };
    rows.push({ minute, ticks: ticks.get(minute) || 0, volume: bars.get(minute)?.volume, ...s });
  }
  console.log('\nminute        updates   with bid   with ask   our ticks   stored volume   volume/ticks');
  for (const r of rows) {
    const ratio = r.ticks > 0 && r.volume > 0 ? (r.volume / r.ticks).toFixed(2) : '-';
    console.log(`${hhmm(r.minute)}   ${[r.events, r.bid, r.ask, r.ticks].map((x) => String(x).padStart(8)).join('   ')}   ${String(r.volume ?? 'missing').padStart(13)}   ${String(ratio).padStart(12)}`);
  }
  console.log('\nHow the stored volume compares with other ways of counting the same updates (1.00 = a match):');
  for (const f of fitRules(rows)) console.log(`  ${f.name.padEnd(32)} ${Number.isNaN(f.ratio) ? '-' : f.ratio.toFixed(2)}${Number.isNaN(f.spread) ? '' : `  (swing ${f.spread.toFixed(2)}x)`}`);
  const v = compareVolumes(rows);
  console.log(`\nVERDICT for ${p.label} ${SYM}: ${v.verdict}${v.ratio ? ` (typical volume/ticks = ${v.ratio}, biggest swing between minutes = ${v.spread.toFixed(2)}x)` : ''}`);
  console.log(v.text);
  const counts = v.verdict === 'same';
  if (typeof p.tickVolume === 'boolean' && ['same', 'smaller', 'larger'].includes(v.verdict)) {
    const ok = counts === p.tickVolume;
    console.log(`The chart currently ${p.tickVolume ? 'counts the live updates' : "shows the broker's own volume"} for ${p.label}: ${ok ? 'this matches the result, nothing to change.' : `this does NOT match the result, set tickVolume: ${counts} in providers/${p.id}.js.`}`);
  }
  process.exit(0);
} catch (e) {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
}
