/* Finds out what Exness's candle "volume" means, so we know how the live chart should treat it.
   Part 1 (works any time): describes the volumes of the newest stored M1 bars.
   Part 2 (needs an open market): counts live ticks for a few full minutes, the same way the chart does, then
   compares each minute with the volume Exness stores for it.
   Usage: npm run exness-volume -- XAUUSD            (default: 3 full minutes, about 5 minutes in all)
          npm run exness-volume -- XAUUSD --minutes 5
   Paste the whole output back; the last lines say which case it is. */
import exness from '../providers/exness.js';
import { norm } from '../providers/util.js';
import { describeVolumes, compareVolumes } from './volume-analysis.mjs';

const argv = process.argv.slice(2), mi = argv.indexOf('--minutes');
const MINS = Math.min(10, Math.max(1, Math.round(+(mi >= 0 ? argv[mi + 1] : 3)) || 3));
const SYM = norm(argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--minutes') || 'XAUUSD');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hhmm = (sec) => new Date(sec * 1000).toISOString().slice(11, 16) + ' UTC';
const minuteOf = (ms) => Math.floor(ms / 60000) * 60; // seconds

process.env.EXNESS_RAW = '1'; // the provider then prints a few candles exactly as Exness sent them
const ticks = new Map(); // minute start (s) -> ticks counted
let total = 0;
const p = exness({
  env: process.env, status() {}, log: (...a) => console.log(...a),
  // counted exactly like the server and the chart do: broker tick time if it is plausibly "now", else arrival time
  emit: (sym, b, a, ts) => {
    if (sym !== SYM) return;
    const now = Date.now(), t = Math.abs(ts - now) < 120000 ? ts : now, m = minuteOf(t);
    ticks.set(m, (ticks.get(m) || 0) + 1); total++;
  },
});
if (!p.configured) { console.error('Exness is not set up in .env'); process.exit(1); }
p.start();
for (let i = 0; i < 120 && !p.ready(); i++) await sleep(500);
if (!p.ready()) { console.error('Exness did not become ready in 60 s'); process.exit(1); }

console.log(`\n=== Part 1: stored M1 volumes for ${SYM} ===`);
const hist = await p.bars(SYM, 'M1', Date.now(), 60);
if (!hist.length) { console.log('No M1 bars came back.'); process.exit(1); }
const d = describeVolumes(hist);
console.log(`${d.n} bars, volume min ${d.min} / typical ${d.median} / max ${d.max}, zeros: ${d.zeros}, all whole numbers: ${d.allInteger ? 'yes' : 'NO (has decimals)'}`);
console.log('newest bars: ' + hist.slice(-5).map((b) => `${hhmm(b.time)} v=${b.volume}`).join(' | '));

console.log(`\n=== Part 2: live ticks vs stored volume (${MINS} full minutes) ===`);
p.watch(SYM);
const start = Date.now(), firstFull = minuteOf(start) + 60; // first minute we see from its very beginning
const endAt = (firstFull + MINS * 60) * 1000 + 8000;         // plus a margin so Exness has closed the last bar
console.log(`Listening until about ${hhmm(endAt / 1000)}. Keep this running; do not close Termux.`);
let shown = 0;
while (Date.now() < endAt) {
  await sleep(1000);
  const el = Math.round((Date.now() - start) / 1000);
  if (el === 20 && total === 0) {
    console.log('No ticks in 20 s: the market is probably closed. Part 1 above still has the stored volumes.');
    console.log('Run this again when the market is open (for example gold on a weekday).');
    process.exit(0);
  }
  if (el - shown >= 30) { shown = el; console.log(`  ${el} s, ${total} ticks so far`); }
}
p.unwatch(SYM);

const bars = new Map((await p.bars(SYM, 'M1', Date.now(), MINS + 10)).map((b) => [b.time, b]));
const rows = [];
for (let k = 0; k < MINS; k++) {
  const minute = firstFull + k * 60;
  rows.push({ minute, ticks: ticks.get(minute) || 0, volume: bars.get(minute)?.volume });
}
console.log('\nminute        our ticks   Exness volume   volume/ticks');
for (const r of rows) {
  const ratio = r.ticks > 0 && r.volume > 0 ? (r.volume / r.ticks).toFixed(2) : '-';
  console.log(`${hhmm(r.minute)}   ${String(r.ticks).padStart(9)}   ${String(r.volume ?? 'missing').padStart(13)}   ${String(ratio).padStart(12)}`);
}
const v = compareVolumes(rows);
console.log(`\nVERDICT: ${v.verdict}${v.ratio ? ` (typical volume/ticks = ${v.ratio}, biggest swing between minutes = ${v.spread.toFixed(2)}x)` : ''}`);
console.log(v.text);
process.exit(0);
