# Feed tools guide

How to measure whether another broker's price feed (cTrader/Pepperstone, OANDA, Capital.com or Deriv) can
stand in for the Exness feed, and how to switch borrowed history on for an instrument in the matching
**Exness + <source>** chart source (Exness + cTrader, Exness + OANDA, Exness + Capital.com, Exness + Deriv).

No source is special. Every tool takes `--src ctrader|oanda|capital|deriv` (default `ctrader`, only so that
older commands keep working), and every source has its own offsets. Below, **the source** means whichever one
you picked with `--src`.

All tools are **read-only**. They never place orders, change settings or touch the chart, alerts or
server state. They write reports to `reports/` (git-ignored).

---

## 1. The goal and the method

Exness's own history is short (about 2019 for Gold). Other brokers' goes further back (cTrader's daily bars
reach 1998 for Gold). If a source's bars can be turned into "what Exness would have shown", the Exness chart
can reach back as far as that source's data allows. Each source must be measured on its own: the same
instrument can be a constant offset on one source and drift on another.

Neither broker applies a documented formula to its feed, so the relationship is **measured**, not
derived. The process has five questions, each answered by one step:

| Question | Step | Tool |
|---|---|---|
| Are the two feeds aligned in time, and how large and stable is the price difference? | 2 | `feed-compare` |
| How far back does the source have usable intraday data? | 3 | `history-audit` |
| Can Exness's H4/D1/W1 bars be rebuilt from the source's hourly bars? | 4 | `rebuild-check` |
| Is the result good enough to turn on? | 5 | `feed-offsets.json` |
| Does it look right on real charts? | 6 | `/compare` page |

`src-check` (any source: login, instrument names, daily depth) and `ct-check` (cTrader login problems only) are
separate helpers.

How borrowed history is built (so the results make sense):

- Where Exness has bars, they are shown **unchanged**.
- Before Exness's first bar, older bars come from the source, **minus the offset**.
- M1, M5, M15, M30 and H1 are the source's own bars, shifted.
- H4, D1 and W1 are **rebuilt from the source's H1 bars** on Exness's fixed UTC grid, because the two brokers
  open their days at different hours.
- Before the source's H1 history starts, D1 and W1 come from its own daily bars. Those use a different
  day boundary, so their open and close are approximate.
- A source that lacks a timeframe (Deriv has no W1) simply cannot extend that timeframe: the chart then
  shows Exness's own bars only and the server log says why.

---

## 2. Before you start

- **Stop the chart server** (Ctrl+C in the `npm start` session). The tools open their own broker
  connections, and the Exness rate limit belongs to the account, so a running server competes with them.
- Keep the phone awake: `termux-wake-lock`. Some tools run for several minutes.
- `.env` must contain the keys of the source you test (for cTrader: `CT_CLIENT_ID`, `CT_CLIENT_SECRET`,
  `CT_ACCESS_TOKEN` and `CT_ENV` matching the account, `demo` or `live`; for OANDA `OANDA_TOKEN`; for
  Capital.com `CAPITAL_API_KEY`, `CAPITAL_EMAIL`, `CAPITAL_PASSWORD`; Deriv needs none) and the Exness keys (`EXNESS_API_KEY`,
  `EXNESS_PRIVATE_KEY`, `EXNESS_ACCOUNT_ID`, `EXNESS_GATEWAY_URL`). If a tool says a source "is not set
  up in .env", one of those is missing.
- The phone clock must be automatic. Exness signatures are valid for about 10 seconds.
- Lines such as `rate limited, waiting 1000 ms` during a run are **normal**. Exness allows about 2 candle
  requests per second, and the tools wait and retry.
- Run commands from the repo folder:
  `cd /sdcard/Download/dev/fx-chart-local`

### Command forms

`npm run compare -- US100` and `node --env-file=.env tools/feed-compare.mjs US100` are the same command.
The npm scripts only add `--env-file=.env` and the tool path:

| npm script | Runs |
|---|---|
| `npm run compare -- ...` | `node --env-file=.env tools/feed-compare.mjs ...` |
| `npm run audit -- ...` | `node --env-file=.env tools/history-audit.mjs ...` |
| `npm run rebuild-check -- ...` | `node --env-file=.env tools/rebuild-check.mjs ...` |
| `npm run src-check -- ...` | `node --env-file=.env tools/src-check.mjs ...` |
| `npm test` | all tests |

Keep the `--` before your options when using npm. Without it npm swallows them. `ct-check` has no npm
script: `node --env-file=.env tools/ct-check.mjs`.

---

## 3. Quick start for a new instrument

