import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { createStore, dataDir, validBoard, SETTING_KEYS, MAX_DRAWINGS } from '../datastore.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'fxdata-'));
const throws400 = (fn) => assert.throws(fn, (e) => e.status === 400);

test('dataDir: DATA_DIR wins, otherwise a folder in the home directory (outside the repo)', () => {
  assert.equal(dataDir({ DATA_DIR: '/x/y' }), '/x/y');
  assert.equal(dataDir({}), join(homedir(), '.fx-chart'));
});

test('settings: empty at first, merged per key, revision counts up, survives a restart', () => {
  const d = tmp(), s = createStore(d);
  assert.deepEqual(s.getSettings(), { rev: 0, data: {} });
  assert.equal(s.putSettings({ ap: { a: 1 } }).rev, 1);
  s.putSettings({ asc: false });
  assert.deepEqual(s.getSettings(), { rev: 2, data: { ap: { a: 1 }, asc: false } });
  const again = createStore(d); // a new process
  assert.deepEqual(again.getSettings(), { rev: 2, data: { ap: { a: 1 }, asc: false } });
  const file = JSON.parse(readFileSync(join(d, 'settings.json'), 'utf8'));
  assert.equal(file.v, 1); assert.equal(file.rev, 2); assert.equal(typeof file.updated, 'number');
});

test('settings: only the known keys, with usable values', () => {
  const s = createStore(tmp());
  for (const k of SETTING_KEYS) s.putSettings({ [k]: [] });
  throws400(() => s.putSettings({ dbar: { x: 1 } })); // a per-device key
  throws400(() => s.putSettings({ ap: undefined }));
  throws400(() => s.putSettings({ ap: 'x'.repeat(1.1e6) }));
  throws400(() => s.putSettings({}));
  throws400(() => s.putSettings(null));
  throws400(() => s.putSettings([1]));
  const before = s.getSettings().rev;
  throws400(() => s.putSettings({ ap: 1, nope: 2 })); // all or nothing
  assert.equal(s.getSettings().rev, before);
});

test('drawings: one file per board; never saved is null, saved empty is []', () => {
  const d = tmp(), s = createStore(d);
  assert.equal(s.getDrawings('OANDA.EURUSD'), null);
  assert.equal(s.putDrawings('OANDA.EURUSD', [{ type: 'trend', pts: [] }]).rev, 1);
  assert.equal(s.putDrawings('OANDA.EURUSD', []).rev, 2);
  assert.deepEqual(s.getDrawings('OANDA.EURUSD'), { rev: 2, items: [] });
  s.putDrawings('OANDA.XAUUSD', [{ type: 'hline' }]);
  assert.deepEqual(readdirSync(join(d, 'drawings')).sort(), ['OANDA.EURUSD.json', 'OANDA.XAUUSD.json']);
  assert.equal(s.getDrawings('OANDA.GBPUSD'), null);
});

test('drawings: bad symbols (path tricks included) and bad bodies are refused', () => {
  const s = createStore(tmp());
  for (const sym of ['', '../x', 'eurusd', 'EUR/USD', 'A'.repeat(41), 'EUR USD', null, undefined, 5]) {
    assert.equal(validBoard(sym), false);
    throws400(() => s.putDrawings(sym, []));
    throws400(() => s.getDrawings(sym));
  }
  throws400(() => s.putDrawings('OANDA.EURUSD', 'x'));
  throws400(() => s.putDrawings('OANDA.EURUSD', [1]));
  throws400(() => s.putDrawings('OANDA.EURUSD', [{ pts: [] }])); // no type
  throws400(() => s.putDrawings('OANDA.EURUSD', Array.from({ length: MAX_DRAWINGS + 1 }, () => ({ type: 't' }))));
  assert.equal(s.putDrawings('OANDA.EURUSD', Array.from({ length: MAX_DRAWINGS }, () => ({ type: 't' }))).rev, 1);
});

test('a file that cannot be read is moved aside, not overwritten', () => {
  const d = tmp(), logs = [];
  writeFileSync(join(d, 'settings.json'), '{ half a file');
  const s = createStore(d, { log: (m) => logs.push(m), now: () => 42 });
  assert.deepEqual(s.getSettings(), { rev: 0, data: {} });
  assert.ok(existsSync(join(d, 'settings.json.corrupt-42')));
  assert.match(logs[0], /unreadable/);
  s.putSettings({ ap: 1 });
  assert.equal(readFileSync(join(d, 'settings.json.corrupt-42'), 'utf8'), '{ half a file'); // still there
  // an unknown format counts as unreadable too
  mkdirSyncDrawings(d, 'OANDA.EURUSD', JSON.stringify({ v: 99, rev: 1, data: [] }));
  assert.equal(s.getDrawings('OANDA.EURUSD'), null);
});
function mkdirSyncDrawings(d, sym, text) { writeFileSync(join(d, 'drawings', `${sym}.json`), text); }

