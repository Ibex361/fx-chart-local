/* Prints what the Exness API really sends for a candle, so you can see which fields exist (for example volume).
   Usage: npm run exness-raw -- XAUUSD   (the market can be closed: the newest candles from before the break are shown) */
import exness from '../providers/exness.js';
import { build, needConfigured } from './sources.mjs';
import { norm } from '../providers/util.js';

const sym = norm(process.argv[2] || 'XAUUSD'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.env.EXNESS_RAW = '1';
const p = build(exness, (...a) => console.log(...a));
needConfigured(p);
p.start();
for (let i = 0; i < 60 && !p.ready(); i++) await sleep(500);
if (!p.ready()) { console.error('Exness did not become ready in 30 s'); process.exit(1); }
for (const tf of ['M5', 'H1']) {
  const bars = await p.bars(sym, tf, Date.now(), 3);
  console.log(`${tf}: ${bars.length} bars parsed; our project's code keeps volume = ${bars.at(-1)?.volume}`);
}
console.log('Look for a volume field in the "as sent" lines above. If there is none, the API gives no volume.');
process.exit(0);
