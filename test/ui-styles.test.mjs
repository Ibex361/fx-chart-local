/* Every module's style block is global once it is added to the page, and most are added on first open. A rule that starts
   with a bare class therefore also restyles another window that happens to use the same name (the Indicators badge once
   turned the Object tree's icons into blue blocks). This reads the sources and fails on such a shared name. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../public/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const src = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));

/* class names that start a rule with nothing in front of them: ".name{", ".name:hover .x{", "}.name," */
const bare = (css) => new Set([...css.replace(/\/\*[\s\S]*?\*\//g, ' ').matchAll(/(?:^|[}{,`'])\s*\.([a-z][\w-]*)(?=[^{}();=]*\{[^{}]*:)/gim)].map((m) => m[1]));
/* class names a module puts on elements */
const used = (js) => {
  const out = new Set();
  for (const re of [/class=\\?"([^"$<>\\]*)/g, /\bel\('[\w-]+',\s*[`']([\w -]+)/g, /className\s*=\s*[`']([\w -]+)/g, /classList\.(?:add|toggle)\('([\w-]+)'/g]) {
    for (const m of js.matchAll(re)) for (const c of m[1].split(/\s+/)) if (c) out.add(c);
  }
  return out;
};

test('the check sees a clash', () => {
  assert.ok(bare('.ic{color:red}').has('ic'));
  assert.ok(!bare('.ot-row .ic{color:red}').has('ic'));
  assert.ok(used("el('span', 'ic')").has('ic'));
});

test('no module styles a bare class that another module also uses', () => {
  /* shared on purpose: hooks that mark a floating control as not part of the chart, and the indicator rows (.ir), whose
     text Settings hides from appearance-ui.js */
  const shared = new Set(['al-ui', 'dw-ui', 'ev-ui', 'ir']);
  const clashes = [];
  for (const a of files) for (const name of bare(src[a])) {
    if (shared.has(name)) continue;
    const others = files.filter((b) => b !== a && !(a === 'drawings-ui.js' && b === 'drawfile.js') && used(src[b]).has(name)); // drawfile.js is that module's lazy part: it shares its dialog styles
    if (others.length) clashes.push(`.${name}: styled in ${a}, also used in ${others.join(', ')}`);
  }
  assert.deepEqual(clashes, []);
});
