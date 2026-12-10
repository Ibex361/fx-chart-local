import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { signV4, r2Client, r2FromEnv } from '../r2.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');

test('signV4 reproduces the example signature published in the AWS documentation', () => {
  const h = signV4({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { range: 'bytes=0-9' },
    accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.match(h.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

/* A pretend R2: checks every request's signature and payload hash the way S3 does, keeps objects in a Map */
function fakeR2({ accessKey = 'AK', secretKey = 'SK', bucket = 'bkt', fail = 0 } = {}) {
  const objects = new Map(), seen = [];
  let failures = fail;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
      const body = Buffer.concat(chunks), path = decodeURIComponent(new URL(req.url, 'http://x').pathname), stamp = req.headers['x-amz-date'];
      const date = new Date(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
      const want = signV4({ method: req.method, host: req.headers.host, path, payloadHash: req.headers['x-amz-content-sha256'], accessKey, secretKey, date }).authorization;
      seen.push({ method: req.method, path });
      if (want !== req.headers.authorization) { res.writeHead(403); return res.end('SignatureDoesNotMatch'); }
      if (req.headers['x-amz-content-sha256'] !== sha(body)) { res.writeHead(400); return res.end('XAmzContentSHA256Mismatch'); }
      if (failures > 0) { failures--; res.writeHead(500); return res.end('boom'); }
      if (!path.startsWith(`/${bucket}/`)) { res.writeHead(404); return res.end(); }
      if (req.method === 'PUT') { objects.set(path, body); res.writeHead(200); return res.end(); }
      if (objects.has(path)) { res.writeHead(200); return res.end(objects.get(path)); }
      res.writeHead(404); res.end('<Error><Code>NoSuchKey</Code></Error>');
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ objects, seen, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close(), setFail: (n) => (failures = n) })));
}

test('put then get round-trips binary data; a missing key is null', async () => {
  const s = await fakeR2();
  try {
    const c = r2Client({ endpoint: s.url, accessKey: 'AK', secretKey: 'SK', bucket: 'bkt', prefix: 'fx-chart/' });
    const data = Buffer.from([0, 1, 2, 250, 255, 10, 13]);
    assert.equal(await c.put('bars/v1/exness-1/XAUUSD/M1/5.gz', data), true);
    assert.deepEqual(await c.get('bars/v1/exness-1/XAUUSD/M1/5.gz'), data);
    assert.equal(await c.get('bars/v1/exness-1/XAUUSD/M1/6.gz'), null);
    assert.ok(s.objects.has('/bkt/fx-chart/bars/v1/exness-1/XAUUSD/M1/5.gz'));
  } finally { s.close(); }
});

test('wrong credentials and server errors throw (the cache then falls back to the broker)', async () => {
  const s = await fakeR2();
  try {
    const bad = r2Client({ endpoint: s.url, accessKey: 'AK', secretKey: 'WRONG', bucket: 'bkt' });
    await assert.rejects(bad.get('k'), /R2 GET 403/);
    const c = r2Client({ endpoint: s.url, accessKey: 'AK', secretKey: 'SK', bucket: 'bkt' });
    s.setFail(1);
    await assert.rejects(c.put('k', Buffer.from('x')), /R2 PUT 500/);
  } finally { s.close(); }
});

test('r2FromEnv is null unless every setting is present', () => {
  assert.equal(r2FromEnv({}), null);
  assert.equal(r2FromEnv({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's' }), null);
  assert.ok(r2FromEnv({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b' }));
});