test('writeAtomic leaves no temporary file behind', () => {
  const d = tmp(), s = createStore(d);
  s.writeAtomic(s.path('alerts.json'), '[1]');
  s.putSettings({ ap: 1 });
  assert.equal(readFileSync(s.path('alerts.json'), 'utf8'), '[1]');
  assert.ok(!readdirSync(d).some((f) => f.endsWith('.tmp')));
});

test('migrate copies the old files once, never over a newer copy, and leaves the old ones', () => {
  const from = tmp(), to = tmp(), s = createStore(to);
  writeFileSync(join(from, 'alerts.json'), '[1]');
  writeFileSync(join(from, 'warm.json'), 'old');
  writeFileSync(join(to, 'warm.json'), 'new');
  assert.deepEqual(s.migrate(from, ['alerts.json', 'alerts-log.json', 'warm.json']), ['alerts.json']);
  assert.equal(readFileSync(join(to, 'alerts.json'), 'utf8'), '[1]');
  assert.equal(readFileSync(join(to, 'warm.json'), 'utf8'), 'new');
  assert.ok(existsSync(join(from, 'alerts.json')));
  assert.deepEqual(s.migrate(from, ['alerts.json']), []); // second start: nothing to do
});

test('boards: the same symbol on two sources are two files; a bare symbol is not a board', () => {
  const d = tmp(), s = createStore(d);
  for (const id of ['EXNESS.XAUUSD', 'OANDA.XAUUSD', 'EXNESS_CTRADER.XAUUSD']) assert.ok(validBoard(id), id);
  for (const id of ['', 'XAUUSD', '.XAUUSD', 'OANDA.', 'oanda.XAUUSD', 'A.B.C', '../XAUUSD', 'OANDA/XAUUSD', 'A'.repeat(31) + '.X', null]) assert.ok(!validBoard(id), String(id));
  s.putDrawings('EXNESS.XAUUSD', [{ type: 'hline' }]);
  s.putDrawings('OANDA.XAUUSD', [{ type: 'trend' }, { type: 'trend' }]);
  assert.deepEqual(s.getDrawings('EXNESS.XAUUSD').items, [{ type: 'hline' }]);
  assert.deepEqual(s.getDrawings('OANDA.XAUUSD').items.length, 2);
  assert.equal(s.getDrawings('OANDA.EURUSD'), null);
  throws400(() => s.putDrawings('../x.XAUUSD', []));
});

test('listDrawings: every board that has drawings, any symbol or source; empty boards and stray files left out', () => {
  let t = 100;
  const d = tmp(), s = createStore(d, { now: () => ++t });
  s.putDrawings('EXNESS.USTEC', [{ type: 'hline' }, { type: 'hline' }, { type: 'rect' }]);
  s.putDrawings('OANDA.XAUUSD', []); // saved empty
  s.putDrawings('EXNESS_CTRADER.NAS100USD', [{ type: 'trend' }]);
  writeFileSync(join(d, 'drawings', 'notes.txt'), 'x');
  const l = s.listDrawings();
  assert.deepEqual(l.map((b) => [b.id, b.src, b.sym]), [['EXNESS_CTRADER.NAS100USD', 'EXNESS_CTRADER', 'NAS100USD'], ['EXNESS.USTEC', 'EXNESS', 'USTEC']]); // newest first
  assert.deepEqual(l[1].types, { hline: 2, rect: 1 }); assert.equal(l[1].count, 3);
});

test('start: old shared drawing files and the adoption record are deleted; per-source boards stay', () => {
  const d = tmp();
  createStore(d).putDrawings('OANDA.XAUUSD', [{ type: 'hline' }]);
  const file = (n) => join(d, 'drawings', n);
  writeFileSync(file('XAUUSD.json'), '{"v":1,"rev":1,"updated":1,"data":[{"type":"fib"}]}');
  writeFileSync(join(d, 'settings.json'), '{"v":1,"rev":3,"updated":1,"data":{"asc":true,"drclaim":{"XAUUSD":"OANDA.XAUUSD"}}}');
  const s = createStore(d);
  assert.ok(!existsSync(file('XAUUSD.json')));
  assert.ok(existsSync(file('OANDA.XAUUSD.json')));
  assert.deepEqual(s.getSettings().data, { asc: true });
});
