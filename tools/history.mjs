/* Shared by the measuring tools: page a provider's bars() backwards from toSec to fromSec (or to the start of
   the broker's history), retrying politely. Returns ascending, de-duplicated bars inside [fromSec, toSec). */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitReady(p, seconds = 180) {
  p.start();
  for (let i = 0; i < seconds * 2 && !p.ready(); i++) await sleep(500);
  if (!p.ready()) throw new Error(`${p.label} did not become ready in ${seconds} s`);
}

export async function history(p, sym, tf, fromSec, toSec, { batch = p.batch || 1000, maxCalls = 150 } = {}) {
  const out = new Map();
  let to = toSec * 1000;
  for (let call = 0; call < maxCalls; call++) {
    let bars;
    for (let tries = 0; ; tries++) {
      // say which call is slow, instead of leaving the screen silent while a request stalls
      const slow = setTimeout(() => console.error(`  still waiting for ${p.label} ${tf} before ${new Date(to).toISOString().slice(0, 10)}...`), 8000);
      try { bars = await p.bars(sym, tf, to, batch); break; } catch (e) {
        if (tries >= 4) throw e;
        console.error(`  ${p.label} ${tf}: retry ${tries + 1}/4 after: ${e.message}`);
        await sleep(1500 * (tries + 1));
      } finally { clearTimeout(slow); }
    }
    if (!bars.length) break;
    const before = out.size;
    for (const b of bars) out.set(b.time, b);
    if (out.size === before || bars[0].time <= fromSec) break;
    to = bars[0].time * 1000 - 1;
  }
  return [...out.values()].filter((b) => b.time >= fromSec && b.time < toSec).sort((x, y) => x.time - y.time);
}
