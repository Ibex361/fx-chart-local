/* Step 2b: how far back is a source's history usable, per timeframe, and does its quality change over the years?
   Read-only; the source only (Exness is not needed). Run with the server stopped:
     node --env-file=.env tools/history-audit.mjs XAUUSD [--src oanda] [--from 1998]
   The symbol is the name on the source. --src is ctrader|oanda|capital|deriv (default ctrader). */
import { mkdirSync, writeFileSync } from 'node:fs';
import * as F from './feed-analysis.mjs';
import { parseArgs, build, needConfigured } from './sources.mjs';
import { waitReady } from './history.mjs';

const { argv, src: SRC, make, SYM } = parseArgs();
const fi = argv.indexOf('--from'), FROM = fi >= 0 ? +argv[fi + 1] : 1998, THIS = new Date().getUTCFullYear();
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STEP = { M1: 60, M5: 300, H1: 3600, H4: 14400, D1: 86400 };

const A = build(make, say);
needConfigured(A);

async function bars(tf, toMs, count) {
  for (let i = 0; ; i++) {
    try { await sleep(300); return await A.bars(SYM, tf, toMs, count); } catch (e) {
      if (i >= 3) return [];
      console.error(`  ${A.label} ${tf}: retry ${i + 1}/3 after: ${e.message}`);
      await sleep(1500 * (i + 1));
    }
  }
}

if (!Number.isInteger(FROM) || FROM < 1970) { console.error('--from needs a year, e.g. --from 1998'); process.exit(1); }

(async () => {
  await waitReady(A);
  if (!(await A.symbols()).includes(SYM)) throw new Error(`${A.label} has no symbol ${SYM}`);

  const rows = [];
  for (let y = FROM; y <= THIS; y++) {
    // Mid-year Wednesday 12:00 UTC: the newest bar before it must be close to it, or there is no data around then.
    const probe = Date.UTC(y, 5, 1), wk = probe + ((3 - new Date(probe).getUTCDay() + 7) % 7) * 86400000;
    const row = { year: y, present: {} };
    for (const tf of Object.keys(STEP)) {
      const b = await bars(tf, wk + 12 * 3600000, 1), t = b[0]?.time;
      row.present[tf] = t != null && wk / 1000 + 12 * 3600 - t <= STEP[tf] * (tf === 'D1' ? 4 : 3);
    }
    // One mid-week window of hourly bars (Mon-Fri week: Wed 00:00 to Thu 24:00 UTC = 48 bars expected)
    const w = (await bars('H1', wk + 48 * 3600000, 60)).filter((x) => x.time >= wk / 1000 && x.time < wk / 1000 + 48 * 3600);
    row.h1Week = F.windowStats(w, 3600);
    rows.push(row);
    say(y, Object.entries(row.present).map(([k, v]) => `${k}:${v ? 'yes' : 'no'}`).join(' '), `H1 bars ${row.h1Week.n}/48`,
      row.h1Week.n ? `flat ${(row.h1Week.flatFrac * 100).toFixed(0)}% range ${row.h1Week.medRangePct.toFixed(3)}% gap ${row.h1Week.maxGapSteps}` : '');
  }
  // First year each timeframe was seen (each year is probed once, so this is only exact to the year; H4 here is the source's own H4)
  const firstYear = Object.fromEntries(Object.keys(STEP).map((tf) => [tf, rows.find((r) => r.present[tf])?.year ?? null]));
  say('first year seen:', Object.entries(firstYear).map(([k, v]) => `${k} ${v ?? 'never'}`).join(', '));
  mkdirSync(new URL('../reports/', import.meta.url), { recursive: true });
  const f = `reports/history-audit-${SRC}-${SYM}-${new Date().toISOString().slice(0, 10)}.json`;
  writeFileSync(new URL('../' + f, import.meta.url), JSON.stringify({ source: SRC, symbol: SYM, generated: new Date().toISOString(), firstYear, rows }, null, 1));
  console.log('\nFull report:', f);
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
