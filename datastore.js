import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

/* The one place the server keeps what the person creates: settings, drawings, alerts, watchlists.
   The folder is DATA_DIR (default ~/.fx-chart), outside the repo, so a re-clone or `git clean` cannot delete it.
     settings.json          { v, rev, updated, data: { <key>: <value> } }   appearance, templates, indicators, drawing prefs ...
     drawings/<BOARD>.json  { v, rev, updated, data: [ drawing, ... ] }      one file per board = one symbol on one source
                            (OANDA.XAUUSD.json); the older one-per-symbol files (XAUUSD.json) are still read, see drawings.js
   Every write goes to a temporary file first and is then renamed over the real one, so a crash never leaves half a file.
   A file that cannot be read is renamed aside (never overwritten silently) and the store starts empty for it. */

export const FORMAT = 1;
/* Settings that follow the person across devices. Panel positions, sort orders and the last chart stay in the browser. */
export const SETTING_KEYS = Object.freeze(['ap', 'apt', 'ind', 'asc', 'dopt', 'dfav', 'ddef', 'favs', 'tree', 'scr']);
export const MAX_DRAWINGS = 300; // per board, as the page already caps them
const MAX_BYTES = 1e6; // one value / one symbol's drawings
const BOARD = /^([A-Z0-9_]{1,30})\.([A-Z0-9]{1,40})$/; // SOURCE.SYMBOL

export const dataDir = (env = process.env) => (env.DATA_DIR ? resolve(env.DATA_DIR) : join(homedir(), '.fx-chart'));
export const validBoard = (s) => typeof s === 'string' && BOARD.test(s);

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function createStore(dir, { log = () => {}, now = Date.now } = {}) {
  mkdirSync(join(dir, 'drawings'), { recursive: true });
  const path = (...p) => join(dir, ...p);

  function writeAtomic(file, text) {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  }
  function readDoc(file) {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try {
      const o = JSON.parse(text);
      if (!plain(o) || o.v !== FORMAT || !Number.isInteger(o.rev) || !('data' in o)) throw new Error('unknown format');
      return o;
    } catch (e) {
      const aside = `${file}.corrupt-${now()}`;
      try { renameSync(file, aside); } catch {}
      log(`${file} unreadable (${e.message}); moved to ${aside}, starting empty`);
      return null;
    }
  }
  const writeDoc = (file, data, rev) => writeAtomic(file, JSON.stringify({ v: FORMAT, rev, updated: now(), data }));

  /* ---------- settings ---------- */
  const sFile = path('settings.json');
  let settings = readDoc(sFile) || { rev: 0, data: {} };
  if (!plain(settings.data)) settings = { rev: 0, data: {} };

  const getSettings = () => ({ rev: settings.rev, data: settings.data });
  /* Merge the given keys (last write wins per key). Throws status 400 for an unknown key or an oversized value. */
  function putSettings(set) {
    if (!plain(set)) throw bad('Bad settings');
    const keys = Object.keys(set);
    if (!keys.length) throw bad('No settings');
    for (const k of keys) {
      if (!SETTING_KEYS.includes(k)) throw bad(`Unknown setting ${k}`);
      const s = JSON.stringify(set[k]);
      if (s === undefined || s.length > MAX_BYTES) throw bad(`Bad value for ${k}`);
    }
    const data = { ...settings.data };
    for (const k of keys) data[k] = set[k];
    const rev = settings.rev + 1;
    writeDoc(sFile, data, rev);
    settings = { rev, data };
    return { rev, keys };
  }

  /* ---------- drawings ---------- */
  /* Older versions kept one set per symbol for every source (drawings/<SYMBOL>.json). Drawings are per source now, so those
     files are deleted, along with the record of which board had adopted each. */
  const old = readdirSync(path('drawings')).filter((f) => /^[A-Z0-9]{1,40}\.json$/.test(f));
  for (const f of old) try { unlinkSync(path('drawings', f)); } catch (e) { log(`could not delete ${f}: ${e.message}`); }
  if (old.length) log(`deleted old shared drawings: ${old.join(', ')}`);
  if ('drclaim' in settings.data) {
    const { drclaim, ...data } = settings.data;
    settings = { rev: settings.rev + 1, data };
    writeDoc(sFile, data, settings.rev);
  }

  const dFile = (board) => { if (!validBoard(board)) throw bad('Bad symbol'); return path('drawings', `${board}.json`); };
  /* null when this board has never been saved (different from saved empty: [] ) */
  function getDrawings(board) {
    const d = readDoc(dFile(board));
    return d && Array.isArray(d.data) ? { rev: d.rev, items: d.data } : null;
  }
  /* Every board that holds drawings, any symbol or source: [{ id, src, sym, count, types, updated }] newest first. A person may
     want OANDA's NAS100USD drawings on Exness's USTEC, so the import dialog is not limited to one ticker. `types` counts drawings
     per tool so the dialog can say what is in each. */
  function listDrawings() {
    const out = [];
    for (const f of readdirSync(path('drawings'))) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -5), m = BOARD.exec(id);
      if (!m) continue;
      const d = readDoc(path('drawings', f));
      if (!d || !Array.isArray(d.data) || !d.data.length) continue;
      const types = {};
      for (const x of d.data) if (x && typeof x.type === 'string') types[x.type] = (types[x.type] || 0) + 1;
      out.push({ id, src: m[1], sym: m[2], count: d.data.length, types, updated: d.updated || 0 });
    }
    return out.sort((a, b) => b.updated - a.updated);
  }
  function putDrawings(board, items) {
    const file = dFile(board);
    if (!Array.isArray(items) || items.length > MAX_DRAWINGS || !items.every((d) => plain(d) && typeof d.type === 'string')) throw bad('Bad drawings');
    if (JSON.stringify(items).length > MAX_BYTES) throw bad('Drawings too large');
    const prev = readDoc(file);
    const rev = (prev ? prev.rev : 0) + 1;
    writeDoc(file, items, rev);
    return { rev };
  }

  /* ---------- files kept in their own format (alerts, watchlists, warm start) ---------- */
  /* Copy files an older version kept next to the code into the data folder, only where the new copy does not exist.
     The old ones are left in place. */
  function migrate(fromDir, names) {
    const moved = [];
    for (const n of names) {
      const from = join(fromDir, n), to = path(n);
      if (existsSync(from) && !existsSync(to)) { try { copyFileSync(from, to); moved.push(n); } catch (e) { log(`could not copy ${n}: ${e.message}`); } }
    }
    if (moved.length) log(`copied ${moved.join(', ')} into ${dir}`);
    return moved;
  }

  return { dir, path, writeAtomic, getSettings, putSettings, getDrawings, listDrawings, putDrawings, migrate };
}
