/* Pure helpers for tools/volume-check.mjs: describe the volumes a source stores and compare them with the number of
   live ticks the chart counted for the same minutes. No network, so the tests can import it. */

export const median = (a) => {
  const s = [...a].sort((x, y) => x - y), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN;
};

/* Numbers about stored bars: how many, how many zeros, whole numbers or not, smallest / typical / largest. */
export function describeVolumes(bars) {
  const v = bars.map((b) => b.volume);
  return {
    n: v.length,
    zeros: v.filter((x) => x === 0).length,
    allInteger: v.every(Number.isInteger),
    min: v.length ? Math.min(...v) : NaN,
    median: median(v),
    max: v.length ? Math.max(...v) : NaN,
  };
}

/* rows: [{ minute, ticks, volume }]: ticks the chart counted in a full minute, and the broker's own volume for it.
   Returns { verdict, ratio, spread, text }. Verdicts:
     none       every broker volume is 0 (the broker sends no volume)
     unknown    fewer than 2 usable minutes
     unrelated  the volume/tick ratio swings by more than 2x between minutes (not a tick count)
     same       case A: broker volume is about the tick count (ratio 0.8 to 1.25)
     smaller    case B: broker volume is clearly smaller than the tick count
     larger     case C: broker volume is clearly larger than the tick count */
export function compareVolumes(rows) {
  if (rows.length && rows.every((r) => !(r.volume > 0))) {
    return { verdict: 'none', text: 'Every stored volume is 0: the source sends no usable volume for this symbol.' };
  }
  const use = rows.filter((r) => r.ticks > 0 && r.volume > 0);
  if (use.length < 2) return { verdict: 'unknown', text: 'Not enough complete minutes with both ticks and a broker volume. Run it again while the market is busy.' };
  const ratios = use.map((r) => r.volume / r.ticks), ratio = median(ratios), spread = Math.max(...ratios) / Math.min(...ratios);
  const r2 = Math.round(ratio * 100) / 100;
  if (spread > 2) return { verdict: 'unrelated', ratio: r2, spread, text: 'The broker volume does not follow our tick count minute by minute. It is probably something else (for example traded amount).' };
  if (ratio >= 0.8 && ratio <= 1.25) return { verdict: 'same', ratio: r2, spread, text: 'CASE A: broker volume is about our tick count. The current live counting is fine.' };
  if (ratio < 0.8) return { verdict: 'smaller', ratio: r2, spread, text: 'CASE B: broker volume is smaller than our tick count. The forming bar would show too-high numbers until it closes.' };
  return { verdict: 'larger', ratio: r2, spread, text: 'CASE C: broker volume is larger than our tick count. The forming bar would jump at each sync and start tiny on every new bar.' };
}

/* rows also carry { events, bid, ask }: updates seen in that minute, and how many of them carried a bid / an ask.
   Returns, for each way of counting those updates, the typical stored-volume / count ratio (1.00 = exact match)
   and the biggest swing between minutes. This is how to tell, for a source whose volume is not our tick count,
   what it does count. */
export function fitRules(rows) {
  const rules = [
    ['every update (bid or ask)', (r) => r.events],
    ['bid and ask counted separately', (r) => r.bid + r.ask],
    ['bid updates only', (r) => r.bid],
  ];
  return rules.map(([name, count]) => {
    const use = rows.filter((r) => count(r) > 0 && r.volume > 0);
    if (use.length < 2) return { name, ratio: NaN, spread: NaN };
    const ratios = use.map((r) => r.volume / count(r));
    return { name, ratio: median(ratios), spread: Math.max(...ratios) / Math.min(...ratios) };
  });
}
