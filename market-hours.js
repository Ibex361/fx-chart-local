/* When an Exness symbol trades, for the drawing and alert time axis. Two sources: the instrument's trade_sessions (this
   week only, UTC, holidays included) and the Help Center holiday article (dated closures ahead). Weekdays seen free of a
   holiday are remembered as the normal week. get() never waits: it answers from memory and refreshes behind.
   market-hours.override.json (optional) adds closures: [{ "label": "EURUSD", "from": "2027-01-01T00:00Z", "to": "..." }] */
import { readFileSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import './public/drawings.js';

const DAY = 86400, WEEK = 604800, SESSIONS_MS = 3600e3, ARTICLE_MS = 6 * 3600e3, RETRY_MS = 600e3;
export const ARTICLE = 'https://get.exness.help/api/v2/help_center/en-us/articles/17923046759836.json';
const CCY = new Set('USD EUR GBP JPY CHF AUD NZD CAD SEK NOK DKK PLN HUF CZK ZAR MXN TRY SGD HKD CNH THB ILS INR RUB BRL KRW TWD IDR MYR PHP AED SAR KWD BHD OMR QAR JOD EGP NGN KES UGX GHS PKR BDT VND ARS CLP COP PEN ISK RON BGN HRK GEL KZT AZN AMD MAD TND DZD LKR NPR UAH'.split(' '));

export function parseArticle(html) {
  const out = [];
  let label = '', mode = '', date = null, from = null;
  for (const cell of String(html).match(/<t[dh][\s>][\s\S]*?<\/t[dh]>/gi) || []) {
    const text = cell.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ').trim();
    if (!text || /^(instrument\(s\)|day|hour)$/i.test(text)) continue;
    const word = text.match(/^(close|open)$/i), d = text.match(/(\d\d)\.(\d\d)\.(\d{4})/), time = text.match(/Full:\s*(\d\d):(\d\d)/i) || [...text.matchAll(/(\d\d):(\d\d)(?::\d\d)?/g)].pop();
    if (word) { mode = word[1].toLowerCase(); date = null; continue; }
    if (d) date = Date.UTC(+d[3], +d[2] - 1, +d[1]) / 1000;
    if (time && date != null) {
      const at = date + time[1] * 3600 + time[2] * 60;
      if (mode === 'close') from = at;
      else if (mode === 'open' && from != null && at > from) { out.push({ label, from, to: at }); from = null; }
      mode = '';
    } else if (!d && !time) { label = text; from = null; }
  }
  return out;
}

export function applies(label, sym) {
  const [main, except = ''] = label.toUpperCase().split('(EXCEPT');
  const words = (s) => s.match(/[A-Z0-9]+/g) || [];
  if (words(except).includes(sym)) return false;
  if (/^FX\b/.test(main)) return /^[A-Z]{6}$/.test(sym) && CCY.has(sym.slice(0, 3)) && CCY.has(sym.slice(3));
  return words(main).some((w) => w === sym || ((w === 'XAU' || w === 'XAG') && sym.startsWith(w)));
}

/* trade_sessions -> open [start, end) in seconds since Sunday 00:00 UTC */
export function openWeek(sessions) {
  const sec = (s, or) => { const m = /(\d\d):(\d\d):(\d\d)/.exec(s || ''); return m ? m[1] * 3600 + m[2] * 60 + +m[3] : or; };
  const out = [];
  for (const s of sessions || []) {
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(s.week_start_time || s.week_end_time).slice(0, 3));
    if (day < 0 || s.trade_mode === 'trading_disabled') continue;
    const a = day * DAY + sec(s.week_start_time, 0), b = day * DAY + sec(s.week_end_time, DAY - 1) + 1, last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

export function createHours({ sessions, dir = new URL('./', import.meta.url), log = () => {}, fetcher = fetch, now = Date.now }) {
  const file = new URL('market-hours.json', dir);
  let st = { periods: null, syms: {} }, articleNext = 0, writing = false;
  try { st = { ...st, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch { /* first run */ }
  const next = new Map(), cache = new Map();
  const changed = async () => {
    cache.clear();
    if (writing) return;
    writing = true;
    try { await writeFile(`${file.pathname}.tmp`, JSON.stringify(st)); await rename(`${file.pathname}.tmp`, file); } catch (e) { log(`market hours not saved: ${e.message}`); }
    writing = false;
  };
  const periods = (sym) => {
    let extra = [];
    try { extra = JSON.parse(readFileSync(new URL('market-hours.override.json', dir), 'utf8')).map((o) => ({ label: o.label, from: Date.parse(o.from) / 1000, to: Date.parse(o.to) / 1000 })); } catch { /* none */ }
    return [...(st.periods || []), ...extra].filter((p) => applies(p.label, sym) && p.to > p.from);
  };

  async function article() {
    if (now() < articleNext) return;
    articleNext = now() + RETRY_MS;
    try {
      const r = await fetcher(ARTICLE, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const found = parseArticle((await r.json()).article.body);
      if (!found.length) throw new Error('no closures could be read (has the page changed?)');
      const keep = (st.periods || []).filter((p) => p.to * 1000 < now() && p.to * 1000 > now() - 400 * DAY * 1000);
      st.periods = [...keep.filter((k) => !found.some((f) => f.label === k.label && f.from === k.from)), ...found];
      articleNext = now() + ARTICLE_MS;
      await changed();
    } catch (e) { log(`Exness holiday article: ${e.message}; keeping the last good copy`); }
  }

  async function refresh(sym) {
    next.set(sym, now() + RETRY_MS);
    try {
      await article();
      const open = openWeek(await sessions(sym));
      if (!open.length) return;
      const t = now() / 1000, today = new Date(now()).getUTCDay(), weekStart = Math.floor(t / DAY) * DAY - today * DAY;
      const s = (st.syms[sym] ||= { learned: {} });
      // when the API turns to the next week is unknown: trust the dates Monday to Saturday, learn Monday to Friday
      s.now = today ? { from: weekStart, to: weekStart + 6 * DAY + 79200, open: open.map(([a, b]) => [weekStart + a, weekStart + b]) } : null;
      if (today >= 1 && today <= 5 && st.periods) {
        const summer = globalThis.Drawings.nyTime(t) - t === -14400 ? 3600 : 0, closed = periods(sym);
        for (let d = 0; d < 6; d++) {
          const a = weekStart + d * DAY, hours = open.filter(([x]) => Math.floor(x / DAY) === d).map(([x, y]) => [x - d * DAY + summer, Math.min(DAY, y - d * DAY + summer)]);
          if (hours.length && !closed.some((p) => p.from < a + DAY && p.to > a)) s.learned[d] = hours;
        }
      }
      next.set(sym, now() + SESSIONS_MS);
      await changed();
    } catch (e) { log(`market hours for ${sym}: ${e.message}`); }
  }

  /* what drawings.js reads: { v, week (winter UTC), closed (dated), now (this week, dated) }, or null */
  function get(sym) {
    if (now() >= (next.get(sym) || 0)) refresh(sym);
    const s = st.syms[sym];
    if (!s) return null;
    if (s.now && now() / 1000 >= s.now.to) s.now = null;
    let h = cache.get(sym);
    if (!h) {
      const usual = [[[79200, DAY]], [[0, DAY]], [[0, DAY]], [[0, DAY]], [[0, DAY]], [[0, 79200]], []]; // until a day is learned
      const week = usual.flatMap((u, d) => (s.learned[d] || u).map(([a, b]) => [d * DAY + a, Math.min(WEEK, d * DAY + b)]));
      cache.set(sym, (h = { v: `${now()}`, week, closed: periods(sym).map((p) => [p.from, p.to]), now: s.now }));
    }
    return h;
  }
  return { get, refresh };
}
