'use strict';
/* TradingView's "Go to": jump to a date (and time) or show a custom range. Opened from the Interval dialog or Alt+G.
   Older bars are read until the date is reached, then drawn once. The wanted bar is highlighted; when the date has no
   bar the next one to the right is taken; when history starts later, the first bar gets a red "No earlier data" tag.
   The helpers at the top are pure, so test/goto.test.mjs runs them in Node. */
(() => {
  const DAY = 86400, pad = (n) => String(n).padStart(2, '0');
  /* "YYYY-MM-DD" -> [y, m, d], null when it is not a real date. */
  function parseDate(s) {
    const x = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/.exec(s);
    if (!x) return null;
    const [y, m, d] = x.slice(1).map(Number), u = new Date(Date.UTC(y, m - 1, d));
    return y >= 1900 && u.getUTCMonth() === m - 1 && u.getUTCDate() === d ? [y, m, d] : null;
  }
  function parseTime(s) {
    const x = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(s);
    return x && +x[1] < 24 && +x[2] < 60 ? [+x[1], +x[2]] : null;
  }
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  /* The time (s) at which a zone's clock shows this date and time. parts = Appearance.parts. */
  function zoned([y, m, d], [h, min], zone, parts) {
    const wall = Date.UTC(y, m - 1, d, h, min) / 1000;
    const off = (t) => { const p = parts(t, zone); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) / 1000 - t; };
    return wall - off(wall - off(wall));
  }
  /* Where a bar sits on the scale the target is given in: daily and longer bars go by their trading date (as the time
     axis shows it), shorter ones by their open time. */
  const posOf = (t, span) => (span >= DAY ? Math.floor((t + DAY / 2) / DAY) * DAY : t);
  /* Index of the bar that holds the target, or of the next one to the right; the last bar when the target is past it.
     len(t) = length of the bar that opens at t. */
  function locate(bars, target, span, len) {
    let a = 0, b = bars.length - 1, i = -1;
    while (a <= b) { const m = (a + b) >> 1; if (posOf(bars[m].time, span) <= target) { i = m; a = m + 1; } else b = m - 1; }
    if (i >= 0 && target < posOf(bars[i].time, span) + len(bars[i].time)) return i;
    return Math.min(bars.length - 1, i + 1);
  }
  /* The 42 days of a month's calendar page, weeks starting on Monday: [y, m, d, inMonth]. */
  function monthGrid(y, m) {
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, i) => {
      const u = new Date(Date.UTC(y, m - 1, 1 - lead + i));
      return [u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate(), u.getUTCMonth() === m - 1];
    });
  }
  const api_ = { parseDate, parseTime, iso, zoned, posOf, locate, monthGrid };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api_; return; }

  /* ---------- browser part (uses the page's globals: chart, cs, candles, st, S, gen, api, q, paint, toast) ---------- */
  const MAX_PAGES = 100; // 100,000 bars in one jump; a further Go to continues from there
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const ICON = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const span = () => Candles.SPAN[st.tf];
  const len = (t) => Candles.spanOf(st.tf, t);

  /* ---------- highlight ---------- */
  let mark = null, redraw = () => {};
  const renderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
        if (!mark || mark.gen !== gen) return;
        const ts = chart.timeScale(), x = ts.timeToCoordinate(mark.time);
        if (x === null) return;
        const w = Math.max(6, ts.options().barSpacing);
        c.fillStyle = 'rgba(41,98,255,.22)'; c.fillRect(x - w / 2, 0, w, mediaSize.height);
        if (!mark.first) return;
        const text = 'No earlier data';
        c.font = '12px system-ui, sans-serif';
        const tw = c.measureText(text).width + 14, left = Math.max(2, Math.min(mediaSize.width - tw - 2, x - tw / 2)), top = mediaSize.height * 0.3;
        c.fillStyle = '#f23645'; c.fillRect(left, top, tw, 22);
        c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.fillText(text, left + 7, top + 11);
      });
    },
  };
  cs.attachPrimitive({ attached: (p) => { redraw = p.requestUpdate; }, paneViews: () => [{ renderer: () => renderer }] });
  const unmark = () => { if (mark) { mark = null; redraw(); } };
  document.getElementById('chart').addEventListener('pointerdown', unmark, true);

  /* ---------- history ---------- */
  /* Read older bars until the oldest one is at or before target. Resolves { g, ended } or null when cancelled. */
  async function reach(target, live, progress) {
    const g = gen;
    while (loadingMore && live() && g === gen) await new Promise((r) => setTimeout(r, 100)); // a scroll's request finishes first
    if (!live() || g !== gen) return null;
    loadingMore = true; // holds the scroll loader back
    let older = [], ended = exhausted, error = null;
    try {
      let first = candles[0].time;
      for (let n = 0; !ended && n < MAX_PAGES && posOf(first, span()) > target; n++) {
        progress(first);
        const { bars } = await api(`/api/bars?${q()}&count=1000&to=${first * 1000 - 1}`);
        if (!live() || g !== gen) break;
        const page = bars.filter((b) => b.time < first);
        if (!page.length) { ended = true; break; }
        older = page.concat(older); first = page[0].time;
      }
    } catch (e) { error = e; } finally { loadingMore = false; }
    if (g !== gen) return null;
    if (older.length) { // whatever arrived is kept, also after Cancel or an error
      older = older.filter((b) => b.time < candles[0].time);
      const r = chart.timeScale().getVisibleLogicalRange();
      candles = older.concat(candles); paint(); saveDirty = true;
      if (r) chart.timeScale().setVisibleLogicalRange({ from: r.from + older.length, to: r.to + older.length });
    }
    if (ended) exhausted = true;
    if (error) throw error;
    return live() ? { g, ended } : null;
  }

  function view(from, to) {
    chart.timeScale().setVisibleLogicalRange({ from, to });
    if (!autoScale) requestAnimationFrame(() => fitOnce()); // a frozen price scale would leave the old prices out of sight
  }
  function show(res, a, b) {
    const i = locate(candles, a, span(), len);
    const short = posOf(candles[0].time, span()) > a; // history does not reach the date
    if (short && !res.ended) toast('Loaded as far as one jump allows. Press Go to again to continue.');
    if (b === undefined) {
      const ts = chart.timeScale(), r = ts.getVisibleLogicalRange(), w = r ? r.to - r.from : 150;
      const from = Math.min(i - w / 2, candles.length - 1 + S.rightBars - w);
      view(from, from + w);
      mark = { time: candles[i].time, first: short && res.ended, gen: res.g };
    } else {
      let j = locate(candles, b, span(), len);
      if (j > i && posOf(candles[j].time, span()) > b) j--; // the range's end has no bar: stop at the one before
      const width = chart.timeScale().width();
      chart.timeScale().applyOptions({ minBarSpacing: Math.min(0.5, width / (j - i + 2)) }); // a long range must fit
      view(i - 0.5, Math.max(j, i + 1) + 0.5);
      mark = short && res.ended ? { time: candles[0].time, first: true, gen: res.g } : null;
    }
    redraw();
  }

  /* ---------- dialog ---------- */
  let dlg, $, tab = 'date', field = 'from', page = [2000, 1], picking = false, run = 0;
  const val = { date: '', time: '00:00', from: '', fromT: '00:00', to: '', toT: '23:59' };
  const today = () => { const p = Appearance.parts(Date.now() / 1000, S.timezone); return [p.y, p.m, p.d]; };
  const dayField = () => (tab === 'date' ? 'date' : field);

  const row = (label, date, time) => `<div class="gt-row"><label for="gt-${date}">${label}</label><input id="gt-${date}" data-d="${date}" inputmode="numeric" autocomplete="off" placeholder="YYYY-MM-DD" maxlength="10"><input data-t="${time}" type="time" aria-label="${label} time"></div>`;
  function build() {
    dlg = document.createElement('dialog');
    dlg.id = 'goto-dlg'; dlg.className = 'sheet'; dlg.setAttribute('aria-label', 'Go to');
    dlg.innerHTML = `<div class="sh-h"><b>Go to</b><button class="x" data-x aria-label="Close" autofocus>${ICON('M6 6l12 12M18 6L6 18')}</button></div>
      <div class="tabs" role="tablist"><button class="tab" role="tab" data-tab="date">Date</button><button class="tab" role="tab" data-tab="range">Custom range</button></div>
      <div class="gt-b">
        <div data-pane="date">${row('Date', 'date', 'time')}</div>
        <div data-pane="range">${row('From', 'from', 'fromT')}${row('To', 'to', 'toT')}</div>
        <div class="gt-h"><button class="x" data-step="-1" aria-label="Previous">${ICON('M15 6l-6 6 6 6')}</button><button class="gt-m" data-pick></button><button class="x" data-step="1" aria-label="Next">${ICON('M9 6l6 6-6 6')}</button></div>
        <div class="gt-g"></div>
        <div class="gt-s" role="status"></div>
      </div>
      <div class="gt-f"><button class="gt-c">Cancel</button><button class="gt-go">Go to</button></div>`;
    document.body.append(dlg);
    $ = (sel) => dlg.querySelector(sel);
    dlg.addEventListener('close', () => { run++; busy(false); });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) return dlg.close();
      const b = e.target.closest('button');
      if (!b) return;
      if (b.matches('[data-x], .gt-c')) dlg.close();
      else if (b.matches('.gt-go')) go();
      else if (b.dataset.tab) { tab = b.dataset.tab; picking = false; open_(dayField()); }
      else if (b.matches('[data-pick]')) { picking = !picking; draw(); }
      else if (b.dataset.step) { const [y, m] = page, k = y * 12 + m - 1 + +b.dataset.step * (picking ? 12 : 1); page = [Math.floor(k / 12), (k % 12) + 1]; draw(); }
      else if (b.dataset.m) { page = [page[0], +b.dataset.m]; picking = false; draw(); }
      else if (b.dataset.day) {
        val[dayField()] = b.dataset.day; page = parseDate(b.dataset.day).slice(0, 2);
        if (tab === 'range' && field === 'from') field = 'to'; // next pick is the end
        fill(); draw();
      }
    });
    dlg.addEventListener('input', (e) => {
      const i = e.target;
      val[i.dataset.d || i.dataset.t] = i.value;
      const d = i.dataset.d && parseDate(i.value);
      if (d) { page = d.slice(0, 2); picking = false; draw(); }
      $('.gt-s').textContent = '';
    });
    dlg.addEventListener('focusin', (e) => { const k = e.target.dataset.d; if (k && k !== 'date') { field = k; open_(k); } });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); go(); } });
  }
  function open_(k) { page = (parseDate(val[k]) || today()).slice(0, 2); draw(); }
  function fill() {
    for (const i of dlg.querySelectorAll('input')) {
      i.value = val[i.dataset.d || i.dataset.t];
      if (i.dataset.t) i.disabled = span() >= DAY; // as TradingView: no time of day on daily and longer intervals
    }
  }
  function draw() {
    for (const b of dlg.querySelectorAll('[data-tab]')) { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); }
    for (const p of dlg.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== tab;
    const [y, m] = page, now = iso(...today()), g = $('.gt-g');
    $('[data-pick]').textContent = picking ? String(y) : `${MONTHS[m - 1]} ${y}`;
    g.className = 'gt-g' + (picking ? ' months' : '');
    if (picking) {
      g.innerHTML = MONTHS.map((n, i) => `<button data-m="${i + 1}" class="${i + 1 === m ? 'on' : ''}"${iso(y, i + 1, 1) > now ? ' disabled' : ''}>${n.slice(0, 3)}</button>`).join('');
      return;
    }
    const picked = tab === 'date' ? [val.date] : [val.from, val.to], inRange = (s) => tab === 'range' && s > val.from && s < val.to;
    g.innerHTML = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => `<span>${d}</span>`).join('') + monthGrid(y, m).map(([Y, M, D, cur]) => {
      const s = iso(Y, M, D), cls = [!cur && 'out', s === now && 'now', picked.includes(s) && 'on', inRange(s) && 'in'].filter(Boolean).join(' ');
      return `<button data-day="${s}" class="${cls}"${s > now ? ' disabled' : ''}>${D}</button>`;
    }).join('');
  }
  function busy(on, first) {
    if (!dlg) return;
    $('.gt-go').disabled = on;
    $('.gt-s').textContent = on && first ? `Loading history before ${iso(...Object.values(Appearance.parts(first, S.timezone)).slice(0, 3))}…` : '';
  }
  async function go() {
    if ($('.gt-go').disabled) return;
    const say = (s) => { $('.gt-s').textContent = s; };
    const at = (dk, tk) => {
      const d = parseDate(val[dk]);
      if (!d) return null;
      if (span() >= DAY) return Date.UTC(d[0], d[1] - 1, d[2]) / 1000;
      const t = parseTime(val[tk]);
      return t && zoned(d, t, S.timezone, Appearance.parts);
    };
    const a = tab === 'date' ? at('date', 'time') : at('from', 'fromT');
    const b = tab === 'date' ? undefined : at('to', 'toT');
    if (a === null || b === null) return say('Enter a date as YYYY-MM-DD and a time as HH:MM.');
    if (b !== undefined && b <= a) return say('“To” must be later than “From”.');
    if (!candles.length || !synced) return say('The chart is still loading. Try again in a moment.');
    const me = ++run, live = () => me === run && dlg.open;
    busy(true);
    try {
      const res = await reach(a, live, (first) => busy(true, first));
      if (!res) { if (live()) dlg.close(); return; } // the symbol or interval changed
      show(res, a, b);
      dlg.close();
    } catch (e) { if (live()) { busy(false); say(e.message); } }
  }

  function open() {
    if (!dlg) build();
    if (dlg.open) return;
    const now = iso(...today());
    val.date ||= now; val.to ||= now;
    val.from ||= iso(...today().map((v, i) => (i === 2 ? 1 : v))); // the start of this month
    field = 'from'; picking = false;
    dlg.showModal();
    fill(); busy(false); open_(dayField());
  }
  addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyG' || document.querySelector('dialog[open]')) return;
    e.preventDefault(); open();
  });
  window.GoTo = { open };
})();
