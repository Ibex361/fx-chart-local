'use strict';
/* TradingView's Bar Replay: select a bar (blue line, scissors, future dimmed), then play, pause or step the market from
   there, with speed, update interval, jump to real time and Replay Trading. The engine is replay.js; this file is the
   page part. Uses the page's globals (chart, cs, vs, candles, st, S, A, TFS, api, paint, toast, load ...).

   Cost: nothing is built until the Replay button is first tapped. An update touches only the newest bar (series.update
   and the indicators' incremental path), so playback does not depend on how many bars are loaded. */
window.Replay = (() => {
  const R = ReplayCore;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const read_ = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write_ = (k, v) => { try { v === null ? localStorage.removeItem(k) : Store.save(k, JSON.stringify(v)); } catch {} };
  const wrap = $('wrap'), box = $('chart');
  const PAGE = 1000, LOW = 300; // bars per forward request; refill when fewer than LOW are waiting

  let open = false;      // the replay panel is shown
  let on = false;        // a start point is chosen: the chart shows the past
  let selecting = false; // the scissors are out
  let playing = false, busy = false, run = 0; // run: bumped whenever in-flight work stops being wanted
  let T = 0, future = [], cursor = 0, ended = false, feeding = null;
  let subs = { tf: '', bars: [], cursor: 0 };
  let shown = null; // the source, symbol and timeframe being replayed (st may already name the next chart when replay is dropped)
  let timer = 0, due = 0;
  let acct = R.account();
  const pref = { speed: 1, interval: '', qty: 0, capital: 100000, commission: 0, panel: true, ...read_('rp', {}) };
  if (!R.SPEEDS.includes(pref.speed)) pref.speed = 1;
  const savePref = () => write_('rp', pref);
  let qty = 1;

  const endOf = (t, tf = st.tf) => t + Candles.spanOf(tf, t);
  const nowS = () => Date.now() / 1000;
  const ival = () => R.effective(pref.interval, st.tf, tfList(), TFS);
  const url = (tf, to, count, low) => `/api/bars?src=${st.src}&symbol=${encodeURIComponent(st.sym)}&tf=${tf}&count=${count}&to=${Math.floor(to * 1000)}${low ? '&pri=low' : ''}`;
  const closedOnly = (bars, tf) => { const now = nowS(); while (bars.length && endOf(bars[bars.length - 1].time, tf) > now) bars.pop(); return bars; };

  /* ---------- data ---------- */
  /* One page of bars of `tf` after `from`: the request spans PAGE bar lengths, so it can never hold more bars than it
     asks for and nothing is skipped. An empty page (a weekend) just moves the cursor on. */
  async function after(tf, from, low) {
    const to = Math.min(from + PAGE * TFS[tf], nowS());
    const { bars } = await api(url(tf, to, PAGE + 2, low));
    return { bars: closedOnly(bars.filter((b) => b.time > from - TFS[tf] && b.time <= to), tf), cursor: to, done: to >= nowS() - 1 };
  }
  /* Keep `future` filled. One request chain at a time; resolves when at least `min` bars wait or history has ended. */
  function feed(min = LOW) {
    if (feeding) return feeding.then(() => (future.length < Math.min(min, 2) && !ended ? feed(min) : undefined));
    if (ended || future.length >= min) return Promise.resolve();
    const me = run;
    feeding = (async () => {
      while (me === run && !ended && future.length < min) {
        const p = await after(st.tf, cursor, future.length > 1);
        if (me !== run) return;
        let last = future.length ? future[future.length - 1].time : candles.length ? candles[candles.length - 1].time : -Infinity;
        for (const b of p.bars) if (b.time > last) { future.push(b); last = b.time; }
        cursor = Math.max(cursor, p.cursor); ended = p.done;
      }
    })().finally(() => { feeding = null; });
    return feeding;
  }
  /* Bars of the update interval that cover [from, to). */
  async function coverSubs(tf, from, to) {
    if (subs.tf !== tf || from < subs.from || from > subs.cursor) subs = { tf, bars: [], from, cursor: from };
    const me = run, s = subs;
    while (s.cursor < to) {
      const p = await after(tf, s.cursor, false);
      if (me !== run || s !== subs) return false;
      let last = s.bars.length ? s.bars[s.bars.length - 1].time : -Infinity;
      for (const b of p.bars) if (b.time >= s.from && b.time > last) { s.bars.push(b); last = b.time; }
      s.cursor = p.cursor;
      if (p.done) break;
    }
    if (s.bars.length > 6000) { const k = R.lower(s.bars, from); s.bars.splice(0, k); s.from = from; } // what has been played
    return true;
  }

  /* The chart as it was at clock t on timeframe tf: { bars, future } or null when the source has no data there. */
  async function rebuild(tf, t) {
    const { bars, digits } = await api(url(tf, t - 0.001, PAGE, false));
    if (Prices.valid(digits) !== null) known = digits; // the symbol's own decimals, as with any chart load
    const hist = bars.filter((b) => b.time < t);
    if (!hist.length) return null;
    const last = hist[hist.length - 1];
    const p = await after(tf, last.time, false);
    const nxt = p.bars.filter((b) => b.time > last.time);
    const end = Math.min(nxt.length ? nxt[0].time : Infinity, endOf(last.time, tf));
    if (end <= t) return { bars: hist, future: nxt.filter((b) => b.time >= t), cursor: p.cursor, done: p.done };
    // t is inside `last`: that bar is rebuilt from the largest smaller bars that end exactly on t (7 minutes into a 15m
    // bar needs 1m bars: a 5m bar would leave 2 minutes out); if none do, from the smallest there are
    const gone = t - last.time, exact = (k) => gone % TFS[k] === 0;
    const fine = tfList().filter((k) => TFS[k] < TFS[tf] && TFS[k] <= gone && gone / TFS[k] < 4900).sort((a, b) => exact(b) - exact(a) || (exact(a) ? TFS[b] - TFS[a] : TFS[a] - TFS[b]));
    for (const k of fine) {
      const { bars: f } = await api(url(k, t - 0.001, Math.ceil((t - last.time) / TFS[k]) + 2, false));
      const part = R.fold(last.time, f.filter((b) => b.time >= last.time && b.time + TFS[k] <= t));
      if (part) return { bars: hist.slice(0, -1).concat(part), future: [last, ...nxt], cursor: p.cursor, done: p.done };
    }
    return hist.length > 1 ? { bars: hist.slice(0, -1), future: [last, ...nxt], cursor: p.cursor, done: p.done } : null;
  }

  /* ---------- entering a point in time ---------- */
  function adoptView(bars, fut, t, cur_, done, range) {
    run++; gen++; feeding = null; subs = { tf: '', bars: [], cursor: 0 };
    on = true; synced = true; T = t; shown = { src: st.src, sym: st.sym, tf: st.tf }; future = fut; cursor = cur_; ended = done;
    candles = bars; exhausted = false;
    known = Prices.valid(known); dataPrec = Prices.pick(known, bars); setPrecision();
    paint(); window.Econ?.settings(); window.Appear?.lines();
    const L = candles.length - 1, ts = chart.timeScale();
    ts.setVisibleLogicalRange(range || { from: L - 110, to: L + Math.max(S.rightBars, 12) });
    if (!autoScale) requestAnimationFrame(() => fitOnce());
    feed().catch(() => {});
    sync_(); saveSession();
  }
  async function startAt(t) {
    pause();
    if (!(await confirmReset())) return false;
    const me = ++run; setBusy(true);
    try {
      let res = await rebuild(st.tf, t);
      if (!res) { // before the history begins: replay starts at the first available bar
        const first = await firstTime();
        if (first !== null) res = await rebuild(st.tf, endOf(first));
      }
      if (me !== run) return false;
      if (!res) { toast('Data point unavailable'); return false; }
      const clock = res.future.length && res.future[0].time < t ? t : Math.max(t, endOf(res.bars[res.bars.length - 1].time));
      stopSelect(false);
      acct = R.account(pref.capital, pref.commission);
      adoptView(res.bars, res.future, clock, res.cursor, res.done);
      return true;
    } catch (e) { if (me === run) toast(e.message); return false; }
    finally { setBusy(false); }
  }
  async function cutAt(i) {
    if (i < 0 || i >= candles.length || busy) return;
    if (!(await confirmReset())) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    const all = on ? candles.concat(future.filter((b) => b.time > candles[candles.length - 1].time)) : candles.slice();
    if (on && future.length && candles.length && future[0].time === candles[candles.length - 1].time) all[candles.length - 1] = future[0];
    const rest = closedOnly(all.slice(i + 1), st.tf), b = all[i];
    const t = Math.min(rest.length ? rest[0].time : Infinity, endOf(b.time));
    const cur_ = rest.length ? rest[rest.length - 1].time + TFS[st.tf] : t;
    stopSelect(false);
    acct = R.account(pref.capital, pref.commission);
    adoptView(all.slice(0, i + 1), rest, t, cur_, cur_ >= nowS(), range);
  }
  /* The oldest bar the source has for this chart: a binary search on the end time, a dozen or so one-bar requests. */
  async function firstTime() {
    const has = async (t) => (await api(url(st.tf, t, 2, false))).bars;
    let lo = 0, hi = nowS(), best = await has(hi);
    if (!best.length) return null;
    let first = best[0].time;
    hi = first;
    for (let n = 0; n < 24 && hi - lo > TFS[st.tf] * 500; n++) {
      const mid = (lo + hi) / 2, b = await has(mid);
      if (b.length) { first = Math.min(first, b[0].time); hi = Math.min(mid, b[0].time); } else lo = mid;
    }
    for (let n = 0; n < 8; n++) { // walk the last stretch in whole pages
      const { bars } = await api(url(st.tf, first - 0.001, 5000, false));
      const older = bars.filter((b) => b.time < first);
      if (!older.length) break;
      first = older[0].time;
      if (older.length < 100) break;
    }
    return first;
  }

  /* ---------- playback ---------- */
  async function advance() {
    if (!on || selecting || busy) return false;
    const me = run;
    if (future.length < 2 && !ended) {
      setBusy(true);
      try { await feed(2); } catch (e) { if (me === run) { toast(e.message); pause(); } return false; }
      finally { setBusy(false); }
      if (me !== run) return false;
    }
    if (!future.length) { pause(); toast('Replay reached the last available bar'); return false; }
    const iv = ival();
    let sb = null;
    if (TFS[iv] < TFS[st.tf]) {
      const b = future[0], end = Math.min(future[1]?.time ?? Infinity, endOf(b.time));
      if (subs.tf !== iv || b.time < subs.from || subs.cursor < end) {
        setBusy(true);
        try { if (!(await coverSubs(iv, b.time, end))) return false; }
        catch (e) { if (me === run) { toast(e.message); pause(); } return false; }
        finally { setBusy(false); }
        if (me !== run) return false;
      }
      sb = subs.bars;
    }
    const t = R.step(candles, future, T, sb, TFS[iv], endOf);
    if (t === null) return false;
    T = t;
    draw();
    if (future.length < LOW && !ended && !feeding) feed().catch(() => {});
    return true;
  }
  function draw() {
    const L = candles.length - 1;
    cs.update(candlePt(L)); vs.update(volPt(L));
    window.Ind?.tick(); window.Ind?.flush();
    quote(); window.Appear?.tick();
    position();
  }
  let stepping = false;
  async function one() {
    if (stepping) return;
    stepping = true;
    try { await advance(); } finally { stepping = false; }
    saveSoon();
  }
  async function loop() {
    if (!playing) return;
    if (!stepping) {
      stepping = true;
      try { if (!(await advance()) && !busy) pause(); } finally { stepping = false; }
    }
    if (!playing) return;
    const gap = 1000 / pref.speed, now = performance.now();
    due = Math.max(due + gap, now + gap * 0.25); // steady beat; after a slow request, no burst of catch-up steps
    timer = setTimeout(loop, due - now);
  }
  function play() {
    if (playing || !on || selecting) return;
    playing = true; due = performance.now();
    buttons();
    loop();
  }
  function pause() {
    if (!playing) return;
    playing = false; clearTimeout(timer);
    buttons(); saveSession();
  }
  function setSpeed(v) {
    pref.speed = v; savePref(); buttons();
    if (playing) { clearTimeout(timer); due = performance.now() + 1000 / v; timer = setTimeout(loop, 1000 / v); }
  }
  function setBusy(v) { busy = v; bar?.classList.toggle('busy', v); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); if (on) saveSession(); } });

  /* ---------- symbol and timeframe changes while replay is on (called from index.html) ---------- */
  async function setTf(k) {
    if (k === st.tf || !tfList().includes(k)) return;
    pause();
    const was = st.tf, me = ++run;
    feeding = null; setBusy(true);
    st.tf = k;
    try {
      const res = await rebuild(k, T);
      if (me !== run) return;
      if (!res) throw new Error('Data point unavailable');
      save();
      adoptView(res.bars, res.future, T, res.cursor, res.done);
      subscribe();
    } catch (e) {
      if (me !== run) return;
      st.tf = was; bar_(); toast(e.message);
      feed().catch(() => {});
    } finally { setBusy(false); }
  }
  async function choose(src, sym) {
    pause();
    const digitsWere = known;
    if (acct.qty) { R.flatten(acct, price(), T); toast('Replay position closed: the symbol changed'); }
    const was = { src: st.src, sym: st.sym, tf: st.tf }, me = ++run;
    feeding = null; setBusy(true);
    st.sym = sym;
    if (src !== st.src) { st.src = src; buildTfs(); volume(); }
    try {
      await symList(src).then((l) => { if (!l.includes(sym)) throw new Error('Symbol not on this source'); });
      known = null;
      const res = await rebuild(st.tf, T);
      if (me !== run) return;
      if (!res) throw new Error('Data point unavailable');
      save(); dot();
      acct = R.account(pref.capital, pref.commission); qty = R.defaultQty(sym);
      adoptView(res.bars, res.future, T, res.cursor, res.done);
      subscribe();
    } catch (e) {
      if (me !== run) return;
      Object.assign(st, was); known = digitsWere; buildTfs(); volume(); bar_(); toast(e.message);
      feed().catch(() => {});
    } finally { setBusy(false); }
  }
  const bar_ = () => window.App.refresh();

  /* ---------- session: closing the panel keeps the place ---------- */
  let saveT = 0;
  const saveSession = () => { if (on) write_('rp.session', { ...shown, T }); };
  const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(saveSession, 800); };
  addEventListener('pagehide', saveSession);

  /* ---------- selecting the start bar ---------- */
  let sel = null, at = -1; // at: index in candles of the bar under the line
  const coarse = () => lastPointer !== 'mouse';
  let lastPointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
  let selTime = 0, scY = 0.42;

  function startSelect() {
    pause(); closeMenu();
    if (!candles.length || !synced) return toast('The chart is still loading');
    if (selecting) return;
    selecting = true;
    if (on && future.length) { // bring back what is already loaded to the right, so a later bar can be picked
      const L = candles.length - 1, keep = L;
      selBackup = { candles: candles.slice(), n: keep };
      const r = chart.timeScale().getVisibleLogicalRange();
      const tail = future.filter((b) => b.time >= candles[L].time);
      candles = candles.filter((b) => !tail.length || b.time < tail[0].time).concat(tail);
      paint();
      if (r) chart.timeScale().setVisibleLogicalRange(r);
    }
    window.Draw?.cancel?.();
    chart.applyOptions({ handleScroll: { horzTouchDrag: false, vertTouchDrag: false }, crosshair: { vertLine: { visible: false, labelVisible: false }, horzLine: { visible: false, labelVisible: false } } });
    chart.clearCrosshairPosition();
    if (!sel) {
      sel = el('div', 'rp-sel', '<div class="rp-shade"></div><div class="rp-line"></div><div class="rp-cut">' + IC.scissors + '</div><div class="rp-tag"></div>');
      wrap.append(sel);
    }
    sel.hidden = false;
    const w = chart.timeScale().width(), l = chart.timeScale().coordinateToLogical(w * 0.55);
    setAt(Math.round(l ?? candles.length - 1));
    scY = 0.42;
    sync_();
  }
  let selBackup = null;
  function stopSelect(restore = true) {
    if (!selecting) return;
    selecting = false; edge(0);
    if (sel) sel.hidden = true;
    if (restore && selBackup) {
      const r = chart.timeScale().getVisibleLogicalRange();
      candles = selBackup.candles; paint();
      if (r) chart.timeScale().setVisibleLogicalRange(r);
    }
    selBackup = null;
    const o = A.chartOptions(S).crosshair || {}, show = { visible: true, labelVisible: true };
    chart.applyOptions({ handleScroll: { horzTouchDrag: true, vertTouchDrag: true }, crosshair: { vertLine: { ...show, ...o.vertLine }, horzLine: { ...show, ...o.horzLine } } });
    sync_();
  }
  function setAt(i) {
    at = Math.max(0, Math.min(candles.length - 1, i));
    selTime = candles[at]?.time || 0;
    place();
  }
  let placeRaf = 0;
  function place() {
    if (!selecting || placeRaf) return;
    placeRaf = requestAnimationFrame(() => {
      placeRaf = 0;
      if (!selecting || !candles.length) return;
      if (candles[at]?.time !== selTime) at = Math.min(candles.length - 1, R.lower(candles, selTime)); // older bars were prepended
      const ts = chart.timeScale(), x = ts.logicalToCoordinate(at), w = ts.width(), h = box.clientHeight - ts.height();
      if (x === null) return;
      const [shade, line, cut, tag_] = sel.children, seen = x >= 0 && x <= w, sx = Math.max(0, Math.min(w, x));
      shade.style.transform = `translateX(${sx}px)`; shade.style.width = `${w - sx}px`; shade.style.height = `${h}px`;
      shade.style.background = A.split(bgColor()).hex + 'b8';
      line.hidden = cut.hidden = tag_.hidden = !seen;
      if (!seen) return;
      line.style.transform = `translateX(${x - 1}px)`; line.style.height = `${h}px`;
      cut.style.transform = `translate(${x - 13}px, ${Math.round(h * scY) - 13}px)`;
      const text = R.tag(A.parts(selTime, S.timezone), TFS[st.tf] < 86400);
      if (tag_.textContent !== text) tag_.textContent = text;
      const tw = tag_.offsetWidth, full = box.clientWidth;
      tag_.style.transform = `translate(${Math.max(0, Math.min(full - tw, x - tw / 2))}px, ${h}px)`;
    });
  }
  const bgColor = () => getComputedStyle(wrap).getPropertyValue('--chart-bg').trim() || chart.options().layout.background.color || '#0f0f0f';
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => { if (selecting) place(); });
  new ResizeObserver(() => { if (selecting) place(); }).observe(box);

  /* Near either edge of the pane the chart scrolls by itself, so a finger can reach bars that are off screen. */
  let edgeDir = 0, edgeRaf = 0, fx = 0;
  function edge(d) {
    edgeDir = d;
    if (d && !edgeRaf) edgeRaf = requestAnimationFrame(edgeTick);
  }
  function edgeTick() {
    edgeRaf = 0;
    if (!edgeDir || !selecting) return;
    const ts = chart.timeScale(), r = ts.getVisibleLogicalRange();
    if (r) {
      const d = edgeDir * (r.to - r.from) * 0.008;
      if (!(edgeDir > 0 && r.to > candles.length + 5)) ts.setVisibleLogicalRange({ from: r.from + d, to: r.to + d });
      const l = ts.coordinateToLogical(fx);
      if (l !== null) setAt(Math.round(l));
    }
    edgeRaf = requestAnimationFrame(edgeTick);
  }

  const OWN = '.rp-ui, .dw-ui, .al-ui, .ev-ui, #tools, #legend button, #l-pop, #jl, #sc, dialog';
  const inPane = (x, y) => { const r = box.getBoundingClientRect(), z = chart.paneSize(0), ts = chart.timeScale(); return x >= r.left && x < r.left + z.width && y >= r.top && y < r.bottom - ts.height(); };
  let g = null; // the touch or press in progress
  addEventListener('touchstart', (e) => {
    if (!selecting) return;
    if (e.touches.length !== 1) { g = null; edge(0); return; }
    const t = e.touches[0];
    if (e.target.closest?.(OWN) || !inPane(t.clientX, t.clientY)) { g = null; return; }
    e.stopImmediatePropagation(); // neither a drawing nor the alert crosshair gets this finger
    const r = box.getBoundingClientRect();
    g = { x0: t.clientX, y0: t.clientY, lx: chart.timeScale().logicalToCoordinate(at) ?? t.clientX - r.left, sy: scY, moved: false, left: r.left, h: r.height };
  }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    if (!selecting || !g || e.touches.length !== 1) return;
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
    const t = e.touches[0], dx = t.clientX - g.x0, dy = t.clientY - g.y0;
    if (!g.moved && Math.hypot(dx, dy) < 6) return;
    g.moved = true;
    const w = chart.timeScale().width();
    fx = Math.max(0, Math.min(w, g.lx + dx));
    scY = Math.max(0.06, Math.min(0.94, g.sy + dy / g.h));
    const l = chart.timeScale().coordinateToLogical(fx);
    if (l !== null) setAt(Math.round(l));
    edge(fx < 28 ? -1 : fx > w - 28 ? 1 : 0);
  }, { capture: true, passive: false });
  addEventListener('touchend', (e) => {
    if (!selecting || !g) return;
    e.stopImmediatePropagation();
    edge(0);
    const tap = !g.moved; g = null;
    if (e.cancelable) e.preventDefault(); // no emulated mouse click after it
    if (!tap) return;
    const t = e.changedTouches[0], l = chart.timeScale().coordinateToLogical(t.clientX - box.getBoundingClientRect().left);
    if (l === null) return;
    const i = Math.round(l);
    cutAt(Math.abs((chart.timeScale().logicalToCoordinate(at) ?? -99) - (t.clientX - box.getBoundingClientRect().left)) < 22 ? at : Math.max(0, Math.min(candles.length - 1, i)));
  }, { capture: true, passive: false });
  addEventListener('touchcancel', () => { g = null; edge(0); }, { capture: true, passive: true });

  addEventListener('pointermove', (e) => {
    if (!selecting || e.pointerType !== 'mouse' || e.target.closest?.(OWN) || !inPane(e.clientX, e.clientY)) return;
    const r = box.getBoundingClientRect(), l = chart.timeScale().coordinateToLogical(e.clientX - r.left);
    scY = Math.max(0.04, Math.min(0.96, (e.clientY - r.top) / (r.height - chart.timeScale().height())));
    if (l !== null) setAt(Math.round(l));
  }, { capture: true, passive: true });
  let md = null;
  addEventListener('mousedown', (e) => {
    if (!selecting || e.button !== 0 || !coarseOff() || e.target.closest?.(OWN) || !inPane(e.clientX, e.clientY)) return;
    md = { x: e.clientX, y: e.clientY }; // not stopped: a drag still pans the chart
  }, true);
  addEventListener('mouseup', (e) => {
    const d = md; md = null;
    if (!selecting || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    cutAt(at);
  }, true);
  const coarseOff = () => !coarse();

  /* ---------- the panel ---------- */
  const svg = (d, w = 28) => `<svg viewBox="0 0 28 28" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    select: svg('<rect x="6" y="5" width="4" height="18" rx="1.5"/><path d="M23 14H13.5M17 10.5L13.5 14l3.5 3.5"/>'),
    play: svg('<path d="M9 6.5l12 7.5-12 7.5z"/>'),
    pause: svg('<rect x="8" y="6.5" width="3.6" height="15" rx="1.2"/><rect x="16.4" y="6.5" width="3.6" height="15" rx="1.2"/>'),
    next: svg('<path d="M6.5 6.5l11.5 7.5-11.5 7.5zM21.5 6.5v15"/>'),
    live: svg('<path d="M4.5 6.5l11 7.5-11 7.5zM19 6.5v15M23.5 6.5v15"/>'),
    gear: svg('<path d="M9 5h10l5 9-5 9H9l-5-9z"/><circle cx="14" cy="14" r="3.4"/>'),
    x: svg('<path d="M7.5 7.5l13 13M20.5 7.5l-13 13"/>'),
    scissors: '<svg viewBox="0 0 26 26" width="26" height="26" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g stroke="#fff" stroke-width="4"><circle cx="7.5" cy="19.5" r="3"/><circle cx="18.5" cy="19.5" r="3"/><path d="M9.5 17L18 4.5M16.5 17L8 4.5"/></g><g stroke="#131722" stroke-width="1.6"><circle cx="7.5" cy="19.5" r="3"/><circle cx="18.5" cy="19.5" r="3"/><path d="M9.5 17L18 4.5M16.5 17L8 4.5"/></g></svg>',
    rewind: '<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M13 8.5v11L4.5 14zM23.5 8.5v11L15 14z"/></svg>',
    badge: '<svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="11" fill="#6b6b6b"/><path d="M10.6 7v8L4.9 11zM16.6 7v8L10.9 11z" fill="#fff"/></svg>',
    grip: '<svg viewBox="0 0 10 18" width="10" height="18" fill="currentColor" aria-hidden="true"><circle cx="2.5" cy="3" r="1.4"/><circle cx="7.5" cy="3" r="1.4"/><circle cx="2.5" cy="9" r="1.4"/><circle cx="7.5" cy="9" r="1.4"/><circle cx="2.5" cy="15" r="1.4"/><circle cx="7.5" cy="15" r="1.4"/></svg>',
    swap: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 20V5M4.5 8.5L8 5l3.5 3.5M16 4v15M12.5 15.5L16 19l3.5-3.5"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  let bar = null, panel = null, pos = null, badge = null;
  const q_ = (k) => bar.querySelector(`[data-k=${k}]`);
  function build() {
    const style = el('style');
    style.textContent = `
#rp-bar{--rp-bg:#000;--rp-fg:#dbdbdb;--rp-off:#434343;--rp-on:#282828;--rp-ln:#1f1f1f;position:relative;flex:none;display:flex;align-items:center;gap:2px;height:52px;padding:0 8px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;background:var(--rp-bg);color:var(--rp-fg);border-top:1px solid var(--rp-ln);user-select:none;-webkit-user-select:none}
body:has(#wrap.light) #rp-bar{--rp-bg:#fff;--rp-fg:#0f0f0f;--rp-off:#c4c4c4;--rp-on:#ebebeb;--rp-ln:#e0e3eb}
#rp-bar button{position:relative;display:grid;place-items:center;flex:none;min-width:40px;height:40px;padding:0;border:0;border-radius:6px;background:none;color:inherit;font:400 17px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
#rp-bar button[data-k=speed],#rp-bar button[data-k=interval]{padding:0 4px}
@media (hover:hover){#rp-bar button:hover:enabled{background:var(--rp-on)}}
#rp-bar button:active:enabled,#rp-bar button.on{background:var(--rp-on)}
#rp-bar button:disabled{color:var(--rp-off);cursor:default}
#rp-bar button:focus-visible,.rp-ui button:focus-visible,#rp-btn:focus-visible{outline:2px solid #2962ff;outline-offset:-2px}
#rp-bar .sp{flex:1}
#rp-bar.busy::after{content:'';position:absolute;left:0;top:0;height:2px;width:30%;background:#2962ff;animation:rp-busy 1s ease-in-out infinite alternate}
@keyframes rp-busy{to{left:70%}}
@media (max-width:359px){#rp-bar{gap:0;padding:0 2px}#rp-bar button{min-width:37px}}
.rp-menu{position:fixed;z-index:30;min-width:128px;max-height:min(420px,70dvh);overflow-y:auto;padding:6px 0;border-radius:8px;background:#1f1f1f;color:#dbdbdb;box-shadow:0 2px 12px #000a;font:400 15px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif}
.rp-menu button{display:flex;align-items:center;width:100%;min-height:42px;padding:0 16px;border:0;border-radius:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.rp-menu button:hover{background:#2e2e2e}.rp-menu button.on{background:#f2f2f2;color:#0f0f0f}
.rp-menu h4{margin:0;padding:6px 16px 4px;font-size:11px;font-weight:400;letter-spacing:.6px;text-transform:uppercase;color:#8c8c8c}
.rp-sel{position:absolute;inset:0;z-index:2;pointer-events:none;overflow:hidden}
.rp-sel>*{position:absolute;left:0;top:0;will-change:transform}
.rp-line{width:2px;background:#2962ff}
.rp-tag{height:23px;padding:0 9px;border-radius:0 0 3px 3px;background:#2962ff;color:#fff;font:400 12px/23px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;white-space:pre;font-variant-numeric:tabular-nums}
.rp-badge{flex:none;display:block;margin-left:8px}
#wrap.replaying #l-pill{display:none}
#rp-btn.on{background:#80808033}
#rp-trade{position:absolute;z-index:6;display:flex;align-items:center;gap:6px;width:min(456px,calc(100% - 16px));height:44px;padding:6px 6px 6px 0;border-radius:12px;background:#1f1f1f;box-shadow:0 2px 8px #0007;touch-action:none;user-select:none;-webkit-user-select:none}
#wrap.light #rp-trade{background:#fff;box-shadow:0 2px 8px #0002}
#rp-trade button{height:32px;min-width:0;padding:0 4px;border:0;border-radius:10px;color:#fff;font:600 14px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;transition:opacity .12s,transform .08s}
#rp-trade button:active:enabled{transform:scale(.97)}
#rp-trade button:disabled{opacity:.4;cursor:default}
#rp-trade .gr{flex:none;display:grid;place-items:center;width:26px;padding:0;background:none;color:#5d5d5d;cursor:grab}
#rp-trade .sell{flex:5;background:#f23645}#rp-trade .buy{flex:5;background:#2962ff}
#rp-trade .qty{flex:2;background:#2a2a2a;color:#dbdbdb;font-weight:500;overflow:hidden}
#rp-trade .flat{flex:3;background:#2a2a2a;color:#dbdbdb}
#wrap.light #rp-trade .qty,#wrap.light #rp-trade .flat{background:#f0f3fa;color:#131722}
#rp-pos{position:absolute;z-index:4;display:flex;align-items:stretch;height:24px;border:1px solid var(--c);border-radius:4px;background:#0f0f0f;color:#dbdbdb;font:500 12px/22px -apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
#wrap.light #rp-pos{background:#fff;color:#131722}
#rp-pos b{display:block;padding:0 7px;background:var(--c);color:#fff;font-weight:600}
#rp-pos span{padding:0 7px}
#rp-pos button{position:relative;display:grid;place-items:center;width:28px;padding:0;border:0;border-left:1px solid var(--c);border-radius:0;background:none;color:inherit;cursor:pointer;touch-action:manipulation}
#rp-pos button::before{content:'';position:absolute;inset:-9px 0}
dialog.rp-dlg{width:min(360px,calc(100vw - 24px))}
.rp-f{display:flex;flex-direction:column;gap:6px;margin:0 0 14px;font-size:12px;color:var(--mut)}
dialog.rp-dlg .rp-f input{box-sizing:border-box;width:100%;height:42px;padding:0 10px;border:1px solid var(--ln);border-radius:8px;background:#1b1f27;color:var(--fg);font:16px system-ui;color-scheme:dark}
dialog.rp-dlg label.rp-c{display:flex;justify-content:space-between;align-items:center;margin:4px 0 2px;min-height:40px;font-size:14px}
dialog.rp-dlg label.rp-c input{width:20px;height:20px;accent-color:#2962ff}
.rp-msg{margin:0;color:var(--mut);font-size:14px;line-height:20px}
.rp-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.rp-stats div{padding:10px;border-radius:10px;background:#1b1f27}
.rp-stats small{display:block;margin-bottom:3px;color:var(--mut);font-size:11px}
.rp-stats b{font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
.rp-list{width:100%;margin-top:12px;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
.rp-list th{padding:6px 3px;color:var(--mut);font-weight:400;text-align:right}
.rp-list td{padding:7px 3px;border-top:1px solid var(--ln);text-align:right}
.rp-list th:first-child,.rp-list td:first-child{text-align:left}
.rp-up{color:#089981}.rp-dn{color:#f23645}
dialog.rp-dlg .sh-b{overflow-y:auto;min-height:0}
@media (prefers-reduced-motion:reduce){#rp-bar.busy::after{animation-duration:2.4s}}
`;
    document.head.append(style);
    bar = el('div', 'rp-ui'); bar.id = 'rp-bar'; bar.hidden = true;
    bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Bar Replay');
    const b = (k, html, label) => `<button type="button" data-k="${k}" aria-label="${label}" title="${label}">${html}</button>`;
    bar.innerHTML = b('select', IC.select, 'Select starting point') + b('play', IC.play, 'Play (Shift + ↓)') + b('next', IC.next, 'Forward (Shift + →)')
      + b('speed', '', 'Replay speed') + b('interval', '', 'Update interval') + b('live', IC.live, 'Jump to real-time chart')
      + '<span class="sp"></span>' + b('gear', IC.gear, 'Replay Trading settings') + b('x', IC.x, 'Close Bar Replay');
    wrap.after(bar);
    bar.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t || t.disabled) return;
      ({ select: () => menu(t, startMenu()), play: () => (playing ? pause() : play()), next: () => { pause(); one(); }, speed: () => menu(t, speedMenu()),
        interval: () => menu(t, intervalMenu()), live: jumpLive, gear: settings, x: close })[t.dataset.k]();
    });
    panel = el('div', 'rp-ui', `<button type="button" class="gr" aria-label="Move trading panel">${IC.grip}</button><button type="button" class="sell">Sell</button><button type="button" class="qty" aria-label="Quantity"></button><button type="button" class="buy">Buy</button><button type="button" class="flat">Flatten</button>`);
    panel.id = 'rp-trade'; panel.hidden = true;
    wrap.append(panel);
    panel.querySelector('.sell').onclick = () => order(-1);
    panel.querySelector('.buy').onclick = () => order(1);
    panel.querySelector('.flat').onclick = () => { R.flatten(acct, price(), T); position(); };
    panel.querySelector('.qty').onclick = askQty;
    dragPanel(panel.querySelector('.gr'));
    pos = el('div', 'rp-ui', `<b></b><span></span><button type="button" data-a="rev" aria-label="Reverse position">${IC.swap}</button><button type="button" data-a="close" aria-label="Close position">${IC.close}</button>`);
    pos.id = 'rp-pos'; pos.hidden = true;
    wrap.append(pos);
    pos.onclick = (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (!a) return;
      (a === 'rev' ? R.reverse : R.flatten)(acct, price(), T); position();
    };
    badge = el('span', 'rp-badge', IC.badge);
    badge.title = 'Bar Replay'; badge.hidden = true;
    $('l-pill').before(badge);
  }

  function buttons() {
    if (!bar) return;
    q_('select').classList.toggle('on', selecting);
    const p = q_('play');
    if (p.dataset.p !== String(playing)) { p.dataset.p = String(playing); p.innerHTML = playing ? IC.pause : IC.play; p.setAttribute('aria-label', playing ? 'Pause (Shift + ↓)' : 'Play (Shift + ↓)'); }
    for (const k of ['play', 'next', 'live']) q_(k).disabled = !on || selecting;
    q_('speed').textContent = `${pref.speed}x`;
    q_('interval').textContent = R.LABEL[ival()] || ival();
  }
  function sync_() {
    if (!bar) return;
    buttons();
    badge.hidden = !on;
    wrap.classList.toggle('replaying', on);
    panel.hidden = !open || !pref.panel;
    if (!panel.hidden) placePanel();
    position();
    place();
  }

  /* ---------- menus ---------- */
  let menuEl = null;
  function closeMenu() { menuEl?.remove(); menuEl = null; }
  function menu(anchor, items) {
    if (menuEl?.anchor === anchor) return closeMenu();
    closeMenu();
    const m = el('div', 'rp-menu rp-ui');
    m.setAttribute('role', 'menu');
    for (const it of items) {
      if (it.head) { m.append(Object.assign(el('h4'), { textContent: it.head })); continue; }
      const b = el('button', it.on ? 'on' : '');
      b.type = 'button'; b.textContent = it.text; b.setAttribute('role', 'menuitem');
      b.onclick = () => { closeMenu(); it.act(); };
      m.append(b);
    }
    m.anchor = anchor;
    document.body.append(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = `${Math.max(6, Math.min(innerWidth - m.offsetWidth - 6, r.left))}px`;
    m.style.top = `${Math.max(6, r.top - m.offsetHeight - 6)}px`;
    menuEl = m;
  }
  addEventListener('pointerdown', (e) => { if (menuEl && !menuEl.contains(e.target) && !menuEl.anchor.contains(e.target)) closeMenu(); }, true);
  const startMenu = () => [
    { text: 'Select bar', on: selecting, act: () => (selecting ? stopSelect() : startSelect()) },
    { text: 'Select date…', act: dateDialog },
    { text: 'Select the first available date', act: async () => {
      pause(); setBusy(true);
      let t = null;
      try { t = await firstTime(); } catch (e) { toast(e.message); } finally { setBusy(false); }
      if (t !== null) startAt(endOf(t));
    } },
    { text: 'Random bar', act: randomBar },
  ];
  const speedMenu = () => [{ head: 'Replay speed' }, ...R.SPEEDS.map((v) => ({ text: `${v}x`, on: v === pref.speed, act: () => setSpeed(v) }))];
  const intervalMenu = () => {
    const list = R.intervals(st.tf, tfList(), TFS), auto = !list.includes(pref.interval);
    return [{ head: 'Update interval' }, { text: 'Auto', on: auto, act: () => { pref.interval = ''; savePref(); buttons(); } },
      ...list.map((k) => ({ text: R.LABEL[k] || k, on: !auto && k === pref.interval, act: () => { pref.interval = k; savePref(); buttons(); } }))];
  };
  async function randomBar() {
    pause(); setBusy(true);
    try {
      let pool = on ? candles.concat(future) : candles;
      const { bars } = await api(url(st.tf, nowS(), 5000, false));
      if (bars.length > pool.length) pool = bars;
      pool = closedOnly(pool.slice(), st.tf);
      if (pool.length < 2) return toast('Data point unavailable');
      const lo = Math.min(100, pool.length >> 2), hi = Math.max(lo + 1, pool.length - Math.min(50, pool.length >> 2));
      setBusy(false);
      await startAt(endOf(pool[lo + Math.floor(Math.random() * (hi - lo))].time));
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  /* ---------- dialogs ---------- */
  function dialog(title, body, actions) {
    const d = el('dialog', 'sheet rp-dlg', `<div class="sh-h"><b></b><button class="x" type="button" data-v="" aria-label="Close">${IC.close}</button></div><div class="sh-b"></div><div class="gt-f"></div>`);
    d.querySelector('b').textContent = title;
    d.querySelector('.sh-b').append(body);
    for (const [v, text, main] of actions) {
      const b = el('button', main ? 'gt-go' : '');
      b.type = 'button'; b.dataset.v = v; b.textContent = text;
      d.querySelector('.gt-f').append(b);
    }
    document.body.append(d);
    return new Promise((ok) => {
      let out = '';
      d.addEventListener('click', (e) => {
        if (e.target === d) return d.close();
        const b = e.target.closest('button[data-v]');
        if (b) { out = b.dataset.v; d.close(); }
      });
      d.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); out = actions.find((a) => a[2])?.[0] || ''; d.close(); } });
      d.addEventListener('close', () => { d.remove(); ok(out); });
      d.showModal();
    });
  }
  const msg = (text) => Object.assign(el('p', 'rp-msg'), { textContent: text });
  async function confirmReset() {
    if (!acct.fills.length) return true;
    return (await dialog('Start from a new point?', msg('Your Replay Trading positions and results from this session will be discarded.'), [['', 'Cancel'], ['ok', 'Continue', true]])) === 'ok';
  }
  const pad = (n) => String(n).padStart(2, '0');
  async function dateDialog() {
    pause();
    const p = A.parts(on ? T : nowS(), S.timezone);
    const f = el('div', '', `<label class="rp-f">Date<input type="date" name="d"></label><label class="rp-f">Time<input type="time" name="t"></label>`);
    const d = f.querySelector('[name=d]'), t = f.querySelector('[name=t]');
    d.value = `${p.y}-${pad(p.m)}-${pad(p.d)}`; t.value = `${pad(p.h)}:${pad(p.min)}`;
    if (TFS[st.tf] >= 86400) t.parentElement.hidden = true;
    if ((await dialog('Select date', f, [['', 'Cancel'], ['ok', 'Select', true]])) !== 'ok') return;
    const [y, m, day] = d.value.split('-').map(Number), [h, min] = (t.value || '00:00').split(':').map(Number);
    if (!y || !m || !day) return toast('Enter a date');
    let at_;
    if (TFS[st.tf] >= 86400) at_ = Date.UTC(y, m - 1, day) / 1000 + 43200;
    else {
      const wall = Date.UTC(y, m - 1, day, h, min) / 1000;
      const off = (x) => { const z = A.parts(x, S.timezone); return Date.UTC(z.y, z.m - 1, z.d, z.h, z.min, z.s) / 1000 - x; };
      at_ = wall - off(wall - off(wall));
    }
    if (at_ >= nowS()) return toast('Choose a date in the past');
    startAt(at_);
  }
  async function settings() {
    const f = el('div', '', `<label class="rp-f">Initial capital<input name="capital" type="number" inputmode="decimal" min="0" step="any"></label>
      <label class="rp-f">Commission, % of order value<input name="commission" type="number" inputmode="decimal" min="0" step="any"></label>
      <label class="rp-c">Show trading panel<input name="panel" type="checkbox"></label>`);
    const i = (k) => f.querySelector(`[name=${k}]`);
    i('capital').value = pref.capital; i('commission').value = pref.commission; i('panel').checked = pref.panel;
    const acts = acct.fills.length ? [['report', 'Results'], ['', 'Cancel'], ['ok', 'Ok', true]] : [['', 'Cancel'], ['ok', 'Ok', true]];
    const v = await dialog('Replay Trading', f, acts);
    if (v === 'report') return report();
    if (v !== 'ok') return;
    pref.capital = Math.max(0, +i('capital').value || 0);
    pref.commission = Math.max(0, +i('commission').value || 0);
    pref.panel = i('panel').checked;
    acct.capital = pref.capital; acct.commission = pref.commission;
    savePref(); sync_();
  }
  async function askQty() {
    const f = el('div', '', '<label class="rp-f">Quantity, units<input type="number" inputmode="decimal" min="0" step="any"></label>');
    const i = f.querySelector('input'); i.value = qty;
    if ((await dialog('Quantity', f, [['', 'Cancel'], ['ok', 'Ok', true]])) !== 'ok') return;
    if (+i.value > 0) { qty = +i.value; position(); }
  }
  const money = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function report() {
    const s = R.stats(acct), f = el('div'), grid = el('div', 'rp-stats');
    const cell = (k, v, tone) => { const c = el('div', '', '<small></small><b></b>'); c.firstChild.textContent = k; c.lastChild.textContent = v; if (tone) c.lastChild.className = tone > 0 ? 'rp-up' : 'rp-dn'; grid.append(c); };
    cell('Net profit', `${money(s.net)} (${money(s.pct)}%)`, Math.sign(s.net));
    cell('Closed trades', String(s.trades));
    cell('Win rate', `${s.winRate.toFixed(1)}%`);
    cell('Profit factor', s.factor === Infinity ? '∞' : s.factor.toFixed(2));
    cell('Average win', money(s.avgWin), s.avgWin ? 1 : 0);
    cell('Average loss', money(-s.avgLoss), s.avgLoss ? -1 : 0);
    cell('Max drawdown', money(-s.maxDD), s.maxDD ? -1 : 0);
    cell('Ending balance', (acct.capital + s.net).toLocaleString('en-US', { maximumFractionDigits: 2 }));
    f.append(grid);
    if (acct.closed.length) {
      const t = el('table', 'rp-list', '<thead><tr><th>Trade</th><th>Qty</th><th>Entry</th><th>Exit</th><th>P&amp;L</th></tr></thead><tbody></tbody>');
      for (const c of acct.closed) {
        const tr = t.lastChild.insertRow();
        for (const v of [c.side > 0 ? 'Long' : 'Short', String(c.qty), c.entry.toFixed(prec), c.exit.toFixed(prec), money(c.pnl)]) tr.insertCell().textContent = v;
        tr.lastChild.className = c.pnl > 0 ? 'rp-up' : c.pnl < 0 ? 'rp-dn' : '';
      }
      f.append(t);
    }
    return dialog('Replay Trading results', f, [['', 'Close', true]]);
  }

  /* ---------- Replay Trading on the chart ---------- */
  const price = () => candles[candles.length - 1]?.close;
  let line = null, marks = null, markKey = '';
  function order(side) {
    if (!on || selecting || !candles.length) return;
    R.fill(acct, side, qty, price(), T);
    position();
  }
  function position() {
    if (!bar) return;
    const live = on && !selecting && candles.length;
    for (const b of panel.querySelectorAll('.sell,.buy,.qty')) b.disabled = !live;
    panel.querySelector('.flat').disabled = !live || !acct.qty;
    const qt = String(qty), qb = panel.querySelector('.qty');
    if (qb.textContent !== qt) qb.textContent = qt;
    // execution arrows, on the bar that was newest at the time of the fill
    const k = live && acct.fills.length ? `${st.tf}|${acct.fills.length}|${candles[0].time}` : '';
    if (k !== markKey) {
      markKey = k;
      const list = [];
      if (k) for (const f of acct.fills) {
        const i = R.lower(candles, f.time) - 1;
        if (i < 0) continue;
        list.push({ time: candles[i].time, position: f.side > 0 ? 'belowBar' : 'aboveBar', shape: f.side > 0 ? 'arrowUp' : 'arrowDown', color: f.side > 0 ? '#2962ff' : '#f23645', text: `${f.side > 0 ? '+' : '−'}${f.qty} @ ${f.price.toFixed(prec)}` });
      }
      if (!marks && list.length) marks = LightweightCharts.createSeriesMarkers(cs, list);
      else marks?.setMarkers(list);
    }
    const show = live && acct.qty;
    if (!show) { pos.hidden = true; if (line) { cs.removePriceLine(line); line = null; } return; }
    const col = acct.qty > 0 ? '#2962ff' : '#f23645';
    const o = { price: acct.avg, color: col, lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: '' };
    if (line) line.applyOptions(o); else line = cs.createPriceLine(o);
    const pnl = R.openPnl(acct, price());
    pos.style.setProperty('--c', col);
    const b = pos.children[0], s = pos.children[1], txt = money(pnl);
    b.textContent = String(Math.abs(acct.qty)); s.textContent = txt; s.className = pnl > 0 ? 'rp-up' : pnl < 0 ? 'rp-dn' : '';
    pos.hidden = false;
    placePos();
  }
  function placePos() {
    if (!pos || pos.hidden) return;
    const y = cs.priceToCoordinate(acct.avg), h = chart.paneSize(0).height;
    if (y === null) return;
    pos.style.right = `calc(var(--psw, 60px) + 14px)`;
    pos.style.top = `${Math.max(2, Math.min(h - 26, y - 12))}px`;
  }
  cs.attachPrimitive({ updateAllViews: placePos }); // the tag follows every pan, zoom and price-scale change

  /* the trading panel: centred under the header until dragged; the place is kept on this device */
  function placePanel() {
    const W = wrap.clientWidth, H = wrap.clientHeight, w = panel.offsetWidth, p = read_('rp.pos', null);
    const x = p ? p.x * (W - w) : (W - w) / 2, y = p ? p.y * (H - 44) : Math.min(136, H - 90);
    panel.style.left = `${Math.max(0, Math.min(W - w, x))}px`;
    panel.style.top = `${Math.max(0, Math.min(H - 44, y))}px`;
  }
  function dragPanel(grip) {
    let d = null;
    grip.addEventListener('pointerdown', (e) => { d = { x: e.clientX - panel.offsetLeft, y: e.clientY - panel.offsetTop }; grip.setPointerCapture(e.pointerId); });
    grip.addEventListener('pointermove', (e) => {
      if (!d) return;
      const W = wrap.clientWidth - panel.offsetWidth, H = wrap.clientHeight - 44;
      const x = Math.max(0, Math.min(W, e.clientX - d.x)), y = Math.max(0, Math.min(H, e.clientY - d.y));
      panel.style.left = `${x}px`; panel.style.top = `${y}px`;
      write_('rp.pos', { x: W > 0 ? x / W : 0.5, y: H > 0 ? y / H : 0 });
    });
    for (const ev of ['pointerup', 'pointercancel']) grip.addEventListener(ev, () => { d = null; });
  }
  new ResizeObserver(() => { if (panel && !panel.hidden) placePanel(); }).observe(wrap);

  /* ---------- open, close, jump to real time ---------- */
  let opening = false;
  async function show() {
    if (open) return close();
    if (opening) return;
    if (!bar) build();
    if (!candles.length || !synced) return toast('The chart is still loading');
    opening = true;
    try {
      const s = read_('rp.session', null);
      let resume = false;
      if (s && s.T > 0 && s.sym && s.tf) {
        const p = A.parts(s.T, S.timezone);
        const v = await dialog('Bar Replay', msg(`Your last session: ${s.sym}, ${R.LABEL[s.tf] || s.tf}, ${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.h)}:${pad(p.min)}.`), [['new', 'Start new'], ['go', 'Continue', true]]);
        if (!v) return;
        resume = v === 'go';
        if (v === 'new') write_('rp.session', null);
      }
      open = true; bar.hidden = false; $('rp-btn').classList.add('on');
      qty = R.defaultQty(st.sym);
      acct = R.account(pref.capital, pref.commission);
      if (resume) {
        if (!App.sources().some((x) => x.id === s.src && x.configured)) { toast('That source is not set up'); startSelect(); }
        else {
          const was = { src: st.src, sym: st.sym, tf: st.tf };
          setBusy(true);
          Object.assign(st, { src: s.src, sym: s.sym, tf: s.tf });
          if (s.src !== was.src) { buildTfs(); volume(); }
          let res = null;
          try { known = null; res = await rebuild(s.tf, s.T); } catch (e) { toast(e.message); }
          setBusy(false);
          if (!open) return;
          if (res) { save(); dot(); qty = R.defaultQty(st.sym); adoptView(res.bars, res.future, s.T, res.cursor, res.done); subscribe(); }
          else { Object.assign(st, was); buildTfs(); volume(); bar_(); toast('Data point unavailable'); startSelect(); }
        }
      } else startSelect();
      sync_();
    } finally { opening = false; }
  }
  /* Leave the past and show the live chart again. */
  function leave() {
    pause(); closeMenu(); stopSelect(false);
    run++; feeding = null; future = []; subs = { tf: '', bars: [], cursor: 0 };
    const was = on;
    on = false;
    if (bar) sync_();
    if (was || selBackup) { selBackup = null; candles = []; load(); subscribe(); window.Econ?.settings(); }
  }
  function shut() {
    open = false;
    if (bar) { bar.hidden = true; panel.hidden = true; $('rp-btn').classList.remove('on'); }
  }
  async function close() {
    saveSession();
    if (acct.qty) R.flatten(acct, price(), T);
    const done = acct.fills.length ? report() : null;
    stopSelect();
    shut(); leave();
    await done;
    acct = R.account(pref.capital, pref.commission);
  }
  async function jumpLive() {
    write_('rp.session', null);
    if (acct.qty) R.flatten(acct, price(), T);
    const done = acct.fills.length ? report() : null;
    shut(); leave();
    await done;
    acct = R.account(pref.capital, pref.commission);
  }

  /* ---------- keys ---------- */
  addEventListener('keydown', (e) => {
    if (!open || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Escape') { if (menuEl) closeMenu(); else if (selecting && on) stopSelect(); return; }
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !on || selecting) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); playing ? pause() : play(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); pause(); one(); }
  }, true);

  /* ---------- the button in the tools ---------- */
  const btn = el('button', 'tb', IC.rewind);
  btn.id = 'rp-btn'; btn.type = 'button'; btn.title = 'Bar Replay'; btn.setAttribute('aria-label', 'Bar Replay');
  btn.onclick = show;
  $('tools-l').append(btn);

  return {
    on: () => on, selecting: () => selecting, clock: () => T, playing: () => playing, setTf, choose,
    /* something else is about to load a live chart (an alert's "open chart"): replay ends quietly */
    drop() { if (on || open) { saveSession(); shut(); on = false; stopSelect(false); pause(); run++; feeding = null; future = []; acct = R.account(pref.capital, pref.commission); if (bar) sync_(); } },
  };
})();
