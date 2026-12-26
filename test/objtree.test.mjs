import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/drawings.js';
import '../public/objtree.js';

const T = globalThis.ObjTree, D = globalThis.Drawings;
const mk = (id, extra) => ({ id, ...extra });
const ids = (l) => l.map((d) => d.id);
const view = (tree) => tree.map((n) => (n.t === 'g' ? { [n.name]: view(n.kids) } : n.id));
const SRC = ['$s', 'ema'];

test('tree lists the front-most object first and drawings default above every source', () => {
  const tree = T.build([mk('a'), mk('b')], SRC);
  assert.deepEqual(view(tree), ['b', 'a', 'ema', '$s']);
});

test('below puts a drawing directly beneath that source; an unknown source means on top', () => {
  const tree = T.build([mk('a', { below: '$s' }), mk('b', { below: 'ema' }), mk('c', { below: 'gone' })], SRC);
  assert.deepEqual(view(tree), ['c', 'ema', 'b', '$s', 'a']);
  const back = T.flatten(tree);
  assert.deepEqual(ids(back.items), ['a', 'b', 'c']);
  assert.deepEqual(back.sources, SRC);
  assert.deepEqual(back.items.map((d) => d.below), ['$s', 'ema', undefined]);
});

test('nested groups survive a round trip and stay together', () => {
  const g1 = { id: 'g1', name: 'Week' }, g2 = { id: 'g2', name: 'Levels' };
  const items = [mk('a', { grp: [g1, g2] }), mk('x'), mk('b', { grp: [g1] })];
  const tree = T.build(items, SRC);
  assert.deepEqual(view(tree), ['x', { Week: ['b', { Levels: ['a'] }] }, 'ema', '$s']);
  const back = T.flatten(tree);
  assert.deepEqual(ids(back.items), ['a', 'b', 'x']);
  assert.deepEqual(back.items[0].grp, [g1, g2]);
});

test('move reorders, goes into groups, drops emptied groups, and keeps sources at the root', () => {
  const tree = T.build([mk('a'), mk('b'), mk('c', { grp: [{ id: 'g', name: 'G' }] })], SRC);
  assert.equal(T.move(tree, ['a'], 'b', 'before'), true);
  assert.deepEqual(view(tree), [{ G: ['c'] }, 'a', 'b', 'ema', '$s']);
  assert.equal(T.move(tree, ['b'], 'g', 'into'), true);
  assert.deepEqual(view(tree), [{ G: ['b', 'c'] }, 'a', 'ema', '$s']);
  assert.equal(T.move(tree, ['ema'], 'g', 'into'), false);
  assert.equal(T.move(tree, ['ema'], 'c', 'before'), false);
  assert.equal(T.move(tree, ['g'], 'c', 'before'), false); // into itself
  assert.equal(T.move(tree, ['b', 'c'], '$s', 'after'), true);
  assert.deepEqual(view(tree), ['a', 'ema', '$s', 'b', 'c']);
  assert.deepEqual(T.flatten(tree).items.map((d) => [d.id, d.below, d.grp]), [['c', '$s', undefined], ['b', '$s', undefined], ['a', undefined, undefined]]);
});

test('moving a series changes the source order', () => {
  const tree = T.build([mk('a')], SRC);
  assert.equal(T.move(tree, ['$s'], 'ema', 'before'), true);
  assert.deepEqual(T.flatten(tree).sources, ['ema', '$s']);
});

test('visual order: front, forward, backward, back', () => {
  const make = () => T.build([mk('c'), mk('b'), mk('a')], ['$s']);
  const run = (sel, op) => { const t = make(); T.order(t, sel, op); return view(t); };
  assert.deepEqual(run(['c'], 'front'), ['c', 'a', 'b', '$s']);
  assert.deepEqual(run(['c'], 'forward'), ['a', 'c', 'b', '$s']);
  assert.deepEqual(run(['a'], 'backward'), ['b', 'a', 'c', '$s']);
  assert.deepEqual(run(['a'], 'back'), ['b', 'c', '$s', 'a']);
  assert.deepEqual(run(['a', 'b'], 'backward'), ['c', 'a', 'b', '$s']);
  assert.equal(T.order(make(), ['a'], 'front'), false);
});

