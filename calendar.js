/* Economic calendar: the High-impact events of ForexFactory's weekly JSON export, kept in DATA_DIR/calendar.json.
   The feed allows about two downloads per five minutes per IP and changes at most hourly, so it is read at most once
   an hour (ten minutes after a failure), only when a page asks, and the time of the last try is saved: restarting the
   server does not spend another download. A failed or nonsense answer never replaces what is saved. */
import { readFileSync } from 'node:fs';

export const FEED = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const EVERY_MS = 3600e3, RETRY_MS = 600e3;
const KEEP_PAST_S = 86400;

/* One feed download -> { from, to, events }. from/to: the time range the download covers (all impacts);
   events: its High-impact rows as { t (epoch s), c (currency), title, f (forecast), p (previous) }. */
export function parseFeed(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('empty calendar feed');
  let from = Infinity, to = -Infinity;
  const events = [], str = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  for (const r of rows) {
    const t = Math.floor(Date.parse(r?.date) / 1000);
    if (!Number.isFinite(t)) continue;
    from = Math.min(from, t); to = Math.max(to, t);
    const c = str(r.country).toUpperCase(), title = str(r.title);
    if (str(r.impact).toLowerCase() !== 'high' || !/^[A-Z]{3}$/.test(c) || !title) continue;
    events.push({ t, c, title, f: str(r.forecast), p: str(r.previous) });
  }
  if (from > to) throw new Error('calendar feed has no dated events');
  return { from, to, events };
}

/* A download is the truth for the range it covers (an event that moved or was dropped does not linger);
   saved events outside it are kept. */
export function merge(saved, feed, nowS) {
  const seen = new Set();
  return saved.filter((e) => e.t < feed.from || e.t > feed.to).concat(feed.events)
    .filter((e) => {
      const k = `${e.t}|${e.c}|${e.title}`;
      if (e.t < nowS - KEEP_PAST_S || seen.has(k)) return false;
      return seen.add(k);
    })
    .sort((a, b) => a.t - b.t);
}

export function createCalendar({ file, write, url = FEED, fetch: get = globalThis.fetch, now = Date.now, log = () => {} }) {
  let doc = { tried: 0, ok: false, events: [] }, running = null;
  try {
    const o = JSON.parse(readFileSync(file, 'utf8'));
    if (o && Array.isArray(o.events)) doc = { tried: +o.tried || 0, ok: !!o.ok, events: o.events.filter((e) => e && Number.isFinite(e.t) && typeof e.c === 'string' && typeof e.title === 'string') };
  } catch {}
  const save = () => { try { write(file, JSON.stringify(doc)); } catch (e) { log(`calendar not saved: ${e.message}`); } };
  const due = () => { const age = now() - doc.tried; return age < 0 || age >= (doc.ok ? EVERY_MS : RETRY_MS); };
  async function refresh() {
    doc.tried = now(); doc.ok = false; save();
    try {
      const r = await get(url, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      let rows;
      try { rows = JSON.parse(text); } catch { throw new Error(/request denied/i.test(text) ? 'rate limited by the feed' : 'not JSON'); }
      doc.events = merge(doc.events, parseFeed(rows), now() / 1000);
      doc.ok = true; save();
    } catch (e) { log(`economic calendar: ${e.message}; trying again in ${RETRY_MS / 60000} min`); }
  }
  return {
    /* The saved events at once; a due download runs behind it. Only a page that would otherwise get nothing waits. */
    async events() {
      if (!running && due()) running = refresh().finally(() => { running = null; });
      if (running && !doc.events.length) await running;
      return { events: doc.events, pending: !!running };
    },
  };
}
