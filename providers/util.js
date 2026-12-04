export const norm = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
export const fail = (msg, status = 500) => Object.assign(new Error(msg), { status });
export const backoff = (n) => Math.min(30000, 1000 * 2 ** n);
export async function fetchJSON(url, opts) {
  const r = await fetch(url, opts), text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { /* non-JSON body */ }
  if (!r.ok) throw fail(j?.errorCode || j?.errorMessage || j?.message || text.slice(0, 200) || `HTTP ${r.status}`, r.status);
  return { j, headers: r.headers };
}
