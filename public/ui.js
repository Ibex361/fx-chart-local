'use strict';
/* Replacements for the browser's own pop-ups (docs/UI-DESIGN.md): every <select> list and every date/time input, plus the
   date picker "Go to" uses. One set of listeners on the document: nothing is built until a control is tapped, and a new
   <select> anywhere needs no code. The control keeps its value and fires input and change as usual. */
(() => {
  const pad = (n) => String(n).padStart(2, '0');
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const make = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
  const btn = (text, cls) => { const b = make('button', cls); b.type = 'button'; b.textContent = text; return b; };
  const utc = (s) => new Date(`${s}T00:00:00Z`);
  const short = (s, o) => utc(s).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...o });
  const timeText = (s) => { const [h, m] = s.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
  const fire = (el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

  /* ---------- action menus: the one menu every module uses ----------
     menu(items, o). items: '-' | { head } | { label, icon (svg markup), hint, danger, checked, selected, disabled,
     sub: items, fn }. A submenu opens in place, with a way back. o: anchor (element; a second tap on it closes) or rect,
     or x and y; end: align right edges; up: open above; owner: who may close it; label. */
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const chevron = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  let act = null; // { el, o }
  const menuOpen = (owner) => !!act && (!owner || act.o.owner === owner);
  function closeAct() { if (act) { act.el.remove(); act = null; } }
  function place(el, o) {
    const r = o.anchor ? o.anchor.getBoundingClientRect() : o.rect || { left: o.x, right: o.x, top: o.y, bottom: o.y };
    const gap = o.anchor || o.rect ? 6 : 0;
    el.style.maxHeight = `${innerHeight - 16}px`;
    const w = el.offsetWidth, h = el.offsetHeight;
    const below = innerHeight - r.bottom - gap - 8, above = r.top - gap - 8;
    const down = o.up ? above < h && below > above : below >= h || below >= above;
    const room = down ? below : above, tall = o.anchor || o.rect ? Math.min(h, Math.max(160, room)) : h;
    el.style.maxHeight = `${tall}px`;
    el.style.left = `${Math.max(8, Math.min(o.end ? r.right - w : r.left, innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(down ? r.bottom + gap : r.top - gap - tall, innerHeight - tall - 8))}px`;
  }
  function menu(items, o = {}) {
    closeMenu();
    if (o.anchor && act?.o.anchor === o.anchor) return closeAct();
    closeAct();
    const el = make('div', 'tv-menu act ev-ui'); // ev-ui: not part of the chart
    el.setAttribute('role', 'menu'); if (o.label) el.setAttribute('aria-label', o.label);
    /* A long press opens a menu under the finger: the click that lifting it makes must not press an item. */
    let armed = false;
    el.addEventListener('pointerdown', () => { armed = true; }, true);
    el.addEventListener('click', (e) => { if (!armed && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    const draw = (list, back) => {
      const icons = !!back || list.some((i) => i.icon || i.checked !== undefined); // one column for all, or none
      const row = (cls, icon, label) => {
        const b = btn('', cls); b.setAttribute('role', 'menuitem');
        if (icons) b.append(make('i', 'mi-i', icon));
        b.append(Object.assign(make('span'), { textContent: label }));
        return b;
      };
      el.replaceChildren();
      if (back) { const b = row('', chevron('M15 6l-6 6 6 6'), back.label); b.onclick = () => { draw(back.list); place(el, o); }; el.append(b, make('hr')); }
      let rule = false;
      for (const it of list) {
        if (it === '-') { rule = el.childElementCount > 0; continue; }
        if (rule) { el.append(make('hr')); rule = false; }
        if (it.head) { el.append(Object.assign(make('div', 'hd'), { textContent: it.head })); continue; }
        const b = row(it.danger ? 'dg' : '', it.checked ? CHECK : it.icon || '', it.label);
        if (it.checked !== undefined) { b.setAttribute('role', 'menuitemcheckbox'); b.setAttribute('aria-checked', !!it.checked); }
        if (it.selected) b.setAttribute('aria-current', 'true');
        b.disabled = !!it.disabled;
        if (it.hint) b.append(Object.assign(make('kbd'), { textContent: it.hint }));
        if (it.sub) { b.append(make('i', 'mi-c', chevron('M9 6l6 6-6 6'))); b.setAttribute('aria-haspopup', 'menu'); }
        b.onclick = () => {
          if (it.sub) { draw(it.sub, { label: it.label, list }); place(el, o); return el.querySelector('button')?.focus({ preventScroll: true }); }
          closeAct(); it.fn();
        };
        el.append(b);
      }
    };
    draw(items);
    el.addEventListener('keydown', (e) => {
      const all = [...el.querySelectorAll('button:enabled')], at = all.indexOf(document.activeElement);
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key === 'Escape' || e.key === 'Tab') closeAct();
      else if (d) all[(at + d + all.length) % all.length]?.focus();
      else return void e.stopPropagation();
      e.preventDefault(); e.stopPropagation();
    });
    (o.anchor?.closest('dialog[open]') || document.body).append(el);
    if (el.showPopover) { el.popover = 'manual'; el.showPopover(); }
    act = { el, o };
    place(el, o);
    el.querySelector('button:enabled')?.focus({ preventScroll: true });
  }

  /* ---------- select list ---------- */
  let pop = null;
  function closeMenu() {
    if (!pop) return;
    const { el, from } = pop;
    pop = null; el.remove();
    if (from.isConnected) from.focus({ preventScroll: true });
  }
  function openMenu(sel) {
    closeMenu(); closeAct();
    if (sel.disabled || !sel.options.length) return;
    const el = make('div', 'tv-pop'), menu = make('div', 'tv-menu');
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', sel.getAttribute('aria-label') || 'Options');
    let group = null;
    [...sel.options].forEach((o, i) => {
      if (o.hidden) return;
      const g = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : null;
      if (g !== group && g) menu.append(Object.assign(make('div', 'hd'), { textContent: g }));
      group = g;
      const b = btn('');
      b.append(Object.assign(make('span'), { textContent: o.textContent }));
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', i === sel.selectedIndex); b.disabled = o.disabled;
      b.onclick = () => { const changed = sel.selectedIndex !== i; sel.selectedIndex = i; closeMenu(); if (changed) fire(sel); };
      menu.append(b);
    });
    el.append(menu);
    el.addEventListener('click', (e) => { e.stopPropagation(); if (e.target === el) closeMenu(); });
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); return closeMenu(); }
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const all = [...menu.querySelectorAll('button:enabled')];
      all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement) + d))]?.focus();
    });
    pop = { el, from: sel };
    (sel.closest('dialog[open]') || document.body).append(el); // inside a modal dialog, or it would be inert
    if (el.showPopover) { el.popover = 'manual'; el.showPopover(); }
    /* below the field when it fits, otherwise on the side with more room */
    const r = sel.getBoundingClientRect(), o = el.getBoundingClientRect(), W = o.width, H = o.height;
    menu.style.minWidth = `${Math.max(r.width, 120)}px`;
    const below = H - (r.bottom - o.top) - 12, above = r.top - o.top - 12, need = Math.min(menu.scrollHeight, 420);
    const down = below >= need || below >= above, h = Math.min(need, Math.max(120, down ? below : above));
    menu.style.maxHeight = `${h}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left - o.left, W - menu.offsetWidth - 8))}px`;
    menu.style.top = `${down ? r.bottom - o.top + 4 : r.top - o.top - menu.offsetHeight - 4}px`;
    const on = menu.querySelector('[aria-selected=true]') || menu.querySelector('button');
    if (on) { menu.scrollTop = on.offsetTop - (menu.clientHeight - on.offsetHeight) / 2; on.focus({ preventScroll: true }); }
  }

  /* ---------- modal shell (date and time pickers) ---------- */
  function modal(cls, label) {
    const d = make('dialog', cls);
    d.setAttribute('aria-label', label);
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    return d;
  }

  /* ---------- time ---------- */
  function timePicker(value, done) {
    let [h, m] = (value || '00:00').split(':').map(Number);
    const d = modal('tv-tp', 'Select time'), cols = make('div', 'tv-tp-c');
    const column = (list, cur, text, set) => {
      const c = make('div');
      for (const v of list) {
        const b = btn(text(v)); b.setAttribute('aria-selected', v === cur);
        b.onclick = () => { c.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', false); b.setAttribute('aria-selected', true); set(v); };
        c.append(b);
      }
      cols.append(c);
    };
    let hr = h % 12, half = h < 12 ? 0 : 12;
    column([...Array(12).keys()], hr, (v) => String(v || 12), (v) => { hr = v; });
    column([...Array(60).keys()], m, pad, (v) => { m = v; });
    column([0, 12], half, (v) => (v ? 'PM' : 'AM'), (v) => { half = v; });
    const f = make('div', 'tv-f'), no = btn('Cancel'), ok = btn('OK');
    no.onclick = () => d.close();
    ok.onclick = () => { d.close(); done(`${pad(hr + half)}:${pad(m)}`); };
    f.append(no, ok); d.append(cols, f); d.showModal();
    for (const c of cols.children) { const on = c.querySelector('[aria-selected=true]'); if (on) c.scrollTop = on.offsetTop - c.offsetTop - 100; }
  }

  /* ---------- date ----------
     o: modes [{ id, label, fields: [{ key, label }] }], mode, values { key: { d: 'YYYY-MM-DD', t: 'HH:MM' } } (changed in
     place), time (show times), max / min (dates), ok (button text), onClose(), and
     onOk(mode, values, ctl) -> true to close. ctl: say(text), busy(on), open(). */
  function datePicker(o) {
    const V = o.values, d = modal('tv-dp', o.label || 'Select date');
    let mode = o.modes.find((m) => m.id === o.mode) || o.modes[0], key = mode.fields[0].key, view = 'days', page, working = false;
    const show = () => { const [y, m] = V[key].d.split('-').map(Number); page = [y, m]; };
    d.innerHTML = `<div class="tv-dp-h"><button type="button" class="tv-dp-y"></button><div class="tv-dp-d"></div></div><div class="tv-dp-tabs" role="tablist"></div>
      <div class="tv-dp-b"><div class="tv-dp-m"><button type="button" data-step="-1" aria-label="Previous">‹</button><button type="button" data-title></button><button type="button" data-step="1" aria-label="Next">›</button></div><div class="tv-dp-g"></div><div class="tv-dp-times"></div></div>
      <div class="tv-dp-s" role="status"></div><div class="tv-f"><button type="button" data-cancel autofocus>Cancel</button><button type="button" data-ok></button></div>`;
    const $ = (s) => d.querySelector(s), ok = $('[data-ok]');
    ok.textContent = o.ok || 'OK';
    const say = (t) => { $('.tv-dp-s').textContent = t; };
    const inMonth = (y, m) => { const a = `${y}-${pad(m)}`; return !(o.max && a > o.max.slice(0, 7)) && !(o.min && a < o.min.slice(0, 7)); };
    const inYear = (y) => !(o.max && y > +o.max.slice(0, 4)) && !(o.min && y < +o.min.slice(0, 4));
    function draw() {
      const [y, m] = page, g = $('.tv-dp-g'), range = mode.fields.length > 1;
      $('.tv-dp-y').textContent = V[key].d.slice(0, 4);
      $('.tv-dp-d').replaceChildren(...mode.fields.map((f) => {
        const b = btn(short(V[f.key].d, range ? {} : { weekday: 'short' }));
        b.dataset.field = f.key; b.setAttribute('aria-pressed', f.key === key); b.setAttribute('aria-label', `${f.label} ${V[f.key].d}`);
        return b;
      }));
      const tabs = $('.tv-dp-tabs');
      tabs.hidden = o.modes.length < 2;
      tabs.replaceChildren(...o.modes.map((x) => { const b = btn(x.label); b.dataset.mode = x.id; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', x === mode); return b; }));
      $('[data-title]').textContent = view === 'days' ? `${MONTHS[m - 1]} ${y}` : view === 'months' ? String(y) : 'Select year';
      const step = view === 'months' ? 12 : 1;
      for (const b of d.querySelectorAll('[data-step]')) {
        const k = y * 12 + m - 1 + +b.dataset.step * step, ny = Math.floor(k / 12);
        b.disabled = view === 'years' || (view === 'months' ? !inYear(ny) : !inMonth(ny, (k % 12) + 1));
      }
      g.className = 'tv-dp-g' + (view === 'days' ? '' : ' wide');
      if (view === 'months') {
        g.replaceChildren(...MONTHS.map((n, i) => { const b = btn(n.slice(0, 3), i + 1 === m ? 'on' : ''); b.dataset.m = i + 1; b.disabled = !inMonth(y, i + 1); return b; }));
      } else if (view === 'years') {
        const now = new Date().getFullYear(), first = o.min ? +o.min.slice(0, 4) : 1970, last = o.max ? +o.max.slice(0, 4) : now + 20;
        g.replaceChildren(...Array.from({ length: last - first + 1 }, (_, i) => { const b = btn(String(first + i), first + i === y ? 'on' : ''); b.dataset.y = first + i; return b; }));
        g.querySelector('.on')?.scrollIntoView({ block: 'center' });
      } else { // weeks start on Sunday, other months' days are left blank
        const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x) => Object.assign(make('span'), { textContent: x }));
        for (let i = 0; i < lead; i++) cells.push(make('span'));
        const picked = mode.fields.map((f) => V[f.key].d), today = o.max || '';
        for (let n = 1; n <= days; n++) {
          const s = `${y}-${pad(m)}-${pad(n)}`;
          const b = btn(String(n), [picked.includes(s) && 'on', s === today && 'now', range && s > picked[0] && s < picked[1] && 'in'].filter(Boolean).join(' '));
          b.dataset.day = s; b.setAttribute('aria-label', s); b.disabled = !!((o.max && s > o.max) || (o.min && s < o.min));
          cells.push(b);
        }
        g.replaceChildren(...cells);
      }
      $('.tv-dp-times').replaceChildren(...(o.time ? mode.fields : []).map((f) => {
        const r = make('div', 'tv-dp-t'), b = btn(timeText(V[f.key].t));
        r.append(Object.assign(make('span'), { textContent: range ? `${f.label} time` : 'Time' }), b);
        b.dataset.time = f.key; b.setAttribute('aria-label', `${f.label} time ${b.textContent}`);
        return r;
      }));
    }
    const ctl = {
      say,
      busy(on) { working = on; ok.disabled = on; },
      open: () => d.open,
    };
    async function accept() {
      if (working) return;
      say('');
      if (await o.onOk(mode.id, V, ctl) && d.open) d.close();
    }
    d.addEventListener('click', (e) => {
      const b = e.target.closest('button'), x = b?.dataset;
      if (!b) return;
      if ('cancel' in x) return d.close();
      if ('ok' in x) return void accept();
      if (b.matches('.tv-dp-y')) view = view === 'years' ? 'days' : 'years';
      else if ('title' in x) view = view === 'months' ? 'days' : 'months';
      else if (x.step) { const k = page[0] * 12 + page[1] - 1 + +x.step * (view === 'months' ? 12 : 1); page = [Math.floor(k / 12), (k % 12) + 1]; }
      else if (x.m) { page = [page[0], +x.m]; view = 'days'; }
      else if (x.y) { page = [+x.y, page[1]]; view = 'months'; }
      else if (x.mode) { mode = o.modes.find((q) => q.id === x.mode); key = mode.fields[0].key; view = 'days'; show(); }
      else if (x.field) { key = x.field; view = 'days'; show(); }
      else if (x.time) return timePicker(V[x.time].t, (t) => { V[x.time].t = t; draw(); });
      else if (x.day) {
        V[key].d = x.day;
        const i = mode.fields.findIndex((f) => f.key === key);
        if (i === 0 && mode.fields[1]) key = mode.fields[1].key; // the next pick is the range's end
      }
      say(''); draw();
    });
    d.addEventListener('close', () => o.onClose?.());
    show(); draw(); d.showModal();
    return d;
  }

  /* ---------- the browser's own controls, taken over ---------- */
  const NATIVE = 'input[type=date],input[type=time],input[type=datetime-local]';
  function openInput(i) {
    if (i.disabled || i.readOnly) return;
    if (i.type === 'time') return timePicker(i.value, (t) => { i.value = t; fire(i); });
    const n = new Date(), today = `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
    const [day, time] = i.value.split('T'), values = { v: { d: day || today, t: (time || '00:00').slice(0, 5) } };
    const host = i.closest('dialog[open]');
    datePicker({
      modes: [{ id: 'v', label: '', fields: [{ key: 'v', label: i.getAttribute('aria-label') || 'Date' }] }], values,
      time: i.type === 'datetime-local', min: i.min.slice(0, 10) || undefined, max: i.max.slice(0, 10) || undefined,
      onOk: () => { if (i.isConnected && (!host || host.open)) { i.value = i.type === 'date' ? values.v.d : `${values.v.d}T${values.v.t}`; fire(i); } return true; },
    });
  }
  if (typeof document === 'undefined') return;
  addEventListener('mousedown', (e) => { if (e.target.closest?.(`select,${NATIVE}`) && e.button === 0) { e.preventDefault(); e.target.focus({ preventScroll: true }); } }, true);
  addEventListener('click', (e) => {
    const t = e.target;
    if (t.matches?.('select')) { e.preventDefault(); openMenu(t); } else if (t.matches?.(NATIVE)) { e.preventDefault(); openInput(t); }
  }, true);
  addEventListener('keydown', (e) => {
    const t = e.target, open = e.key === ' ' || e.key === 'Enter' || (e.altKey && e.key === 'ArrowDown');
    if (t.matches?.('select') && (open || e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); e.stopPropagation(); openMenu(t); }
    else if (t.matches?.(NATIVE) && open) { e.preventDefault(); e.stopPropagation(); openInput(t); }
  }, true);
  addEventListener('pointerdown', (e) => { if (act && !act.el.contains(e.target) && !act.o.anchor?.contains(e.target)) closeAct(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && act) { e.preventDefault(); e.stopPropagation(); closeAct(); } }, true);
  addEventListener('resize', () => { closeMenu(); closeAct(); });
  window.UI = { datePicker, timePicker, openMenu, menu, menuOpen, closeMenu: (owner) => { if (menuOpen(owner)) closeAct(); } };
})();
