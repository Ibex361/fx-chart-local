import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArticle, applies, openWeek, createHours } from '../market-hours.js';
const D = globalThis.Drawings, H = 3600, u = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m) / 1000;
const td = (...c) => `<tr>${c.map((x) => `<td><p>${x}</p></td>`).join('')}</tr>`;
const html = td('Instrument(s)', 'Day', 'Hour') + td('FX (except GBPILS and USDILS)', 'Close', '24.12.2026', '21:59') + td('Open', '27.12.2026', '22:05')
  + td('XAU, XAG (except XAUUSD247)', 'Close', '24.12.2026', '18:45') + td('Open', '27.12.2026', 'Close only: 23:01:30<br>Full: 23:05');
const day = (d, a, b, mode = 'enabled') => ({ trade_mode: mode, week_start_time: `${d}, ${a}`, week_end_time: `${d}, ${b}` });
const eurusd = [day('Sun', '22:05:00', '23:59:59'), ...['Mon', 'Tue', 'Wed'].map((d) => day(d, '00:00:00', '23:59:59')), day('Thu', '00:00:00', '21:58:59'), day('Fri', '00:00:00', '23:59:59', 'trading_disabled')];

test('the holiday article is read, and matched to symbols', () => {
  const p = parseArticle(html);
  assert.deepEqual(p.map((x) => [x.from, x.to]), [[u(24, 21, 59), u(27, 22, 5)], [u(24, 18, 45), u(27, 23, 5)]]);
  assert.ok(applies(p[0].label, 'EURUSD') && !applies(p[0].label, 'USDILS') && !applies(p[0].label, 'XAUUSD'));
  assert.ok(applies(p[1].label, 'XAUUSD') && !applies(p[1].label, 'XAUUSD247'));
  assert.equal(openWeek(eurusd)[0][0], 22 * H + 300);
});

test('future bars skip the published holiday; Friday stays normal in later weeks; a failed fetch changes nothing', async () => {
  const dir = new URL('file:///tmp/hours-test-' + process.pid + '/');
  const { mkdirSync, rmSync } = await import('node:fs');
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
  let clock = u(23, 12) * 1000, ok = true;
  const hours = createHours({ dir, now: () => clock, sessions: async () => eurusd, fetcher: async () => ({ ok, json: async () => ({ article: { body: html } }) }) });
  await hours.refresh('EURUSD');
  const bars = Array.from({ length: 30 }, (_, i) => ({ time: u(23, 12) - (29 - i) * H }));
  bars.hours = hours.get('EURUSD');
  const next = (n) => D.timeAt(bars, bars.length - 1 + n, H);
  assert.equal(next(33), u(24, 21)); // the last bar before Christmas
  assert.equal(next(34), u(27, 22));
  const ahead = D.timeAt(bars, bars.length - 1 + 200, H);
  assert.equal(D.idxOf(bars, ahead, H), bars.length - 1 + 200);
  const friday = [{ time: u(31, 0) }]; // no holiday data for 8 January: an ordinary Friday
  friday[0].time = Date.UTC(2027, 0, 8, 12) / 1000; friday.hours = bars.hours;
  assert.equal(D.timeAt(friday, 1, H), Date.UTC(2027, 0, 8, 13) / 1000);
  ok = false; clock += 7 * H * 1000;
  await hours.refresh('EURUSD');
  assert.equal(hours.get('EURUSD').closed.length, 1);
  rmSync(dir, { recursive: true, force: true });
});