```
# 0. find the names each broker uses (server running for this one command only)
curl -s "localhost:3000/api/symbols?src=ctrader" | tr ',' '\n' | grep -i NAME
curl -s "localhost:3000/api/symbols?src=exness"  | tr ',' '\n' | grep -i NAME

# stop the server, then:
npm run compare -- EXNAME --src SRC --as SRCNAME --ex EXNAME      # 1. offset, drift, time alignment
npm run audit -- SRCNAME --src SRC --from 1998                    # 2. how deep the source's intraday goes
npm run rebuild-check -- EXNAME --src SRC --as SRCNAME --ex EXNAME --offset X   # 3. H4/D1/W1 rebuild test
# SRC is ctrader, oanda, capital or deriv (default ctrader)

# edit feed-offsets.json (section 4.5), then
npm start                                              # 4. open /compare and check windows
```

Then read section 5 for what to do with each result.

---

## 4. Tool reference

### 4.1 Finding the symbol names

Brokers name instruments differently (for example US100 on cTrader and USTEC on Exness). With the server
running, these list each source's names:

```
curl -s "localhost:3000/api/symbols?src=ctrader"
curl -s "localhost:3000/api/symbols?src=exness"
```

Names are normalised: `EUR_USD`, `EUR/USD` and `EURUSD` are the same symbol.

Naming rule used everywhere below:

- `--src` picks the source: `ctrader`, `oanda`, `capital` or `deriv` (default `ctrader`).
- `--as` is the instrument's name **on that source**. `--ct` is the old spelling of the same option.
- `--ex` is the **Exness** name.
- List a source's names with `curl -s "localhost:3000/api/symbols?src=oanda"`, or without the server:
  `npm run src-check -- oanda XAUUSD` (it also prints close matches when the name does not exist, and the
  first and last daily bar).
- Reports are named `reports/<tool>-<src>-<SYMBOL>-<date>.json`, so two sources never overwrite each other.
  Each report also records the source in a `source` field.
- In `feed-offsets.json` the key is the **Exness** name, then the source (section 4.5).

### 4.2 `feed-compare`: offset, drift and time alignment

```
npm run compare -- SYMBOL [--src SRC] [--as NAME] [--ex NAME] [--m5-weeks N] [--batch N] [--max-calls N]
```

| Option | Default | Meaning |
|---|---|---|
| `SYMBOL` (positional) | `XAUUSD` | Name used for both sides unless overridden. Also names the report file. |
| `--src SRC` | ctrader | The source to compare with Exness: `ctrader`, `oanda`, `capital` or `deriv`. |
| `--as NAME` | SYMBOL | Instrument name on the source (`--ct NAME` is the same option). |
| `--ex NAME` | SYMBOL | Exness symbol. |
| `--m5-weeks N` | 8 | Number of one-week M5 windows, spread across the overlap, sampled for the 5-minute check. |
| `--batch N` | 1000 | Bars requested per call. Lower it if a broker rejects large ranges. |
| `--max-calls N` | 120 | Cap on calls per history pull. Raise it for 24-hour instruments (crypto) if the H1 bar count looks too small. |

What it does, in four stages (printed as it runs):

1. **Daily history.** Finds where each feed starts and the daily open times. The overlap begins at the
   later of the two start dates.
2. **Hourly history** over the whole overlap. This is the main sample.
3. **Five-minute windows**: `--m5-weeks` windows of one week each, spread across the overlap.
4. **Analysis**, then the summary and a JSON report in `reports/feed-compare-SRC-SYMBOL-DATE.json`.

It takes several minutes. Sending me the JSON report is the easiest way to get a second opinion.

#### Reading the output

```
History: cTrader 1998-04-21, Exness 2019-03-25; overlap 45503 H1 bars, 5471 M5 bars
Time shift: H1 0 bar(s); M5 0 bar(s)
D1 opens (UTC winter/summer): cTrader 22:00/21:00, Exness 00:00/00:00
Close diff (cT - Ex): median 0.065, MAD 0.041, p95|d| 0.271; typical H1 range 4.76
High/Low mismatch vs range: <high ratio> / <low ratio>   Drift: <x> per year, scale <y>
Year   median   MAD     noise/range
Backward holdout (error / bar range): year identity offset linear
VERDICT: offset
 - ...
```

(The numbers above are the Gold reference run; see section 9.)

