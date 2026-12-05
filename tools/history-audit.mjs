/* Step 2b: how far back is the cTrader history usable, per timeframe, and does its quality change over the years?
   Read-only; cTrader only (Exness is not needed). Run with the server stopped:
     node --env-file=.env tools/history-audit.mjs XAUUSD [--from 1998] */
import { mkdirSync, writeFileSync } from 'node:fs';
import ctrader from '../providers/ctrader.js';
import { norm } from '../providers/util.js';
import * as F from './feed-analysis.mjs';

const argv = process.argv.slice(2), SYM = norm(argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--')) || 'XAUUSD');
const fi = argv.indexOf('--from'), FROM = fi >= 0 ? +argv[fi + 1] : 1998, THIS = new Date().getUTCFullYear();
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STEP = { M1: 60, M5: 300, H1: 3600, D1: 86400 };

const A = ctrader({ env: process.env, emit() {}, status() {}, log: say });
if (!A.configured) { console.error('cTrader is not set up in .env'); process.exit(1); }

async function bars(tf, toMs, count) {
  for (let i = 0; ; i++) {
    try { await sleep(300); return await A.bars(SYM, tf, toMs, count); } catch (e) {
      if (i >= 3) return [];
      await sleep(1500 * (i + 1));
    }
  }
}

if (!Number.isInteger(FROM) || FROM < 1970) { console.error('--from needs a year, e.g. --from 1998'); process.exit(1); }

(async () => {
  A.start();
  for (let i = 0; i < 120 && !A.ready(); i++) await sleep(500);
  if (!A.ready()) throw new Error('cTrader did not become ready');
  if (!(await A.symbols()).includes(SYM)) throw new Error(`cTrader has no symbol ${SYM}`);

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
  mkdirSync(new URL('../reports/', import.meta.url), { recursive: true });
  const f = `reports/history-audit-${SYM}-${new Date().toISOString().slice(0, 10)}.json`;
  writeFileSync(new URL('../' + f, import.meta.url), JSON.stringify({ symbol: SYM, generated: new Date().toISOString(), rows }, null, 1));
  console.log('\nFull report:', f);
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
