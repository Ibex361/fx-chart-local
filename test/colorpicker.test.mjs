import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/colorpicker.js';

const { util: U } = globalThis.ColorPicker;

test('parseHex accepts 3 and 6 digits with or without #, rejects the rest', () => {
  assert.equal(U.parseHex('#2962FF'), '#2962ff');
  assert.equal(U.parseHex('f80'), '#ff8800');
  for (const bad of ['', '#12', '#12345', '#1234567', 'gggggg', null, undefined, 42]) assert.equal(U.parseHex(bad), null);
});

test('hex -> hsv -> hex is lossless for every palette colour and a sweep of others', () => {
  const all = U.palette().flat();
  for (let i = 0; i < 4096; i++) all.push(U.toHex((i * 37) % 256, (i * 91) % 256, (i * 151) % 256));
  for (const c of all) assert.equal(U.toHex(...U.hsvToRgb(...U.rgbToHsv(...U.toRgb(c)))), c);
});

test('known hsv values', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  const [h, s, v] = U.rgbToHsv(255, 0, 0); near(h, 0); near(s, 1); near(v, 1);
  const [h2] = U.rgbToHsv(0, 0, 255); near(h2, 240);
  assert.deepEqual(U.rgbToHsv(128, 128, 128).slice(1, 2), [0]); // grey: no saturation
  assert.equal(U.toHex(...U.hsvToRgb(360, 1, 1)), '#ff0000'); // the hue wraps
});

test('the palette is a grey row plus 7 rows of 10 hues, light to dark, all valid and unique per row', () => {
  const p = U.palette();
  assert.equal(p.length, 8);
  for (const row of p) { assert.equal(row.length, 10); assert.equal(new Set(row).size, 10); for (const c of row) assert.ok(/^#[0-9a-f]{6}$/.test(c)); }
  const lum = (c) => { const [r, g, b] = U.toRgb(c); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (let col = 0; col < 10; col++) for (let r = 2; r < 8; r++) assert.ok(lum(p[r][col]) < lum(p[r - 1][col]), `column ${col} row ${r}`);
});

test('mix and rgba', () => {
  assert.equal(U.mix('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(U.mix('#123456', '#ffffff', 0), '#123456');
  assert.equal(U.rgba('#2962ff', 0.25), 'rgba(41,98,255,0.25)');
});
