/* Bar Replay engine: pure functions, no DOM and no page globals (globalThis.ReplayCore), tested in Node by
   test/replay.test.mjs. The page part is replay-ui.js.

   Model. While replay is on, the chart's `candles` hold only what has been revealed, and `future` holds the broker's
   bars that have not been (oldest first). The clock T (seconds, exclusive) is the moment up to which the market is
   known. When an update interval smaller than the chart's is used, the newest revealed bar may be partial: it then has
   the same open time as future[0], which stays in `future` until the bar completes and is replaced by the broker's own
   bar (candle_accuracy: a closed bar is always the broker's). */
(() => {
  'use strict';
  const DAY = 86400;
  const SPEEDS = [10, 7, 5, 3, 1, 0.5, 0.3, 0.2, 0.1]; // updates per second
  const LABEL = { M1: '1m', M2: '2m', M3: '3m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', D1: '1D', W1: '1W', MN1: '1M' };

  /* The update intervals a chart timeframe offers, smallest first: every timeframe of the source up to the chart's own.
     Weekly and monthly charts play in one-day steps only (TradingView's rule). */
  function intervals(tf, tfs, span) {
    if (span[tf] > DAY) return tfs.includes('D1') ? ['D1'] : [tf];
    const out = tfs.filter((k) => span[k] && span[k] <= span[tf]).sort((a, b) => span[a] - span[b]);
    return out.length ? out : [tf];
  }
  /* The interval in use: the chosen one when this chart offers it, otherwise Auto (the largest offered = the chart's own). */
  function effective(choice, tf, tfs, span) {
    const list = intervals(tf, tfs, span);
    return list.includes(choice) ? choice : list[list.length - 1];
  }

  /* index of the first bar with time >= t */
  function lower(bars, t) {
    let a = 0, b = bars.length;
    while (a < b) { const m = (a + b) >> 1; if (bars[m].time < t) a = m + 1; else b = m; }
    return a;
  }

  /* Where the bar future[0] ends: the next bar's open when it is known (weekends and holidays belong to no bar). */
  const endOfNext = (future, endOf) => {
    const b = future[0], e = endOf(b.time);
    return future.length > 1 ? Math.min(future[1].time, e) : e;
  };

  /* One replay update. Mutates candles and future. subs: bars of a smaller interval that cover future[0] completely, or
     null to reveal a whole chart bar. endOf(t): nominal end of the chart bar opening at t.
     Returns the new clock, or null when there is nothing left to reveal. */
  function step(candles, future, T, subs, subSpan, endOf) {
    if (!future.length) return null;
    const b = future[0], end = endOfNext(future, endOf);
    const L = candles.length - 1, partial = L >= 0 && candles[L].time === b.time;
    if (subs) {
      const i = lower(subs, partial ? Math.max(T, b.time) : b.time), s = subs[i];
      const last = !s || s.time >= end || !subs[i + 1] || subs[i + 1].time >= end;
      if (!last) {
        if (partial) {
          const c = candles[L];
          candles[L] = { ...c, high: Math.max(c.high, s.high), low: Math.min(c.low, s.low), close: s.close, volume: (c.volume || 0) + (s.volume || 0) };
        } else {
          candles.push({ ...(b.x ? { x: b.x } : {}), time: b.time, open: s.open, high: s.high, low: s.low, close: s.close, volume: s.volume || 0 });
        }
        return Math.min(s.time + subSpan, end);
      }
    }
    if (partial) candles[L] = { ...b }; else candles.push({ ...b });
    future.shift();
    return end;
  }

  /* One bar from smaller bars (a partial bar after a timeframe change). time = the big bar's open. */
  function fold(time, bars) {
    if (!bars.length) return null;
    const o = { time, open: bars[0].open, high: -Infinity, low: Infinity, close: bars[bars.length - 1].close, volume: 0 };
    for (const b of bars) { if (b.high > o.high) o.high = b.high; if (b.low < o.low) o.low = b.low; o.volume += b.volume || 0; }
    return o;
  }

  /* Another timeframe's bars as they were at clock T, for indicators with Calculation > Timeframe: bars that had closed,
     plus (for a higher timeframe) the bar that was still forming, rebuilt from the chart's revealed candles. Nothing
     from after T gets through. */
  function asOf(bars, T, endOf, candles) {
    let n = lower(bars, T);
    if (!n) return [];
    const last = bars[n - 1];
    if (endOf(last.time) <= T || (n < bars.length && bars[n].time <= T)) return bars.slice(0, n);
    const out = bars.slice(0, n - 1), part = fold(last.time, candles.slice(lower(candles, last.time)));
    if (part) out.push(part);
    return out;
  }

  /* "Re: Thu 17 Dec '26   08:48": the tag on the time axis. p = Appearance.parts(t, zone). */
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  function tag(p, intraday) {
    const wd = WD[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
    return `Re: ${wd} ${pad(p.d)} ${MO[p.m - 1]} '${pad(p.y % 100)}${intraday ? `   ${pad(p.h)}:${pad(p.min)}` : ''}`;
  }

  /* ---------- replay trading: market orders on one net position ----------
     qty is signed (long > 0). Fills happen at the price given (the replay's last price). commission: percent of the
     fill's value. A trade in `closed` is a part of the position from its entry to the fill that reduced it. */
  function account(capital = 100000, commission = 0) {
    return { capital, commission, qty: 0, avg: 0, since: 0, fee: 0, closed: [], fills: [] };
  }
  const round = (v) => Math.round(v * 1e10) / 1e10;
  function fill(a, side, qty, price, time) {
    if (!(qty > 0) || !(price > 0) || (side !== 1 && side !== -1)) return false;
    const fee = (qty * price * a.commission) / 100;
    a.fills.push({ side, qty, price, time });
    let left = qty;
    if (a.qty && Math.sign(a.qty) !== side) { // reduces or closes the position
      const n = Math.min(left, Math.abs(a.qty)), dir = Math.sign(a.qty), inFee = a.fee * (n / Math.abs(a.qty));
      const cost = inFee + fee * (n / qty);
      a.closed.push({ side: dir, qty: n, entry: a.avg, exit: price, from: a.since, to: time, pnl: round((price - a.avg) * n * dir - cost) });
      a.fee -= inFee;
      a.qty = round(a.qty + side * n); left = round(left - n);
      if (!a.qty) { a.avg = 0; a.since = 0; a.fee = 0; }
    }
    if (left > 0) { // opens or adds
      const had = Math.abs(a.qty);
      a.avg = (a.avg * had + price * left) / (had + left);
      if (!had) a.since = time;
      a.qty = round(a.qty + side * left);
      a.fee += fee * (left / qty);
    }
    return true;
  }
  const flatten = (a, price, time) => (a.qty ? fill(a, a.qty > 0 ? -1 : 1, Math.abs(a.qty), price, time) : false);
  const reverse = (a, price, time) => (a.qty ? fill(a, a.qty > 0 ? -1 : 1, Math.abs(a.qty) * 2, price, time) : false);
  const openPnl = (a, price) => (a.qty ? (price - a.avg) * a.qty - a.fee : 0);
  function stats(a) {
    let net = 0, won = 0, lost = 0, wins = 0, losses = 0, peak = 0, dd = 0;
    for (const t of a.closed) {
      net += t.pnl;
      if (t.pnl > 0) { wins++; won += t.pnl; } else if (t.pnl < 0) { losses++; lost -= t.pnl; }
      if (net > peak) peak = net; else if (peak - net > dd) dd = peak - net;
    }
    const n = a.closed.length;
    return { net, trades: n, wins, losses, winRate: n ? (wins / n) * 100 : 0, factor: lost ? won / lost : won ? Infinity : 0, maxDD: dd, avgWin: wins ? won / wins : 0, avgLoss: losses ? lost / losses : 0, pct: a.capital ? (net / a.capital) * 100 : 0 };
  }

  /* TradingView's default replay quantity: 1000 units for Forex, 1 for everything else. */
  const CCY = new Set('USD EUR GBP JPY CHF AUD NZD CAD SEK NOK DKK PLN CZK HUF TRY ZAR MXN SGD HKD CNH THB ILS RUB'.split(' '));
  function defaultQty(sym) {
    const s = String(sym).toUpperCase().replace(/^FRX/, '').replace(/[^A-Z]/g, '');
    return CCY.has(s.slice(0, 3)) && CCY.has(s.slice(3, 6)) ? 1000 : 1;
  }

  globalThis.ReplayCore = { SPEEDS, LABEL, intervals, effective, lower, step, fold, asOf, tag, account, fill, flatten, reverse, openPnl, stats, defaultQty };
})();
