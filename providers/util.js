export const norm = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
export const fail = (msg, status = 500) => Object.assign(new Error(msg), { status });
export const backoff = (n) => Math.min(30000, 1000 * 2 ** n);
/* A broker's own tick time -> epoch ms. Takes seconds or milliseconds (number or numeric string) or an ISO
   string; undefined when unusable. The server ignores it unless it is close to "now", so a wrong guess
   about the unit is harmless: the tick then just gets its arrival time. */
export function tickMs(v) {
  if (v == null || v === '') return undefined;
  const n = typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(String(v).trim()) ? parseFloat(v) : Date.parse(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n < 1e11 ? n * 1000 : n);
}
/* Every call gets a deadline: without one, a connection that stalls (a bad route or DNS answer on one network) can
   hang for minutes with no message. A stall or network error is a 504, which callers treat as transient. */
export async function fetchJSON(url, opts, timeoutMs = 20000) {
  let r, text;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), ...opts });
    text = await r.text();
  } catch (e) {
    const host = new URL(url).host;
    throw fail(e.name === 'TimeoutError' ? `${host} did not answer within ${timeoutMs / 1000} s` : `${host}: ${e.cause?.code || e.cause?.errors?.[0]?.code || e.message}`, 504);
  }
  let j;
  try { j = JSON.parse(text); } catch { /* non-JSON body */ }
  if (!r.ok) throw fail(j?.errorCode || j?.errorMessage || j?.message || text.slice(0, 200) || `HTTP ${r.status}`, r.status);
  return { j, headers: r.headers };
}
