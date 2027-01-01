// Lists every instrument of each set-up broker and shows which broker covers each Exness symbol.
// node --env-file=.env tools/instruments.mjs [--order oanda,capital,ctrader]
import { mkdirSync, writeFileSync } from 'node:fs';
import { SOURCES, build } from './sources.mjs';
import exness from '../providers/exness.js';
import '../public/symbol-map.js';
import '../public/screener.js';

const { chain, match, ORDER } = globalThis.Screener;
const i = process.argv.indexOf('--order'), order = i > 0 ? process.argv[i + 1].split(',') : ORDER;
const lists = {};
mkdirSync('reports', { recursive: true });
for (const [id, make] of Object.entries({ ...SOURCES, exness })) {
  const p = build(make, () => {});
  if (!p.configured) { console.log(`${id}: not set up`); continue; }
  try {
    p.start();
    for (const end = Date.now() + 30000; !p.ready();) { if (Date.now() > end) throw new Error('no connection in 30 s'); await new Promise((r) => setTimeout(r, 250)); }
    const names = await p.symbols(true);
    lists[id] = new Set(names);
    writeFileSync(`reports/instruments-${id}.txt`, names.join('\n') + '\n');
    console.log(`${id}: ${names.length} instruments`);
  } catch (e) { console.log(`${id}: ${e.message}`); }
}
if (lists.exness) {
  const rows = [...lists.exness].map((s) => [s, chain(s, order, lists)[0]]);
  /* The full map: one row per Exness symbol, every broker's name for it, and which one the screener reads. */
  const ids = Object.keys(SOURCES).filter((id) => lists[id]);
  const table = rows.map(([s, c]) => [s, ...ids.map((id) => match(s, id, lists[id]) || ''), c.src]);
  writeFileSync('reports/screener-map.csv', [['exness', ...ids, 'reads'], ...table].map((r) => r.join(',')).join('\n') + '\n');
  for (const id of [...order, 'exness']) console.log(`read from ${id}: ${rows.filter(([, c]) => c.src === id).length}`);
  console.log('Exness only:', rows.filter(([, c]) => c.src === 'exness').map(([s]) => s).join(' ') || 'none');
}
process.exit(0);
