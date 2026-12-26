'use strict';
/* TradingView's "Go to": jump to a date (and time) or show a custom range. Opened from the Interval dialog or Alt+G.
   The dialog is TradingView's Android date picker. Older bars are read until the date is reached, then drawn once. The wanted bar is highlighted; when the date has no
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
  /* The date-range buttons, as TradingView's: the interval each one switches to (Advanced Charts' time_frames for
     1D, 5D, 1M, 3M, 6M, 1Y and 5Y; YTD and All are our choice). */
  const RANGES = [['1D', 'M1'], ['5D', 'M5'], ['1M', 'M30'], ['3M', 'H1'], ['6M', 'H2'], ['YTD', 'D1'], ['1Y', 'D1'], ['5Y', 'W1'], ['All', 'MN1']];
  /* Where a range that ends at the time `end` (s) begins. 1D and 5D return a point safely before it: the trading days
     are then counted on the loaded bars (tradingDays). */
  function rangeStart(id, end) {
    const e = new Date(end * 1000);
    const back = (months) => { const y = e.getUTCFullYear(), m = e.getUTCMonth() - months, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return Date.UTC(y, m, Math.min(e.getUTCDate(), last), e.getUTCHours(), e.getUTCMinutes()) / 1000; };
    if (id === '1D') return end - DAY;
    if (id === '5D') return end - 5 * DAY;
    if (id === 'YTD') return Date.UTC(e.getUTCFullYear(), 0, 1) / 1000;
    if (id === 'All') return 0;
    return back({ '1M': 1, '3M': 3, '6M': 6, '1Y': 12, '5Y': 60 }[id]);
  }
  /* Time of the first bar of the last n days that have bars. day(t) = the date a bar belongs to. */
  function tradingDays(bars, n, day) {
    let i = bars.length - 1, seen = 1;
    for (; i > 0; i--) if (day(bars[i - 1].time) !== day(bars[i].time) && ++seen > n) break;
    return bars[Math.max(0, i)].time;
  }
  const api_ = { parseDate, parseTime, iso, zoned, posOf, locate, RANGES, rangeStart, tradingDays };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api_; return; }

  /* ---------- browser part (uses the page's globals: chart, cs, candles, st, S, gen, api, q, paint, toast) ---------- */
  const MAX_PAGES = 100; // 100,000 bars in one jump; a further Go to continues from there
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

  /* ---------- date-range buttons ---------- */
  let run = 0;
  const loaded = async (tf, live) => { // the interval switch has drawn the broker's bars
    for (let n = 0; n < 150 && live(); n++) {
      if (st.tf === tf && synced && candles.length) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };
  async function range(id) {
    const tf = RANGES.find((r) => r[0] === id)?.[1];
    if (!tf || !App.tfs().includes(tf)) return;
    const me = ++run, live = () => me === run;
    unmark(); App.setTf(tf);
    try {
      if (!(await loaded(tf, live))) { if (live()) toast('The chart is still loading. Try again in a moment.'); return; }
      const end = candles[candles.length - 1].time, start = rangeStart(id, end);
      const n = { '1D': 1, '5D': 5 }[id]; // counted in days that have bars: read further back only over a weekend or holiday
      const day = (t) => { const p = Appearance.parts(t, S.timezone); return `${p.y}-${p.m}-${p.d}`; };
      let res;
      for (const back of n ? [n, n + 3, n + 6] : [0]) {
        res = await reach(n ? end - back * DAY : start, live, () => toast('Loading history…'));
        if (!res) return;
        if (!n || res.ended || tradingDays(candles, n, day) > candles[0].time) break;
      }
      const a = n ? tradingDays(candles, n, day) : id === 'All' ? candles[0].time : start;
      show(res, a, end);
    } catch (e) { toast(e.message); }
  }

  /* ---------- dialog (the picker itself is ui.js) ---------- */
  const today = () => { const p = Appearance.parts(Date.now() / 1000, S.timezone); return iso(p.y, p.m, p.d); };
  const values = { date: { d: '', t: '00:00' }, from: { d: '', t: '00:00' }, to: { d: '', t: '23:59' } };
  let tab = 'date', dlg = null;
  const MODES = [
    { id: 'date', label: 'Date', fields: [{ key: 'date', label: 'Date' }] },
    { id: 'range', label: 'Custom range', fields: [{ key: 'from', label: 'From' }, { key: 'to', label: 'To' }] },
  ];
  async function go(mode, V, ctl) {
    tab = mode;
    const at = (k) => {
      const d = parseDate(V[k].d);
      if (!d) return null;
      if (span() >= DAY) return Date.UTC(d[0], d[1] - 1, d[2]) / 1000;
      const t = parseTime(V[k].t);
      return t && zoned(d, t, S.timezone, Appearance.parts);
    };
    const a = at(mode === 'date' ? 'date' : 'from'), b = mode === 'date' ? undefined : at('to');
    if (b !== undefined && b <= a) return void ctl.say('“To” must be later than “From”.');
    if (!candles.length || !synced) return void ctl.say('The chart is still loading. Try again in a moment.');
    const me = ++run, live = () => me === run && ctl.open();
    ctl.busy(true);
    try {
      const res = await reach(a, live, (first) => { const p = Appearance.parts(first, S.timezone); ctl.say(`Loading history before ${iso(p.y, p.m, p.d)}…`); });
      if (!res) return true; // cancelled, or the symbol or interval changed
      show(res, a, b);
      return true;
    } catch (e) { if (live()) { ctl.busy(false); ctl.say(e.message); } }
  }
  function open() {
    if (dlg?.open) return;
    const now = today();
    values.date.d ||= now; values.to.d ||= now; values.from.d ||= `${now.slice(0, 8)}01`; // the start of this month
    dlg = UI.datePicker({ label: 'Go to', modes: MODES, mode: tab, values, time: span() < DAY, max: now, onOk: go, onClose: () => { run++; } }); // no time of day on daily and longer intervals
    dlg.id = 'goto-dlg';
  }
  addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyG' || document.querySelector('dialog[open]')) return;
    e.preventDefault(); open();
  });
  window.GoTo = { open, range, ranges: () => RANGES.filter((r) => App.tfs().includes(r[1])).map((r) => r[0]) };
})();
