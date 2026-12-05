/* Diagnoses cTrader login problems ("Cannot route request" etc.): tries the demo AND the live host, shows which
   accounts the token can see and whether each one authorises. Read-only, never trades. Stop the chart server first.
     node --env-file=.env tools/ct-check.mjs */
import { WebSocket } from 'ws';

const { CT_CLIENT_ID, CT_CLIENT_SECRET, CT_ACCESS_TOKEN, CT_ENV, CT_ACCOUNT_ID } = process.env;
if (!CT_CLIENT_ID || !CT_CLIENT_SECRET || !CT_ACCESS_TOKEN) { console.error('CT_CLIENT_ID / CT_CLIENT_SECRET / CT_ACCESS_TOKEN missing in .env'); process.exit(1); }
console.log(`.env: CT_ENV=${CT_ENV || '(unset = demo)'}  CT_ACCOUNT_ID=${CT_ACCOUNT_ID || '(unset = auto)'}\n`);

function session(host) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`wss://${host}.ctraderapi.com:5036`), pending = new Map(); let n = 1;
    const ask = (payloadType, payload = {}) => new Promise((ok) => {
      const id = String(n++), t = setTimeout(() => { pending.delete(id); ok({ error: 'timed out' }); }, 15000);
      pending.set(id, (m) => { clearTimeout(t); ok(m.payloadType === 2142 || m.payloadType === 50 ? { error: `${m.payload.errorCode || ''} ${m.payload.description || ''}`.trim() } : m.payload); });
      ws.send(JSON.stringify({ clientMsgId: id, payloadType, payload }));
    });
    ws.on('message', (d) => { const m = JSON.parse(d); pending.get(m.clientMsgId)?.(m); pending.delete(m.clientMsgId); });
    ws.on('error', (e) => resolve({ ask, ws, failed: e.message }));
    ws.on('open', () => resolve({ ask, ws }));
  });
}

for (const host of ['demo', 'live']) {
  console.log(`=== ${host}.ctraderapi.com ===`);
  const s = await session(host);
  if (s.failed) { console.log('  cannot connect:', s.failed, '\n'); continue; }
  const app = await s.ask(2100, { clientId: CT_CLIENT_ID, clientSecret: CT_CLIENT_SECRET });
  console.log('  application auth:', app.error ? 'FAILED - ' + app.error : 'ok');
  if (!app.error) {
    const list = await s.ask(2149, { accessToken: CT_ACCESS_TOKEN });
    if (list.error) console.log('  account list: FAILED -', list.error);
    else {
      const accs = list.ctidTraderAccount || [];
      console.log(`  accounts for this token: ${accs.length}`);
      for (const a of accs) {
        const r = await s.ask(2102, { ctidTraderAccountId: a.ctidTraderAccountId, accessToken: CT_ACCESS_TOKEN });
        console.log(`   - id ${a.ctidTraderAccountId}  ${a.isLive ? 'LIVE' : 'demo'}  login ${a.traderLogin ?? '?'}  auth on this host: ${r.error ? 'FAILED - ' + r.error : 'ok'}`);
      }
    }
  }
  s.ws.close(); console.log();
}
console.log('Reading: an account must authorise on the host that matches it (demo accounts on demo, live on live),');
console.log('and CT_ENV in .env must be that same word. If application auth fails, the client id/secret are wrong;');
console.log('if account list fails with an access-token error, generate a new token.');
process.exit(0);