| Line | Meaning | Healthy looks like |
|---|---|---|
| `History` | First bar of each feed and the overlap size. Overlap bar counts are H1 and M5 pairs found on both sides. | Overlap of several years. A very short overlap limits every later test. |
| `Time shift` | Whole-bar shift that best lines the feeds up. `(not clear = none)` means no shift was clearly better, treated as 0. A shift counts as clear when the best score beats the runner-up by 30%. | `0 bar(s)` on both H1 and M5. |
| `D1 opens` | Modal daily-bar open in UTC for northern winter and summer. | If they differ between brokers (as for Gold) D1/W1 must be rebuilt, which the source does automatically. |
| `Close diff (<source> - Exness)` | Cross-broker close difference, the source minus Exness. **`median` is the offset to use.** `MAD` is the typical scatter around it, `p95|d|` the 95th percentile of the absolute difference. `typical H1 range` is the median hourly high-low range of Exness. | MAD and p95 small compared with the typical range. |
| `High/Low mismatch vs range` | Median gap between the two feeds' highs (and lows) divided by the typical bar range. | A few percent. Wicks never match exactly, because per-bar noise is irreducible. |
| `Drift: X per year, scale Y` | `X` is how fast the monthly offset moves, in price units per year. `scale` is the slope of the difference against price level (`0.0001` = a 0.01 % scale error). | Both near 0. |
| `noise/range` per year | Yearly MAD of the difference divided by that year's typical bar range. | Small and similar every year. As a guideline, under about 0.05. |
| `Backward holdout` | The key test. It fits each model on the **later** years and predicts an **earlier** year, which is exactly the situation of rebuilding old history. Error is in units of that year's typical bar range. Columns: `identity` (use cTrader as is), `offset` (subtract a constant), `linear` (fit a slope and intercept). | `offset` clearly below `identity`, and `linear` no better than `offset`. |
| `VERDICT` | `identity`, `offset` or `linear`, plus notes (below). | See section 5. |

How the verdict is chosen (from the code):

- It averages each model's holdout error over the testable years.
- **`offset`** if offset error is below 90 % of identity error and not worse than 105 % of linear error.
- **`linear`** if linear error is below 90 % of both identity and offset error.
- Otherwise **`identity`**: no transform clearly helps.
- A year is only tested when there are at least 200 training pairs from later years and 50 pairs in the
  test year. If no year qualifies the note reads `HOLDOUT: not enough overlap years to test backwards`.

Notes that can follow the verdict:

- `TIME: feeds are shifted by N h - fix alignment before anything else`
- `D1/W1: day opens differ (...) - rebuild daily bars from intraday on B's grid`
- `HOLDOUT (mean error / bar range): identity a, offset b, linear c -> model`
- `DRIFT: offset moves N bar-ranges per year - a single constant is not enough...` (printed when the
  drift exceeds 0.05 bar-ranges per year)

### 4.3 `history-audit`: how deep is the source's intraday history

```
npm run audit -- SRCNAME [--src SRC] [--from YEAR]
```

| Option | Default | Meaning |
|---|---|---|
| `SRCNAME` (positional) | `XAUUSD` | Symbol name **on the source**. This tool reads the source only (Exness is not needed), so it has no `--as` or `--ex`. |
| `--src SRC` | ctrader | The source to audit: `ctrader`, `oanda`, `capital` or `deriv`. |
| `--from YEAR` | 1998 | First year to check. A non-numeric value stops with an error. |

For every year from `--from` to the current year it probes one mid-year Wednesday (12:00 UTC) and one
mid-week window of hourly bars. About 140 paced calls, a few minutes. Report:
`reports/history-audit-SRC-SYMBOL-DATE.json`.

#### Reading the output

```
2010 M1:no M5:no H1:no H4:no D1:yes H1 bars 0/48
2011 M1:no M5:no H1:yes H4:yes D1:yes H1 bars 46/48 flat 0% range 0.184% gap 1
2013 M1:yes M5:yes H1:yes H4:yes D1:yes H1 bars 48/48 flat 0% range 0.251% gap 0
first year seen: M1 2013, M5 2013, H1 2011, H4 2011, D1 1998
```

| Field | Meaning |
|---|---|
| `M1:yes/no` ... | Whether cTrader has bars of that timeframe near the probe date (the newest bar must be within 3 steps, or 4 for D1). |
| `first year seen` | The first probed year in which each timeframe was present (also saved as `firstYear` in the report). `H4` is the source's own H4; borrowing rebuilds H4 from H1, so what counts for the chart is the `H1` year. |
| `H1 bars n/48` | Hourly bars found in a 48-hour Wednesday-Thursday window. 48 is a full window. |
| `flat %` | Share of those bars with open = high = low = close. High values suggest filled or interpolated data. |
| `range %` | Typical hourly high-low range as a percentage of price. A sudden change in one year hints at a different data source. |
| `gap` | Longest gap inside the window, in bars. `1` is the normal one-hour daily rollover for many instruments. |

Each year is probed **once**, so the start of each timeframe is only known to within a year. The `/compare`
page and the real chart pin it down further.

The first year with `H1:yes` is where hourly borrowing starts, and the first year with `M1/M5:yes` is where
minute borrowing starts. Before the H1 start, only daily and weekly bars are available (approximate).

### 4.4 `rebuild-check`: can H4/D1/W1 be rebuilt?

