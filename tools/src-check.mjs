/* Connectivity and name check for one source, no server needed. Shows whether it logs in, how many instruments it
   lists, whether a name exists (with close matches), and the first and last daily bar. Read-only.
     node --env-file=.env tools/src-check.mjs oanda XAUUSD
     node --env-file=.env tools/src-check.mjs capital US100
   First argument: ctrader|oanda|capital|deriv. Second (optional): a symbol to look for. */
import { SOURCES, build, needConfigured } from './sources.mjs';
import { history, waitReady } from './history.mjs';
import { norm } from '../providers/util.js';

const [id = '', name = ''] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!SOURCES[id.toLowerCase()]) { console.error(`Usage: src-check.mjs <${Object.keys(SOURCES).join('|')}> [SYMBOL]`); process.exit(1); }
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const P = build(SOURCES[id.toLowerCase()], say);
needConfigured(P);

(async () => {
  await waitReady(P);
  const syms = await P.symbols(), want = norm(name);
  say(`${P.label}: ready, ${syms.length} instruments, timeframes ${P.tfs.join(' ')}`);
  if (!want) return process.exit(0);
  const near = syms.filter((s) => s.includes(want) || want.includes(s) || s.startsWith(want.slice(0, 4))).slice(0, 15);
  if (!syms.includes(want)) { say(`no instrument named ${want}.`, near.length ? `Close names: ${near.join(', ')}` : 'No close names.'); return process.exit(0); }
  say(`${want} exists`);
  const d1 = await history(P, want, 'D1', 0, Math.floor(Date.now() / 1000), { maxCalls: 60 });
  say(d1.length ? `daily bars: ${d1.length}, from ${new Date(d1[0].time * 1000).toISOString().slice(0, 10)} to ${new Date(d1.at(-1).time * 1000).toISOString().slice(0, 10)}` : 'no daily bars returned');
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
