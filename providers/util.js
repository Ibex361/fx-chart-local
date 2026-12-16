import { AsyncLocalStorage } from 'node:async_hooks';
import '../public/prices.js'; // the page's price helpers: what a broker says about decimals is checked the same way everywhere

export const Prices = globalThis.Prices;

/* How urgent the request being served is: 'high' (default) or 'low' (older-bars pages). Set once where a request
   comes in (server.js) and read where a broker queues its calls (exness.js), so it reaches through the caches and
   composite sources without every bars() signature carrying it. Tools that call a provider directly are 'high'. */
const prio = new AsyncLocalStorage();
export const withPriority = (p, fn) => prio.run(p === 'low' ? 'low' : 'high', fn);
export const priority = () => prio.getStore() || 'high';

export const norm = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
export const fail = (msg, status = 500) => Object.assign(new Error(msg), { status });
export const backoff = (n) => Math.min(30000, 1000 * 2 ** n);
/* Remember an async lookup by key (a symbol's decimals): one request per key at a time, an answer kept for `ttl`, and
   an empty answer or a failure remembered for `bad` only, so a broken endpoint is not asked again at every chart. */
export function memo(fn, { ttl = 24 * 3600e3, bad = 60e3, now = Date.now } = {}) {
  const hit = new Map();
  return (key) => {
    const h = hit.get(key);
    if (h && now() < h.until) return h.p;
    const e = { p: Promise.resolve().then(() => fn(key)), until: now() + ttl };
    hit.set(key, e);
    e.p.then((v) => { if (v == null) e.until = now() + bad; }, () => { e.until = now() + bad; });
    return e.p;
  };
}
/* A broker's own tick time -> epoch ms. Takes seconds or milliseconds (number or numeric string) or an ISO
   string; undefined when unusable. The server ignores it unless it is close to "now", so a wrong guess
   about the unit is harmless: the tick then just gets its arrival time. */
export function tickMs(v) {
  if (v == null || v === '') return undefined;
  const n = typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(String(v).trim()) ? parseFloat(v) : Date.parse(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n < 1e11 ? n * 1000 : n);
}
/* Every call gets a deadline, but on silence, not on total time: the clock restarts whenever data arrives, so a slow
   download that keeps moving finishes, while a stalled one fails with a message saying where it stalled (no answer,
   or how many KB came before it stopped). A hard cap ends even a trickle. Stalls and network errors are 504,
   which callers treat as transient. */
export async function fetchJSON(url, opts, timeoutMs = 20000, capMs = 180000) {
  const ac = new AbortController(), t0 = Date.now();
  let timer, got = 0, body = false, why = null;
  const stop = (m) => { why = m; ac.abort(); };
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => stop('idle'), timeoutMs); };
  const cap = setTimeout(() => stop('cap'), capMs);
  let r, text;
  try {
    arm();
    r = await fetch(url, { signal: ac.signal, ...opts });
    body = true; arm();
    const chunks = [];
    for await (const c of r.body) { chunks.push(c); got += c.length; arm(); }
    text = Buffer.concat(chunks).toString('utf8');
  } catch (e) {
    const host = new URL(url).host, kb = (got / 1024).toFixed(0);
    const msg = why === 'idle' ? (body ? `${host} stopped sending after ${kb} KB (no data for ${timeoutMs / 1000} s)` : `${host} did not answer within ${timeoutMs / 1000} s`)
      : why === 'cap' ? `${host} still downloading after ${capMs / 1000} s (${kb} KB so far)`
      : `${host}: ${e.cause?.code || e.cause?.errors?.[0]?.code || e.message}`;
    throw fail(msg, 504);
  } finally { clearTimeout(timer); clearTimeout(cap); }
  let j;
  try { j = JSON.parse(text); } catch { /* non-JSON body */ }
  if (!r.ok) throw fail(j?.errorCode || j?.errorMessage || j?.message || text.slice(0, 200) || `HTTP ${r.status}`, r.status);
  return { j, headers: r.headers, ms: Date.now() - t0, bytes: got };
}
