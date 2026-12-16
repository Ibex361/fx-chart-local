import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../public/events.js';
import { parseFeed, merge, createCalendar, EVERY_MS, RETRY_MS } from '../calendar.js';

const E = globalThis.EconEvents;
const at = (iso) => Date.parse(iso) / 1000;
const ev = (iso, c = 'USD', title = 'X') => ({ t: at(iso), c, title, f: '', p: '' });
const bars = (from, to, span) => { const b = []; for (let t = at(from); t <= at(to); t += span) b.push({ time: t }); return b; };

test('a symbol gets the events of the currencies that move it', () => {
  for (const [s, c] of [['EURUSD', ['EUR', 'USD']], ['EURUSDm', ['EUR', 'USD']], ['frxGBPJPY', ['GBP', 'JPY']], ['XAUUSD', ['USD']], ['BTCUSD', ['USD']], ['USTEC', ['USD']], ['NAS100USD', ['USD']], ['DE40', ['EUR']], ['UK100', ['GBP']], ['JP225', ['JPY']], ['USDCNH', ['USD', 'CNY']], ['R100', []], ['BOOM500', []], ['1HZ100V', []], ['STPRNG', []]])
    assert.deepEqual(E.currencies(s), c, s);
});

test('a bar holds the events from its open up to the next bar', () => {
  const b = bars('2026-12-16T08:00Z', '2026-12-16T12:00Z', 3600);
  assert.equal(E.barOf(b, at('2026-12-16T09:59Z'), 3600), 1);
  assert.equal(E.barOf(b, at('2026-12-16T10:00Z'), 3600), 2);
  assert.equal(E.barOf(b, at('2026-12-16T12:30Z'), 3600), 4);
  assert.equal(E.barOf(b, at('2026-12-16T13:30Z'), 3600), 5);
  assert.equal(E.barOf(b, at('2026-12-16T07:00Z'), 3600), null);
  assert.equal(E.barOf([], 1, 3600), null);
});

test('bars past the newest one skip the closed weekend', () => {
  const b = bars('2026-12-18T19:00Z', '2026-12-18T21:00Z', 3600); // Friday 14:00-16:00 New York
  assert.equal(E.barOf(b, at('2026-12-20T22:30Z'), 3600, false), 3); // Sunday 17:30 New York: the next bar
  assert.equal(E.barOf(b, at('2026-12-21T13:30Z'), 3600, false), 18);
  assert.equal(E.barOf(b, at('2026-12-21T13:30Z'), 3600, true), 2 + 64); // crypto counts every hour
});

test('the closed time follows New York through a clock change', () => {
  assert.equal(E.closedBetween(at('2026-12-18T12:00Z'), at('2026-12-21T12:00Z')), 48 * 3600);
  assert.equal(E.closedBetween(at('2026-07-17T21:00Z'), at('2026-07-19T21:00Z')), 48 * 3600);
  assert.equal(E.closedBetween(at('2026-12-15T12:00Z'), at('2026-12-17T12:00Z')), 0);
  assert.equal(E.closedBetween(at('2026-12-19T12:00Z'), at('2026-12-19T13:00Z')), 3600);
});

test('daily bars: a Monday event is on the bar after Friday', () => {
  const b = [{ time: at('2026-12-16T22:00Z') }, { time: at('2026-12-17T22:00Z') }];
  assert.equal(E.barOf(b, at('2026-12-21T13:30Z'), 86400, false), 2);
});

