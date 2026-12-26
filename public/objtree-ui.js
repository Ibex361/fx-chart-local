'use strict';
/* Object tree and Data window, after TradingView's right-toolbar panel: a column beside the chart on a wide screen, a sheet
   under it on a phone. The model is objtree.js; drawings are changed only through Draw, indicators only through Ind.
   Sources and open points: docs/OBJECT-TREE-RESEARCH.md.

   Cost: the panel is built on first open. While it is closed a change only re-applies the stacking order; a tick touches
   nothing but the Data window when that tab is showing. Names go to textContent only. */
window.Tree = (() => {
  const T = ObjTree, D = Drawings;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const svg = (d, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    tree: svg('<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 18),
    newGroup: svg('<path d="M3.5 6.5a1 1 0 0 1 1-1h5l2 2.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M12 11v5M9.5 13.5h5"/>'),
    folder: svg('<path d="M3.5 6a1 1 0 0 1 1-1h4.8l2 2.5h8.2a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M3.5 10h17"/>'),
    folderReplay: svg('<path d="M3.5 6a1 1 0 0 1 1-1h4.8l2 2.5h8.2a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M3.5 10h17"/><path d="M10 12.2l4.8 2.4-4.8 2.4z" fill="currentColor"/>'),
    clone: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'),
    order: svg('<path d="M12 3.5L18.5 10h-13zM12 20.5L5.5 14h13z"/>'),
    manage: svg('<path d="M10 19H4.5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4.8l2 2.5h8.2a1 1 0 0 1 1 1V11M3.5 10h17"/><path d="M13 14l6.5 6.5M19.5 14L13 20.5"/>'),
    chev: svg('<path d="M9 6l6 6-6 6"/>', 16),
    /* Locked and unlocked differ in shape, fill and colour: a solid body with a closed shackle, against a thin outline whose
       shackle has swung clear of it. */
    lock: svg('<path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" stroke-width="2.2"/><rect x="4.5" y="10" width="15" height="11" rx="2.5" fill="currentColor" stroke="none"/><path d="M12 14v3" stroke="#1b1406" stroke-width="2.2"/>', 18),
    lockSome: svg('<path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M9 15.5h6"/>', 18),
    unlock: svg('<rect x="10.5" y="11" width="11" height="9.5" rx="2"/><path d="M13.5 11V8a4.5 4.5 0 0 0-9 0v3"/>', 18),
    pencil: svg('<path d="M4 20l1-4L16.5 4.5l3 3L8 19zM14.5 6.5l3 3"/>'),
    gear: svg('<path d="M8 4.5h8L20.5 12 16 19.5H8L3.5 12z"/><circle cx="12" cy="12" r="3"/>'),
    wave: svg('<path d="M3.5 14.5C6 9 9 9 12 12s6 3 8.5-2.5"/>'),
    eye: svg('<path d="M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/>', 18),
    eyeOff: svg('<path d="M9.5 6.3A9 9 0 0 1 12 6c5.7 0 9 6 9 6a15 15 0 0 1-2.4 3M6.3 7.7C4.2 9.4 3 12 3 12s3.3 6 9 6a8.6 8.6 0 0 0 4-1M4 4l16 16"/>', 18),
    x: svg('<path d="M7 7l10 10M17 7L7 17"/>', 18),
    candles: svg('<path d="M8 3v3M8 18v3M16 6v3M16 16v3"/><rect x="5.5" y="6" width="5" height="12" rx=".8"/><rect x="14" y="9" width="4" height="7" rx=".8"/>', 20),
    study: svg('<path d="M3.5 17l5-6 4 3.5 8-8.5"/><path d="M3.5 20.5h17"/>'),
    sort: svg('<path d="M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3"/>', 18),
    trash: svg('<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l1 12.5h9l1-12.5M9.5 7V4.5h5V7"/>', 18),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 18),
    back: svg('<path d="M15 6l-6 6 6 6"/>', 18),
  };
  const TOUCH = matchMedia('(pointer: coarse)');

  /* ---------- state ---------- */
  const prefs = { open: false, tab: 'tree', h: 50, closed: [], ...read('otui', {}) };
  const savePrefs = () => Store.save('otui', JSON.stringify(prefs));
  const closed = new Set(Array.isArray(prefs.closed) ? prefs.closed : []);
  /* The stacking order that is not the drawings' own: how many indicators lie beneath the candles, and are the candles hidden. Synced. */
  const stack = { under: 0, hide: false, noVol: false, ...Store.read('tree', {}) };
  const VOLUME = '$v';
  const saveStack = () => Store.write('tree', stack);
  let mine = new Set(), expect = '', anchor = null, picking = false, editing = null, hoverT = null;
  let panel = null, listEl = null, barEl = null, dataEl = null, menuEl = null, raf = 0, stackSig = '', drawnSig = null;

  /* ---------- sources ---------- */
  const inds = () => window.Ind?.items || [];
  const overlay = () => inds().filter((i) => i.def.pane !== 'own');
  function sources() {
    const list = overlay().map((i) => i.id);
    list.splice(Math.min(Math.max(stack.under | 0, 0), list.length), 0, T.SERIES);
    return list;
  }
  function sourcesMoved(list) { // the tree put candles and indicators in a new order (back to front)
    const u = list.indexOf(T.SERIES);
    if (u < 0) return;
    if (stack.under !== u) { stack.under = u; saveStack(); }
    window.Ind?.reorder(list.filter((k) => k !== T.SERIES));
    applyStack();
  }
  /* The library's series order follows the tree, and Draw learns which series is where. Only when something changed. */
  const ids = new WeakMap();
  let serial = 0;
  const idOf = (s) => { if (!ids.has(s)) ids.set(s, ++serial); return ids.get(s); };
  function applyStack() {
    const list = sources().map((k) => ({ key: k, all: k === T.SERIES ? [cs] : window.Ind.seriesOf(inds().find((i) => i.id === k)) }));
    const sig = list.map((x) => `${x.key}:${x.all.map(idOf).join(',')}`).join('|');
    if (sig === stackSig) return;
    stackSig = sig;
    let n = 1; // the volume histogram stays at the very back
    try { vs.setSeriesOrder(0); for (const x of list) for (const s of x.all) s.setSeriesOrder(n++); } catch (e) { console.error('object tree', e); }
    window.Draw.setStack(list.map((x) => ({ key: x.key, series: x.all[x.all.length - 1] || null })));
  }

  /* ---------- the candles' eye ---------- */
  const seriesHidden = () => stack.hide;
  function seriesOptions() {
    if (stack.hide) cs.applyOptions({ lastValueVisible: false, priceLineVisible: false, borderVisible: false, wickVisible: false });
  }
  function setSeriesHidden(on) {
    stack.hide = on; saveStack();
    cs.applyOptions(A.seriesOptions(S)); seriesOptions(); paintBars(); changed();
  }

  const volumeHidden = () => stack.noVol;
  const showVolume = () => vs.applyOptions({ visible: hasVol && !stack.noVol });
  function setVolumeHidden(on) { stack.noVol = on; saveStack(); showVolume(); changed(); }

  /* ---------- the tree ---------- */
  const build = () => T.build(window.Draw.kept(), sources());
  const tfText = () => $('tfb-v')?.textContent || st.tf;
  const srcText = () => $('l-src')?.textContent || st.src;
  const symText = () => `${st.sym} · ${srcText()}, ${tfText()}`; // the tree's wording, then the Data window's
  const dataTitle = () => `${st.sym} · ${tfText()} · ${srcText()}`;
  const drawingName = (d) => d.name || D.TOOLS[d.type].name;
  const indName = (i) => Indicators.titleOf(i.def, i.p);
  const indById = (id) => inds().find((i) => i.id === id);
  const kindOf = (n) => (n.t === 'src' ? (n.id === T.SERIES ? 'series' : n.id === VOLUME ? 'vol' : 'ind') : n.t);
  const nodeName = (n) => (n.t === 'g' ? n.name : n.t === 'd' ? drawingName(n.d) : n.id === T.SERIES ? symText() : n.id === VOLUME ? 'Volume' : indById(n.id) ? indName(indById(n.id)) : '');
  const leafIds = (nodes) => nodes.flatMap((n) => T.leaves(n).map((d) => d.id));

  /* What is highlighted: what was chosen here, or else what the chart has selected. */
  function selection() {
    const now = window.Draw.selected().slice().sort().join();
    if (now !== expect) { mine = new Set(window.Draw.selected()); expect = now; }
    return mine;
  }
  function choose(set) {
    mine = set;
    const tree = build(), drawings = leafIds(T.picked(tree, [...set]).filter((n) => n.t !== 'src'));
    window.Draw.selectMany(drawings);
    expect = window.Draw.selected().slice().sort().join();
    render(true);
  }
  const selectedNodes = () => T.picked(build(), [...selection()]);

  /* Everything that edits the drawings' order or groups goes through here. */
  function edit(fn) {
    const tree = build();
    if (fn(tree) === false) return false;
    const r = T.flatten(tree);
    window.Draw.apply(r.items);
    sourcesMoved(r.sources);
    render(true);
    return true;
  }
  function createGroup(list) {
    const nodes = list.filter((n) => n.t !== 'src');
    if (!nodes.length) return;
    let made = null;
    edit((tree) => { made = T.group(tree, nodes.map((n) => n.id), T.nextName(tree)); return !!made; });
    if (made) choose(new Set([made.id]));
  }
  const visual = (list, op) => edit((tree) => T.order(tree, list.map((n) => n.id), op));
  const drawingsOf = (list) => leafIds(list.filter((n) => n.t !== 'src'));
  const allOf = (list, k) => { const ds = list.flatMap((n) => T.leaves(n)); return ds.length > 0 && ds.every((d) => d[k]); };

  const hiddenNode = (n) => (n.t === 'src' ? (n.id === T.SERIES ? stack.hide : n.id === VOLUME ? stack.noVol : !indById(n.id)?.on) : allOf([n], 'hide'));
  function setHidden(list, hide) {
    for (const n of list) {
      if (n.t !== 'src') for (const d of T.leaves(n)) { if (hide) d.hide = true; else delete d.hide; }
      else if (n.id === T.SERIES) setSeriesHidden(hide);
      else if (n.id === VOLUME) setVolumeHidden(hide);
      else { const i = indById(n.id); if (i && i.on === hide) window.Ind.toggle(i); }
    }
    if (list.some((n) => n.t !== 'src')) window.Draw.apply();
    render(true);
  }
  function setLocked(list, lock) {
    for (const n of list) for (const d of T.leaves(n)) d.lock = lock;
    window.Draw.apply(); render(true);
  }
  function remove(list) {
    const indList = list.filter((n) => n.t === 'src' && n.id !== T.SERIES).map((n) => indById(n.id)).filter(Boolean);
    const draws = drawingsOf(list);
    if (indList.length) {
      const before = window.Ind.snapshot(), drawn = draws.length ? window.Draw.snapshot() : null;
      for (const i of indList) window.Ind.remove(i);
      if (draws.length) window.Draw.removeMany(draws);
      toast(indList.length === 1 && !draws.length ? `${indList[0].def.short} removed` : 'Removed', 'Undo', () => { window.Ind.restore(before); if (drawn) window.Draw.restore(drawn); });
    } else if (draws.length) window.Draw.removeMany(draws);
    render(true);
  }
  function settings(n) {
    if (n.t === 'src') {
      if (n.id === T.SERIES) return void $('sc-s').click();
      const i = indById(n.id);
      return void (i && window.Ind.settings(i));
    }
    window.Draw.settings(T.leaves(n).map((d) => d.id));
  }

  /* ---------- panel ---------- */
  const CSS = `
#ot{--ot-bg:#0f0f0f;--ot-ln:#2e2e2e;--ot-fg:#dbdbdb;--ot-mut:#8c8c8c;--ot-hi:#1f1f1f;--ot-sel:#142e61;display:none;flex:0 0 auto;flex-direction:column;position:relative;height:var(--oth,50%);min-height:0;min-width:0;border-top:1px solid var(--ot-ln);background:var(--ot-bg);color:var(--ot-fg);font:400 14px/18px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
#ot.open{display:flex}
#ot button,.ot-menu button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
#ot .ot-data button{cursor:pointer}
#ot button:focus-visible,.ot-menu button:focus-visible,.ot-row:focus-visible{outline:2px solid #2962ff;outline-offset:-2px}
.ot-grip{height:14px;flex:none;display:grid;place-items:center;cursor:ns-resize;touch-action:none;position:relative}.ot-grip::before{content:'';position:absolute;left:0;right:0;top:-16px;bottom:0}.ot-grip::after{content:'';width:36px;height:4px;border-radius:2px;background:#4a4a4a}
.ot-h{display:flex;align-items:center;flex:none;gap:6px;padding:10px 8px 4px 14px}
.ot-tabs{display:flex;flex:1;min-width:0;padding:2px;border-radius:8px;background:#242424}
#ot .ot-tabs button{flex:1;height:30px;border:1px solid transparent;border-radius:6px;font-size:14px;color:#c4c4c4;white-space:nowrap}
#ot .ot-tabs button[aria-selected=true]{background:var(--ot-bg);border-color:#3a3a3a;color:#fff;font-weight:600}
#ot .ot-ib{width:34px;height:34px;flex:none;display:grid;place-items:center;border-radius:6px}
#ot .ot-ib:disabled{color:#4a4a4a;cursor:default}
@media (hover:hover){#ot .ot-ib:not(:disabled):hover,#ot .ot-act button:not(:disabled):hover{background:#2e2e2e;color:#fff}#ot .ot-tabs button[aria-selected=false]:hover{color:#fff}}
.ot-bar{display:flex;align-items:center;flex:none;gap:2px;height:40px;padding:0 6px;border-bottom:1px solid var(--ot-ln)}
.ot-bar .gap{flex:1}.ot-bar .n{padding:0 8px;font-size:12px;color:var(--ot-mut)}
#ot .ot-done{height:30px;padding:0 12px;border-radius:6px;background:#f2f2f2;color:#0f0f0f;font-weight:600}
.ot-list{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:4px 0 calc(8px + env(safe-area-inset-bottom));position:relative;touch-action:pan-y}
.ot-row{position:relative;display:flex;align-items:center;height:38px;padding:0 6px 0 calc(4px + var(--d,0) * 26px);outline:none;cursor:default}
.ot-row .ch{width:20px;height:38px;flex:none;display:grid;place-items:center;color:var(--ot-mut)}
.ot-row .ch svg{transition:transform .12s}.ot-row .ch[aria-expanded=true] svg{transform:rotate(90deg)}
.ot-row .ic{width:28px;flex:none;display:grid;place-items:center;margin-right:8px}.ot-row .ic svg{width:24px;height:24px;stroke-width:1.2}
.ot-row .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ot-row.series .nm{font-weight:600}
.ot-row.replay .ic,.ot-row.replay .nm{color:#b39ddb}
.ot-row.positions .ic,.ot-row.positions .nm{color:#80cbe8}
.ot-row input.nm{height:30px;margin-right:8px;padding:0 6px;border:1px solid #2962ff;border-radius:6px;background:#0f0f0f;color:#fff;font:inherit;user-select:text;-webkit-user-select:text}
.ot-act{display:flex;flex:none;gap:2px}
#ot .ot-act button{width:28px;height:28px;display:grid;place-items:center;border-radius:6px;color:#9a9a9a}
#ot .ot-act button.locked{position:relative;isolation:isolate;color:#ffb02e}
#ot .ot-act button.locked::before{content:'';position:absolute;z-index:-1;top:50%;left:50%;width:28px;height:28px;margin:-14px;border-radius:7px;background:#ffb02e26}
#ot .ot-act button.some{color:#ffb02e}
.ot-row.off .nm,.ot-row.off .ic{opacity:.3}
.ot-row.sub{background:#0f1c3a}.ot-row.sel{background:var(--ot-sel)}
.ot-row .tick{width:22px;flex:none;display:none;place-items:center}.ot-list.picking .tick{display:grid}.ot-list.picking .sel .tick{color:#5b8cff}
@media (hover:hover){.ot-row:not(.sel):hover{background:var(--ot-hi)}.ot-act button:not(.keep){visibility:hidden}.ot-row:hover .ot-act button,.ot-row:focus-within .ot-act button{visibility:visible}}
.ot-row.drag{opacity:.4}
.ot-row.into{background:#2962ff40;box-shadow:inset 0 0 0 1px #2962ff}
.ot-row.before::before,.ot-row.after::after{content:'';position:absolute;left:calc(4px + var(--d,0) * 26px);right:0;height:2px;background:#2962ff;z-index:1}
.ot-row.before::after,.ot-row.after::before{content:'';position:absolute;left:calc(var(--d,0) * 26px);width:4px;height:4px;border:2px solid #2962ff;border-radius:50%;background:var(--ot-bg);z-index:2}
.ot-row.before::before,.ot-row.before::after{top:-1px}.ot-row.after::after,.ot-row.after::before{bottom:-1px}
.ot-row.before::after{top:-4px}.ot-row.after::before{bottom:-4px}
.ot-ghost{position:fixed;z-index:41;display:flex;align-items:center;gap:8px;height:36px;padding:0 10px;border-radius:4px;background:#2962ff38;pointer-events:none;opacity:.9}
.ot-ghost .ic{display:grid;width:28px;place-items:center}
.ot-pane{height:1px;margin:4px 0;background:var(--ot-ln)}
.ot-empty{padding:16px;color:var(--ot-mut);font-size:13px;text-align:center}
.ot-data{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 0 calc(8px + env(safe-area-inset-bottom));font-size:14px;font-variant-numeric:tabular-nums}
.ot-data section{padding:8px 0;border-bottom:1px solid var(--ot-ln)}
.ot-data h3{display:flex;align-items:center;gap:8px;margin:0;padding:0 8px 0 14px;min-height:32px;font-size:14px;font-weight:600}
.ot-data h3>i{display:grid;flex:none}.ot-data h3>span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ot-data h3>button{width:28px;height:28px;flex:none;display:grid;place-items:center;border-radius:6px;color:#9a9a9a}
.ot-data section.off h3>span,.ot-data section.off h3>i{opacity:.3}
@media (hover:hover){.ot-data section:not(:first-child):hover{background:var(--ot-hi)}.ot-data section:not(.off) h3>button{visibility:hidden}.ot-data section:hover h3>button{visibility:visible}}
.ot-data dl{display:flex;justify-content:space-between;gap:12px;margin:0;padding:4px 14px}.ot-data dt{color:#b8b8b8;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ot-data dd{margin:0;text-align:right;white-space:nowrap}
.ot-menu{position:fixed;z-index:40;min-width:220px;max-width:min(300px,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow-y:auto;padding:6px 0;border:1px solid #2e2e2e;border-radius:8px;background:#1f1f1f;color:#dbdbdb;box-shadow:0 4px 18px #000a;font:400 14px/18px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif}
.ot-menu button{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:0 12px;text-align:left}
.ot-menu button>kbd{font:inherit;color:#6b6b6b}.ot-menu button>i{width:20px;flex:none;display:grid;place-items:center}.ot-menu button>span{flex:1;min-width:0}.ot-menu button>b{display:grid;color:#8c8c8c}
@media (hover:hover){.ot-menu button:hover,.ot-menu button.on{background:#2e2e2e}}.ot-menu button:active{background:#2e2e2e}
.ot-menu hr{border:0;border-top:1px solid #3d3d3d;margin:6px 0}
@media (pointer:coarse){#ot .ot-tabs button{height:34px}.ot-row{height:44px}.ot-row .ch{height:44px;width:24px}#ot .ot-act button{width:36px;height:40px}.ot-menu button{min-height:44px}}
@media (min-width:760px){#ot{height:auto;width:300px;border-top:0;border-left:1px solid var(--ot-ln)}.ot-grip{display:none}}
html.ml-cell #ot.open{position:fixed;inset:0 0 0 auto;width:min(300px,100%);height:auto;z-index:20;border-top:0;border-left:1px solid var(--ot-ln)}
dialog.ot-man{width:min(420px,calc(100vw - 24px));height:min(560px,84dvh)}
.ot-man .tools{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 16px 10px;border-bottom:1px solid var(--ln)}
.ot-man .body{flex:1;min-height:0;overflow:auto}
.ot-man .b{display:flex;align-items:center;border-bottom:1px solid #2e2e2e}.ot-man .b.here{background:#2962ff;color:#fff}.ot-man .b.here small{color:#dbe4ff}
.ot-man .b>button.t{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-height:56px;padding:8px 16px;border:0;border-radius:0;background:none;text-align:left}
.ot-man .b small{color:var(--mut);font-size:12px}
.ot-man .b .x{margin-right:6px}
.ot-man ul{margin:0;padding:0 16px 10px 32px;color:var(--mut);font-size:13px;line-height:20px;border-bottom:1px solid #2e2e2e}`;
  const style = el('style'); style.textContent = CSS; document.head.append(style);

  const button = el('button', 'tb');
  button.id = 'otbtn'; button.type = 'button'; button.title = 'Object tree and data window'; button.setAttribute('aria-label', button.title);
  button.innerHTML = ICON.tree; button.setAttribute('aria-pressed', 'false');
  $('tools-l').append(button);

  function ibtn(cls, html, label, on) {
    const b = el('button', cls); b.type = 'button'; b.innerHTML = html; b.title = label; b.setAttribute('aria-label', label);
    if (on) b.onclick = on;
    return b;
  }
  function make() {
    if (panel) return;
    panel = el('div'); panel.id = 'ot'; panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Object tree and data window');
    panel.style.setProperty('--oth', prefs.h + '%');
    panel.innerHTML = '<div class="ot-grip" role="separator" aria-label="Resize panel"></div><div class="ot-h"><div class="ot-tabs" role="tablist"><button type="button" role="tab" data-t="tree">Object Tree</button><button type="button" role="tab" data-t="data">Data Window</button></div></div><div class="ot-bar" role="toolbar" aria-label="Object tree actions"></div><div class="ot-list" role="tree" aria-multiselectable="true"></div><div class="ot-data"></div>';
    panel.querySelector('.ot-h').append(ibtn('ot-ib', ICON.close, 'Close', close));
    panel.querySelector('.ot-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) tab(b.dataset.t); };
    barEl = panel.querySelector('.ot-bar'); listEl = panel.querySelector('.ot-list'); dataEl = panel.querySelector('.ot-data');
    $('main').append(panel);
    dataEl.addEventListener('click', dataClick);
    listEl.addEventListener('pointerdown', press);
    listEl.addEventListener('click', click);
    listEl.addEventListener('dblclick', dbl);
    listEl.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const row = e.target.closest('.ot-row');
      if (row && !TOUCH.matches) rowMenu(row.dataset.id, e.clientX, e.clientY);
    });
    listEl.addEventListener('touchmove', (e) => { if (drag?.live) e.preventDefault(); }, { passive: false });
    panel.addEventListener('keydown', keys);
    resizer(panel.querySelector('.ot-grip'));
  }
  function resizer(grip) {
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      const total = $('main').getBoundingClientRect(), move = (ev) => {
        prefs.h = Math.round(Math.min(80, Math.max(25, ((total.bottom - ev.clientY) / total.height) * 100)));
        panel.style.setProperty('--oth', prefs.h + '%');
      };
      const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); savePrefs(); };
      grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    });
  }

  const isOpen = () => !!panel && panel.classList.contains('open');
  function open(which = prefs.tab) {
    window.Watch?.close(); window.Alerts?.close(); // one panel at a time, as on TradingView's right toolbar
    make(); panel.classList.add('open'); button.classList.add('on'); button.setAttribute('aria-pressed', 'true');
    prefs.open = true; tab(which);
  }
  function close() {
    if (!isOpen()) return;
    closeMenu(); editing = null; picking = false;
    panel.classList.remove('open'); button.classList.remove('on'); button.setAttribute('aria-pressed', 'false');
    prefs.open = false; savePrefs();
  }
  function tab(which) {
    prefs.tab = which === 'data' ? 'data' : 'tree'; savePrefs(); closeMenu();
    for (const b of panel.querySelectorAll('[data-t]')) b.setAttribute('aria-selected', b.dataset.t === prefs.tab);
    barEl.hidden = listEl.hidden = prefs.tab !== 'tree'; dataEl.hidden = prefs.tab !== 'data';
    drawnSig = null;
    if (prefs.tab === 'tree') render(true); else data();
  }
  button.onclick = () => (isOpen() ? close() : open());

  /* ---------- drawing the list ---------- */
  function startRename(id) {
    if (T.AUTO.has(id)) return;
    editing = id; render(true);
  }
  function row(n, depth, sel, sub) {
    const kind = kindOf(n), r = el('div', 'ot-row ' + kind);
    const auto = n.id === T.REPLAY.id ? 'replay' : n.id === T.POSITIONS.id ? 'positions' : ''; // told apart by colour (replay also by a play mark)
    if (auto) r.classList.add(auto);
    r.dataset.id = n.id; r.style.setProperty('--d', depth); r.setAttribute('role', 'treeitem'); r.tabIndex = -1;
    r.setAttribute('aria-selected', sel.has(n.id)); r.setAttribute('aria-level', depth + 1);
    const off = hiddenNode(n), locked = n.t !== 'src' && allOf([n], 'lock');
    const some = !locked && n.t === 'g' && T.leaves(n).some((d) => d.lock);
    r.classList.toggle('sel', sel.has(n.id)); r.classList.toggle('sub', !!sub && !sel.has(n.id)); r.classList.toggle('off', off);
    const tick = el('span', 'tick'); tick.innerHTML = sel.has(n.id) ? ICON.check : '';
    const ch = el('span', 'ch');
    if (kind === 'g') { ch.innerHTML = ICON.chev; ch.dataset.a = 'fold'; ch.setAttribute('aria-expanded', !closed.has(n.id)); r.setAttribute('aria-expanded', !closed.has(n.id)); }
    const ic = el('span', 'ic');
    ic.innerHTML = kind === 'g' ? (auto === 'replay' ? ICON.folderReplay : ICON.folder) : kind === 'series' ? ICON.candles : kind === 'ind' || kind === 'vol' ? ICON.wave : window.Draw.icons[n.d.type] || ICON.wave;
    if (editing === n.id) { // the box takes the place of the icon and name, as on TradingView
      const nm = el('input', 'nm'); nm.maxLength = 60; nm.value = nodeName(n); nm.setAttribute('aria-label', 'Name');
      let done = false;
      const finish = (keep) => {
        if (done) return; done = true; editing = null;
        const v = nm.value.trim().slice(0, 60);
        if (keep && v) edit((tree) => {
          const f = T.find(tree, n.id);
          if (!f) return false;
          if (f.node.t === 'g') f.node.name = v; else f.node.d.name = v === D.TOOLS[f.node.d.type].name ? '' : v;
          return true;
        });
        render(true);
      };
      nm.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
      nm.onblur = () => finish(true);
      r.append(tick, ch, nm);
      return r;
    }
    const nm = el('span', 'nm', nodeName(n)); nm.title = nodeName(n);
    const act = el('span', 'ot-act');
    const add = (a, icon, label, cls) => { const b = ibtn(cls, icon, label); b.dataset.a = a; b.tabIndex = -1; act.append(b); };
    const space = () => { const gap = el('button'); gap.disabled = true; gap.tabIndex = -1; gap.setAttribute('aria-hidden', 'true'); act.append(gap); };
    if (n.t === 'src') space();
    else add('lock', locked ? ICON.lock : some ? ICON.lockSome : ICON.unlock, locked ? 'Unlock' : 'Lock', locked ? 'keep locked' : some ? 'keep some' : '');
    add('eye', off ? ICON.eyeOff : ICON.eye, off ? 'Show' : 'Hide', off ? 'keep' : '');
    if (kind === 'series' || kind === 'vol') space(); else add('x', ICON.x, 'Remove', '');
    r.append(tick, ch, ic, nm, act);
    return r;
  }
  function render(force) {
    if (!isOpen() || prefs.tab !== 'tree' || drag?.live || (editing && !force)) return;
    const tree = build(), sel = selection();
    const own = inds().filter((i) => i.def.pane === 'own');
    const sig = JSON.stringify([symText(), stack.hide, stack.noVol, hasVol, [...sel], picking, editing, [...closed], T.rows(tree, closed).map((x) => [x.n.id, x.depth, nodeName(x.n), hiddenNode(x.n), x.n.t !== 'src' && T.leaves(x.n).map((d) => +!!d.lock).join('')]), own.map((i) => [i.id, indName(i), i.on])]);
    if (sig === drawnSig && !force) return;
    drawnSig = sig;
    const top = listEl.scrollTop, focus = listEl.querySelector('.ot-row:focus')?.dataset.id;
    let under = Infinity; // the depth of the selected group whose contents are being listed: shaded, as on TradingView
    const kids = T.rows(tree, closed).map(({ n, depth }) => {
      if (depth <= under) under = Infinity;
      const r = row(n, depth, sel, depth > under);
      if (n.t === 'g' && sel.has(n.id) && under === Infinity) under = depth;
      return r;
    });
    if (hasVol) kids.push(row({ t: 'src', id: VOLUME }, 0, sel)); // the histogram is always behind everything on the price pane
    for (const i of own) kids.push(el('div', 'ot-pane'), row({ t: 'src', id: i.id }, 0, sel)); // each pane of its own, under the price pane
    if (!window.Draw.kept().length) kids.push(el('div', 'ot-empty', 'No drawings on this chart yet'));
    listEl.replaceChildren(...kids); listEl.classList.toggle('picking', picking); listEl.scrollTop = top;
    const first = listEl.querySelector(focus ? `.ot-row[data-id="${CSS_ESC(focus)}"]` : '.ot-row');
    if (first) { first.tabIndex = 0; if (focus) first.focus({ preventScroll: true }); }
    const input = listEl.querySelector('input.nm');
    if (input) { input.focus(); input.select(); }
    toolbar(tree, sel);
  }
  const CSS_ESC = (s) => window.CSS.escape(s);
  function toolbar(tree, sel) {
    const nodes = T.picked(tree, [...sel]), draws = nodes.filter((n) => n.t !== 'src');
    const kids = [
      ibtn('ot-ib', ICON.newGroup, 'Create a group of drawings', () => createGroup(draws)),
      ibtn('ot-ib', ICON.clone, 'Clone', () => { window.Draw.cloneMany(drawingsOf(draws)); render(true); }),
      ibtn('ot-ib', ICON.order, 'Visual order', (e) => { const r = e.currentTarget.getBoundingClientRect(); menu(orderItems(nodes), r.left, r.bottom + 4); }),
    ];
    kids[0].disabled = kids[1].disabled = !draws.length; kids[2].disabled = !nodes.length;
    if (picking) kids.push(el('span', 'n', `${sel.size} selected`));
    kids.push(el('span', 'gap'));
    if (picking) { const done = el('button', 'ot-done', 'Done'); done.type = 'button'; done.onclick = () => { picking = false; render(true); }; kids.push(done); }
    else kids.push(ibtn('ot-ib', ICON.manage, 'Manage drawings', manage));
    barEl.replaceChildren(...kids);
  }

  /* ---------- clicks ---------- */
  let renameT = 0, swallow = 0, last = { id: null, at: 0 };
  const nodeOf = (id) => T.find(build(), id)?.node || (id === VOLUME || indById(id) ? { t: 'src', id } : null);
  function click(e) {
    const r = e.target.closest('.ot-row');
    clearTimeout(renameT);
    if (performance.now() - swallow < 400) return; // the end of a drag or a long press
    if (!r) { if (!picking && !e.target.closest('.ot-pane')) choose(new Set()); return; }
    const id = r.dataset.id, n = nodeOf(id), a = e.target.closest('[data-a]')?.dataset.a;
    if (!n || e.target.matches('input')) return;
    if (a === 'fold') { if (closed.has(id)) closed.delete(id); else closed.add(id); prefs.closed = [...closed].slice(-200); savePrefs(); return render(true); }
    if (a === 'eye') return setHidden([n], !hiddenNode(n));
    if (a === 'lock') return setLocked([n], !allOf([n], 'lock'));
    if (a === 'x') return remove([n]);
    const sel = new Set(selection()), rows = [...listEl.querySelectorAll('.ot-row')].map((x) => x.dataset.id);
    if (e.ctrlKey || e.metaKey || picking) {
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      anchor = id;
    } else if (e.shiftKey && anchor && rows.includes(anchor)) {
      const a0 = rows.indexOf(anchor), a1 = rows.indexOf(id);
      sel.clear(); for (const x of rows.slice(Math.min(a0, a1), Math.max(a0, a1) + 1)) sel.add(x);
    } else {
      const again = sel.size === 1 && sel.has(id) && e.target.matches('.nm') && !TOUCH.matches && (n.t === 'd' || n.t === 'g');
      if (again && performance.now() - last.at > 500) renameT = setTimeout(() => startRename(id), 450); // a slow second click renames
      sel.clear(); sel.add(id); anchor = id;
    }
    const double = TOUCH.matches && !picking && last.id === id && performance.now() - last.at < 350;
    last = { id, at: performance.now() };
    choose(sel);
    r.blur();
    listEl.querySelector(`.ot-row[data-id="${CSS_ESC(id)}"]`)?.focus({ preventScroll: true });
    if (double) settings(n);
  }
  function dbl(e) {
    clearTimeout(renameT);
    const r = e.target.closest('.ot-row');
    if (!r || e.target.closest('[data-a]') || e.target.matches('input') || TOUCH.matches) return;
    const n = nodeOf(r.dataset.id);
    if (!n) return;
    if (n.t === 'g') startRename(n.id); else settings(n);
  }
  function keys(e) {
    if (e.target.matches('input') || prefs.tab !== 'tree') return;
    const rows = [...listEl.querySelectorAll('.ot-row')], at = rows.indexOf(document.activeElement), sel = selectedNodes();
    const go = (i) => { const r = rows[Math.min(rows.length - 1, Math.max(0, i))]; if (!r) return; anchor = r.dataset.id; choose(new Set([anchor])); listEl.querySelector(`.ot-row[data-id="${CSS_ESC(anchor)}"]`)?.focus(); };
    const n = at >= 0 ? nodeOf(rows[at].dataset.id) : sel[0];
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && n?.t === 'g') { if (e.key === 'ArrowLeft') closed.add(n.id); else closed.delete(n.id); render(true); }
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(sel);
    else if (e.key === 'Enter' && n) settings(n);
    else if (e.key === 'F2' && n && n.t !== 'src') startRename(n.id);
    else if (e.key === 'Escape') { if (menuEl) closeMenu(); else choose(new Set()); }
    else return;
    e.preventDefault(); e.stopPropagation();
  }

  /* ---------- drag and drop (mouse: drag; finger: press and hold, then drag; hold and let go: the menu) ---------- */
  let drag = null;
  function press(e) {
    const r = e.target.closest('.ot-row');
    if (!r || e.button > 0 || e.target.closest('[data-a]') || e.target.matches('input')) return;
    const touch = e.pointerType !== 'mouse';
    drag = { id: r.dataset.id, x: e.clientX, y: e.clientY, touch, live: false, held: false, moved: false, drop: null, pid: e.pointerId, lp: 0 };
    if (touch) drag.lp = setTimeout(() => { if (!drag) return; drag.held = true; lift(); navigator.vibrate?.(12); }, 420);
    addEventListener('pointermove', dragMove); addEventListener('pointerup', dragEnd); addEventListener('pointercancel', dragEnd);
  }
  function lift() {
    const n = nodeOf(drag.id);
    if (!n) return;
    const sel = selection();
    drag.ids = sel.has(drag.id) ? [...sel] : [drag.id];
    drag.live = true;
    for (const x of listEl.querySelectorAll('.ot-row')) x.classList.toggle('drag', drag.ids.includes(x.dataset.id));
    const from = listEl.querySelector(`.ot-row[data-id="${CSS_ESC(drag.id)}"]`);
    if (from) {
      const rc = from.getBoundingClientRect(), g = el('div', 'ot-ghost');
      g.append(from.querySelector('.ic').cloneNode(true), el('span', '', drag.ids.length > 1 ? `${drag.ids.length} objects` : from.querySelector('.nm').textContent));
      g.style.width = rc.width - 40 + 'px'; g.hidden = true; panel.append(g);
      drag.ghost = g; drag.dx = drag.x - rc.left - 20;
    }
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > (drag.touch ? 8 : 4);
    if (!drag.live) {
      if (!far) return;
      if (drag.touch) return dragDone(); // a swipe scrolls the list
      lift();
      if (!drag.live) return;
    }
    if (!far && !drag.moved) return;
    drag.moved = true;
    if (drag.ghost) { drag.ghost.hidden = false; drag.ghost.style.left = e.clientX - drag.dx + 'px'; drag.ghost.style.top = e.clientY - 18 + 'px'; }
    const box = listEl.getBoundingClientRect();
    if (e.clientY < box.top + 28) listEl.scrollTop -= 10; else if (e.clientY > box.bottom - 28) listEl.scrollTop += 10;
    for (const x of listEl.querySelectorAll('.before,.after,.into')) x.classList.remove('before', 'after', 'into');
    drag.drop = null;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.ot-row');
    if (!over || !listEl.contains(over) || drag.ids.includes(over.dataset.id)) return;
    const rc = over.getBoundingClientRect(), f = (e.clientY - rc.top) / rc.height;
    const group = nodeOf(over.dataset.id)?.t === 'g';
    const where = group ? (f < 0.28 ? 'before' : 'into') : f < 0.5 ? 'before' : 'after';
    const trial = build(); // only offer a drop that the model accepts
    if (!T.move(trial, drag.ids, over.dataset.id, where)) return;
    over.classList.add(where); drag.drop = { id: over.dataset.id, where };
  }
  function dragDone() {
    if (!drag) return;
    clearTimeout(drag.lp); drag.ghost?.remove();
    removeEventListener('pointermove', dragMove); removeEventListener('pointerup', dragEnd); removeEventListener('pointercancel', dragEnd);
    drag = null;
  }
  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const k = drag, cancel = e.type === 'pointercancel';
    dragDone();
    if (!k.live) return;
    swallow = performance.now();
    if (!cancel && k.drop) edit((tree) => T.move(tree, k.ids, k.drop.id, k.drop.where));
    else { render(true); if (!cancel && k.held && !k.moved) rowMenu(k.id, e.clientX, e.clientY); }
  }

  /* ---------- menus ---------- */
  function closeMenu() {
    if (!menuEl) return;
    menuEl.remove(); menuEl = null; removeEventListener('pointerdown', away, true);
  }
  function away(e) { if (!e.target.closest?.('.ot-menu')) closeMenu(); }
  /* items: '-' | { label, icon, fn } | { label, icon, sub: items }. A submenu opens in place, with a way back. */
  function menu(items, x, y, back) {
    closeMenu();
    const m = el('div', 'ot-menu'); m.setAttribute('role', 'menu');
    /* A long press opens the menu under the finger: the click that lifting it makes must not press an item. */
    let armed = false;
    m.addEventListener('pointerdown', () => { armed = true; }, true);
    m.addEventListener('click', (e) => { if (!armed && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);
    if (back) {
      const b = el('button'); b.type = 'button'; b.innerHTML = `<i>${ICON.back}</i>`; b.append(el('span', '', back.title));
      b.onclick = () => menu(back.items, x, y);
      m.append(b, el('hr'));
    }
    for (const it of items) {
      if (it === '-') { m.append(el('hr')); continue; }
      const b = el('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
      const i = el('i'); i.innerHTML = it.icon || ''; b.append(i, el('span', '', it.label));
      if (it.sub) { const c = el('b'); c.innerHTML = ICON.chev; b.append(c); b.setAttribute('aria-haspopup', 'menu'); }
      if (it.hint) b.append(el('kbd', '', it.hint));
      b.onclick = () => { if (it.sub) return menu(it.sub, x, y, { title: it.label, items }); closeMenu(); it.fn(); };
      m.append(b);
    }
    m.addEventListener('keydown', (e) => {
      const list = [...m.querySelectorAll('button')], at = list.indexOf(document.activeElement);
      if (e.key === 'Escape') closeMenu();
      else if (e.key === 'ArrowDown') list[(at + 1) % list.length]?.focus();
      else if (e.key === 'ArrowUp') list[(at - 1 + list.length) % list.length]?.focus();
      else return;
      e.preventDefault(); e.stopPropagation();
    });
    document.body.append(m);
    m.style.left = Math.min(Math.max(8, x), Math.max(8, innerWidth - m.offsetWidth - 8)) + 'px';
    m.style.top = Math.min(Math.max(8, y), Math.max(8, innerHeight - m.offsetHeight - 8)) + 'px';
    menuEl = m; m.querySelector('button')?.focus({ preventScroll: true });
    setTimeout(() => { if (menuEl === m) addEventListener('pointerdown', away, true); });
  }
  const orderItems = (nodes) => [['Bring to front', 'front'], ['Bring forward', 'forward'], ['Send backward', 'backward'], ['Send to back', 'back']].map(([label, op]) => ({ label, fn: () => visual(nodes, op) }));
  const VIS = [['Current interval only', 'current'], ['Current interval and above', 'above'], ['Current interval and below', 'below'], ['All intervals', 'all']];
  function rowMenu(id, x, y) {
    if (!selection().has(id)) { anchor = id; choose(new Set([id])); }
    const nodes = selectedNodes(), n = nodeOf(id);
    if (!n || !nodes.length) return;
    const one = nodes.length === 1, kinds = new Set(nodes.map(kindOf));
    const draws = nodes.filter((z) => z.t !== 'src'), onlyDraws = draws.length === nodes.length;
    const hidden = nodes.every(hiddenNode), locked = onlyDraws && allOf(nodes, 'lock');
    const items = [], sep = () => { if (items.length && items[items.length - 1] !== '-') items.push('-'); };
    const group = one && n.t === 'g', alerts = one && window.Alerts;
    if (alerts && kinds.has('ind')) items.push({ label: 'Add alert…', fn: () => window.Alerts.forIndicator(indById(n.id)) });
    if (alerts && kinds.has('d') && window.AlertDraw?.supports(n.d)) items.push({ label: 'Add alert…', fn: () => window.Alerts.forDrawing(n.d) });
    sep();
    const rename = { label: 'Rename', icon: ICON.pencil, fn: () => startRename(n.id) };
    if (group) { if (!T.AUTO.has(n.id)) items.push(rename); } // a group's own menu is short on TradingView
    else {
      items.push({ label: 'Visual order', icon: ICON.order, sub: orderItems(nodes) });
      if (onlyDraws) {
        items.push({ label: 'Visibility on intervals', sub: VIS.map(([label, k]) => ({ label, fn: () => { window.Draw.visPreset(drawingsOf(nodes), k); render(true); } })) }, '-');
        items.push({ label: 'Create a group of drawings', icon: ICON.newGroup, fn: () => createGroup(nodes) });
        items.push({ label: 'Clone', icon: ICON.clone, fn: () => { window.Draw.cloneMany(drawingsOf(nodes)); render(true); } });
        if (one) items.push(rename);
      }
    }
    sep();
    if (onlyDraws) items.push({ label: locked ? 'Unlock' : 'Lock', icon: locked ? ICON.unlock : ICON.lock, fn: () => setLocked(nodes, !locked) });
    items.push({ label: hidden ? 'Show' : 'Hide', icon: hidden ? ICON.eye : ICON.eyeOff, fn: () => setHidden(nodes, !hidden) });
    if (!kinds.has('series')) items.push({ label: 'Remove', icon: ICON.trash, hint: TOUCH.matches ? '' : 'Del', fn: () => remove(nodes) });
    if (TOUCH.matches && !picking) items.push('-', { label: 'Select multiple', icon: ICON.check, fn: () => { picking = true; render(true); } });
    if (one || onlyDraws) items.push('-', { label: 'Settings…', icon: ICON.gear, fn: () => (one ? settings(n) : window.Draw.settings(drawingsOf(nodes))) });
    menu(items, x, y);
  }

  /* ---------- Manage drawings: every chart that holds drawings, sorted by name or date ---------- */
  let man = null, manSort = 'date', manOpen = null;
  function manage() {
    if (!man) {
      man = el('dialog', 'sheet ot-man');
      man.innerHTML = '<div class="sh-h"><b>Manage drawings</b></div><div class="tools"></div><div class="body"></div>';
      man.querySelector('.sh-h').append(ibtn('x', ICON.close, 'Close', () => man.close()));
      man.addEventListener('click', (e) => { if (e.target === man) man.close(); });
      document.body.append(man);
    }
    manOpen = null; man.showModal(); boards();
  }
  async function boards() {
    const body = man.querySelector('.body'), tools = man.querySelector('.tools');
    const sortBtn = el('button', '', manSort === 'date' ? 'Sorted by date' : 'Sorted by name'); sortBtn.type = 'button'; sortBtn.onclick = () => { manSort = manSort === 'date' ? 'name' : 'date'; boards(); };
    const imp = el('button', '', 'Import drawings…'); imp.type = 'button'; imp.onclick = () => { man.close(); window.Draw.importDrawings(); };
    tools.replaceChildren(sortBtn, imp);
    let list = (await Store.boards()).filter((b) => b.count > 0 && b.id !== window.Draw.board());
    const here = window.Draw.kept(), id = window.Draw.board();
    if (here.length && id) { const p = D.parseBoard(id); if (p) list.push({ id, ...p, count: here.length, updated: Date.now() }); }
    list.sort((a, b) => (manSort === 'name' ? a.sym.localeCompare(b.sym) || a.src.localeCompare(b.src) : (b.updated || 0) - (a.updated || 0)));
    if (!list.length) return body.replaceChildren(el('div', 'ot-empty', 'No drawings saved'));
    const kids = [];
    for (const b of list) {
      const wrap = el('div', 'b' + (b.id === id ? ' here' : '')), t = el('button', 't');
      t.type = 'button';
      t.append(el('b', '', `${b.src}:${b.sym}`), el('small', '', `${b.count} drawing${b.count > 1 ? 's' : ''}${b.updated ? ' · ' + new Date(b.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''}`));
      t.onclick = () => { manOpen = manOpen === b.id ? null : b.id; boards(); };
      wrap.append(t, ibtn('x', ICON.trash, `Remove all drawings of ${b.sym} on ${b.src}`, () => wipe(b)));
      kids.push(wrap);
      if (manOpen === b.id) {
        const items = b.id === id ? window.Draw.kept() : await Store.peek(b.id);
        const ul = el('ul');
        for (const d of items || []) if (D.TOOLS[d.type]) ul.append(el('li', '', d.name || D.TOOLS[d.type].name));
        kids.push(ul);
      }
    }
    body.replaceChildren(...kids);
  }
  async function wipe(b) {
    if (b.id === window.Draw.board()) { man.close(); return window.Draw.removeMany(window.Draw.kept().map((d) => d.id)); }
    const was = await Store.peek(b.id);
    if (!was) return toast('Could not read those drawings');
    Store.write('dr:' + b.id, []);
    man.close();
    toast(`Drawings of ${b.sym} removed`, 'Undo', () => Store.write('dr:' + b.id, was));
  }

  /* ---------- Data window: the bar under the crosshair, else the newest ---------- */
  const volText = (v = 0) => (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(2) + 'K' : String(Math.round(v)));
  function data() {
    if (!isOpen() || prefs.tab !== 'data') return;
    const L = candles.length - 1, out = [];
    if (L < 0) { dataEl.replaceChildren(el('div', 'ot-empty', 'No data')); drawnSig = null; return; }
    const i = hoverT == null ? L : Math.min(L, Math.max(0, Math.round(D.idxOf(candles, hoverT, TFS[st.tf]))));
    const b = candles[i], prev = candles[i - 1];
    const sec = (title, icon, id, off, rows) => out.push({ title, icon, id, off, rows });
    const day = TFS[st.tf] >= 86400, zone = day ? 'UTC' : S.timezone, p = A.parts(day ? b.time + 43200 : b.time, zone);
    sec(null, null, null, false, [['Date', A.date(p, S.dateFormat, S.dayOfWeek)], ...(day ? [] : [['Time', A.clock(p, S.hours)]])]);
    const col = A.split(colOf(upAt(i))).hex, price = (v) => v.toFixed(prec);
    const change = (abs, from) => `${sgn(abs, prec)} (${sgn(from ? (abs / from) * 100 : 0, 2)}%)`;
    const rows = [['Open', price(b.open), col], ['High', price(b.high), col], ['Low', price(b.low), col], ['Close', price(b.close), col]];
    if (prev) rows.push(['Change', change(b.close - prev.close, prev.close), col]);
    if (hasVol) rows.push(['Vol', volText(b.volume), col]);
    const ref = dayRef();
    if (ref) { const abs = candles[L].close - ref.close; rows.push(['Last day change', change(abs, ref.close), A.split(colOf(abs >= 0)).hex]); }
    sec(dataTitle(), ICON.candles, T.SERIES, stack.hide, rows);
    if (hasVol) sec('Vol', ICON.wave, VOLUME, stack.noVol, stack.noVol ? [] : [['Volume', volText(b.volume), col]]);
    for (const inst of inds()) { // a hidden one keeps its heading, so it can be shown again from here
      const dec = inst.def.dec ?? prec;
      sec(indName(inst), ICON.wave, inst.id, !inst.on, !inst.on || !inst.sx ? [] : Indicators.plotsOf(inst.def, inst.p).map((pl) => { const v = inst.sx.o[pl.k]?.[i]; return [pl.label, Number.isFinite(v) ? v.toFixed(dec) : '∅', inst.s[pl.k].color]; }));
    }
    const sig = JSON.stringify(out.map((x) => [x.title, x.id, x.off, x.rows]));
    if (sig === drawnSig) return;
    drawnSig = sig;
    const top = dataEl.scrollTop;
    dataEl.replaceChildren(...out.map(({ title, icon, id, off, rows: list }) => {
      const s = el('section', off ? 'off' : '');
      if (title) {
        const h = el('h3'), ic = el('i'); ic.innerHTML = icon;
        const eye = ibtn('', off ? ICON.eyeOff : ICON.eye, off ? 'Show' : 'Hide'); eye.dataset.eye = id;
        h.append(ic, el('span', '', title), eye); s.append(h);
      }
      for (const [k, v, c] of list) { const dl = el('dl'), dd = el('dd', '', v); if (c) dd.style.color = c; dl.append(el('dt', '', k), dd); s.append(dl); }
      return s;
    }));
    dataEl.scrollTop = top;
  }
  function dataClick(e) {
    const id = e.target.closest('[data-eye]')?.dataset.eye, n = id && nodeOf(id);
    if (n) { setHidden([n], !hiddenNode(n)); drawnSig = null; data(); }
  }
  const hover = (t) => { hoverT = typeof t === 'number' ? t : null; if (prefs.tab === 'data') data(); };
  const live = () => { if (prefs.tab === 'data') data(); };

  /* ---------- changes from elsewhere ---------- */
  function changed() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!window.Draw) return;
      applyStack();
      if (isOpen()) { if (prefs.tab === 'tree') render(); else data(); }
    });
  }
  addEventListener('keydown', (e) => { // TradingView: Alt+D shows the Data window
    if (!(e.altKey && e.code === 'KeyD') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (isOpen() && prefs.tab === 'data') close(); else open('data');
  });
  new MutationObserver(() => changed()).observe($('l-title'), { childList: true, characterData: true, subtree: true }); // another symbol or source

  if (stack.hide) { seriesOptions(); if (candles.length) paintBars(); }
  if (stack.noVol) showVolume();
  if (prefs.open && !window.__CELL && !(matchMedia('(max-width:759px)').matches && document.querySelector('#wl.open'))) queueMicrotask(() => { open(); changed(); });
  changed();

  return { changed, hover, live, open, close, seriesHidden, volumeHidden, seriesOptions, sourcesMoved };
})();
