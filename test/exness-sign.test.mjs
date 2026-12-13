import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync, verify } from 'node:crypto';
import { WebSocketServer } from 'ws';
import exness from '../providers/exness.js';

/* A pretend Exness that checks signatures like the real one (Ed25519 over the path, no older than 10 s), with a
   clock `ahead` of this machine and the chance to refuse the first requests. */
async function pretend({ ahead = 0, refuse = 0, delay = 0 } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const seen = { refused: 0, socket: null };
  const valid = (req) => {
    const data = Buffer.from(req.headers['exn-data'] || '', 'base64url'), d = JSON.parse(data);
    return verify(null, data, publicKey, Buffer.from(req.headers['exn-sign'], 'base64url'))
      && d.path === req.url && Math.abs(Date.now() + ahead - d.timestamp) < 10000;
  };
  const wss = new WebSocketServer({ noServer: true });
  const srv = http.createServer((req, res) => {
    const ok = refuse-- <= 0 && valid(req);
    if (!ok) seen.refused++;
    setTimeout(() => {
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json', date: new Date(Date.now() + ahead).toUTCString() });
      res.end(JSON.stringify(ok ? { instruments: ['EURUSD'] } : { code: 1001, error_message: 'AUTH_INVALID_SIGNATURE' }));
    }, delay);
  });
  srv.on('upgrade', (req, sock, head) => {
    seen.socket = valid(req);
    wss.handleUpgrade(req, sock, head, () => {});
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const logs = [];
  const env = {
    EXNESS_API_KEY: 'k', EXNESS_ACCOUNT_ID: `ACC${srv.address().port}`,
    EXNESS_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    EXNESS_ACCESS_POINT: `http://127.0.0.1:${srv.address().port}`,
  };
  const prov = exness({ env, emit() {}, status() {}, log: (...a) => logs.push(a.join(' ')) });
  const close = () => { for (const c of wss.clients) c.terminate(); srv.closeAllConnections(); srv.close(); };
  return { prov, seen, logs, close };
}
const until = async (ok) => { for (let i = 0; i < 150 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); };

test('exness: a refused signature is signed again at once, without waiting for the setup retry', async () => {
  const x = await pretend({ refuse: 2 });
  x.prov.start();
  await until(() => x.prov.ready() && x.seen.socket !== null);
  assert.equal(x.prov.ready(), true); // within 3 s; the setup retry alone would take 5 s
  assert.equal(x.seen.refused, 2);
  assert.equal(x.seen.socket, true); // the socket handshake carries a valid signature
  x.close();
});

test('exness: a slow reply is not mistaken for a wrong clock', async () => {
  const x = await pretend({ ahead: 999, delay: 2500 });
  x.prov.start();
  await until(() => x.prov.ready());
  assert.equal(x.prov.ready(), true);
  assert.ok(!x.logs.some((l) => l.includes('phone clock')), x.logs.join('\n'));
  x.close();
});

for (const ahead of [90000, -90000]) {
  test(`exness: a phone clock ${Math.abs(ahead / 1000)} s ${ahead > 0 ? 'behind' : 'ahead'} is measured and corrected`, async () => {
    const x = await pretend({ ahead });
    x.prov.start();
    await until(() => x.prov.ready() && x.seen.socket !== null);
    assert.equal(x.prov.ready(), true);
    assert.equal(x.seen.refused, 1);
    assert.equal(x.seen.socket, true);
    assert.ok(x.logs.some((l) => l.includes('phone clock differs')));
    x.close();
  });
}