test('only upcoming events of the symbol are grouped, one group per bar', () => {
  const list = [ev('2026-12-16T09:30Z', 'USD', 'past'), ev('2026-12-17T13:15Z', 'EUR', 'a'), ev('2026-12-17T13:15Z', 'EUR', 'b'), ev('2026-12-17T13:30Z', 'USD', 'c'), ev('2026-12-17T13:30Z', 'USD', 'd'), ev('2026-12-17T13:30Z', 'JPY', 'other')];
  const now = at('2026-12-16T12:30Z');
  const h1 = E.groups(list, ['EUR', 'USD'], now, bars('2026-12-14T00:00Z', '2026-12-16T12:00Z', 3600), 3600);
  assert.deepEqual(h1.map((g) => g.events.map((e) => e.title)), [['a', 'b', 'c', 'd']]);
  const m5 = E.groups(list, ['EUR', 'USD'], now, bars('2026-12-16T00:00Z', '2026-12-16T12:30Z', 300), 300);
  assert.deepEqual(m5.map((g) => g.events.map((e) => e.title)), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(E.groups(list, ['EUR', 'USD'], at('2026-12-18T00:00Z'), bars('2026-12-16T00:00Z', '2026-12-16T12:30Z', 300), 300), []);
});

test('markers with room stay on their bars', () => {
  assert.deepEqual(E.layout([{ x: 100, events: [1] }, { x: 200, events: [2] }]).map((m) => m.x), [100, 200]);
});

test('overlapping markers are pushed apart evenly around their bars', () => {
  assert.deepEqual(E.layout([{ x: 100, events: [1] }, { x: 111, events: [2] }]).map((m) => m.x), [96, 115]);
  const three = E.layout([{ x: 100, events: [1] }, { x: 110, events: [2] }, { x: 120, events: [3] }]);
  assert.deepEqual(three.map((m) => m.x), [91, 110, 129]);
  const chain = E.layout([{ x: 100, events: [1] }, { x: 130, events: [2] }, { x: 140, events: [3] }]);
  for (let i = 1; i < chain.length; i++) assert.ok(chain[i].x - chain[i - 1].x >= E.STEP - 1e-9);
});

test('bars too close to tell apart share one numbered marker', () => {
  const out = E.layout([{ x: 100, events: [1, 2] }, { x: 102, events: [3] }]);
  assert.deepEqual(out, [{ x: 101, events: [1, 2, 3] }]);
});

test('values are printed as on TradingView', () => {
  assert.equal(E.value('1.31M'), '1.31 M');
  assert.equal(E.value('2.9%'), '2.9%');
  assert.equal(E.value(''), '—');
});

const row = (date, impact = 'High', title = 'CPI m/m') => ({ title, country: 'USD', date, impact, forecast: '0.3%', previous: '0.2%' });

test('the feed keeps High-impact rows only, with times in UTC seconds', () => {
  const f = parseFeed([row('2026-12-13T16:30:00-05:00', 'Low'), row('2026-12-16T08:30:00-05:00'), row('2026-12-17T08:30:00-05:00', 'Medium'), row('bad')]);
  assert.deepEqual(f.events, [{ t: at('2026-12-16T13:30Z'), c: 'USD', title: 'CPI m/m', f: '0.3%', p: '0.2%' }]);
  assert.equal(f.from, at('2026-12-13T21:30Z')); assert.equal(f.to, at('2026-12-17T13:30Z'));
  assert.throws(() => parseFeed([])); assert.throws(() => parseFeed({}));
});

test('a new download replaces its own range and keeps what is outside it', () => {
  const saved = [ev('2026-12-16T13:30Z', 'USD', 'moved'), ev('2026-12-28T13:30Z', 'USD', 'later'), ev('2026-12-01T13:30Z', 'USD', 'old')];
  const feed = { from: at('2026-12-13T21:30Z'), to: at('2026-12-18T15:00Z'), events: [ev('2026-12-17T13:30Z', 'USD', 'moved'), ev('2026-12-17T13:30Z', 'USD', 'moved')] };
  assert.deepEqual(merge(saved, feed, at('2026-12-16T12:00Z')).map((e) => [e.t, e.title]), [[at('2026-12-17T13:30Z'), 'moved'], [at('2026-12-28T13:30Z'), 'later']]);
});

test('the feed is read at most hourly, retried after ten minutes, and a bad answer keeps the saved events', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'cal-')), 'calendar.json');
  let t = at('2026-12-16T12:00Z') * 1000, calls = 0, body = JSON.stringify([row('2026-12-16T08:30:00-05:00')]);
  const make = () => createCalendar({ file, write: writeFileSync, now: () => t, fetch: async () => { calls++; return { ok: true, text: async () => body }; } });
  const tickOn = () => new Promise((r) => setTimeout(r, 20));
  let c = make();
  assert.equal((await c.events()).events.length, 1); assert.equal(calls, 1);
  t += EVERY_MS - 1000; await c.events(); assert.equal(calls, 1);
  c = make(); await c.events(); assert.equal(calls, 1, 'a restart does not download again');
  t += 2000; body = '<html>Request Denied</html>'; await c.events(); await tickOn();
  assert.equal(calls, 2);
  assert.equal((await c.events()).events.length, 1);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).events.length, 1);
  t += RETRY_MS - 1000; await c.events(); assert.equal(calls, 2);
  t += 2000; await c.events(); await tickOn(); assert.equal(calls, 3);
});

test('offline with nothing saved answers with no events', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'cal-')), 'calendar.json');
  const c = createCalendar({ file, write: writeFileSync, fetch: async () => { throw new Error('offline'); } });
  assert.deepEqual((await c.events()).events, []);
});
