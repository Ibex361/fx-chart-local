import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fetchJSON } from '../providers/util.js';

const srv = http.createServer((q, res) => {
  if (q.url === '/slow') { // 5 chunks, 150 ms apart: 750 ms in total, never silent for long
    res.writeHead(200); let i = 0;
    const t = setInterval(() => { res.write(i ? '' : '{"a":'); if (++i === 5) { clearInterval(t); res.end('1}'); } else if (i > 1) res.write(' '); }, 150);
  } else if (q.url === '/silent') { /* never answers */ }
  else if (q.url === '/half') { res.writeHead(200); res.write('x'.repeat(2048)); }
});
await new Promise((r) => srv.listen(0, r));
const u = (p) => `http://127.0.0.1:${srv.address().port}${p}`;
test.after(() => { srv.closeAllConnections(); srv.close(); });

test('a slow download that keeps moving finishes even when it takes longer than the idle limit', async () => {
  const r = await fetchJSON(u('/slow'), {}, 400);
  assert.equal(r.j.a, 1);
  assert.ok(r.ms > 600, 'took longer than the idle limit, in total');
});
test('no answer at all is reported as such, as a transient 504', async () => {
  await assert.rejects(() => fetchJSON(u('/silent'), {}, 200), (e) => e.status === 504 && /did not answer within 0.2 s/.test(e.message));
});
test('a download that stops midway says how much arrived', async () => {
  await assert.rejects(() => fetchJSON(u('/half'), {}, 200), (e) => e.status === 504 && /stopped sending after 2 KB/.test(e.message));
});
test('the hard cap ends a trickle that never goes silent', async () => {
  await assert.rejects(() => fetchJSON(u('/slow'), {}, 400, 300), (e) => e.status === 504 && /still downloading after 0.3 s/.test(e.message));
});
