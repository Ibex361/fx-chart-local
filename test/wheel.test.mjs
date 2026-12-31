import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const mod = { exports: {} }; // the page script, loaded as pickers.test.mjs loads its own
new Function('module', readFileSync(new URL('../public/wheel.js', import.meta.url), 'utf8'))(mod);
const { hit, note, recents, TF, R0, R1, R2 } = mod.exports;
const at = (r, a) => hit(r * Math.sin(a * Math.PI / 180), -r * Math.cos(a * Math.PI / 180));

test('timeframes sit at fixed clock positions', () => {
  TF.forEach((_, i) => assert.deepEqual(at((R1 + R2) / 2, i * 30), { k: 'tf', i }));
  assert.deepEqual(at(R2 - 1, 346), { k: 'tf', i: 0 });
});
test('actions, centre and outside', () => {
  [0, 1, 2, 3, 4, 5].forEach((i) => assert.deepEqual(at((R0 + R1) / 2, i * 60), { k: 'act', i }));
  assert.deepEqual(at(R0 - 1, 90), { k: 'hub' });
  assert.equal(at(R2 + 20, 90), null);
});

test('recent places never repeat the chart, the previous chart or a favourite, and stay put', () => {
  const favs = ['x|F'];
  let h = {};
  const see = (sym) => { h = note(h, { src: 'x', sym, tf: 'M5' }); h.shown = recents(h, favs); return h.shown; };
  see('A'); see('B'); see('F'); see('C');
  assert.deepEqual(see('D'), ['x|A', 'x|B']); // D is on screen, C is the way back, F is a favourite
  assert.deepEqual(see('B'), ['x|A', 'x|C']); // C takes the place B left; A does not move
  assert.equal(h.prev.sym, 'D');
});
