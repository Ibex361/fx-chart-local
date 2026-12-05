/* Shared by the measuring tools: which source is being compared with Exness. No source is special: cTrader is only
   the default when --src is left out.
     --src ctrader|oanda|capital|deriv     the source (default ctrader)
     --as NAME                             the instrument's name on that source (--ct is the old spelling) */
import ctrader from '../providers/ctrader.js';
import oanda from '../providers/oanda.js';
import capital from '../providers/capital.js';
import deriv from '../providers/deriv.js';
import { norm } from '../providers/util.js';

export const SOURCES = { ctrader, oanda, capital, deriv };

export function parseArgs(argv = process.argv.slice(2)) {
  const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const pos = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
  const src = String(opt('src', 'ctrader')).toLowerCase();
  if (!SOURCES[src]) { console.error(`Unknown --src ${src}. Choose one of: ${Object.keys(SOURCES).join(', ')}`); process.exit(1); }
  const SYM = norm(pos[0] || 'XAUUSD');
  return { argv, opt, pos, src, make: SOURCES[src], SYM, SYM_A: norm(opt('as', opt('ct', SYM))), SYM_B: norm(opt('ex', SYM)) };
}

/* Build a provider for a tool run (no server): quiet ticks, logging to the screen. */
export const build = (make, log) => make({ env: process.env, emit() {}, status() {}, log });

export function needConfigured(...ps) {
  for (const p of ps) if (!p.configured) { console.error(`${p.label} is not set up in .env`); process.exit(1); }
}
