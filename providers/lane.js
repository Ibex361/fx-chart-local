/* A paced request lane with two priorities, for a broker that rate-limits per account (Exness).

   Requests run one at a time, at least `gap` ms apart (the same pacing as before). What changes is who goes next:
   - 'high' (the default): what the chart is waiting on right now: the first paint of a chart and the live sync.
   - 'low': background work the user is not waiting on: older-bars pages.
   The next request is the oldest high one, so a live sync no longer waits behind a queue of history pages. A request
   already running is never interrupted. Low requests cannot starve: one that has waited `age` ms goes first, and so
   does the oldest low one after `streak` high ones in a row while any low one waits.

   Priority lives on a ticket ({ prio }) that the queued requests of one job share, so a job started as low and then
   asked for by someone who is waiting can be promoted by setting ticket.prio = 'high' (see exness.js). */

export function createLane({ gap = 400, age = 5000, streak = 3, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const queue = []; // { task, ticket, at, ok, no }, oldest first
  const stats = { high: 0, low: 0, aged: 0 };
  let busy = false, nextAt = 0, highRun = 0;
  const isLow = (j) => j.ticket.prio === 'low';

  function take() {
    const t = now();
    let i = queue.findIndex((j) => isLow(j) && t - j.at >= age);
    if (i >= 0) stats.aged++;
    else if (highRun >= streak && (i = queue.findIndex(isLow)) >= 0) { /* a turn for the oldest low one */ }
    else if ((i = queue.findIndex((j) => !isLow(j))) < 0) i = 0;
    const [job] = queue.splice(i, 1);
    if (isLow(job)) { stats.low++; highRun = 0; }
    else { stats.high++; if (queue.some(isLow)) highRun++; else highRun = 0; }
    return job;
  }
  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const wait = nextAt - now();
        if (wait > 0) await sleep(wait); // the choice is made after the wait, so a high request that arrives meanwhile wins
        const job = take();
        nextAt = now() + gap;
        try { job.ok(await job.task()); } catch (e) { job.no(e); }
        /* Let the caller react before the next choice: a multi-page job queues its next page only now (and a 429 sets
           its hold). Without this, a request slower than `gap` leaves no wait, and a low page slips in between. */
        await sleep(0);
      }
    } finally { busy = false; }
  }
  return {
    run(task, ticket = { prio: 'high' }) {
      return new Promise((ok, no) => { queue.push({ task, ticket, at: now(), ok, no }); pump(); });
    },
    /* The broker said wait (HTTP 429): nothing starts before then */
    hold(ms) { nextAt = Math.max(nextAt, now() + ms); },
    stats: () => ({ ...stats, queued: queue.length }),
  };
}