```
npm run rebuild-check -- SYMBOL [--src SRC] [--as NAME] [--ex NAME] --offset X
```

| Option | Default | Meaning |
|---|---|---|
| `SYMBOL` (positional) | `XAUUSD` | Used for both sides unless overridden. Also names the report file. |
| `--src SRC` | ctrader | The source whose bars are used for the rebuild. |
| `--as NAME` / `--ex NAME` | SYMBOL | Source / Exness symbol names (`--ct` also works for `--as`). |
| `--offset X` | **0.065** | Price offset to subtract from the source's prices. **The default is Gold's value. Always pass your own** (the `median` from `feed-compare`, or 0). |

It downloads Exness's real H4, D1 and W1 bars and cTrader's H1 and D1 bars, rebuilds each Exness bar from
the H1 bars on Exness's fixed UTC grid, and scores the rebuild against the real thing over the period both
exist. Report: `reports/rebuild-check-SRC-SYMBOL-DATE.json`.

#### Reading the output

```
candidate                 matched   cover  open    high    low     close   close<10%
rebuilt H4 from H1        ...
rebuilt D1 from H1        ...
rebuilt W1 from H1        ...
cTrader own D1, shifted   ...
cTrader own D1, as is     ...
Exness bars on one fixed grid: H4 1 (opens 00:00 UTC), D1 1 (opens 00:00 UTC), W1 1 (opens Sun 00:00 UTC)
```

| Column | Meaning |
|---|---|
| `matched` | Rebuilt bars that line up with a real Exness bar. |
| `cover` | `matched` divided by the number of Exness bars. 1.0 means every real bar was reproduced. |
| `open / high / low / close` | Median error as a **share of the Exness bar's range**. 0.004 means 0.4 %. |
| `close<10%` | Share of bars whose close lands within 10 % of that bar's range of Exness's close. |

Rows:

- **`rebuilt X from H1`**: the method used for borrowed history in the intraday era.
- **`<source> own D1, shifted / as is`**: the fallback used before the source's hourly history starts. This
  shows how approximate that old stretch will be.
- **`Exness bars on one fixed grid`**: the share of Exness bars that sit on a single fixed UTC grid, and
  the modal open time. The rebuild assumes a fixed grid, so this should be 1 (or very close).

### 4.5 Turning an instrument on: `feed-offsets.json`

```
{
  "XAUUSD": { "ctrader": 0.065, "oanda": 0.11 },
  "USTEC": { "oanda": { "offset": 12.5, "sym": "NAS100USD" } }
}
```

- The **first key is the Exness name**. This is what the chart asks for.
- The **second key is the source** (`ctrader`, `oanda`, `capital`, `deriv`). Each source has its own offset
  for the same instrument, because each broker's feed differs from Exness's in its own way. Measure each one
  separately.
- A bare number means the source's name is the same as Exness's. Use `{ "offset": X, "sym": "NAME" }` when
  the names differ.
- `offset` is **subtracted** from the source's prices: `Exness price = source price - offset`. Use the
  `median` from `feed-compare` (source minus Exness).
