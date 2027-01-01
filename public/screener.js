/* Screener after TradingView (help 43000718885, Technical Ratings 43000614331, user's stills). Advanced Charts has none. */
(() => {
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const roll = (a, n, f) => a.map((_, i) => (i < n - 1 ? NaN : f(a.slice(i - n + 1, i + 1))));
  const sma = (a, n) => roll(a, n, avg), hi = (a, n) => roll(a, n, (w) => Math.max(...w)), lo = (a, n) => roll(a, n, (w) => Math.min(...w));
  const smooth = (a, n, k) => { let v; return a.map((x, i) => { if (v === undefined) { const w = a.slice(i - n + 1, i + 1); if (w.length === n && w.every(Number.isFinite)) v = avg(w); } else v += k * (x - v); return v ?? NaN; }); };
  const ema = (a, n) => smooth(a, n, 2 / (n + 1)), rma = (a, n) => smooth(a, n, 1 / n);
  const wma = (a, n) => roll(a, n, (w) => w.reduce((s, x, i) => s + x * (i + 1), 0) / (n * (n + 1) / 2));
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const rsiOf = (c) => { const d = c.map((x, i) => (i ? x - c[i - 1] : NaN)), u = rma(d.map((x) => (Number.isFinite(x) ? Math.max(x, 0) : x)), 14), w = rma(d.map((x) => (Number.isFinite(x) ? Math.max(-x, 0) : x)), 14); return u.map((x, i) => 100 - 100 / (1 + x / w[i])); };
  const stoch = (s, h, l, n) => { const H = hi(h, n), L = lo(l, n); return s.map((x, i) => 100 * (x - L[i]) / (H[i] - L[i])); };

  /* TradingView's 15 moving-average and 11 oscillator votes: +1 buy, -1 sell, 0 neutral. */
  function rate(bars) {
    if (bars.length < 30) return {};
    const c = bars.map((b) => b.close), h = bars.map((b) => b.high), l = bars.map((b) => b.low), n = c.length - 1;
    const L = (a) => a[n], P = (a) => a[n - 1], sg = (b, s) => (b ? 1 : s ? -1 : 0), ma = [], os = [];
    const addMa = (v) => Number.isFinite(v) && ma.push(sg(c[n] > v, c[n] < v));
    for (const p of [10, 20, 30, 50, 100, 200]) { addMa(L(sma(c, p))); addMa(L(ema(c, p))); }
    addMa((L(hi(h, 26)) + L(lo(l, 26))) / 2);
    const vol = bars.map((b) => b.volume || 0);
    addMa(L(sma(c.map((x, i) => x * vol[i]), 20)) / L(sma(vol, 20)));
    addMa(L(wma(sub(wma(c, 4).map((x) => 2 * x), wma(c, 9)), 3)));
    const up = c[n] > L(ema(c, 50)), down = !up;
    const rsi = rsiOf(c); os.push(sg(L(rsi) < 30 && L(rsi) > P(rsi), L(rsi) > 70 && L(rsi) < P(rsi)));
    const k = sma(stoch(c, h, l, 14), 3), d = sma(k, 3);
    os.push(sg(L(k) < 20 && L(d) < 20 && L(k) > L(d), L(k) > 80 && L(d) > 80 && L(k) < L(d)));
    const tp = c.map((x, i) => (x + h[i] + l[i]) / 3), m = sma(tp, 20);
    const cci = tp.map((x, i) => (i < 19 ? NaN : (x - m[i]) / (0.015 * avg(tp.slice(i - 19, i + 1).map((y) => Math.abs(y - m[i]))))));
    os.push(sg(L(cci) < -100 && L(cci) > P(cci), L(cci) > 100 && L(cci) < P(cci)));
    const tr = c.map((_, i) => (i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[0] - l[0]));
    const dm = (p) => c.map((_, i) => { if (!i) return 0; const u = h[i] - h[i - 1], w = l[i - 1] - l[i], a = p ? u : w, b = p ? w : u; return a > b && a > 0 ? a : 0; });
    const atr = rma(tr, 14), pdi = rma(dm(true), 14).map((x, i) => 100 * x / atr[i]), mdi = rma(dm(false), 14).map((x, i) => 100 * x / atr[i]);
    const adx = rma(pdi.map((x, i) => 100 * Math.abs(x - mdi[i]) / (x + mdi[i] || 1)), 14);
    const strong = L(adx) > 20 && L(adx) !== P(adx);
    /* TradingView's help copies disagree on ADX for Sell (rising or falling); rising is used for both. */
    os.push(sg(strong && L(adx) > P(adx) && L(pdi) > L(mdi), strong && L(adx) > P(adx) && L(pdi) < L(mdi)));
    const mid = h.map((x, i) => (x + l[i]) / 2), ao = sub(sma(mid, 5), sma(mid, 34)), a0 = ao[n], a1 = ao[n - 1], a2 = ao[n - 2];
    os.push(sg(a0 > 0 && (a1 <= 0 || (a0 > a1 && a1 < a2)), a0 < 0 && (a1 >= 0 || (a0 < a1 && a1 > a2))));
    const mom = c.map((x, i) => x - c[i - 10]); os.push(sg(L(mom) > P(mom), L(mom) < P(mom)));
    const macd = sub(ema(c, 12), ema(c, 26)), sig = ema(macd, 9); os.push(sg(L(macd) > L(sig), L(macd) < L(sig)));
    const sk = sma(stoch(rsi, rsi, rsi, 14), 3), sd = sma(sk, 3);
    os.push(sg(down && L(sk) < 20 && L(sd) < 20 && L(sk) > L(sd), up && L(sk) > 80 && L(sd) > 80 && L(sk) < L(sd)));
    const wr = stoch(c, h, l, 14).map((x) => x - 100); os.push(sg(L(wr) < -80 && L(wr) > P(wr), L(wr) > -20 && L(wr) < P(wr)));
    const e13 = ema(c, 13), bull = sub(h, e13), bear = sub(l, e13);
    os.push(sg(up && L(bear) < 0 && L(bear) > P(bear), down && L(bull) > 0 && L(bull) < P(bull)));
    const bp = c.map((x, i) => x - Math.min(l[i], c[i - 1] ?? l[i])), uo = (p) => L(sma(bp, p)) / L(sma(tr, p));
    const u = 100 * (4 * uo(7) + 2 * uo(14) + uo(28)) / 7; os.push(sg(u > 70, u < 30));
    const mar = avg(ma), osr = avg(os);
    return { all: (mar + osr) / 2, ma: mar, os: osr, rsi: L(rsi), mom: L(mom), cci: L(cci), macd: L(macd), adx: L(adx), sma50: L(sma(c, 50)), sma200: L(sma(c, 200)), atr: 100 * L(atr) / c[n] };
  }
  const label = (v) => (v < -0.5 ? 'Strong sell' : v < -0.1 ? 'Sell' : v <= 0.1 ? 'Neutral' : v <= 0.5 ? 'Buy' : 'Strong buy');
  const MAJ = /^(EURUSD|GBPUSD|USDJPY|USDCHF|AUDUSD|USDCAD|NZDUSD)M?$/, CUR = '(USD|EUR|GBP|JPY|CHF|AUD|CAD|NZD|SEK|NOK|DKK|PLN|HUF|CZK|TRY|ZAR|MXN|SGD|HKD|CNH|THB)';
  function category(sym) {
    const s = sym.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (/^X(AU|AG|PT|PD|CU|AL|NI|ZN|PB)|GOLD|SILVER/.test(s)) return 'Metals';
    if (/OIL|NGAS|XNG|XBR|XTI|WTI|BRENT/.test(s)) return 'Energy';
    if (/^(BTC|ETH|LTC|XRP|BCH|SOL|ADA|DOG|BNB|DOT)/.test(s)) return 'Crypto';
    if (/^(USTEC|US30|US500|NAS100|SPX|DE30|DE40|UK100|JP225|HK50|AUS200|FR40|STOXX50|US2000|DXY)/.test(s)) return 'Indices';
    if (new RegExp(`^${CUR}${CUR}M?$`).test(s)) return 'Forex';
    return 'Other';
  }
  /* Exness name -> [OANDA, Capital.com, cTrader] names where they differ (names are norm()ed). A match counts only
     if the broker's own instrument list has it; cTrader names vary by broker, so several are tried. */
  const NAMES = {
    XAUUSD: ['', 'GOLD', 'GOLD'], XAGUSD: ['', 'SILVER', 'SILVER'], XPTUSD: ['', 'PLATINUM'], XPDUSD: ['', 'PALLADIUM'], XCUUSD: ['', 'COPPER', 'COPPER'],
    XALUSD: ['', 'ALUMINUM'], XNIUSD: ['', 'NICKEL'], XZNUSD: ['', 'ZINC'], XPBUSD: ['', 'LEAD'],
    USOIL: ['WTICOUSD', 'OILCRUDE', 'XTIUSD WTI'], UKOIL: ['BCOUSD', 'OILBRENT', 'XBRUSD BRENT'], XNGUSD: ['NATGASUSD', 'NATURALGAS', 'NATGAS'],
    US500: ['SPX500USD', '', 'SPX500'], USTEC: ['NAS100USD', 'US100', 'NAS100 US100'], US30: ['US30USD', '', 'DJ30'], US2000: ['US2000USD', 'RTY'],
    DE30: ['DE30EUR', 'DE40', 'DE40 GER40'], UK100: ['UK100GBP'], JP225: ['JP225YJPY JP225USD', 'J225', 'JPN225'], HK50: ['HK33HKD', '', 'HK33'],
    AUS200: ['AU200AUD', 'AU200'], FR40: ['FR40EUR', '', 'FRA40'], STOXX50: ['EU50EUR', 'EU50', 'EU50'],
  };
  const SOURCES = ['oanda', 'capital', 'ctrader', 'deriv'], ORDER = ['oanda', 'capital', 'ctrader'];
  /* The broker's name for an Exness symbol, or undefined. Exness account suffixes (m, c, z) are dropped if needed. */
  function match(sym, src, list) {
    for (const base of [sym, sym.replace(/[MCZ]$/, '')]) {
      const hit = [base, ...(NAMES[base]?.[SOURCES.indexOf(src)] || '').split(' ')].find((n) => n && list.has(n));
      if (hit) return hit;
    }
  }
  /* Every place to read a symbol from, best first; Exness itself is always last. */
  const chain = (sym, order, lists) => [...order.flatMap((src) => { const name = lists[src] && match(sym, src, lists[src]); return name ? [{ src, name }] : []; }), { src: 'exness', name: sym }];
  globalThis.Screener = { rate, label, category, match, chain, SOURCES, ORDER };
  if (typeof document === 'undefined') return;

  const A = window.App, el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  const btn = (c, x, fn) => { const b = el('button', c, x); b.type = 'button'; b.onclick = () => fn(b); return b; };
  const CATS = ['Popular', 'All markets', 'Forex', 'Forex majors', 'Metals', 'Indices', 'Energy', 'Crypto', 'Other'];
  const inCat = (s, k) => k === 'All markets' || (k === 'Forex majors' ? MAJ.test(s) : k === 'Popular' ? MAJ.test(s) || /^(XAUUSD|XAGUSD|USTEC|US30|US500|DE30|UK100|JP225|USOIL|UKOIL|BTCUSD|ETHUSD)M?$/.test(s) : category(s) === k);
  /* key: [title, kind, under-title] kind p price, s signed %, n number, r rating, d signed number */
  const COL = { price: ['Price', 'p'], chgp: ['Change %', 's', '1D'], chg: ['Change', 'd', '1D'], high: ['High', 'p', '1D'], low: ['Low', 'p', '1D'], all: ['Tech rating', 'r', 't'], ma: ['MA rating', 'r', 't'], os: ['Os rating', 'r', 't'], w: ['Perf %', 's', '1W'], m1: ['Perf %', 's', '1M'], m3: ['Perf %', 's', '3M'], m6: ['Perf %', 's', '6M'], ytd: ['Perf %', 's', 'YTD'], y: ['Perf %', 's', '1Y'], rsi: ['RSI (14)', 'n', 't'], mom: ['Momentum', 'n', 't'], cci: ['CCI (20)', 'n', 't'], macd: ['MACD', 'n', 't'], adx: ['ADX (14)', 'n', 't'], sma50: ['SMA (50)', 'p', 't'], sma200: ['SMA (200)', 'p', 't'], atr: ['ATR %', 'n', 't'] };
  const TABS = { Overview: ['price', 'chgp', 'chg', 'high', 'low', 'all'], Performance: ['price', 'chgp', 'w', 'm1', 'm3', 'm6', 'ytd', 'y'], Oscillators: ['os', 'rsi', 'mom', 'cci', 'macd'], 'Trend-following': ['ma', 'price', 'sma50', 'sma200', 'adx', 'atr'] };
  const FILTERS = ['price', 'chgp', 'all', 'ma', 'os', 'rsi', 'w', 'm1', 'ytd', 'atr'];
  const PRE = { r: [['Strong buy', '>', 0.5], ['Buy', '>', 0.1], ['Neutral', '↔', -0.1, 0.1], ['Sell', '<', -0.1], ['Strong sell', '<', -0.5]], s: [['Above 0%', '>', 0], ['Above 2%', '>', 2], ['Below 0%', '<', 0], ['Below -2%', '<', -2]], rsi: [['Overbought (above 70)', '>', 70], ['Oversold (below 30)', '<', 30], ['Neutral (30 to 70)', '↔', 30, 70]] };
  const fresh = () => ({ name: 'All instruments', cat: 'Popular', fav: false, tf: 'D1', tab: 'Overview', cols: null, sort: ['chgp', -1], f: {} });
  const db = window.Store.read('scr', null) || { cur: fresh(), saved: {}, set: { desc: true, type: true, auto: 0 } };
  let S = db.cur, root, chart = false, syms = [], gen = 0, timer, loading = false, find = '';
  const data = new Map(), from = new Map(); // tf|symbol -> bars; symbol -> { src, name } actually read
  let lists = {};
  const order = () => db.set.order || ORDER;
  const ready = (id) => A.sources().some((x) => x.id === id && x.configured);
  const srcName = (id) => A.sources().find((x) => x.id === id)?.label || id;
  const namesOf = async (id) => (await A.symList(id)).map((x) => (typeof x === 'string' ? x : x.s || x.symbol || x.name));
  const save = () => window.Store.write('scr', db);
  const change = (scan) => { save(); draw(); if (scan) load(); };
  const favs = () => new Set(window.Store.read('favs', []).map(String));
  const universe = () => { const f = favs(); return syms.filter((s) => inCat(s.replace(/[MCZ]$/, ''), S.cat) && (!S.fav || f.has(`exness|${s}`))); };

  async function load(tail) {
    const g = ++gen; loading = true; draw();
    try { syms = await namesOf('exness'); } catch { syms = []; }
    const got = await Promise.all(order().filter(ready).map(async (id) => { try { return [id, new Set(await namesOf(id))]; } catch { return [id]; } }));
    if (g !== gen) return;
    lists = Object.fromEntries(got);
    const jobs = universe(), tfs = [...new Set(['D1', S.tf])];
    let done = 0;
    /* All of a row's timeframes come from one broker; if it cannot give them, the next one in line is asked. */
    const read = async (s, c) => {
      const same = from.get(s)?.src === c.src;
      const out = await Promise.all(tfs.map(async (tf) => {
        const old = same && tail ? data.get(`${tf}|${s}`) : null;
        const r = await fetch(`/api/bars?src=${c.src}&symbol=${encodeURIComponent(c.name)}&tf=${tf}&count=${old ? 3 : 400}&pri=low`);
        if (!r.ok) throw new Error(r.status);
        const j = await r.json(), by = new Map((old || []).map((b) => [b.time, b]));
        for (const b of j.bars) by.set(b.time, b);
        if (!by.size) throw new Error('no bars');
        return [tf, [...by.values()].sort((a, b) => a.time - b.time), j.digits];
      }));
      if (g !== gen) return;
      for (const [tf, bars, dg] of out) { data.set(`${tf}|${s}`, bars); if (dg != null) data.set(`d|${s}`, dg); }
      from.set(s, c);
    };
    const work = async () => {
      for (let s; g === gen && (s = jobs.shift());) {
        for (const c of chain(s, order(), lists)) { try { await read(s, c); break; } catch { /* try the next broker */ } }
        if (g === gen && ++done % 4 === 0) draw();
      }
    };
    draw(); await Promise.all([work(), work(), work()]);
    if (g === gen) { loading = false; draw(); }
  }
  function row(s) {
    const d = data.get(`D1|${s}`), t = data.get(`${S.tf}|${s}`), o = { s };
    if (d?.length > 1) {
      const b = d.at(-1), prev = d.at(-2).close, perf = (at) => { const x = d.findLast((q) => q.time <= at); return x ? 100 * (b.close / x.close - 1) : undefined; }, ago = (n) => perf(b.time - n * 86400);
      Object.assign(o, { price: b.close, chg: b.close - prev, chgp: 100 * (b.close / prev - 1), high: b.high, low: b.low, w: ago(7), m1: ago(30), m3: ago(91), m6: ago(182), y: ago(365), ytd: perf(Date.UTC(new Date(b.time * 1000).getUTCFullYear(), 0, 1) / 1000 - 1) });
    }
    return t ? Object.assign(o, rate(t)) : o;
  }
  const pass = (r) => Object.entries(S.f).every(([k, [op, a, b]]) => { const v = r[k]; return Number.isFinite(v) && (op === '>' ? v > a : op === '<' ? v < a : v >= a && v <= b); });
  function rows() {
    const [k, dir] = S.sort, q = find.toUpperCase();
    return universe().filter((s) => s.toUpperCase().includes(q)).map(row).filter(pass).sort((a, b) => (k === 's' ? dir * a.s.localeCompare(b.s) : Number.isFinite(a[k]) ? (Number.isFinite(b[k]) ? dir * (a[k] - b[k]) : -1) : 1));
  }
  const fmt = (r, k) => {
    const v = r[k], kind = COL[k][1]; if (!Number.isFinite(v)) return '—';
    const dg = data.get(`d|${r.s}`) ?? (r.price > 100 ? 2 : 5);
    if (kind === 'r') return `${{ 'Strong buy': '︽', Buy: '︿', Neutral: '–', Sell: '﹀', 'Strong sell': '︾' }[label(v)]} ${label(v)}`;
    const t = kind === 's' ? `${v.toFixed(2)}%` : kind === 'n' ? v.toFixed(Math.abs(v) < 1 ? 4 : 2) : v.toFixed(dg);
    return v > 0 && (kind === 's' || kind === 'd') ? `+${t}` : t;
  };
  const tone = (k, v) => ('sdr'.includes(COL[k][1]) ? (v > (k in PRE || COL[k][1] === 'r' ? 0.1 : 0) ? (COL[k][1] === 'r' ? 'buy' : 'up') : v < (COL[k][1] === 'r' ? -0.1 : 0) ? 'dn' : '') : '');
  const tfTag = () => S.tf.replace(/^([mMHDW])(\d+)$/, '$2$1').toUpperCase();
  const cols = () => S.cols || TABS[S.tab];
  const menu = (anchor, items) => window.UI.menu(items, { anchor });
  const ask = (title, fields, ok) => {
    const bg = el('div', 'sc-dlg ev-ui'), box = el('div'); box.append(el('h3', '', title), ...fields);
    const foot = el('footer'); foot.append(btn('sc-p', 'Cancel', () => bg.remove()), btn('sc-p on', 'Apply', () => { bg.remove(); ok(); })); box.append(foot); bg.append(box); root.append(bg);
  };
  const input = (v, type = 'text') => { const i = el('input'); i.type = type; i.value = v ?? ''; if (type === 'number') i.step = 'any'; return i; };
  function manual(k) {
    const [op, a, b] = S.f[k] || ['>', 0], sel = el('select');
    for (const [v, t] of [['>', 'Above'], ['<', 'Below'], ['↔', 'Between']]) sel.append(new Option(t, v, false, v === op));
    const x = input(a, 'number'), y = input(b, 'number'); y.placeholder = 'Upper value (Between)';
    ask(COL[k][0], [sel, x, y], () => { if (x.value !== '') { S.f[k] = [sel.value, +x.value, y.value === '' ? Infinity : +y.value]; change(); } });
  }
  const filterMenu = (b, k) => menu(b, [{ label: 'Reset', disabled: !S.f[k], fn: () => { delete S.f[k]; change(); } }, '-', ...(PRE[k] || PRE[COL[k][1]] || []).map(([t, ...f]) => ({ label: t, checked: String(S.f[k]) === String(f), fn: () => { S.f[k] = f; change(); } })), { label: 'Manual setup…', fn: () => manual(k) }]);
  const chip = (k) => { const f = S.f[k], name = `${COL[k][0]}${COL[k][2] && COL[k][2] !== 't' ? ` ${COL[k][2]}` : ''}`; return f ? `${name} ${f[0] === '↔' ? `${f[1]} to ${f[2]}` : `${f[0]} ${f[1]}`}` : name; };
  const named = (title, v, fn) => { const i = input(v); ask(title, [i], () => i.value.trim() && fn(i.value.trim().slice(0, 40))); };
  const keep = (name) => { S.name = name; db.saved[name] = structuredClone(S); change(); };
  function csv() {
    const text = [['Symbol', ...cols().map((k) => COL[k].slice(0, 3).filter((x, i) => i !== 1 && x !== 't').join(' '))], ...rows().map((r) => [r.s, ...cols().map((k) => (COL[k][1] === 'r' ? (Number.isFinite(r[k]) ? label(r[k]) : '') : r[k] ?? ''))])].map((l) => l.join(',')).join('\n');
    const a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = `${S.name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const open = (o) => { S = db.cur = structuredClone(o); change(true); };
  const screenMenu = (b) => menu(b, [
    { label: 'Save screen', fn: () => (db.saved[S.name] ? keep(S.name) : named('Save screen', S.name, keep)) }, { label: 'Make a copy…', fn: () => named('Make a copy', `${S.name} copy`, keep) },
    { label: 'Rename…', fn: () => named('Rename', S.name, (n) => { if (db.saved[S.name]) { delete db.saved[S.name]; keep(n); } else { S.name = n; change(); } }) },
    { label: 'Export screen results', fn: csv }, '-', { label: 'Create new screen…', fn: () => open(fresh()) },
    { label: 'Open screen…', sub: [{ head: 'My screens' }, ...Object.values(db.saved).map((o) => ({ label: o.name, fn: () => open(o) })), { head: 'Popular screens' }, ...[['All instruments', {}], ['Top gainers', {}], ['Top losers', { sort: ['chgp', 1] }], ['Strong buy', { f: { all: ['>', 0.5] } }], ['Oversold', { f: { rsi: ['<', 30] }, tab: 'Oscillators' }]].map(([name, x]) => ({ label: name, fn: () => open({ ...fresh(), name, ...x }) }))] },
  ]);
  const auto = () => { clearInterval(timer); if (db.set.auto && root && !root.hidden) timer = setInterval(() => !loading && !document.hidden && load(true), db.set.auto * 1000); };
  const gear = (b) => { const t = (k, l) => ({ label: l, checked: db.set[k], fn: () => { db.set[k] = !db.set[k]; change(); } }); menu(b, [{ label: 'Data sources…', fn: sourceDialog }, { head: 'Table view' }, t('desc', 'Symbol description'), t('type', 'Symbol type'), { head: 'Auto refresh' }, ...[[0, 'Off'], [10, 'Every 10 seconds'], [60, 'Every 1 minute']].map(([v, l]) => ({ label: l, checked: db.set.auto === v, fn: () => { db.set.auto = v; change(); auto(); } }))]); };
  const colMenu = (b, k) => {
    const list = [...cols()], i = list.indexOf(k), set = (l) => { S.cols = l; change(); }, move = (d) => { [list[i], list[i + d]] = [list[i + d], list[i]]; set(list); };
    menu(b, [{ label: 'Sort ascending', fn: () => { S.sort = [k, 1]; change(); } }, { label: 'Sort descending', fn: () => { S.sort = [k, -1]; change(); } }, ...(i < 0 ? [] : ['-', { label: 'Move left', disabled: !i, fn: () => move(-1) }, { label: 'Move right', disabled: i === list.length - 1, fn: () => move(1) }, { label: 'Remove column', danger: true, fn: () => set(list.filter((x) => x !== k)) }])]);
  };
  const pick = (s) => { close(); A.choose('exness', s); };
  function sourceDialog() {
    let list = [...order(), ...SOURCES.filter((x) => !order().includes(x))]; const on = new Set(order());
    const box = el('div', 'sc-src');
    const paint = () => box.replaceChildren(...list.map((id, i) => {
      const line = el('div', 'sc-line'), c = input('', 'checkbox'), name = el('span', '', srcName(id));
      c.checked = on.has(id); c.onchange = () => { c.checked ? on.add(id) : on.delete(id); };
      name.append(el('small', '', ready(id) ? 'Ready' : 'Not set up, skipped'));
      const move = (d, t, l) => { const m = btn('sc-ib', t, () => { [list[i], list[i + d]] = [list[i + d], list[i]]; paint(); }); m.disabled = !list[i + d]; m.setAttribute('aria-label', `${l} ${srcName(id)}`); return m; };
      line.append(c, name, move(-1, '↑', 'Move up'), move(1, '↓', 'Move down')); return line;
    }), el('p', '', 'Symbols are Exness’s. Each is read from the first ticked broker that has it. Exness is always the final fallback.'));
    paint(); ask('Screener data sources', [box], () => { db.set.order = list.filter((x) => on.has(x)); data.clear(); from.clear(); change(true); });
  }
  function candles(cv, bars) {
    const w = cv.width = cv.clientWidth * devicePixelRatio, h = cv.height = cv.clientHeight * devicePixelRatio, g = cv.getContext('2d'); if (!bars.length) return;
    const top = Math.max(...bars.map((b) => b.high)), bot = Math.min(...bars.map((b) => b.low)), y = (v) => 4 + (h - 8) * (top - v) / (top - bot || 1), step = w / bars.length;
    bars.forEach((b, i) => { g.fillStyle = b.close >= b.open ? '#089981' : '#f23645'; g.fillRect(i * step + step / 2, y(b.high), 1, y(b.low) - y(b.high)); g.fillRect(i * step + step * 0.15, Math.min(y(b.open), y(b.close)), step * 0.7, Math.max(1, Math.abs(y(b.open) - y(b.close)))); });
  }

  function draw() {
    if (!root || root.hidden) return;
    const head = root.querySelector('.sc-head'), body = root.querySelector('.sc-body'), list = rows();
    const bar = (c, ...k) => { const e = el('div', c); e.append(...k); return e; };
    const pill = (t, on, fn) => btn(`sc-p sc-dd${on ? ' on' : ''}`, t, fn);
    head.replaceChildren(
      bar('sc-top', btn('sc-title sc-dd', S.name, screenMenu), ...(JSON.stringify(db.saved[S.name]) === JSON.stringify(S) ? [] : [btn('sc-save', 'Save', () => (db.saved[S.name] ? keep(S.name) : named('Save screen', S.name, keep)))]), el('i'), btn('sc-ib', '⚙', gear), btn('sc-ib', '✕', close)),
      bar('sc-row',
        pill(`Market  ${S.cat}`, false, (b) => menu(b, CATS.map((c) => ({ label: c, checked: S.cat === c, fn: () => { S.cat = c; change(true); } })))),
        pill('Watchlist', S.fav, (b) => menu(b, [['All symbols', false], ['Favourites', true]].map(([l, v]) => ({ label: l, checked: S.fav === v, fn: () => { S.fav = v; change(true); } })))),
        pill(`Interval  ${tfTag()}`, false, (b) => menu(b, A.tfs().map((t) => ({ label: t, checked: S.tf === t, fn: () => { S.tf = t; change(true); } })))),
        ...FILTERS.map((k) => pill(chip(k), !!S.f[k], (b) => filterMenu(b, k))),
        ...(Object.keys(S.f).length ? [btn('sc-p', 'Reset all', () => { S.f = {}; change(); })] : [])),
      bar('sc-row sc-tabs', btn(`sc-ib${chart ? '' : ' sel'}`, '▦', () => { chart = false; draw(); }), btn(`sc-ib${chart ? ' sel' : ''}`, '〽', () => { chart = true; draw(); }),
        ...Object.keys(TABS).map((t) => btn(`sc-t${S.tab === t && !S.cols ? ' sel' : ''}`, t, () => { S.tab = t; S.cols = null; change(); })), ...(S.cols ? [btn('sc-t sel', 'Custom', () => {})] : []), el('i'), btn(`sc-ib${loading ? ' spin' : ''}`, '⟳', () => load(true))));
    const x = body.scrollLeft, y = body.scrollTop;
    if (chart) {
      const grid = bar('sc-grid', ...list.slice(0, 40).map((r) => { const c = btn('sc-card', '', () => pick(r.s)); c.append(el('b', '', r.s), el('span', tone('chgp', r.chgp), fmt(r, 'chgp')), el('canvas')); c.dataset.s = r.s; return c; }));
      body.replaceChildren(grid);
      for (const c of grid.children) candles(c.querySelector('canvas'), (data.get(`${S.tf}|${c.dataset.s}`) || []).slice(-60));
    } else {
      const table = el('table'), hr = table.createTHead().insertRow();
      const th = (k, title, under) => { const c = el('th'), b = btn('', '', (a) => (k === 's' ? (S.sort = ['s', -S.sort[1]], change()) : colMenu(a, k))); b.append(el('span', '', `${S.sort[0] === k ? (S.sort[1] > 0 ? '↑ ' : '↓ ') : ''}${title}`), el('small', '', under)); c.append(b); hr.append(c); };
      th('s', 'Symbol', String(list.length));
      for (const k of cols()) th(k, COL[k][0], COL[k][2] === 't' ? tfTag() : COL[k][2] || '');
      const add = el('th'); add.append(btn('sc-ib', '+', (b) => menu(b, Object.keys(COL).filter((k) => !cols().includes(k)).map((k) => ({ label: `${COL[k][0]} ${COL[k][2] === 't' ? '' : COL[k][2] || ''}`, fn: () => { S.cols = [...cols(), k]; change(); } }))))); hr.append(add);
      const tb = table.createTBody();
      for (const r of list) {
        const tr = tb.insertRow(), c = tr.insertCell(); tr.tabIndex = 0; tr.onclick = () => pick(r.s); tr.onkeydown = (e) => e.key === 'Enter' && pick(r.s);
        const src = from.get(r.s);
        c.append(el('em', category(r.s), r.s.slice(0, 1)), el('b', '', r.s));
        if (src) { const tag = el('u', '', srcName(src.src)); tag.title = `Data: ${srcName(src.src)} ${src.name}`; c.append(tag); }
        if (db.set.desc) c.append(el('span', '', window.describeSym?.(r.s) || ''));
        if (db.set.type) c.append(el('sup', '', category(r.s)));
        for (const k of cols()) { const td = tr.insertCell(); td.className = tone(k, r[k]); td.textContent = fmt(r, k); }
        tr.insertCell();
      }
      body.replaceChildren(table);
      if (!list.length) body.append(el('p', 'sc-none', loading ? 'Loading symbols…' : 'No symbols match. Reset a filter or change Market.'));
    }
    body.scrollTo(x, y);
  }
  const CSS = `#scr{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;background:var(--tv-chart);color:var(--tv-text);font:14px/18px var(--tv-font);padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}#scr[hidden]{display:none}
#scr button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;white-space:nowrap}#scr i{flex:1}
.sc-top,.sc-row{display:flex;align-items:center;gap:8px;padding:6px 12px;flex-wrap:wrap}
#scr .sc-title{font-size:20px;font-weight:700;overflow:hidden;text-overflow:ellipsis;min-width:0;max-width:60%}#scr .sc-save{color:#5b9cf6}
.sc-dd::after{content:'⌄';margin-left:6px;color:var(--tv-muted)}
#scr .sc-p{height:34px;padding:0 12px;border:1px solid var(--tv-line);border-radius:8px}#scr .sc-p.on{background:var(--tv-selected);border-color:var(--tv-selected);color:var(--tv-on-selected)}
#scr .sc-ib{min-width:34px;height:34px;border-radius:8px;font-size:17px}#scr .sel{background:var(--tv-raised)}#scr .sc-t{height:34px;padding:0 12px;border-radius:8px}
#scr .spin{color:var(--tv-accent)}
.sc-body{flex:1;overflow:auto;overscroll-behavior:contain}
#scr table{border-collapse:separate;border-spacing:0;min-width:100%;white-space:nowrap;font-size:13px;font-variant-numeric:tabular-nums}
#scr th,#scr td{height:33px;padding:0 10px;text-align:right;border-bottom:1px solid var(--tv-raised);background:var(--tv-chart)}
#scr th{position:sticky;top:0;z-index:1;height:44px;color:var(--tv-muted);font-weight:400;font-size:12px}#scr th button{display:flex;flex-direction:column;align-items:flex-end;width:100%}th small{font-size:11px}
#scr th:first-child,#scr td:first-child{position:sticky;left:0;text-align:left;max-width:340px;overflow:hidden;text-overflow:ellipsis}#scr th:first-child{z-index:2}#scr th:first-child button{align-items:flex-start}
#scr tbody tr{cursor:pointer}#scr tbody tr:active td,#scr tbody tr:focus-visible td{background:var(--tv-raised)}@media(hover:hover){#scr tbody tr:hover td{background:var(--tv-raised)}}
#scr td em{display:inline-block;width:20px;height:20px;margin-right:8px;border-radius:50%;background:#2962ff;color:#fff;font:600 11px/20px var(--tv-font);text-align:center;vertical-align:middle}
#scr em.Metals{background:#b8860b}#scr em.Indices{background:#c62828}#scr em.Energy{background:#455a64}#scr em.Crypto{background:#ef6c00}
#scr td b{font-size:11px;background:var(--tv-raised);border-radius:4px;padding:3px 6px;margin-right:8px}#scr td sup{color:#ef6c00;margin-left:3px}
#scr .up{color:#22ab94}#scr .dn{color:#f7525f}#scr .buy{color:#5b9cf6}.sc-none{text-align:center;color:var(--tv-muted);padding:32px}
.sc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:8px;padding:8px 12px}#scr .sc-card{border:1px solid var(--tv-line);border-radius:8px;padding:8px;text-align:left}.sc-card b{margin-right:8px}.sc-card canvas{display:block;width:100%;height:150px}
.sc-dlg{position:absolute;inset:0;z-index:5;display:grid;place-items:center;background:#0009}.sc-dlg>div{width:min(320px,90vw);display:grid;gap:10px;padding:16px;background:var(--tv-surface);border-radius:12px}.sc-dlg h3{margin:0}.sc-dlg input,.sc-dlg select{height:36px;background:var(--tv-surface);color:inherit;border:1px solid var(--tv-line);border-radius:8px;padding:0 10px;font:inherit;min-width:0}.sc-line{display:flex;align-items:center;gap:10px;min-height:44px;border-bottom:1px solid var(--tv-line)}.sc-line span{flex:1}.sc-line small{display:block;color:var(--tv-muted);font-size:11px}#scr .sc-line input{width:18px;height:18px}#scr .sc-line button:disabled{opacity:.3}.sc-src p{color:var(--tv-muted);font-size:12px}
#scr td u{text-decoration:none;color:var(--tv-muted);font-size:10px;margin-right:8px}
.sc-dlg footer{display:flex;justify-content:flex-end;gap:8px}
@media(max-width:760px){.sc-top,.sc-row{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;flex:none}#scr td:first-child span,#scr td:first-child sup{display:none}}`;
  function close() { gen++; loading = false; clearInterval(timer); window.UI.closeMenu(); if (root) root.hidden = true; }
  function show() {
    if (!root) {
      document.head.append(el('style', '', CSS));
      root = el('div', 'ev-ui'); root.id = 'scr'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Screener');
      const s = input(''); s.placeholder = 'Search symbol'; s.className = 'sc-find'; s.oninput = () => { find = s.value; draw(); };
      s.style.cssText = 'margin:0 12px 6px;height:32px;background:none;color:inherit;border:1px solid var(--tv-line);border-radius:8px;padding:0 10px;font:inherit;flex:none';
      root.append(el('div', 'sc-head'), s, el('div', 'sc-body')); document.body.append(root);
      addEventListener('keydown', (e) => { if (!root.hidden) { if (e.key === 'Escape') (root.querySelector('.sc-dlg') || { remove: close }).remove(); e.stopPropagation(); } }, true);
    }
    root.hidden = false; draw(); load(); auto();
  }
  const b = el('button', 'tb'); b.type = 'button'; b.id = 'scrbtn'; b.title = 'Screener'; b.setAttribute('aria-label', 'Screener');
  b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16l-6 7.5V19l-4-2v-4.500z"/></svg>';
  b.onclick = show; document.getElementById('tools-l').append(b);
})();
