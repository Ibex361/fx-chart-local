/* Send backpressure for the browser WebSocket.

   A client whose socket cannot keep up (phone asleep, radio stalled, half-open connection) leaves every message
   queued in this process: ws.bufferedAmount grows without limit. Only the newest price matters, so while a client's
   queue is above `high` bytes its ticks are not sent but folded into one held tick: the latest price and time, with
   the volume counts of the folded ticks added up (n), so a source that counts ticks into the bar volume loses
   nothing. When the queue drains the held tick is sent (the next tick also carries it). Broker live bars are
   replaced by the newest one per timeframe. A client that stays backed up for `stall` ms is closed: the page
   reconnects and re-reads the bars it missed. Status and alert messages never go through here.

   What a held tick cannot carry is a high or low that came and went between two sent ticks. The page's broker
   syncs repair that (candle_accuracy), exactly as for a tick lost with the socket.

   c is a ws client: bufferedAmount, readyState, send(), terminate(). */

const OPEN = 1;

export function createThrottle({ high = 16384, retry = 100, stall = 30000, now = Date.now, onStall = () => {} } = {}) {
  const state = new WeakMap(); // client -> { tick, bars: Map, timer, since }
  const stats = { held: 0, flushed: 0, stalled: 0 };
  const of = (c) => {
    let s = state.get(c);
    if (!s) state.set(c, (s = { tick: null, bars: new Map(), timer: 0, since: 0 }));
    return s;
  };
  const backed = (c) => c.bufferedAmount > high;
  const n = (m) => m.n ?? 1;
  const clear = (s) => { clearTimeout(s.timer); s.timer = 0; s.since = 0; s.tick = null; s.bars.clear(); };

  function drain(c) {
    const s = of(c);
    s.timer = 0;
    if (c.readyState !== OPEN) return clear(s);
    if (backed(c)) {
      if (now() - s.since >= stall) { stats.stalled++; clear(s); onStall(c); c.terminate(); return; }
      s.timer = setTimeout(() => drain(c), retry); s.timer.unref?.();
      return;
    }
    if (s.tick) { c.send(JSON.stringify(s.tick)); stats.flushed++; }
    for (const m of s.bars.values()) c.send(JSON.stringify(m));
    clear(s);
  }
  function hold(c, s) {
    if (s.timer) return;
    s.since ||= now();
    s.timer = setTimeout(() => drain(c), retry); s.timer.unref?.();
  }

  return {
    /* m: the tick message { src, s, t, b, a, n }; text: its JSON, already built for the common case */
    tick(c, m, text) {
      if (c.readyState !== OPEN) return;
      const s = of(c);
      let held = s.tick;
      if (held && (held.src !== m.src || held.s !== m.s)) held = s.tick = null; // the client moved to another symbol: the old tick is stale
      if (!backed(c)) {
        if (!held) return void c.send(text);
        s.tick = null;
        return void c.send(JSON.stringify({ ...m, n: n(held) + n(m) })); // held ticks ride along: their counts are kept
      }
      stats.held++;
      s.tick = held ? { ...m, n: n(held) + n(m) } : m;
      hold(c, s);
    },
    /* A broker live bar: the newest per source, symbol and timeframe replaces any held one. */
    bar(c, m, text) {
      if (c.readyState !== OPEN) return;
      const s = of(c), k = `${m.src}|${m.s}|${m.tf}`;
      if (!backed(c)) { s.bars.delete(k); return void c.send(text); }
      s.bars.set(k, m);
      hold(c, s);
    },
    /* The client's subscription changed or it left: forget what was held for it */
    drop(c) { const s = state.get(c); if (s) clear(s); },
    stats: () => ({ ...stats }),
  };
}
