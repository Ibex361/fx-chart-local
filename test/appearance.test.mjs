import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/appearance.js';

const A = globalThis.Appearance, D = A.DEFAULTS;
const bar = (o, c, extra) => ({ time: 0, open: o, high: Math.max(o, c), low: Math.min(o, c), close: c, ...extra });

test('defaults are TradingView candle colours and survive sanitize unchanged', () => {
  assert.equal(D.up, '#089981'); assert.equal(D.down, '#f23645');
  assert.deepEqual(A.sanitize(D), D);
});

test('sanitize drops junk, clamps numbers and keeps valid choices', () => {
  const s = A.sanitize({ up: 'red', down: '#ABCDEF', bg: '#11223344', grid: 'diagonal', crossWidth: 99, marginTop: -5, body: 'no', borders: false, fontSize: 13, extra: 1, priceLineColor: '' });
  assert.equal(s.up, D.up); assert.equal(s.down, '#abcdef'); assert.equal(s.bg, '#11223344');
  assert.equal(s.grid, 'both'); assert.equal(s.crossWidth, 4); assert.equal(s.marginTop, 0);
  assert.equal(s.body, true); assert.equal(s.borders, false); assert.equal(s.fontSize, 12);
  assert.ok(!('extra' in s));
  assert.deepEqual(A.sanitize(null), D);
});

test('colour helpers', () => {
  assert.equal(A.join('#112233', 1), '#112233');
  assert.equal(A.join('#112233', 0.5), '#11223380');
  assert.equal(A.split('#11223380').hex, '#112233');
  assert.equal(A.fade('#112233', 0), '#11223300');
  assert.ok(A.isLight('#ffffff')); assert.ok(!A.isLight('#0f0f0f'));
});

test('a bar is up by its own open, or by the previous close when set', () => {
  const prev = bar(1, 2), c = bar(1.5, 1.8);
  assert.equal(A.isUp(D, c, prev), true);
  assert.equal(A.isUp({ ...D, prevClose: true }, c, prev), false);
  assert.equal(A.isUp({ ...D, prevClose: true }, c, undefined), true); // the first bar has nothing before it
});

test('a plain bar carries no colours; previous-close and borrowed bars do', () => {
  const c = bar(2, 1);
  assert.equal(A.point(D, c), c);
  assert.equal(A.point({ ...D, prevClose: true }, c, bar(0, 0.5)).color, D.up);
  const b = A.point(D, bar(2, 1, { x: 1 }));
  assert.equal(b.color, A.fade(D.down, 0.6)); assert.equal(b.wickColor, A.fade(D.down, 0.6));
  assert.equal(A.point({ ...D, body: false }, bar(2, 1, { x: 1 })).color, '#00000000');
});

test('hidden body: transparent fill, the border then stands for the bar', () => {
  const s = { ...D, body: false, borderUp: '#111111' };
  assert.equal(A.seriesOptions(s).upColor, '#00000000');
  assert.equal(A.barColor(s, true), '#111111');
});

test('chart options follow grid mode and background type', () => {
  const o = A.chartOptions({ ...D, grid: 'horz', bgType: 'gradient', bg: '#000000', bg2: '#ffffff' });
  assert.equal(o.grid.vertLines.visible, false); assert.equal(o.grid.horzLines.visible, true);
  assert.deepEqual(o.layout.background, { type: 'gradient', topColor: '#000000', bottomColor: '#ffffff' });
});

const T = Date.UTC(2026, 8, 29, 21, 5) / 1000; // Tue 29 Sep 2026 21:05 UTC

test('time labels follow zone, format, day of week and hour format', () => {
  const s = { ...D, timezone: 'UTC' };
  assert.equal(A.timeLabel(s, T, 300), 'Tue 29 Sep \'26  21:05');
  assert.equal(A.timeLabel({ ...s, timezone: 'Africa/Addis_Ababa', dayOfWeek: false, dateFormat: 'yyyy-MM-dd', hours: '12' }, T, 300), '2026-09-30  12:05 AM');
  assert.equal(A.tickLabel({ ...s, timezone: 'Asia/Kolkata' }, T, 3, 300), '02:35');
});

test('daily bars show the trading date in every zone', () => {
  for (const timezone of ['UTC', 'Pacific/Honolulu', 'Pacific/Auckland']) {
    assert.equal(A.timeLabel({ ...D, timezone }, T, 86400), 'Wed 30 Sep \'26'); // opens 21:00 UTC: the next date
    assert.equal(A.tickLabel({ ...D, timezone }, Date.UTC(2026, 8, 29) / 1000, 2, 86400), '29');
  }
});

test('offset labels', () => {
  assert.equal(A.offsetLabel('UTC', T), '(UTC)');
  assert.equal(A.offsetLabel('Africa/Addis_Ababa', T), '(UTC+3)');
  assert.equal(A.offsetLabel('Asia/Kolkata', T), '(UTC+5:30)');
  assert.equal(A.offsetLabel('America/New_York', T), '(UTC−4)');
});

test('every listed timezone and date format is usable', () => {
  for (const zone of A.TIMEZONES) assert.ok(Number.isFinite(A.parts(T, zone).h), zone);
  for (const f of A.DATE_FORMATS) assert.doesNotMatch(A.date(A.parts(T, 'UTC'), f), /undefined|[yMd]{2}/);
});

test('Alerts tab settings: lines on by default, colour validated', () => {
  assert.equal(D.alertLines, true); assert.equal(D.alertColor, '#f5a623');
  const s = A.sanitize({ alertLines: false, alertColor: '#ABCDEF' });
  assert.equal(s.alertLines, false); assert.equal(s.alertColor, '#abcdef');
  assert.equal(A.sanitize({ alertColor: 'orange' }).alertColor, '#f5a623');
});

test('alert notification settings: only active, volume 0..100, auto-hide', () => {
  assert.equal(D.alertsOnlyActive, true); assert.equal(D.alertVolume, 50); assert.equal(D.alertAutoHide, true);
  const s = A.sanitize({ alertsOnlyActive: false, alertVolume: 140, alertAutoHide: false });
  assert.equal(s.alertsOnlyActive, false); assert.equal(s.alertVolume, 100); assert.equal(s.alertAutoHide, false);
  assert.equal(A.sanitize({ alertVolume: -5 }).alertVolume, 0);
  assert.equal(A.sanitize({ alertVolume: 'loud' }).alertVolume, 50);
});
