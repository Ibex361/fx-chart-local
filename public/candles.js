/* Candle engine: pure functions, no DOM, no network. The page loads it as a plain script (globalThis.Candles)
   and the tests import it in Node.

   Principles
   - The broker's own history bars are the truth. Live ticks only extend the newest bar between syncs.
   - Bar boundaries are never guessed from the epoch: for M1-H4 (fixed-length bars) a new bar starts at
     (newest broker bar time + k * length), so any broker alignment works (e.g. OANDA's H4 on 17:00 New York).
   - D1/W1 cannot be derived that way (DST, week start), so a tick past the nominal end of the newest bar
     only reports NEXT: the page then asks the broker where the new bar starts.
   - A tick older than the newest bar belongs to a closed bar and is ignored; the next sync corrects that bar. */
(() => {
  const NONE = 0, UPDATE = 1, NEW = 2, NEXT = 3;

  /* Apply one tick (t in seconds, p = bid) to the newest bar. Returns NONE, UPDATE, NEW or NEXT.
     span = bar length in seconds, fixed = bar boundaries follow from the newest bar (M1-H4),
     counts = how much this tick adds to the forming bar's volume: true = 1, a number = that many (a source can count
     a bid update and an ask update separately), false / 0 = nothing. With 0 the volume is left alone and only the
     broker's sync sets it (a new bar starts at 0). */
  function tick(candles, span, fixed, t, p, counts) {
    const L = candles.length - 1;
    if (L < 0 || !(p > 0) || !Number.isFinite(t)) return NONE;
    const c = candles[L], w = counts === true ? 1 : counts > 0 ? counts : 0;
    if (t < c.time) return NONE;
    if (t >= c.time + span) {
      if (!fixed) return NEXT;
      candles.push({ time: c.time + Math.floor((t - c.time) / span) * span, open: p, high: p, low: p, close: p, volume: w });
      return NEW;
    }
    if (p > c.high) c.high = p;
    if (p < c.low) c.low = p;
    c.close = p;
    c.volume += w;
    return UPDATE;
  }

  /* Apply one live bar from the broker's own stream (bar = { time (s), open, high, low }) to the forming bar or the
     one just before it, matched by its start time; anything else is ignored. The open is the broker's (a tick-built
     bar can start on a later price after a fast move), and high / low only ever widen, because our ticks can be
     newer than the broker's bar. The close and the volume are never touched: the close follows the ticks (bid) and
     the volume follows the rules in the page's sync. Returns NONE or UPDATE (UPDATE only if something changed). */
  function liveBar(candles, bar) {
    const L = candles.length - 1;
    if (L < 0 || !bar || !(bar.open > 0) || !(bar.high > 0) || !(bar.low > 0)) return NONE;
    const c = candles[L].time === bar.time ? candles[L] : L > 0 && candles[L - 1].time === bar.time ? candles[L - 1] : null;
    if (!c) return NONE;
    const high = Math.max(c.high, bar.high, bar.open), low = Math.min(c.low, bar.low, bar.open);
    if (c.open === bar.open && c.high === high && c.low === low) return NONE;
    c.open = bar.open; c.high = high; c.low = low;
    return UPDATE;
  }

  const same = (a, b) => a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume;

  /* Merge the broker's latest bars (ascending) into the local ones.
     - Local bars inside the broker's window are replaced by the broker's: closed bars get their exact final
       OHLC, bars missed while the phone slept or the socket dropped are filled in.
     - Older local bars stay. Local bars newer than the broker's newest stay too (broker hasn't published them yet).
     - If the broker's newest bar is still forming, it keeps the highs/lows our live ticks saw (the history
       call can lag the stream) and, when the stream is current (live = true), our latest close.
     - recent = a time (s): bars from then on (a bar that closed seconds ago, or is forming) keep the larger of the
       local and the broker's volume. Right after a close the history call can still be a few ticks behind the
       stream, and taking its number would make the volume dip; the next sync, once the bar is older than that,
       takes the broker's final number.
     Returns { candles, changed, tailOnly }: tailOnly = only the newest bar differs, so the page can update
     it in place instead of repainting everything. */
  function merge(local, fresh, live, recent = Infinity) {
    if (!fresh || !fresh.length) return { candles: local, changed: false, tailOnly: false };
    const first = fresh[0].time, last = fresh[fresh.length - 1].time;
    const head = local.filter((c) => c.time < first), tail = local.filter((c) => c.time > last);
    const mid = fresh.map((c) => ({ ...c }));
    for (let i = mid.length - 1; i >= 0 && mid[i].time >= recent; i--) {
      const o = local.find((c) => c.time === mid[i].time);
      if (o && o.volume > mid[i].volume) mid[i].volume = o.volume;
    }
    if (!tail.length) {
      const f = mid[mid.length - 1], o = local.find((c) => c.time === f.time);
      if (o) {
        if (o.high > f.high) f.high = o.high;
        if (o.low < f.low) f.low = o.low;
        if (live) f.close = o.close;
        if (o.volume > f.volume) f.volume = o.volume;
      }
    }
    const out = head.concat(mid, tail);
    let d = -1;
    for (let i = 0, n = Math.max(out.length, local.length); i < n; i++) {
      if (!local[i] || !out[i] || !same(local[i], out[i])) { d = i; break; }
    }
    return { candles: out, changed: d >= 0, tailOnly: d >= 0 && out.length === local.length && d === out.length - 1 };
  }

  /* Rebuild bars on another broker's grid from finer bars (ascending): bucket k starts at anchor + k * span, where
     anchor is the time of any real bar of the target broker and span its fixed length in seconds (Exness opens
     its H4, D1 and W1 bars on fixed UTC spans, so this reproduces them). A bucket takes the first open, the highest
     high, the lowest low, the last close and the summed volume. The first bucket is dropped by default because the
     history may start in the middle of it. Used for the borrowed history before the target broker's own bars start. */
  function aggregate(bars, anchor, span, dropFirst = true) {
    const out = [];
    let cur = null, idx = null;
    for (const b of bars) {
      const k = Math.floor((b.time - anchor) / span);
      if (k !== idx) {
        cur = { time: anchor + k * span, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 };
        out.push(cur); idx = k;
      } else {
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
        cur.close = b.close;
        cur.volume += b.volume || 0;
      }
    }
    return dropFirst ? out.slice(1) : out;
  }

  /* Move every price of the bars by delta (new objects; the input is untouched). */
  const shift = (bars, delta) => bars.map((b) => ({ ...b, open: b.open + delta, high: b.high + delta, low: b.low + delta, close: b.close + delta }));

  /* Saved bars (the page keeps them in IndexedDB so a chart opens instantly): 7 numbers per bar in one Float64Array,
     time open high low close volume x. unpack returns null for anything that is not a sane ascending series, and the
     page then ignores the saved copy. */
  const PW = 7;
  function pack(bars) {
    const a = new Float64Array(bars.length * PW);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i], o = i * PW;
      a[o] = b.time; a[o + 1] = b.open; a[o + 2] = b.high; a[o + 3] = b.low; a[o + 4] = b.close; a[o + 5] = b.volume || 0; a[o + 6] = b.x || 0;
    }
    return a;
  }
  function unpack(a) {
    if (!a || !(a.length > 0) || a.length % PW) return null;
    const out = [];
    for (let o = 0; o < a.length; o += PW) {
      for (let j = 0; j < PW; j++) if (!Number.isFinite(a[o + j])) return null;
      if (out.length && a[o] <= out[out.length - 1].time) return null;
      const c = { time: a[o], open: a[o + 1], high: a[o + 2], low: a[o + 3], close: a[o + 4], volume: a[o + 5] };
      if (a[o + 6]) c.x = a[o + 6];
      out.push(c);
    }
    return out;
  }
  /* How many of the newest bars to ask the broker for after painting saved bars whose newest bar is at lastTime (s):
     everything since, plus a few bars of overlap. */
  const deltaCount = (lastTime, nowSec, span, min = 20, max = 1000) => Math.min(max, Math.max(min, Math.ceil((nowSec - lastTime) / span) + 5));
  /* Saved bars may be merged with the broker's fresh ones only if the two windows overlap; otherwise bars may be
     missing between them and the saved copy is dropped. */
  const joins = (local, fresh) => local.length > 0 && fresh.length > 0 && fresh[0].time <= local[local.length - 1].time;

  /* Seconds until the newest bar closes (its start + span; the broker's own bar start, never epoch maths), or null
     when there is no bar. Negative once the bar is past its nominal end and no tick has opened the next one (market
     closed, or a D1/W1 bar waiting for the broker). D1/W1 ends are nominal: a daylight-saving day is an hour off. */
  const closesIn = (candles, span, nowSec) => (candles.length ? candles[candles.length - 1].time + span - nowSec : null);

  /* A countdown as a clock: 59 -> "00:59", 3725 -> "1:02:05", 3 days 4 h 12 min -> "3d 04:12". Rounds up, so the
     clock reads 00:01 until the very last second and 00:00 only at the close. */
  function clock(sec) {
    if (!Number.isFinite(sec)) return '';
    const s = Math.max(0, Math.ceil(sec)), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), z = (n) => String(n).padStart(2, '0');
    return d ? `${d}d ${z(h)}:${z(m)}` : h ? `${h}:${z(m)}:${z(s % 60)}` : `${z(m)}:${z(s % 60)}`;
  }

  /* Change since the previous daily close: { abs, pct } (pct in percent), or null without a usable reference. */
  const dayChange = (prevClose, last) => (prevClose > 0 && last > 0 ? { abs: last - prevClose, pct: ((last - prevClose) / prevClose) * 100 } : null);

  /* The previous daily close from the broker's newest D1 bars (ascending): { start, close } where start is the newest
     bar's time (the forming day), or null when fewer than two bars came back. */
  const dayRef = (d1) => (d1 && d1.length > 1 ? { start: d1[d1.length - 1].time, close: d1[d1.length - 2].close } : null);

  globalThis.Candles = { NONE, UPDATE, NEW, NEXT, tick, liveBar, merge, aggregate, shift, pack, unpack, deltaCount, joins, closesIn, clock, dayChange, dayRef };
})();
