/* Times Capital.com's API one server address at a time, to see whether a slow connection comes from the network
   path, from the server, or from how much data is sent. Read-only (logs in, reads prices). Server stopped:
     node --env-file=.env tools/capital-probe.mjs [IP ...] [--n 3] [--markets] [--gzip] [--par 4]
   --gzip asks for compressed answers (the size shown is what travels on the wire); --par K also sends K price
   requests at the same time, to see whether several connections together move more data than one.
   Default addresses: the two that Capital.com's DNS handed out so far. Each request opens a fresh connection.
   ttfb = time until the first answer byte (server + path), total = until the last byte (adds transfer time). */
import https from 'node:https';

const argv = process.argv.slice(2), ips = argv.filter((a) => /^[\d.]+$/.test(a) && a.includes('.'));
const N = +(argv[argv.indexOf('--n') + 1] || 3) || 3, MARKETS = argv.includes('--markets'), GZIP = argv.includes('--gzip');
const PAR = argv.includes('--par') ? +argv[argv.indexOf('--par') + 1] || 4 : 0;
const { CAPITAL_API_KEY: key, CAPITAL_EMAIL: email, CAPITAL_PASSWORD: password, CAPITAL_ENV } = process.env;
if (!(key && email && password)) { console.error('Capital.com is not set up in .env'); process.exit(1); }
const HOST = `${CAPITAL_ENV === 'live' ? '' : 'demo-'}api-capital.backend-capital.com`;
const f = (ms) => (ms / 1000).toFixed(2) + 's';

function req(ip, method, path, headers = {}, body) {
  return new Promise((resolve) => {
    const t0 = performance.now(); let ttfb = 0, bytes = 0;
    const r = https.request({
      host: HOST, servername: HOST, path: '/api/v1' + path, method, agent: false, timeout: 90000,
      headers: { 'content-type': 'application/json', ...headers },
      lookup: (h, o, cb) => (o.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4)),
    }, (res) => {
      ttfb = performance.now() - t0;
      res.on('data', (d) => (bytes += d.length));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, enc: res.headers['content-encoding'] || 'none', ttfb, total: performance.now() - t0, bytes }));
    });
    r.on('timeout', () => r.destroy(new Error('no answer within 90 s')));
    r.on('error', (e) => resolve({ error: e.message, total: performance.now() - t0 }));
    r.end(body);
  });
}
const show = (label, r) => console.log(`  ${label.padEnd(14)}`, r.error ? `FAILED after ${f(r.total)}: ${r.error}` : `HTTP ${r.status}  ttfb ${f(r.ttfb)}  total ${f(r.total)}  ${(r.bytes / 1024).toFixed(0)} KB (${r.enc})`);

(async () => {
  for (const ip of ips.length ? ips : ['40.180.179.60', '52.214.45.184']) {
    console.log(`\n${HOST} via ${ip}`);
    const login = await req(ip, 'POST', '/session', { 'X-CAP-API-KEY': key }, JSON.stringify({ identifier: email, password, encryptedPassword: false }));
    show('login', login);
    if (login.error || login.status !== 200) continue;
    const auth = { CST: login.headers.cst, 'X-SECURITY-TOKEN': login.headers['x-security-token'], ...(GZIP && { 'accept-encoding': 'gzip' }) };
    for (const [res, name] of [['DAY', 'D1 x1000'], ['HOUR', 'H1 x1000']]) for (let i = 0; i < N; i++) show(name, await req(ip, 'GET', `/prices/GOLD?resolution=${res}&max=1000`, auth));
    if (PAR > 1) {
      const t0 = performance.now(), rs = await Promise.all(Array.from({ length: PAR }, () => req(ip, 'GET', '/prices/GOLD?resolution=HOUR&max=1000', auth)));
      rs.forEach((r, i) => show(`H1 at once ${i + 1}`, r));
      console.log(`  ${PAR} at once: ${f(performance.now() - t0)} wall for ${(rs.reduce((a, r) => a + (r.bytes || 0), 0) / 1024).toFixed(0)} KB`);
    }
    if (MARKETS) show('market list', await req(ip, 'GET', '/markets', auth));
  }
  process.exit(0);
})();
