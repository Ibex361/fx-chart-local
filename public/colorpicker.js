'use strict';
/* Colour picker: one card shared by every colour swatch in the app. The pure colour maths (ColorPicker.util) has no DOM,
   so test/colorpicker.test.mjs runs it in Node; the card is built on the first open, nothing runs at start.

   Layout (like TradingView's): a palette (a row of greys, then ten hues from light to dark), the colours chosen before,
   a "+" that unfolds a saturation/brightness area with a hue slider and a hex field, and opacity when the caller has one.
   Changes apply live (the chart behind updates as you pick); tapping outside or the cross closes the card.

   ColorPicker.open({ title, color: '#rrggbb', opacity?: 0..1, onChange(color, opacity),
                      width?: 1..4, onWidth(w), lineStyle?: 0 solid | 1 dotted | 2 dashed, onLineStyle(n) }) */
globalThis.ColorPicker = (() => {
  /* ---------- pure maths ---------- */
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const parseHex = (s) => {
    s = String(s ?? '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(s)) s = [...s].map((c) => c + c).join('');
    return /^[0-9a-f]{6}$/i.test(s) ? '#' + s.toLowerCase() : null;
  };
  const toRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    let h = 0;
    if (d) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
    return [h, mx ? d / mx : 0, mx];
  }
  function hsvToRgb(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h / 60) % 6];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }
  const mix = (hex, to, t) => { const a = toRgb(hex), b = toRgb(to); return toHex(...a.map((v, i) => v + (b[i] - v) * t)); };
  const rgba = (hex, a) => { const [r, g, b] = toRgb(hex); return `rgba(${r},${g},${b},${a})`; };

  const GREYS = ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'];
  const HUES = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'];
  const STEPS = [['#ffffff', 0.85], ['#ffffff', 0.65], ['#ffffff', 0.45], ['#ffffff', 0.25], [null, 0], ['#000000', 0.25], ['#000000', 0.5]];
  const palette = () => [GREYS, ...STEPS.map(([to, t]) => HUES.map((h) => (to ? mix(h, to, t) : h)))];
  const util = { clamp, parseHex, toRgb, toHex, rgbToHsv, hsvToRgb, mix, rgba, palette };

  if (typeof document === 'undefined') return { util };

  /* ---------- the card ---------- */
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const CHECK = 'repeating-conic-gradient(#8a8d97 0 25%,#c9ccd3 0 50%) 0 0/10px 10px';
  const X = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const CSS = `
dialog.cp{width:min(344px,calc(100vw - 24px))}
dialog.cp::backdrop{background:#0000008c}
.cp-b{padding:6px 14px 14px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:12px}
.cp-g{display:grid;grid-template-columns:repeat(10,1fr);gap:5px}
.cp-c{position:relative;aspect-ratio:1;min-width:0;padding:0;border:0;border-radius:6px;box-shadow:inset 0 0 0 1px #ffffff1f;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.cp-c:hover{transform:scale(1.08)}
.cp-c[aria-pressed=true]{box-shadow:0 0 0 2px #1f1f1f,0 0 0 4px #f2f2f2}
.cp-c:focus-visible{outline:2px solid #fff;outline-offset:2px}
.cp-r{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cp-r .cp-c{flex:none;width:calc((100% - 45px)/10);aspect-ratio:1}
.cp-t{margin:0 0 8px;font-size:12px;color:var(--mut)}
.cp-p{flex:none;width:calc((100% - 45px)/10);aspect-ratio:1;display:grid;place-items:center;padding:0;border:1px dashed #5c5c5c;border-radius:6px;background:none;color:var(--fg);font-size:18px;line-height:1}
.cp-p[aria-expanded=true]{background:#f2f2f2;color:#0f0f0f;border:1px solid #f2f2f2}
.cp-a{display:flex;flex-direction:column;gap:12px}.cp-a[hidden]{display:none}
.cp-sv{position:relative;height:150px;border-radius:10px;touch-action:none;cursor:crosshair;box-shadow:inset 0 0 0 1px #ffffff1f}
.cp-sv:focus-visible{outline:2px solid #2962ff;outline-offset:2px}
.cp-th{position:absolute;width:20px;height:20px;margin:-10px 0 0 -10px;border:3px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #0008,inset 0 0 0 1px #0008;pointer-events:none}
.cp-s{-webkit-appearance:none;appearance:none;width:100%;height:14px;margin:0;padding:0;border:0;border-radius:7px;outline:none;box-shadow:inset 0 0 0 1px #ffffff1f}
.cp-s::-webkit-slider-runnable-track{height:14px;background:none}
.cp-s::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;margin-top:-4px;border:3px solid #fff;border-radius:50%;background:var(--t,#fff);box-shadow:0 0 0 1px #0008}
.cp-s::-moz-range-thumb{width:16px;height:16px;border:3px solid #fff;border-radius:50%;background:var(--t,#fff);box-shadow:0 0 0 1px #0008}
.cp-s:focus-visible{box-shadow:0 0 0 2px #2962ff}
.cp-h{background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.cp-hx{display:flex;align-items:center;gap:10px}
.cp-pv{flex:none;width:40px;height:40px;border-radius:9px;box-shadow:inset 0 0 0 1px #ffffff2e}
.cp-hx input[type=text]{flex:1;min-width:0;height:40px;padding:0 12px;border:1px solid var(--ln);border-radius:9px;background:#2e2e2e;color:var(--fg);font:inherit;font-size:15px;font-variant-numeric:tabular-nums;text-transform:uppercase}
.cp-hx input[type=text]:focus{outline:none;border-color:#8c8c8c}.cp-hx input[aria-invalid=true]{border-color:#ef5350}
.cp-hx button{flex:none;width:40px;height:40px;display:grid;place-items:center;padding:0;border-radius:9px}
.cp-o{display:flex;align-items:center;gap:12px}.cp-o label{flex:none;font-size:14px}.cp-o .cp-s{flex:1;min-width:0}
.cp-o output{flex:none;width:44px;text-align:right;font-size:14px;font-variant-numeric:tabular-nums;color:var(--mut)}
.cp-l[hidden]{display:none}.cp-seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid var(--ln);border-radius:8px;overflow:hidden}
.cp-seg button{height:36px;padding:0 10px;border:0;border-radius:0;background:none;color:var(--fg);display:grid;place-items:center}
.cp-seg button+button{border-left:1px solid var(--ln)}.cp-seg button[aria-pressed=true]{background:#f2f2f2;color:#0f0f0f}
.cp-seg i{display:block;width:100%;border-top:2px solid currentColor}`;

  const RK = 'cpRecent';
  const recentGet = () => { try { const a = JSON.parse(localStorage.getItem(RK)); return Array.isArray(a) ? a.map(parseHex).filter(Boolean).slice(0, 9) : []; } catch { return []; } };
  const recentAdd = (hex) => { try { const v = JSON.stringify([hex, ...recentGet().filter((c) => c !== hex)].slice(0, 9)); window.Store ? Store.save(RK, v) : localStorage.setItem(RK, v); } catch {} }; // Store loads after this file

  let ui = null; // the one card, built on first open
  const cur = { hex: '#2962ff', h: 220, s: 1, v: 1 }; let op = 1, hasOp = false, cb = null;

  function build() {
    const s = el('style'); s.textContent = CSS; document.head.append(s);
    const d = el('dialog', 'sheet cp'); d.setAttribute('aria-label', 'Colour');
    d.innerHTML = `<div class="sh-h"><b id="cp-ti"></b><button class="x" data-x aria-label="Close">${X}</button></div>
<div class="cp-b">
  <div class="cp-g" id="cp-g" role="group" aria-label="Palette"></div>
  <div><p class="cp-t">Custom</p><div class="cp-r" id="cp-r"><button type="button" class="cp-p" id="cp-plus" aria-label="Pick any colour" aria-expanded="false">+</button></div></div>
  <div class="cp-a" id="cp-a" hidden>
    <div class="cp-sv" id="cp-sv" tabindex="0" role="slider" aria-label="Saturation and brightness"><div class="cp-th" id="cp-th"></div></div>
    <input type="range" class="cp-s cp-h" id="cp-hue" min="0" max="360" step="1" aria-label="Hue">
    <div class="cp-hx"><div class="cp-pv" id="cp-pv"></div><input type="text" id="cp-hex" maxlength="7" spellcheck="false" autocomplete="off" autocapitalize="off" inputmode="text" aria-label="Hex colour"><button type="button" id="cp-eye" aria-label="Pick from screen" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6l4 4M5 19l1-4 8-8 3 3-8 8-4 1zM16 4l4 4"/></svg></button></div>
  </div>
  <div class="cp-o" id="cp-o" hidden><label for="cp-op">Opacity</label><input type="range" class="cp-s" id="cp-op" min="0" max="100" step="1"><output id="cp-ov"></output></div>
  <div class="cp-l" id="cp-w" hidden><p class="cp-t">Thickness</p><div class="cp-seg" id="cp-wb" role="group" aria-label="Thickness">${[1, 2, 3, 4].map((w) => `<button type="button" data-v="${w}" aria-label="${w} px"><i style="border-top-width:${w}px"></i></button>`).join('')}</div></div>
  <div class="cp-l" id="cp-y" hidden><p class="cp-t">Line style</p><div class="cp-seg" id="cp-yb" role="group" aria-label="Line style">${['solid', 'dashed', 'dotted'].map((n) => `<button type="button" data-v="${{ solid: 0, dotted: 1, dashed: 2 }[n]}" aria-label="${n}"><i style="border-top-style:${n}"></i></button>`).join('')}</div></div>
</div>`;
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.querySelector('[data-x]').onclick = () => d.close();
    document.body.append(d);
    const $ = (id) => d.querySelector('#' + id);
    ui = { d, title: $('cp-ti'), grid: $('cp-g'), rec: $('cp-r'), plus: $('cp-plus'), adv: $('cp-a'), sv: $('cp-sv'), th: $('cp-th'), hue: $('cp-hue'), pv: $('cp-pv'), hex: $('cp-hex'), eye: $('cp-eye'), o: $('cp-o'), op: $('cp-op'), ov: $('cp-ov'), w: $('cp-w'), wb: $('cp-wb'), y: $('cp-y'), yb: $('cp-yb') };

    for (const row of palette()) for (const c of row) {
      const b = el('button', 'cp-c'); b.type = 'button'; b.dataset.c = c; b.style.background = c; b.setAttribute('aria-label', c); b.setAttribute('aria-pressed', 'false');
      ui.grid.append(b);
    }
    ui.grid.onclick = (e) => { const b = e.target.closest('.cp-c'); if (b) pick(b.dataset.c, true); };
    ui.rec.onclick = (e) => { const b = e.target.closest('.cp-c'); if (b) pick(b.dataset.c, true); };
    ui.plus.onclick = () => { const on = ui.adv.hidden; ui.adv.hidden = !on; ui.plus.setAttribute('aria-expanded', on); if (on) ui.adv.scrollIntoView({ block: 'nearest' }); };

    /* saturation / brightness area */
    const svAt = (e) => { const r = ui.sv.getBoundingClientRect(); cur.s = clamp((e.clientX - r.left) / r.width); cur.v = 1 - clamp((e.clientY - r.top) / r.height); fromHsv(); };
    ui.sv.onpointerdown = (e) => { e.preventDefault(); ui.sv.focus({ preventScroll: true }); ui.sv.setPointerCapture(e.pointerId); svAt(e); ui.sv.onpointermove = svAt; };
    ui.sv.onpointerup = ui.sv.onpointercancel = () => { ui.sv.onpointermove = null; commit(); };
    ui.sv.onkeydown = (e) => {
      const k = e.shiftKey ? 0.1 : 0.02, m = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.key];
      if (!m) return; e.preventDefault(); cur.s = clamp(cur.s + m[0]); cur.v = clamp(cur.v + m[1]); fromHsv(); commit();
    };
    ui.hue.oninput = () => { cur.h = +ui.hue.value; fromHsv(); };
    ui.hue.onchange = commit;

    /* hex field */
    ui.hex.oninput = () => { const h = parseHex(ui.hex.value); ui.hex.removeAttribute('aria-invalid'); if (h && h !== cur.hex) pick(h, false, true); };
    ui.hex.onchange = () => { const h = parseHex(ui.hex.value); if (h) { pick(h, false, true); commit(); } else { ui.hex.setAttribute('aria-invalid', 'true'); } };
    ui.hex.onblur = () => { ui.hex.value = cur.hex.toUpperCase(); ui.hex.removeAttribute('aria-invalid'); };

    if ('EyeDropper' in window) { ui.eye.hidden = false; ui.eye.onclick = async () => { try { const r = await new EyeDropper().open(); const h = parseHex(r.sRGBHex); if (h) { pick(h, false); commit(); } } catch {} }; }

    ui.op.oninput = () => { op = ui.op.value / 100; paintOp(); emit(); };
    for (const [box, fn] of [[ui.wb, 'onWidth'], [ui.yb, 'onLineStyle']]) box.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; press(box, +b.dataset.v); line[fn]?.(+b.dataset.v); };
  }

  /* ---------- state -> screen ---------- */
  let raf = 0;
  const emit = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; cb && cb(cur.hex, hasOp ? op : undefined); }); };
  const commit = () => { recentAdd(cur.hex); renderRecent(); };
  function paintOp() {
    ui.op.value = Math.round(op * 100); ui.ov.textContent = Math.round(op * 100) + '%';
    ui.op.style.background = `linear-gradient(to right,${rgba(cur.hex, 0)},${cur.hex}),${CHECK}`; ui.op.style.setProperty('--t', rgba(cur.hex, op));
  }
  function paint() {
    const hex = cur.hex;
    for (const b of ui.d.querySelectorAll('.cp-c')) b.setAttribute('aria-pressed', b.dataset.c === hex);
    ui.sv.style.background = `linear-gradient(to top,#000,#0000),linear-gradient(to right,#fff,hsl(${cur.h} 100% 50%))`;
    ui.th.style.left = cur.s * 100 + '%'; ui.th.style.top = (1 - cur.v) * 100 + '%'; ui.th.style.background = hex;
    ui.sv.setAttribute('aria-valuetext', `Saturation ${Math.round(cur.s * 100)}%, brightness ${Math.round(cur.v * 100)}%`);
    ui.hue.value = Math.round(cur.h); ui.hue.style.setProperty('--t', `hsl(${cur.h} 100% 50%)`);
    ui.pv.style.background = hex;
    if (document.activeElement !== ui.hex) ui.hex.value = hex.toUpperCase();
    if (hasOp) paintOp();
  }
  function renderRecent() {
    for (const b of ui.rec.querySelectorAll('.cp-c')) b.remove();
    for (const c of recentGet()) {
      const b = el('button', 'cp-c'); b.type = 'button'; b.dataset.c = c; b.style.background = c; b.setAttribute('aria-label', c); b.setAttribute('aria-pressed', c === cur.hex);
      ui.rec.append(b);
    }
  }
  function fromHsv() { cur.hex = toHex(...hsvToRgb(cur.h, cur.s, cur.v)); paint(); emit(); }
  /* a colour chosen from a swatch, the hex field or the screen: the hue stays when the colour has none (greys) */
  function pick(hex, doCommit, typing) {
    const [h, s, v] = rgbToHsv(...toRgb(hex));
    cur.hex = hex; cur.s = s; cur.v = v; if (s > 0.001 && v > 0.001) cur.h = h;
    if (typing) { const keep = ui.hex.value; paint(); ui.hex.value = keep; } else paint();
    emit(); if (doCommit) commit();
  }

  const press = (box, v) => { for (const b of box.children) b.setAttribute('aria-pressed', String(+b.dataset.v === v)); };
  let line = {};
  function open(o) {
    if (!ui) build();
    cb = null; // nothing is sent while the card is being set up
    ui.title.textContent = o.title || 'Colour';
    hasOp = typeof o.opacity === 'number'; op = hasOp ? clamp(o.opacity) : 1; ui.o.hidden = !hasOp;
    const hex = parseHex(o.color) || '#2962ff', [h, s, v] = rgbToHsv(...toRgb(hex));
    cur.hex = hex; cur.h = s > 0.001 ? h : cur.h; cur.s = s; cur.v = v;
    ui.adv.hidden = true; ui.plus.setAttribute('aria-expanded', 'false');
    line = o;
    ui.w.hidden = o.width === undefined; if (!ui.w.hidden) press(ui.wb, o.width);
    ui.y.hidden = o.lineStyle === undefined; if (!ui.y.hidden) press(ui.yb, o.lineStyle);
    renderRecent(); paint();
    cb = o.onChange;
    if (!ui.d.open) ui.d.showModal();
  }

  return { open, util };
})();