test('group takes the place of the front-most selection; ungroup restores', () => {
  const tree = T.build([mk('d'), mk('c'), mk('b'), mk('a')], ['$s']);
  const g = T.group(tree, ['c', 'a'], T.nextName(tree), 'g1');
  assert.equal(g.name, 'Group 1');
  assert.deepEqual(view(tree), [{ 'Group 1': ['a', 'c'] }, 'b', 'd', '$s']);
  assert.equal(T.nextName(tree), 'Group 2');
  T.group(tree, ['g1', 'd'], 'Outer', 'g2');
  assert.deepEqual(view(tree), [{ Outer: [{ 'Group 1': ['a', 'c'] }, 'd'] }, 'b', '$s']);
  assert.equal(T.ungroup(tree, 'g2'), true);
  assert.deepEqual(view(tree), [{ 'Group 1': ['a', 'c'] }, 'd', 'b', '$s']);
  assert.equal(T.group(tree, ['$s'], 'x'), null);
});

test('picked ignores rows already inside a selected group', () => {
  const tree = T.build([mk('a', { grp: [{ id: 'g', name: 'G' }] }), mk('b')], ['$s']);
  assert.deepEqual(T.picked(tree, ['a', 'g', 'b']).map((n) => n.id), ['b', 'g']);
});

test('rows hide the children of closed groups', () => {
  const tree = T.build([mk('a', { grp: [{ id: 'g', name: 'G' }] })], ['$s']);
  assert.deepEqual(T.rows(tree, new Set()).map((r) => [r.n.id, r.depth]), [['g', 0], ['a', 1], ['$s', 0]]);
  assert.deepEqual(T.rows(tree, new Set(['g'])).map((r) => r.n.id), ['g', '$s']);
});

test('visibility presets relative to a 15 minute chart', () => {
  const v = (k) => T.visPreset(k, 'minutes', 15, D.VIS_UNITS);
  assert.equal(v('all'), null);
  const only = D.cleanVis(v('current')), up = D.cleanVis(v('above')), down = D.cleanVis(v('below'));
  const on = (vis) => [300, 900, 1800, 3600].map((s) => D.visibleOn(vis, s));
  assert.deepEqual(on(only), [false, true, false, false]);
  assert.deepEqual(on(up), [false, true, true, true]);
  assert.deepEqual(on(down), [true, true, false, false]);
});

test('sanitize keeps hide, below and the group path; imported groups get new ids', () => {
  const d = D.make('hline', [{ t: 1, p: 1 }]);
  Object.assign(d, { hide: true, below: '$s', grp: [{ id: 'g', name: 'G' }] });
  const back = D.sanitize(JSON.parse(JSON.stringify(d)), {});
  assert.deepEqual([back.hide, back.below, back.grp], [true, '$s', [{ id: 'g', name: 'G' }]]);
  const r = D.mergeImport([], [d], {});
  assert.notEqual(r.added[0].grp[0].id, 'g');
  assert.equal(r.added[0].below, undefined); // another chart's indicators mean nothing here
});

test('replay drawings collect in one ordinary group that follows moves and its place in the stack', () => {
  const a = T.join([], mk('a'));
  assert.deepEqual(a.grp, [{ id: 'greplay', name: 'Bar replay' }]);
  const moved = mk('a', { grp: [{ id: 'g1', name: 'Week' }, { id: 'greplay', name: 'Bar replay' }, { id: 'g2', name: 'Sub' }], below: '$s' });
  const b = T.join([moved], mk('b'));
  assert.deepEqual(b.grp, moved.grp.slice(0, 2));
  assert.equal(b.below, '$s');
  assert.deepEqual(view(T.build([moved, b], SRC)), ['ema', '$s', { Week: [{ 'Bar replay': ['b', { Sub: ['a'] }] }] }]);
});

test('the replay group keeps its name; other groups keep theirs', () => {
  const path = T.cleanPath([{ id: 'g1', name: 'Week' }, { id: T.REPLAY.id, name: 'Other' }]);
  assert.deepEqual(path.map((g) => g.name), ['Week', 'Bar replay']);
});

test('positions collect in their own ordinary folder, which an import does not duplicate', () => {
  const a = T.join([], mk('a'), T.POSITIONS);
  const moved = mk('a', { grp: [{ id: 'g1', name: 'Week' }, { ...T.POSITIONS }] });
  assert.equal(T.cleanPath([{ id: T.POSITIONS.id, name: 'Trades' }])[0].name, 'Positions');
  assert.deepEqual(a.grp, [T.POSITIONS]);
  assert.deepEqual(T.join([moved], mk('b'), T.POSITIONS).grp, moved.grp);
  assert.equal(T.remap([a])[0].grp[0].id, T.POSITIONS.id);
});