- `0` is valid: it borrows the source's bars unchanged.
- The old forms still load and mean cTrader: `"XAUUSD": 0.065` and `"USTEC": { "offset": 1.5, "ct": "US100" }`.
- A chart source **Exness + <source>** appears in the picker only when at least one symbol is listed for that
  source. Add the entry, restart, and it shows up (as "not set up" if the source's keys are missing).
- Symbols **not listed** behave exactly like plain Exness.
- **Restart the server** after editing the file. It is read once at start.
- To switch an instrument off again, delete its entry and restart.
- Commit the file so the setting travels with the repo.

How borrowing behaves in the chart:

- It only reaches back when you scroll past where Exness's history ends.
- Borrowed candles are muted, and markers show where Exness data starts and where the daily-only stretch
  begins.
- Per request, the borrow is capped at 400 H4 bars, 300 D1 bars and 60 W1 bars. You get more as you
  scroll further.
- Live prices and alerts always come from Exness.
- Pick the source in the chart's source picker: **Exness + cTrader**, **Exness + OANDA** and so on. They share
  Exness's live feed and request queue; only the older bars differ. Alerts set on the old name
  "Exness + history" carry over to **Exness + cTrader**.

### 4.6 The `/compare` page

Open `http://localhost:3000/compare` with the server running. The first box picks the source ("Exness vs
OANDA" and so on; it lists the sources that have symbols in `feed-offsets.json` and are set up). It shows one
window three ways:

1. **Top:** Exness's real bars.
2. **Middle:** the same window rebuilt only from the chosen source (offset-shifted, on Exness's grid): exactly how
   borrowed history is made.
3. **Bottom:** close difference per bar, derived minus Exness.

The three charts share zoom, scroll and crosshair.

Controls:

| Control | Meaning |
|---|---|
| Symbol | The **Exness** name. Must be listed in `feed-offsets.json`. |
| Timeframe | M1 to W1. The choice is remembered. |
| End date | Window end, **UTC**. Empty means now. |
| 300 / 500 / 1000 | Number of bars in the window. For D1 the effective cap is 300, H4 400, W1 60. |
| Load | Fetches the window. Older windows take a few seconds because the source's requests are paced. |
| Earlier / Later | Moves the end date by one window. |

Stats line:

| Item | Meaning | Healthy looks like |
|---|---|---|
| `N bars compared` | Bars present on both sides. | Close to the number of Exness bars. |
| `Close diff: median` | Derived minus Exness. | Near 0 (the offset has already been removed). |
| `median abs diff`, `95th pct`, `max` | Size of the typical, high and worst close differences, in price units. | Small compared with a typical bar. A rare large max is a spike worth looking at. |
| `Median abs diff as % of bar range` | Open, high, low, close differences relative to the bar's range. | Single-digit percentages or less. Highs and lows are usually the largest. |
| `Close within 10% of the bar's range` | Share of bars where the derived close is nearly identical to Exness's. | As a guideline, above about 95 %. |
| `Exness-only / derived-only` | Bars that exist on one side only. | A few. Many means missing hours in one feed. |

The bottom chart answers a different question from the stats. Random alternation of colors around zero is
noise. **Long runs of one color** are a bias, meaning the offset is off for that period. Spikes at the daily
rollover (about 20:00 to 22:00 UTC) are normal and smaller than the spikes you would see on a feed with a
real fault.

Check at least these windows:

- one in 2019 or 2020 (closest to the borrowed zone),
- one in the middle of the overlap,
- one recent window,
- one around any known event for that instrument (for futures-based CFDs, the contract roll dates).

This page can only test the overlap period. The borrowed zone before Exness exists cannot be compared,
because there is nothing to compare against.

### 4.7 `src-check` and `ct-check`: login and name diagnostics

`src-check` works for any source:

```
npm run src-check -- oanda XAUUSD
```

It logs in, prints how many instruments the source lists and its timeframes, and, when you pass a symbol,
says whether the name exists (with close names if not) and the first and last daily bar. Server stopped. If
it says the source is "not set up in .env", add its keys. Use it first when a `--as` name is rejected.

#### `ct-check`: cTrader login diagnostic

```
node --env-file=.env tools/ct-check.mjs
```

Run it when the chart or a tool fails with cTrader errors such as `Cannot route request`. It tests both the
demo and the live cTrader host and shows which accounts your token can see. Server stopped. It never
trades.

| Output | Meaning | What to do |
|---|---|---|
| `cannot connect: ...` | Network problem to that host. | Check the connection and try again. |
| `application auth: FAILED` | The client ID or secret is wrong, or the Open API application is not active. | Check `CT_CLIENT_ID` and `CT_CLIENT_SECRET` in `.env`, and the application status on openapi.ctrader.com. |
| `account list: FAILED` with an access-token error | The token expired or was regenerated. | Generate a new `CT_ACCESS_TOKEN` and update `.env`. |
| `accounts for this token: 0` | The token has no account attached. | Re-authorize the application for the right account. |
| `auth on this host: ok` on one host only | The account lives on that host. | Set `CT_ENV` to the same word (`demo` or `live`). |
| `auth on this host: FAILED - Cannot route request` on the matching host | cTrader cannot reach the broker's trading environment. This happened on 5 Dec 2026 and was on cTrader's side. | Check the cTrader ID login works. If not, wait and retry later, and ask Pepperstone or cTrader support if it persists. |

If you set `CT_ACCOUNT_ID`, use the **id** printed by `ct-check` (the cTrader account id), not your login
number.

---

## 5. What to do when the output says...

### 5.1 The verdict

| Verdict / note | What it means | What to do |
|---|---|---|
| `VERDICT: offset` and no `DRIFT` note | A constant offset clearly beats the raw source, and the offset is stable. | **Good case.** Use the printed `median` as the offset. Continue to `history-audit` and `rebuild-check`. |
| `VERDICT: identity` | A constant offset gives no clear gain (under 10 % better). The feeds already agree closely, or the holdout was too small to prove otherwise. | Check the numbers: if the holdout errors are small (a few percent of range) borrowing raw is fine. Enable the symbol with `"offset": 0`. If the holdout errors are **large**, do not enable it. The feeds differ in a way a constant does not fix. |
| `VERDICT: linear` | A slope fits better than a constant, meaning the difference scales with price. | **Not supported yet.** `feed-offsets.json` only accepts a constant. Do not enable the symbol. Share the report with me so a scaled transform can be added. |
| `DRIFT: ...` note | The offset moves over time by more than 0.05 bar-ranges per year, typical of futures-based CFDs, where each broker rolls contracts differently. A single constant would be right in some years and wrong in others. | **Do not enable.** Look at the `byYear` medians in the report JSON, and at `byMonth` (the console prints its summary under the year table, with the four busiest months named): `stepByCalendarMonth` averages how much the monthly offset moves in each calendar month. Peaks in months 3-4, 6-7, 9-10 and 12-1 mean steps at quarterly contract rolls (rolls fall mid-month, so a step can land in either month); a roughly even spread means a smooth slide (carry). If it steps at rolls, the instrument needs a back-adjusted offset, which is not built yet. |
| `HOLDOUT: not enough overlap years to test backwards` | The Exness history is too short for the backward test. | You cannot prove accuracy this way. Use the printed `median` as the offset, enable it, and rely on the `/compare` page over several windows. Be cautious with older borrowed data. |
| `TIME: feeds are shifted by N h` | The two feeds are offset in time (server time zone or DST handling). | **Do not enable.** Time shifting is not supported yet. Share the report with me. Every price comparison is meaningless until the shift is handled. |
| `D1/W1: day opens differ` | Normal for most instruments. The two brokers open their days at different UTC hours. | Nothing to fix: the source rebuilds D1 and W1 on Exness's grid. Confirm it with `rebuild-check` (step 4). |

### 5.2 Other lines in `feed-compare`

| What you see | What to do |
|---|---|
| `Time shift: ... (not clear = none)` | Fine. No clear shift was found, so none is applied. |
| `Time shift: M5 differs from H1` | Treat as a warning. Re-run with a different `--m5-weeks` and inspect the report's `lag` scores. |
| `M5 bars` is 0 in the History line | The sampled M5 windows were empty, usually because intraday history is shallow. The M5 statistics are skipped. The H1 result is still valid. |
| Overlap H1 bar count much lower than expected | Pulls were capped. Re-run with a higher `--max-calls`. |
| `noise/range` grows in some years | The feeds disagree more in those years. Look at what changed (the instrument, a contract roll, a data-source change) before trusting borrowed data from that period. |
| `High/Low mismatch` large (for example above 0.1) | Highs and lows differ a lot. Structure will match, but wicks will not. Judge on the `/compare` page whether that is acceptable. |
| `Failed: <source> has no symbol X (use --as / --ex to name it)` | Wrong symbol name. Look the names up (section 4.1, or `src-check`) and pass `--as` and `--ex`. |
| `Failed: ... did not become ready in 60 s` | The broker connection did not come up. Run `src-check` for the source (`ct-check` for cTrader login errors). For Exness check the keys, the gateway URL and the phone clock. |
| `Failed: no daily bars returned by one of the feeds` | The symbol exists but has no data. Check the names and that the instrument is tradable. |

### 5.3 `history-audit` results

| What you see | What to do |
|---|---|
| `D1:yes` for all years, `H1:no` before a year | Hourly borrowing starts at the first `H1:yes` year. Earlier than that, only the approximate daily/weekly bars are available. Expect them in the chart as the muted daily-only stretch. |
| `M1:no M5:no` but `H1:yes` in a year | Minute borrowing starts later than hourly. M1 and M5 charts will only reach back to the first `M1/M5:yes` year. |
| All timeframes `no` for every year | Wrong name on the source, or the instrument has no history. Check the name with `src-check`. |
| `H1 bars` well below 46 to 48 in a full-data year | Gaps in that year. Check how `gap` and the `/compare` page look there. |
| Large `flat %` in some years | Filled or interpolated data. Do not trust borrowed intraday bars from those years for detailed work. |
| `range %` shifts abruptly between years | The data source changed. Be careful with that boundary, and check the `/compare` page near it if it is in the overlap. |
| Report has `"rows": []` | An old bug (a missing `--from` was parsed wrongly), fixed. Update to the latest repo. |

### 5.4 `rebuild-check` results

| What you see | What to do |
|---|---|
| `rebuilt D1 / H4 / W1`: `cover` about 0.99 or higher, errors of a few percent of range or less, `close<10%` about 95 % or higher | The rebuild is trustworthy. Enable the symbol. |
| `cover` clearly below 1 | Exness has bars the rebuild does not reproduce (for example Sunday stub bars when the instrument's week starts in a different place). Look at which period is missing, and judge the effect on the `/compare` page. |
| `Exness bars on one fixed grid` clearly below 1 for a timeframe | Exness's D1, W1 or H4 bars do not sit on one fixed UTC grid (for example they follow DST). The rebuild would put bars in the wrong place. **Do not rely on H4/D1/W1 borrowing for that symbol.** Share the report with me. |
| `<source> own D1, shifted` much worse than `rebuilt D1` | Expected. It shows how approximate the pre-hourly daily stretch will be. If it is very poor, treat that old stretch as indicative only. |
| `rebuilt W1` open error larger than the others | Normal. The Sunday-evening open is where the two brokers differ most. |
| Result looks wrong and you did not pass `--offset` | You used Gold's default (0.065). Re-run with the right offset. |

### 5.5 `/compare` page results

| What you see | What to do |
|---|---|
| Median close diff near 0, bottom chart alternating, 95 %+ of closes within 10 % of range | The method works for that window. |
| Median close diff clearly away from 0 in one window but not others | The offset is not constant over time (drift or a regime change). Compare more windows, and re-run `feed-compare`. If the offset moves, it is the `DRIFT` case. |
| Long runs of the same color in the bottom chart | Bias in that period. Same as above. |
| Jumps at regular dates (quarterly, around contract rolls) | Futures-based CFD roll effect. A constant offset is not enough for that instrument. |
| Many `Exness-only` or `derived-only` bars | One feed is missing hours. Check that period in `history-audit` and on the chart. |
| `Error: ... (press Load again in a few seconds)` | A source is still connecting. Press Load again. |
| `Error: <symbol> has no entry in feed-offsets.json` | Add it (section 4.5) and restart the server. |
| `Error` mentioning rate limits that persists | Press Load again after a few seconds. The shared Exness queue is pacing requests. |
| `No bars in common for this window` | The end date is outside the overlap. Move it to a date after Exness's history starts. |

---

## 6. Notes by instrument type

These are expectations to test, not facts. Always measure.

| Type | Expect | Watch for |
|---|---|---|
| Spot metals (Gold) | A small constant offset. The reference case. | Day-open differences (handled), rollover-hour noise. |
| Spot FX majors | Offset near 0. Verdict may be `identity`. | Time alignment around the daily rollover. |
| Futures-based CFDs (indices, oil, some commodities) | A drifting offset: each broker rolls contracts on its own schedule. | `DRIFT` notes, step-shaped `byYear` medians, jumps on `/compare` around roll dates. These need a back-adjusted offset. |
| Crypto | Weekend and session handling may differ. | Raise `--max-calls` (24-hour data is much larger). Check day-open and the fixed-grid line. |
| Instruments with different contract sizes or quoting | A scale difference rather than an offset. | `linear` verdict, a non-zero `scale` in the drift line. |

---

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Tool says a source is not set up | Missing keys in `.env` | Fill in the keys listed in section 2 |
| `rate limited, waiting 1000 ms` repeating | Normal Exness pacing (about 2 candle requests per second) | Wait. Make sure the chart server is stopped |
| Exness `HTTP 401` | Wrong key or phone clock off | Check the key and enable automatic time |
| Exness `got a web page (...)` | The gateway URL points at a website or firewall, not the API | Check `EXNESS_GATEWAY_URL` |
| cTrader `Cannot route request` | cTrader cannot reach the broker's trading environment (a cTrader/broker-side problem) or `CT_ENV` or `CT_ACCOUNT_ID` is wrong | Run `ct-check`; retry later |
| `history-audit` report is empty | Old bug, fixed | `git pull` |
| Exness + <source> shows no older bars | The source is not connected yet, the symbol is not listed for that source in `feed-offsets.json` (or the file was not restarted after editing), or the source lacks that timeframe | Check the server log (for example `[oanda] ready`, or `no borrowed history for ... has no W1 bars`), then scroll again |
| Capital.com is very slow on one connection (about 20 KB/s) | Some networks cap each download connection to Capital.com's servers; it has nothing to do with the server's speed | Already handled: big requests are split into 4 time windows fetched at once (about 4× faster). `node --env-file=.env tools/capital-probe.mjs --par 4` measures it. If still too slow, use another connection or `--m5-weeks 3` |
| Capital.com `did not answer within 20 s` or `stopped sending after N KB` on every retry | `did not answer`: nothing came back (route or network). `stopped sending`: the download froze midway. A slow but moving download is not an error | If windowed fetching is the cause the tool already falls back to one request and says so. Try `CAPITAL_PAR=1` in `.env` (no windows), or `CAPITAL_DEBUG=1` (one line per call: time, KB), and send the output |
| A source's "Exness + <source>" is missing from the picker | No symbol is listed for it in `feed-offsets.json` | Add an entry (section 4.5) and restart |
| Exness + <source> shows rate-limit messages | Old behaviour, fixed (the source now skips Exness once its start is known, and shares one request queue) | `git pull` |
| `npm test` fails after an edit | A change broke an existing behaviour | Read the failing test name; do not commit until it passes |

---

## 8. Reference

### Sign convention and units

- Differences are always **source minus Exness**.
- `offset` is subtracted from the source: `Exness price = source price - offset`.
- Errors in `rebuild-check` and the holdout are **fractions of the bar's own range**, so they are
  comparable between instruments.
- Prices are **bid** prices.

### Bar tags in borrowed history

- `x = 1`: derived from the source's intraday bars (M1 to H1 as they are, H4/D1/W1 rebuilt from H1).
- `x = 2`: derived from the source's own daily bars (before its hourly history starts). The day boundary
  differs, so open and close are approximate.

### Thresholds used by the code

| Setting | Value | Used for |
|---|---|---|
| Improvement needed | 0.9 | A model must beat identity by at least 10 % to be chosen |
| Drift per year | 0.05 bar-ranges | Above this, the `DRIFT` note is printed |
| Clear time shift | best beats runner-up by 30 % | Whether a lag counts as real |
| Minimum samples | 50 pairs per lag, 200 training and 50 test pairs per holdout year | Whether a test is run |

The other numbers in this guide (such as "under 0.05" or "95 %") are **guidelines**, not rules enforced by
the code.

### Files

| Path | Purpose |
|---|---|
| `feed-offsets.json` | Which instruments are borrowed, and their offsets |
| `tools/feed-compare.mjs` | Offset, drift and time alignment |
| `tools/history-audit.mjs` | Depth of a source's history |
| `tools/src-check.mjs` | Login, names and daily depth of any source |
| `tools/sources.mjs` | Shared `--src` / `--as` handling for the tools |
| `tools/rebuild-check.mjs` | H4/D1/W1 rebuild accuracy |
| `tools/ct-check.mjs` | cTrader login diagnostic |
| `tools/feed-analysis.mjs` | Shared analysis functions (tested) |
| `tools/history.mjs` | Shared history paging |
| `providers/exness-ext.js` | The "Exness + <source>" sources (one per source id: `exness_ctrader`, `exness_oanda`, `exness_capital`, `exness_deriv`) |
| `public/compare.html` | The `/compare` page |
| `reports/` | JSON reports (git-ignored) |

### Environment variables used by the tools

For the source you test: cTrader `CT_CLIENT_ID`, `CT_CLIENT_SECRET`, `CT_ACCESS_TOKEN`, `CT_ENV`, `CT_ACCOUNT_ID`
(optional); OANDA `OANDA_TOKEN`, `OANDA_ENV`, `OANDA_ACCOUNT_ID` (optional); Capital.com `CAPITAL_API_KEY`,
`CAPITAL_EMAIL`, `CAPITAL_PASSWORD`, `CAPITAL_ENV`; Deriv none. For Exness: `EXNESS_API_KEY`, `EXNESS_PRIVATE_KEY`, `EXNESS_ACCOUNT_ID`, `EXNESS_GATEWAY_URL`,
`EXNESS_ACCESS_POINT` (optional), `EXNESS_MAX_CANDLES` (optional), `EXNESS_MIN_GAP_MS` (optional pause
between Exness candle calls, default 400).

---

## 9. Worked example: Gold (XAUUSD) from cTrader, 5 Dec 2026

| Step | Result |
|---|---|
| History | cTrader from 1998-04-21, Exness from 2019-03-25 |
| Time alignment | No shift on H1 or M5 |
| Day opens (UTC, winter/summer) | cTrader 22:00 / 21:00, Exness 00:00 / 00:00 |
| Close difference | median **0.065**, MAD 0.041, 95th percentile 0.271, against a typical hourly range of 4.76 |
| Drift | None, although Gold went from the 1,300s to over 4,000 |
| Backward holdout | identity error 1.9 % of range, offset 0.9 %, linear no better. Verdict: **offset** |
| Highs / lows | median difference about 0.076 on H1 |
| Rollover hours | differences widen at 20:00 to 21:00 UTC (0.125 to 0.16) |
| Intraday depth (`history-audit`) | H1 from about 2011, M1 and M5 from about 2013, D1 back to 1998 |
| Rebuilt from H1 vs real Exness | H4 about 0.4 % error and 98 % of closes within 10 % of range; D1 about 0.2 % and 99.6 %; W1 highs, lows and close about 0.1 to 0.4 %, open 1.3 %, 100 % |
| cTrader's own D1 vs Exness D1 | only 83 % of days matched; open and close about 4 % off. This is the approximate pre-2011 stretch |
| Setting used | `"XAUUSD": 0.065` |

What the Gold chart gives you as a result:

| Period | What you see |
|---|---|
| 2019 to now | Exness's own bars |
| about 2013 to 2019 | M1 to W1 from cTrader, shifted by 0.065, with D1/W1 rebuilt on Exness's UTC grid |
| about 2011 to 2013 | H1, H4, D1 and W1 |
| 1998 to about 2011 | D1 and W1 only, approximate |
