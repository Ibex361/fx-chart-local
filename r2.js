import { createHash, createHmac } from 'node:crypto';

/* Minimal Cloudflare R2 client (S3 API, AWS Signature V4) on plain fetch: no SDK, no dependency.
   Only what the bar cache needs: get(key) -> Buffer | null, put(key, Buffer). */

const sha = (d) => createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export const EMPTY_HASH = sha('');

/* Sign one request. `headers` are extra headers to sign (lower-case names). Returns every header to send
   (host included: callers that use fetch must drop it, fetch sets its own). */
export function signV4({ method, host, path, query = '', headers = {}, payloadHash = EMPTY_HASH, accessKey, secretKey, region = 'auto', service = 's3', date = new Date() }) {
  const stamp = date.toISOString().replace(/[-:]|\.\d{3}/g, ''); // 20130524T000000Z
  const day = stamp.slice(0, 8);
  const h = { ...headers, host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': stamp };
  const names = Object.keys(h).sort();
  const signed = names.join(';');
  const canonical = [
    method, path.split('/').map(enc).join('/'), query,
    names.map((n) => `${n}:${String(h[n]).trim()}\n`).join(''), signed, payloadHash,
  ].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha(canonical)].join('\n');
  let k = hmac('AWS4' + secretKey, day);
  for (const part of [region, service, 'aws4_request']) k = hmac(k, part);
  const signature = createHmac('sha256', k).update(toSign).digest('hex');
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}` };
}

export function r2Client({ accountId, accessKey, secretKey, bucket, endpoint, prefix = '', timeoutMs = 5000, fetchImpl = fetch, now = () => new Date() }) {
  const base = new URL(endpoint || `https://${accountId}.r2.cloudflarestorage.com`);
  async function call(method, key, body) {
    const path = `/${bucket}/${prefix}${key}`;
    const h = signV4({ method, host: base.host, path, payloadHash: body ? sha(body) : EMPTY_HASH, accessKey, secretKey, date: now() });
    delete h.host;
    const r = await fetchImpl(base.origin + path.split('/').map(enc).join('/'), { method, headers: h, body, signal: AbortSignal.timeout(timeoutMs) });
    if (r.status === 404 && method === 'GET') { await r.arrayBuffer(); return null; }
    if (!r.ok) { const t = (await r.text()).replace(/\s+/g, ' ').slice(0, 160); throw new Error(`R2 ${method} ${r.status} ${t}`); }
    return method === 'GET' ? Buffer.from(await r.arrayBuffer()) : (await r.arrayBuffer(), true);
  }
  return { get: (key) => call('GET', key), put: (key, body) => call('PUT', key, body) };
}

/* R2_* settings from .env; null when R2 is not set up (the cache is then simply off) */
export function r2FromEnv(env) {
  const { R2_ACCOUNT_ID: accountId, R2_ACCESS_KEY_ID: accessKey, R2_SECRET_ACCESS_KEY: secretKey, R2_BUCKET: bucket, R2_ENDPOINT: endpoint } = env;
  if (!(accessKey && secretKey && bucket && (accountId || endpoint))) return null;
  return r2Client({ accountId, accessKey, secretKey, bucket, endpoint, prefix: env.R2_PREFIX ?? 'fx-chart/' });
}
