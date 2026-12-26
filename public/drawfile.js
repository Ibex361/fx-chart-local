'use strict';
/* Drawings as a file: export, and import with a preview. Loaded on first use, so it costs nothing at start.
   The first two functions are pure (tested in Node); the rest is the page part. */
globalThis.DrawFile = (() => {
  const FORMAT = 'fx-chart-drawings', MAX_BYTES = 2e6;
  const pack = (board, items, now = new Date()) => ({ format: FORMAT, version: 1, exported: now.toISOString(), board, items });

  /* File text -> { board, exported, items (safe), invalid } or { error }. */
  function parse(text, spans) {
    let f;
    try { f = JSON.parse(text); } catch { return { error: 'This file is not valid JSON' }; }
    if (f?.format !== FORMAT || !Array.isArray(f.items)) return { error: 'This is not a drawings file from this app' };
    if (f.version !== 1) return { error: 'This file needs a newer version of the app' };
    const items = f.items.slice(0, 300).map((r) => Drawings.sanitize(r, spans)).filter(Boolean);
    if (!items.length) return { error: 'The file holds no drawings that can be read' };
    return { board: Drawings.parseBoard(f.board), exported: Date.parse(f.exported) || 0, items, invalid: f.items.length - items.length };
  }

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const plural = (n) => `${n} drawing${n === 1 ? '' : 's'}`;

  function save() {
    const board = Draw.board(), items = Draw.records();
    if (!items.length) return toast('There are no drawings on this chart to export');
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(pack(board, items))], { type: 'application/json' }));
    a.download = `drawings-${board}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Exported ${plural(items.length)} to ${a.download}`);
  }

  function pick() {
    const input = el('input');
    input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > MAX_BYTES) return toast('This file is too large for a drawings file');
      const data = parse(await file.text().catch(() => ''), TFS);
      if (data.error) return toast(data.error);
      preview(file.name, data);
    };
    input.click();
  }

  function details(d) {
    if (Drawings.TOOLS[d.type].screen) return 'Fixed to the screen';
    const prices = [...new Set(d.pts.map((p) => p.p.toFixed(prec)))].slice(0, 3).join(' → ');
    const day = new Date(Math.min(...d.pts.map((p) => p.t)) * 1000);
    return [prices, Number.isNaN(day.getTime()) ? '' : day.toISOString().slice(0, 10), d.s.text?.slice(0, 40)].filter(Boolean).join(' · ');
  }

  function preview(fileName, data) {
    const board = Draw.board(), here = Drawings.parseBoard(board);
    const fresh = new Set(data.items.filter((d) => Drawings.mergeImport(Draw.kept(), [d], TFS).added.length));
    const chosen = new Set(fresh);
    const dlg = Draw.dialog('draw-file', 'dwimp', '<div class="sh-h"><b>Import from file</b><button class="x" data-x aria-label="Close">✕</button></div><div class="dwfi"></div><label class="dwfr dwfall"><input type="checkbox"><span></span></label><div class="dwb"></div><div class="dwf"><span class="grow"></span><button type="button">Cancel</button><button type="button" class="ok"></button></div>');
    dlg.addEventListener('close', () => dlg.remove()); // made afresh for each file
    const [info, list] = [dlg.querySelector('.dwfi'), dlg.querySelector('.dwb')];
    const all = dlg.querySelector('.dwfall input'), [cancel, ok] = dlg.querySelectorAll('.dwf button');

    info.append(el('b', '', fileName), el('small', '', [data.board ? `From ${data.board.sym} on ${data.board.src}` : '', data.exported ? `exported ${new Date(data.exported).toLocaleDateString()}` : '', `into ${here?.sym} on ${here?.src}`].filter(Boolean).join(' · ')));
    if (data.board && data.board.sym !== here?.sym) info.append(el('small', 'warn', `These were drawn on ${data.board.sym}. Prices are not converted, so check that the instruments match.`));
    const note = data.board ? Draw.brokerNote(`${data.board.src}.${data.board.sym}`, board) : '';
    if (note) info.append(el('small', 'warn', note));
    if (data.invalid) info.append(el('small', 'warn', `${plural(data.invalid)} could not be read and will be left out.`));

    const update = () => {
      ok.textContent = `Import ${plural(chosen.size)}`; ok.disabled = !chosen.size;
      all.checked = !!chosen.size && chosen.size === fresh.size; all.indeterminate = !!chosen.size && chosen.size < fresh.size; all.disabled = !fresh.size;
      all.nextSibling.textContent = `${chosen.size} of ${data.items.length} selected`;
    };
    const boxes = [];
    const groups = new Map(); // folder path -> its drawings, in file order
    for (const d of data.items) {
      const key = (d.grp || []).map((g) => g.name).join(' / ');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    for (const [name, drawings] of groups) {
      if (name || groups.size > 1) list.append(el('div', 'dwh', name || 'Not in a folder'));
      for (const d of drawings) {
        const row = el('label', 'dwfr'), box = el('input'), icon = el('span', 'ic'), text = el('span', 'tx');
        box.type = 'checkbox'; box.checked = chosen.has(d); box.disabled = !fresh.has(d);
        box.onchange = () => { if (box.checked) chosen.add(d); else chosen.delete(d); update(); };
        boxes.push([box, d]);
        icon.innerHTML = Draw.icons[d.type] || ''; // our own fixed icons
        icon.style.color = d.s[Drawings.TOOLS[d.type].main] || '';
        text.append(el('b', '', d.name || Drawings.TOOLS[d.type].name), el('small', '', fresh.has(d) ? details(d) : 'Already on this chart'));
        row.append(box, icon, text); list.append(row);
      }
    }
    all.onchange = () => { chosen.clear(); if (all.checked) for (const d of fresh) chosen.add(d); for (const [box, d] of boxes) box.checked = chosen.has(d); update(); };
    cancel.onclick = () => dlg.close();
    ok.onclick = () => Draw.confirmSymbol(data.board?.sym, board, chosen.size, () => { dlg.close(); Draw.addImported(data.items.filter((d) => chosen.has(d)), fileName, board); });
    update(); dlg.showModal();
  }

  return { pack, parse, save, pick };
})();
