/* The chart's header (legend), after TradingView's mobile chart: letter logo, "title · interval · source" (each opens its
   picker), the market, connection and data status pill, then one row with the close, the change and the percent change. Open, high and low are never
   shown. Loaded before the page script; the DOM part reads the page's globals (st, candles, S, A, prec, synced, ups,
   cur, key, colOf, dayRef) only when called. */
(() => {
  const TF = { M1: '1', M2: '2', M3: '3', M5: '5', M15: '15', M30: '30', H1: '1h', H2: '2h', H4: '4h', D1: '1D', W1: '1W', MN1: '1M' }; // as TradingView writes them
  const tfLabel = (tf) => TF[tf] || tf;
  const MINUS = '−';
  /* 26320.26 -> "26,320.26" */
  function num(v, d) {
    const [i, f] = Math.abs(v).toFixed(d).split('.');
    return (v < 0 && +Math.abs(v).toFixed(d) ? MINUS : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  }
  const signed = (v, d) => (+v.toFixed(d) > 0 ? '+' : '') + num(v, d);
  /* The values row for bar i. The newest bar shows the change since the previous daily close (ref, null until known);
     an older bar (crosshair) shows its change from the bar before it. -> { price, abs, pct }, abs null = no change shown. */
  function row({ bars, i, ref, lastDay = true, barChange = true }) {
    const c = bars[i];
    if (!c) return null;
    const day = lastDay && i === bars.length - 1;
    const from = day ? ref : barChange && i > 0 ? bars[i - 1].close : null;
    const abs = from > 0 ? c.close - from : null;
    return { price: c.close, abs, pct: abs === null ? null : (abs / from) * 100 };
  }
  /* The bar at time t (bars are sorted); the newest one when t is null or not there. */
  function indexAt(bars, t) {
    if (t === null) return bars.length - 1;
    let a = 0, b = bars.length - 1;
    while (a <= b) {
      const m = (a + b) >> 1;
      if (bars[m].time === t) return m;
      if (bars[m].time < t) a = m + 1; else b = m - 1;
    }
    return bars.length - 1;
  }
  /* There is no session calendar, so the status is read from the data: open while the price has moved in the last
     IDLE_S, or the newest intraday bar ended less than that ago; closed once WAIT_S pass with neither; else unknown.
     moved: ms of the last price change (0 = none seen); since: ms from which we have been listening. */
  const IDLE_S = 300, WAIT_S = 15, OFF_MS = 3000;
  function market({ moved, since, barStart, span, now }) {
    if (moved && now - moved < IDLE_S * 1000) return 'open';
    if (span < 86400 && barStart && now / 1000 - (barStart + span) < IDLE_S) return 'open';
    return now - since < WAIT_S * 1000 ? null : 'closed';
  }

  const api = { tfLabel, num, signed, row, indexAt, market };
  globalThis.Legend = api;
  if (typeof document === 'undefined') return;

  /* ---------- browser part ---------- */
  const $ = (id) => document.getElementById(id);
  const put = (e, text) => { if (e.textContent !== text) e.textContent = text; };
  let hover = null; // time of the bar under the crosshair
  let q = { k: '', p: '', moved: 0, since: 0 }; // the live quote of the shown symbol

  api.hover = (t) => { hover = t ?? null; };
  api.quoted = (m) => {
    const k = `${m.src}|${m.s}`, p = `${m.b}|${m.a}`;
    if (k !== q.k) q = { k, p, moved: 0, since: Date.now() };
    else if (p !== q.p) { q.p = p; q.moved = Date.now(); api.status(); }
  };

  /* The status pill; also called once a second. */
  let mk = null, borrowed = 0, downAt = 0; // downAt: when the live stream was first seen down
  api.status = () => {
    const k = `${st.src}|${st.sym}`;
    if (k !== q.k) q = { k, p: '', moved: 0, since: Date.now() };
    if (ups[st.src]) downAt = 0; else downAt ||= Date.now();
    if (downAt) { mk = Date.now() - downAt > OFF_MS ? 'off' : null; q.since = Date.now(); } // not at once: a start or a reconnect takes a moment
    else if (!synced) { mk = null; q.since = Date.now(); }
    else mk = market({ moved: q.moved, since: q.since, barStart: candles[candles.length - 1]?.time, span: TFS[st.tf], now: Date.now() });
    const b = $('l-mk'), shown = mk === 'off' || (S.marketStatus && mk); // a lost connection is always shown
    b.hidden = !shown; $('l-dq').hidden = !borrowed; $('l-pill').hidden = !shown && !borrowed;
    if (b.dataset.s !== (mk || '')) { b.dataset.s = mk || ''; b.setAttribute('aria-label', mk ? INFO['l-mk']()[0] : ''); }
  };

  api.render = () => {
    const tick = st.sym, narrow = matchMedia('(max-width:480px)').matches; // no room for a long name there
    const name = !narrow && S.titleMode !== 'ticker' && window.describeSym?.(key(st.sym)); // a readable name where one is certain
    const title = !name ? tick : S.titleMode === 'both' ? `${tick} · ${name}` : name;
    const src = cur() ? cur().label.split(' + ')[0] : ''; // "Exness + cTrader" is Exness; the borrowed part is flagged by ≈
    put($('l-logo'), key(st.sym).slice(0, 1));
    put($('l-title'), title); put($('tfb-v'), tfLabel(st.tf)); put($('l-src'), src);

    const i = indexAt(candles, hover);
    const r = row({ bars: candles, i, ref: synced ? dayRef()?.close ?? null : null, lastDay: S.lastDay && !window.Replay?.on(), barChange: S.barChange && synced });
    borrowed = candles[i]?.x || 0;
    api.status();
    const vals = $('l-vals');
    vals.style.visibility = r ? '' : 'hidden';
    if (!r) return;
    put($('l-c'), num(r.price, prec));
    put($('l-ch'), r.abs === null ? '' : `${signed(r.abs, prec)} (${signed(r.pct, 2)}%)`);
    const col = r.abs === null ? A.split(colOf(A.isUp(S, candles[i], candles[i - 1]))).hex : +r.abs.toFixed(prec) ? A.split(colOf(r.abs > 0)).hex : 'var(--mut)';
    if (vals.dataset.c !== col) { vals.dataset.c = col; vals.style.color = col; }
    put($('l-v'), num(candles[i].volume || 0, 0));
    window.Ind?.legend(i);
  };

  /* A tap on a status icon explains it, as TradingView's pop-up does. */
  const INFO = {
    'l-mk': () => (mk === 'off' ? ['No live connection', 'Reconnecting. Bars are still re-read from the broker.'] : mk === 'open' ? ['Market open', 'Prices are coming in.'] : ['Market closed', 'No price change for over 5 minutes.']),
    'l-dq': () => ['Borrowed history', borrowed === 2
      ? `This bar is from ${cur()?.borrow || 'another source'} daily data, which uses another day boundary.`
      : `This bar is from ${cur()?.borrow || 'another source'}, adjusted to match Exness.`],
  };
  addEventListener('DOMContentLoaded', () => {
    const pop = $('l-pop');
    let from = null;
    const close = () => { pop.hidden = true; from = null; };
    for (const id in INFO) $(id).onclick = () => {
      if (from === id) return close();
      const [head, text] = INFO[id]();
      from = id; pop.hidden = false;
      pop.firstElementChild.textContent = head; pop.lastElementChild.textContent = text;
      pop.style.top = `${$(id).getBoundingClientRect().bottom - $('wrap').getBoundingClientRect().top + 6}px`;
    };
    addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('#l-pop,#l-pill')) close(); }, true);
    addEventListener('keydown', (e) => e.key === 'Escape' && close());
  });
})();
