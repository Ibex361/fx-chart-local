import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';
import '../public/objtree.js';
import '../public/drawfile.js';

const D = globalThis.Drawings, F = globalThis.DrawFile;
const line = () => D.make('hline', [{ t: 1000, p: 1.5 }]);

test('a file round trip keeps drawings; bad entries are counted; replay group survives import', () => {
  const d = line(); d.grp = [{ id: 'greplay', name: 'Bar replay' }];
  const got = F.parse(JSON.stringify(F.pack('OANDA.XAUUSD', [d, { type: 'nope' }])), {});
  assert.equal(got.invalid, 1);
  assert.deepEqual(got.board, { src: 'OANDA', sym: 'XAUUSD' });
  assert.equal(D.mergeImport([], got.items, {}).added[0].grp[0].id, 'greplay');
});

test('foreign or broken files are refused', () => {
  for (const text of ['x', '{}', '{"format":"fx-chart-drawings","version":2,"items":[]}']) assert.ok(F.parse(text, {}).error);
});
