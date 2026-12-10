import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fail } from './providers/util.js';

/* Fast start, server side. Two small pieces used by server.js:
   - createGate: a request for a source that is still connecting is held until the source is ready (then answered at
     once) instead of failing with 503 and being retried by the page a couple of seconds later. Sources call poke()
     the moment they come up; a short check while waiting covers a source that is ready without announcing it.
     A source that stays down past the hold gets the usual 503, so the page's own retry still applies.
   - createLast: remembers the source, symbol and timeframe last shown, so the next start can connect that source
     before the page asks for it (warm start). A plain file, written only when the choice changes. */

export function createGate({ hold = 10000, tick = 100 } = {}) {
  const waiting = new Map(); // source id -> Set of waiters
  const finish = (id, w) => {
    clearTimeout(w.timer); clearInterval(w.poll);
    const set = waiting.get(id);
    if (set && set.delete(w) && !set.size) waiting.delete(id);
  };
  return {
    /* Resolves when isReady() is true; rejects with a 503 after `hold` ms. */
    wait(id, isReady, label = id) {
      if (isReady()) return Promise.resolve();
      return new Promise((ok, no) => {
        const w = {
          check: () => { if (isReady()) { finish(id, w); ok(); } },
          timer: setTimeout(() => { finish(id, w); no(fail(`${label} is still connecting…`, 503)); }, hold),
        };
        w.poll = setInterval(w.check, tick); w.poll.unref?.();
        if (!waiting.has(id)) waiting.set(id, new Set());
        waiting.get(id).add(w);
      });
    },
    poke(id) { for (const w of [...(waiting.get(id) || [])]) w.check(); },
    count: () => [...waiting.values()].reduce((n, s) => n + s.size, 0),
  };
}

export function createLast(file, { delay = 2000 } = {}) {
  const path = file instanceof URL ? fileURLToPath(file) : String(file);
  let cur = null, written = '', timer = 0, writing = Promise.resolve();
  const text = () => JSON.stringify(cur);
  const write = () => {
    timer = 0;
    const out = text();
    if (!cur || out === written) return;
    written = out;
    // write beside, then rename: a crash never leaves half a file
    writing = writing.then(() => writeFile(`${path}.tmp`, out).then(() => rename(`${path}.tmp`, path))).catch(() => { written = ''; });
  };
  return {
    read() {
      try {
        const o = JSON.parse(readFileSync(path, 'utf8'));
        if (o && typeof o.src === 'string' && typeof o.sym === 'string' && o.src && o.sym) {
          cur = { src: o.src, sym: o.sym, tf: typeof o.tf === 'string' ? o.tf : null };
          written = text();
          return { ...cur };
        }
      } catch { /* none yet, or unreadable: start cold */ }
      return null;
    },
    set(src, sym, tf) {
      if (cur && cur.src === src && cur.sym === sym && cur.tf === (tf || null)) return;
      cur = { src, sym, tf: tf || null };
      if (!timer) { timer = setTimeout(write, delay); timer.unref?.(); }
    },
    flush() { clearTimeout(timer); write(); return writing; },
    flushSync() { // shutdown: no time for async writes
      clearTimeout(timer); timer = 0;
      const out = text();
      if (!cur || out === written) return;
      try { writeFileSync(`${path}.tmp`, out); renameSync(`${path}.tmp`, path); written = out; } catch { /* best effort */ }
    },
  };
}
