import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/legend.js';

const L = globalThis.Legend;
const bars = [{ time: 0, open: 1, close: 100 }, { time: 60, open: 1, close: 110 }, { time: 120, open: 1, close: 121 }];

test('numbers are grouped and signed as TradingView writes them', () => {
  assert.equal(L.num(26320.26, 2), '26,320.26');
  assert.equal(L.num(1.0855, 5), '1.08550');
  assert.equal(L.num(1234567, 0), '1,234,567');
  assert.equal(L.signed(410.27, 2), '+410.27');
  assert.equal(L.signed(-1234.5, 1), '−1,234.5');
  assert.equal(L.signed(-0.001, 2), '0.00');
  assert.equal(L.tfLabel('M5'), '5');
  assert.equal(L.tfLabel('H4'), '4h');
  assert.equal(L.tfLabel('D1'), '1D');
});

test('the newest bar shows the daily change, an older one its bar change', () => {
  const day = L.row({ bars, i: 2, ref: 55 });
  assert.equal(day.price, 121);
  assert.equal(day.abs, 66);
  assert.equal(day.pct, 120);
  const old = L.row({ bars, i: 1, ref: 55 });
  assert.equal(old.abs, 10);
  assert.equal(old.pct, 10);
});

test('no change is invented while the daily reference is unknown', () => {
  assert.equal(L.row({ bars, i: 2, ref: null }).abs, null);
  assert.equal(L.row({ bars, i: 0, ref: 55 }).abs, null);
  assert.equal(L.row({ bars: [], i: -1, ref: 55 }), null);
  assert.equal(L.row({ bars, i: 1, ref: 55, barChange: false }).abs, null);
  assert.equal(L.row({ bars, i: 2, ref: 55, lastDay: false }).abs, 11);
});

test('the crosshair bar is found by time, so older bars loading in do not move it', () => {
  assert.equal(L.indexAt(bars, 60), 1);
  assert.equal(L.indexAt([{ time: -60 }, ...bars], 60), 2);
  assert.equal(L.indexAt(bars, null), 2);
  assert.equal(L.indexAt(bars, 61), 2);
});

test('market status: moving price or a fresh bar is open, silence is closed', () => {
  const now = 1e9, base = { moved: 0, since: now - 60000, barStart: now / 1000 - 3600, span: 60, now };
  assert.equal(L.market(base), 'closed');
  assert.equal(L.market({ ...base, since: now - 1000 }), null);
  assert.equal(L.market({ ...base, moved: now - 2000 }), 'open');
  assert.equal(L.market({ ...base, barStart: now / 1000 - 30 }), 'open');
  assert.equal(L.market({ ...base, span: 604800 }), 'closed'); // a weekly bar says nothing about today
});
