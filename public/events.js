/* Economic events on the chart: the pure part (no DOM), shared with the tests. The page loads it as a plain script
   (globalThis.EconEvents); events-ui.js draws with it. */
(() => {
  /* ---------- which currencies move a symbol ---------- */
  const CCY = new Set('USD EUR GBP JPY AUD NZD CAD CHF CNY CNH SEK NOK DKK SGD HKD ZAR MXN TRY PLN HUF CZK THB ILS'.split(' '));
  const BASE = new Set([...CCY, ...'XAU XAG XPT XPD BTC ETH LTC XRP BCH SOL ADA DOT'.split(' ')]);
  const FEED = { CNH: 'CNY' };
  const BY_NAME = [
    [/^(USTEC|USTECH|NAS|NDX|NQ100|US100|US500|SPX|SP500|USSPX|US30|DJ|WS30|DOW|WALLSTREET|USDOW|US2000|RUSSELL|RUT|RTY|DXY|USDX|USDOLLAR|USDINDEX|DOLLARINDEX|USOIL|USO|WTI|XTI|CL|OIL|USCRUDE|CRUDE|UKOIL|BRENT|BCO|XBR|NATGAS|NGAS|XNG|NATURALGAS|GOLD|SILVER|PLATINUM|PALLADIUM|COPPER|XCU|BITCOIN|ETHEREUM)/, ['USD']],
    [/^(DE30|DE40|GER|GERMANY|DAX|GDAXI|FR40|FRA40|FRANCE|CAC|FCHI|EU50|EUSTX|STOXX|EUROSTOXX|SX5E|ES35|ES50|SPAIN|IBEX|SP35|ESPIX|NL25|NETH|AEX)/, ['EUR']],
    [/^(UK100|GB100|FTSE)/, ['GBP']], [/^(JP225|JPN225|NIKKEI|NIK225|N225|J225)/, ['JPY']],
    [/^(AUS200|AU200|ASX200|AS51)/, ['AUD']], [/^(CH20|SW20|SWI20|SSMI)/, ['CHF']], [/^(CN50|CHINA)/, ['CNY']],
  ];
  function currencies(symbol) {
    let k = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    k = k.replace(/^(FRX|CRY|OTC)/, '');
    const a = k.slice(0, 3), b = k.slice(3, 6);
    if (BASE.has(a) && CCY.has(b)) return [...new Set([a, b].filter((x) => CCY.has(x)).map((x) => FEED[x] || x))];
    for (const [re, out] of BY_NAME) if (re.test(k)) return out;
    return []; // synthetic indices and anything unknown: no events
  }
  const roundTheClock = (symbol) => /^(CRY)?(BTC|ETH|LTC|XRP|BCH|SOL|ADA|DOT|BITCOIN|ETHEREUM)/.test(String(symbol || '').toUpperCase());

  /* ---------- which bar an event belongs to ----------
     Past the newest bar there are no bars to look in, so they are counted: one per span of open market. The FX week is
     closed from Friday 17:00 to Sunday 17:00 New York. */
  let ny = null;
  function nyParts(t) {
    ny ||= new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
    const p = {};
    for (const x of ny.formatToParts(t * 1000)) p[x.type] = x.value;
    return { wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), s: (+p.hour % 24) * 3600 + +p.minute * 60 + +p.second };
  }
  const WEEK = 604800, CLOSED = 172800;
  function closedBetween(a, b) {
    if (b <= a) return 0;
    const p = nyParts(a);
    let close = a - (p.wd * 86400 + p.s) + 5 * 86400 + 17 * 3600 - WEEK; // the Friday close before a's week
    let sum = 0;
    for (; close < b; close += WEEK) sum += Math.max(0, Math.min(b, close + CLOSED) - Math.max(a, close));
    return sum;
  }
  function barOf(bars, t, span, weekends) {
    const L = bars.length - 1;
    if (L < 0 || t < bars[0].time) return null;
    if (t < bars[L].time) {
      let lo = 0, hi = L;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bars[m].time <= t) lo = m; else hi = m; }
      return lo;
    }
    const open = t - bars[L].time - (weekends || span > 86400 ? 0 : closedBetween(bars[L].time, t));
    return L + Math.max(0, Math.floor(open / span));
  }

  /* Upcoming events of the given currencies, one group per bar, oldest first. */
  function groups(events, ccys, now, bars, span, weekends) {
    const out = [], by = new Map();
    for (const e of events) {
      if (e.t <= now || !ccys.includes(e.c)) continue;
      const i = barOf(bars, e.t, span, weekends);
      if (i === null) continue;
      let g = by.get(i);
      if (!g) { by.set(i, (g = { bar: i, events: [] })); out.push(g); }
      g.events.push(e);
    }
    return out.sort((a, b) => a.bar - b.bar);
  }

  /* ---------- where the markers go ----------
     As on TradingView: a marker sits on its bar; markers that would overlap are pushed apart evenly, centred on their
     bars, STEP apart. Bars so close (zoomed far out) that their markers would nearly coincide become one numbered marker.
     items: [{ x, events }] sorted by x -> [{ x, events }]. */
  const STEP = 19, MERGE = 3;
  function layout(items, step = STEP, merge = MERGE) {
    const joined = [];
    for (const it of items) {
      const p = joined[joined.length - 1];
      if (p && it.x - p.last < merge) { p.events = p.events.concat(it.events); p.last = it.x; p.x = (p.first + it.x) / 2; }
      else joined.push({ x: it.x, first: it.x, last: it.x, events: it.events });
    }
    const runs = [], start = (r) => r.sum / r.n - ((r.n - 1) * step) / 2;
    for (const it of joined) {
      let r = { n: 1, sum: it.x, items: [it] };
      for (let p = runs[runs.length - 1]; p && start(p) + p.n * step > start(r); p = runs[runs.length - 1]) {
        runs.pop();
        r = { n: p.n + r.n, sum: p.sum + r.sum, items: p.items.concat(r.items) };
      }
      runs.push(r);
    }
    return runs.flatMap((r) => r.items.map((it, k) => ({ x: start(r) + k * step, events: it.events })));
  }

  /* "1.31M" -> "1.31 M" as TradingView prints it; nothing -> an em dash. */
  const value = (v) => (v ? String(v).replace(/(\d)([KMBT])\b/g, '$1 $2') : '—');

  globalThis.EconEvents = { currencies, roundTheClock, closedBetween, barOf, groups, layout, value, STEP, MERGE };
})();
