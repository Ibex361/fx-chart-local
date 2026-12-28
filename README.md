# fx-chart-local

Local forex chart for Termux. A small Node server connects to your chosen data source and pushes
candles and live prices to a fast Lightweight Charts page at http://localhost:3000.

Tap the symbol button at the top-left to open the symbol sheet: one tab per source, plus Favourites (star any
symbol; `/` or Ctrl+K opens it on a keyboard). The button beside it sets the interval. Your choice is remembered.

| Source | Needs | Timeframes | Volume |
|---|---|---|---|
| **Deriv** | Nothing. Public data, no account or key | M1 to D1 | No |
| **OANDA** | Practice account + API token | M1 to monthly | Yes |
| **Capital.com** | Account + API key | M1 to monthly | Yes |
| **cTrader** | Open API app + access token | M1 to monthly | Yes |
| **Exness** | Trading API key (read access) + account number | M1 to monthly | Yes |
| **Exness + cTrader / OANDA / Capital.com / Deriv** | Exness and that source both set up, and a symbol listed for it in `feed-offsets.json` | M1 to monthly (Deriv: no W1) | Yes (borrowed bars: that source's own, none for Deriv) |

Timeframes: 1m, 2m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 1D, 1W, 1M. Where a broker has no 2m, 3m, 2h or monthly bars of its own, the server
builds them from its smaller ones (1m, 1h, and daily for the month), as TradingView's Advanced Charts does (`providers/derive.js`).

Sources you haven't configured show as "(not set up)". A source connects only when you first select
it (the one you used last also connects when the server starts, see Fast start), so unused ones cost nothing. Prices differ slightly between brokers because each feeds its own quotes.

## Setup (Termux from F-Droid or GitHub, not the Play Store)
```
pkg update && pkg install nodejs unzip termux-api
termux-setup-storage
cp ~/storage/downloads/fx-chart-local.zip ~ && unzip fx-chart-local.zip && cd fx-chart-local
npm install
cp .env.example .env && nano .env
```
Install the **Termux:API** app too (for alert notifications). Deriv works with an empty `.env`.

## Run
```
termux-wake-lock
npm start
```
Open http://localhost:3000 in Chrome or Samsung Internet.

## Credentials per source
- **Deriv:** none.
- **OANDA:** open an fxTrade *Practice* account, then My Services -> Manage API Access -> generate a
  token. Set `OANDA_TOKEN` (and `OANDA_ENV=live` only for a live account's token).
- **Capital.com:** account Settings -> API integrations -> generate a key and give it a custom
  password. Set `CAPITAL_API_KEY`, `CAPITAL_EMAIL` (your login) and `CAPITAL_PASSWORD` (the key's custom
  password). Two-factor authentication must be on to create keys.
- **cTrader:** register an app at openapi.ctrader.com for `CT_CLIENT_ID` and `CT_CLIENT_SECRET`, then
  generate `CT_ACCESS_TOKEN` for your account. Tokens expire; repeat the authorization if login stops working.
- **Exness:** in your Exness Personal Area open Key Management and create an API key with *Trading read*
  access (a demo account works). Set `EXNESS_API_KEY`, `EXNESS_PRIVATE_KEY`, `EXNESS_ACCOUNT_ID` and
  `EXNESS_GATEWAY_URL` (the Gateway host shown by the DNS widget on that page). Requests are signed
  with Ed25519 and the key never leaves the server. Symbols are your account's own instruments (e.g. `USTEC`).
  Candles and the live chart use bid prices. Signatures are only valid for about 10 seconds: a refused one is
  signed again at once (up to twice), and a wrong phone clock is measured from Exness's answers and corrected.

## Bar cache (faster opens, fewer broker calls)
Two layers, both optional in the sense that the chart works without them:
- **On the page:** the last 3000 bars of each source, symbol and timeframe are saved in the browser (IndexedDB).
  Opening a chart paints them at once, then asks the broker only for the bars since the newest one and merges them,
  so the broker's bars still win. Saved bars are dropped after 7 days, or when they do not overlap what the broker
  returns. Indicators dialog -> *Clear saved bars* empties them.
- **In Cloudflare R2:** closed bars of every source are stored in a private R2 bucket in 500-bar chunks, so history
  (scrolling back, a new device, a fresh browser) costs no broker call that was already paid for. Nothing is kept in
  Termux memory or on disk. The newest bars and every request under 50 bars always go to the broker.
  Set up: Cloudflare dashboard -> R2 -> create a private bucket -> Manage API tokens -> create a token with
  *Object Read & Write* for that bucket, then fill the `R2_*` lines in `.env` and restart. The log line
  `R2 bar cache on` confirms it, and http://localhost:3000/api/cache shows hits, refills and errors. If R2 is
  unreachable the chart keeps working from the brokers and the cache pauses for a minute. To limit growth, add an R2
  lifecycle rule that expires objects after about 30 days (bucket -> Settings -> Object lifecycle rules). Bars are
  stored per account (demo and live, or two Exness accounts, never share entries). Check Cloudflare's current
  R2 limits and pricing before relying on it.

## Fast start
The first open after starting the server waits only for the broker's own connection, nothing else:
- **No polling:** a request for a source that is still connecting is held on the server and answered the moment the
  source is ready (up to 10 s, then the usual "still connecting" error and the page tries again).
- **In parallel:** the page loads the bars and the symbol list at the same time and subscribes to live prices as soon
  as it connects, instead of one step after another. A symbol the source does not have is replaced by EURUSD when the
  list arrives, as before.
- **Warm start:** the source, symbol and timeframe you last looked at are remembered in `warm.json` (in the data folder, see [Where your data lives](#where-your-data-lives)). At
  the next start that source connects at once and its symbol is watched for a minute, so by the time the page opens
  the connection and the price stream are already up. Add `WARM_START=off` to `.env` to turn this off.

## Older bars and slow connections
- **Older bars sooner:** scrolling back now requests the next page of history while 200 bars are still off-screen
  (it was 30), so the edge of the data is rarely reached.
- **Slow phone connection:** if the browser cannot take prices as fast as they arrive (weak signal, phone asleep),
  the server no longer queues them in memory. It sends the newest price once the connection catches up, with the
  volume counts of the skipped ticks added in. A connection that stays stuck for 30 s is closed and the page
  reconnects and re-reads the bars it missed. A high or low that came and went in the skipped ticks is restored by
  the next broker sync, as after any dropped tick.
- **Exness requests:** Exness limits how fast candles can be asked for, so every Exness call (and every
  "Exness + ..." source, which shares the account) waits in one queue, `EXNESS_MIN_GAP_MS` apart (400 ms by default).
  The first paint of a chart and the live sync now go first; older-bars pages go behind them. They are
  never starved: one that has waited 5 s, or been passed by three others in a row, goes next. A request that is
  already running is never interrupted, and the 429 back-off is unchanged.
- **OANDA symbol switches:** OANDA's price stream takes a fixed list of symbols, so a switch needs a new stream. The
  new one is opened first and the old one is closed only when the new one's first price arrives, so a symbol that stays
  watched (one with an alert) has no gap, and a failed attempt leaves the working stream alone. A switch is one new
  stream, started at once, carrying exactly the watched symbols. OANDA allows about 2 new streams a second, so they
  start at least `OANDA_MIN_GAP_MS` apart (500 ms by default).

## Exness + <source> (borrowed history)
Exness's own history is short (about 2019 for Gold). Each of these sources shows Exness bars as they are and,
when you scroll back past where they start, fills in older bars from the other source: **Exness + cTrader**,
**Exness + OANDA**, **Exness + Capital.com** and **Exness + Deriv**. Older bars are shifted by a price offset measured
for that source and, for H4/D1/W1, rebuilt on Exness's own UTC grid. Borrowed candles are drawn muted with a marker
at the seam; where the other source has only daily data, its day boundary differs, so open and close there are
approximate. Live prices and alerts always come from Exness. Volume: Exness bars keep Exness's own volume and
borrowed bars keep the other source's own (none for Deriv); the two are never mixed within one bar.

Only symbols listed in `feed-offsets.json` are borrowed, per source (Exness name first, then the source; `sym`
when the source names the instrument differently):
`{"XAUUSD": {"ctrader": 0.065}, "USTEC": {"oanda": {"offset": 12.5, "sym": "NAS100USD"}}}`.
A source appears in the picker once it has at least one symbol. The old `{"XAUUSD": 0.065}` form still means cTrader.
Measure an offset first: `npm run compare -- SYMBOL --src oanda`, then
`npm run rebuild-check -- SYMBOL --src oanda --offset X`. Every tool takes `--src ctrader|oanda|capital|deriv`.
The full procedure, with how to read every output, is in [docs/FEED-TOOLS.md](docs/FEED-TOOLS.md).

## Notes
- Symbols are normalised (`EUR_USD`, `EUR/USD` and `EURUSD` are the same). The symbol list in the box
  comes from the selected source; switching to a source that lacks your symbol falls back to EURUSD.
- Limits: Capital.com streams at most 40 symbols; Deriv has no weekly bars and no volume; Deriv forex follows
  market hours while its synthetic indices (e.g. `R_50`) run 24/7.
- Volume of the forming candle: every source defines volume its own way. cTrader and Capital.com count price
  updates, so the chart counts them live (cTrader counts a bid update and an ask update separately). Exness and
  OANDA do not match the updates the stream delivers, so their forming candle shows the broker's own number,
  refreshed about every 5 seconds. A candle that just closed keeps the larger number for 20 seconds, then takes
  the broker's final one. Check any source with `npm run volume-check -- BTCUSD --src oanda` (stop the chart
  server first; the output ends with a verdict).
- Candle edges: if a forming candle looks like it gapped from the one before and the gap later disappears, run
  `npm run edge-check -- XAUUSD --src ctrader` (stop the chart server first). It compares the open, high, low and
  close of the bars built from live ticks with the broker's own bars, minute by minute, and ends with a verdict.
  On cTrader the chart also subscribes to the broker's live bars and takes the forming candle's open, high and low
  from them (close and volume stay on the ticks); the tool shows the result with and without them.
- Alerts (modelled on TradingView): press and hold the chart for the crosshair and the + beside the price axis, then tap the +, or right-click the
  chart (mouse only) ("Add alert on EURUSD at 1.10623"), or Alt+A. They work over any drawing. The Create alert dialog has Settings
  (condition crossing / up / down, value, trigger, expiration), Message (name, text with
  {{ticker}}, {{close}} ... placeholders) and Notifications (phone, pop-up, sound). Each alert is a dashed line with a
  bell: drag it to move, double-click to edit, tap or right-click for the menu; a fired one blinks. The 🔔 panel lists
  alerts with status, stop / restart / edit / delete, sorting and a Log of firings (alerts-log.json). Line colour and
  visibility: Settings > Alerts. Alerts belong to their source and fire only while Termux is running, through
  Termux:API. A price update only looks at the alerts of its own symbol.
- Indicator alerts (TradingView's technical alerts, researched in `docs/INDICATOR-ALERTS-RESEARCH.md`): tap the alarm clock in an
  indicator's legend row, the + on its pane, right-click it (mouse), or the Alerts panel's +. Condition: price or any line of
  an indicator on the chart, one of TradingView's 13 operators (crossing, greater / less than, channels, moving up / down and %)
  against a value, the price or another line, on its own interval. Up to 5 conditions, all required. Trigger: only once, every
  time, once per bar, once per bar close or once per minute; an alert that fires more than 15 times in 3 minutes stops. The
  indicator's settings are frozen when the alert is created. Placeholders add {{interval}}, {{plot_0}}, {{plot("RSI")}}.
  They are judged by the server with the chart's own indicator maths, so they fire with the page closed.
- Missed alerts: the server also checks each alert against the broker's M1 bars (every minute, on reconnect and after
  the phone wakes it), so a price reached while Termux was off, asleep or offline still fires, marked **late** with the
  time it was reached. It cannot see inside the minute an alert was set in (only that minute's close counts). On Deriv,
  whose history is mid price, the spread is estimated.
- The server listens on localhost only and rejects requests with a foreign Host or Origin header.
  Keep `.env` private.
- If something fails, the error shows on screen and in the terminal log (`[oanda] ...`).

## Indicators
Tap the indicators button in the toolbar (or press `i`) to add RSI, VWAP, EMA, SMA or the EMA cloud. Tap an
indicator's name in the chart legend for its settings (inputs and style tabs, defaults, remove; a tap on a colour swatch opens the colour card: palette, recent colours, any colour by area, hue or hex, and opacity for fills); the eye hides it and
the cross removes it. RSI gets its own pane under the price; several can be added (at most 12). Choices are saved on the server and follow you across devices (`ind`); the old EMA-cloud settings are carried over. A new indicator is one `register()`
call in `public/indicators.js`: the dialogs, legend, panes and saving read its description.
- EMA, SMA and RSI start from the plain average of the first `length` values, as TradingView does; RSI is Wilder's.
- VWAP restarts every day, week or month (setting) and has optional standard-deviation bands. Bars without volume add nothing.
- A live tick recalculates only the newest bar of each visible indicator; hidden ones cost nothing.
- Every indicator has TradingView's **Calculation** group in its Inputs tab: **Timeframe** (Chart, or any timeframe the source
  offers, higher or lower than the chart: a 20-hour EMA on a 1-minute chart, a 5-minute EMA on a 4-hour chart) and **Wait for
  timeframe closes**. The legend title shows the timeframe (`EMA · 60 20` = 1 hour). Another timeframe uses the broker's own bars of
  that timeframe (one extra low-priority request, kept live like the chart); with *wait* on a value appears only where a bar of
  that timeframe closes, off it carries the last value and the newest bar shows the developing one. A lower timeframe than the
  chart gives its last value in each chart bar and reaches back at most 15000 bars.

## Drawing tools
Tap the pencil button in the toolbar for the tools dialog: trend line, ray, extended line, horizontal line and ray,
vertical line, parallel channel, fib retracement, rectangle, long and short position, measure, date and price range, and
the annotation tools (below). Tap a tool. On a phone a pill counts the steps ("1 of 4"): drag anywhere to move the crosshair, tap to set
each point where it is; with a mouse, click the points or press, drag and release. The star beside a
tool adds it to the floating favourites bar (drag the grip to move it, the arrow folds it). To reorder them, drag a tool along the bar (a tap still arms it; Alt + the left or right arrow
key does the same from the keyboard). The dialog also holds
magnet (off, weak, strong: snaps to the bar's open, high, low or close), stay in drawing mode, lock all, hide all and
remove all.
Tap a drawing to select it: drag a handle to reshape it or its body to move it; the bar in the top band of the chart (below the
legend, as TradingView's floating panel; drag its grip to move it, the place is remembered) changes colour,
width and style, opens the settings (style, text, coordinates, per-interval visibility), locks, clones or deletes.
Whatever you change on a drawing (there or in the settings) is where the next drawing of the same tool starts, so there is
no "save as default" step; its text, lock and intervals are not carried over, and Reset in the settings brings back the
original style. Text above or below a shape (Top, Bottom) sits outside it, Middle inside, as on TradingView.
Deleting a locked drawing asks first ("Don't show again" remembers the answer; **Drawing tools > More > Remove locked** picks
between ask, always and never); Remove all (same menu, confirmed in its submenu) skips locked drawings unless that is set to always. With **Auto-lock** on (Drawing tools), every drawing
locks as soon as you tap away from it: tap it and press Unlock to adjust it. Long and Short positions are left out: only their Lock button locks them. Measure disappears with the next tap. Drawings are saved on the server, one file per
symbol **on one source** (`drawings/OANDA.XAUUSD.json`), so every device shows them and they follow the symbol across
timeframes: a point shows on the candle that contains its time, and a Long or Short position is judged on the finest bars
the source still has, so its P&L is the same on every timeframe. Exness XAUUSD and OANDA XAUUSD keep separate drawings (broker prices differ a little); **Drawing tools > More >
Import drawings** copies drawings from any other chart onto the one you are on, whatever its symbol or source, since brokers
name one instrument differently (`USTEC`, `NAS100USD`). The list has three groups: the same symbol, likely the same instrument
under another name, and other symbols; the search box narrows it. Pick one and Import. It adds copies, skips any that are
already there, and the message has an Undo. Copies keep their original prices, so a different instrument's drawings may sit off
screen. A new tool is
one `reg()` call in `public/drawings.js`.

### Long and short position
TradingView's risk/reward tools, under **Forecasting and measurement tools**. One tap places entry, target and stop. Drag
the squares to move target or stop, the left circle to move the entry, the right circle to set the width. Select it to see
the stats (or tick **Always show stats**). Settings > **Inputs** has account size, lot size, risk (% or amount), entry,
leverage, target and stop (ticks or price) and quantity precision. Details: `docs/POSITION-TOOL-RESEARCH.md`.

### Annotation tools
Text, Anchored text, Note, Anchored note, Pin, Callout, Comment, Balloon, Price label, Price note, Signpost, Arrow marker,
Arrow mark up / down / left / right and Flag mark, under **Annotation tools** in the dialog. A tool that carries text opens it
for typing as soon as it is placed: with a mouse the text is typed right on the chart (Enter adds a line; Esc, a click elsewhere
or Ctrl+Enter finishes), on a phone a small dialog takes it. A new drawing left empty is removed. Double-click (a phone: tap
twice, or More > Edit text) edits the text later. Text, Callout, Comment, Balloon and Signpost have no Style tab: their Text tab
holds colour, size, bold, italic, the text, Background, Border and Text wrap, as on TradingView.
- **Text** sits on its time and price (it scrolls with the chart); **Anchored text** and **Anchored note** keep their place in
  the window (their point is a share of the chart's width and height, shown in Coordinates as percentages).
- **Note** and **Anchored note** show a marker; the text opens while the mouse is over it or it is selected (a phone has no
  hover). **Pin** keeps its text hidden until it is selected.
- **Callout**: point 1 is what the pointer touches, point 2 the text box. **Comment** and **Balloon** stand above their point.
- **Price label** always shows the price of its point; **Price note** joins a dot on a price to a small box that shows it, with
  optional text along the line (Text > Show label).
- **Signpost**: a stem straight up or down from the point to a plate with the text; the second point only sets the length.
  Style has the plate colour and an optional emoji at the point.
- **Arrow marker** (two points) and the four one-click **Arrow marks** can carry a label (Text > Show label); **Flag mark**
  has a colour only.
Colours, sizes and bold are TradingView's documented defaults (Advanced Charts overrides); the shapes and where a box sits
against its point are drawn to match, not copied, and Text, Anchored text and the notes use the colours of the older overrides
page (the only one that lists them).

## Object tree and data window
The layers button in the toolbar (Alt+D for the Data window) opens a column beside the chart, or a sheet under it on
a phone (drag its handle to resize). It lists the drawings, the indicators and the symbol, front first. Lock, hide or
remove from the row. A locked object shows a solid amber lock on a tint, a partly locked group an amber outline lock with
a dash, an unlocked one a grey open lock (on desktop only on hover). Volume has its own row and eye. Drag to change what covers what: candles and indicators take part, so a drawing can sit behind
them. **Drawing tools > More > Export file** saves this chart's drawings; **Import file** previews a saved file and adds the ones you tick. New long and short positions go into a **Positions** group, which has a sky-blue folder and a fixed name. Drawings made during Bar Replay go into a **Bar replay** group, which behaves like any other group, but has a violet play-marked folder and a fixed name. Select several (Ctrl/Cmd or Shift; on a phone, press and hold a row > Select multiple) to group them, clone
them or set their style and intervals together. Groups nest. Rename by clicking a selected row again, or from its menu.
On a phone, press and hold then drag to reorder; hold and let go for the menu. **Manage drawings** lists every saved
board. The Data window shows the values of the bar under the crosshair. Sources and open points:
`docs/OBJECT-TREE-RESEARCH.md`.

## Price decimals
Each symbol shows the decimals its broker quotes (cTrader `digits`, OANDA `displayPrecision`, Deriv `pip_size`,
Capital.com `decimalPlacesFactor`, Exness `point_digits`), so very small prices such as 0.00001234 stay readable. If a
source does not say, or is slow to answer, the decimals are read from the bars. Settings > Symbol > Precision overrides
it, up to 8 decimals.

## Chart settings
Tap the gear (toolbar; on a phone, under the price axis beside **A**) or double-click a candle. The dialog follows
TradingView's: **Symbol** (body, borders and wick colours, colour by previous close, precision, timezone), **Status
line** (what the legend shows), **Scales and lines** (last price, countdown, previous day close, high/low, bid/ask,
date and time formats) and **Canvas** (background, grid, crosshair, separators, watermark, scale text, margins).
Changes preview at once; **Ok** keeps them, **Cancel** takes them back. **Template** applies the defaults or saves and
loads your own. Settings and templates are saved on the server and follow you across devices (`ap`, `apt`).

## Layout
```
server.js              HTTP + browser WebSocket, alerts, subscriptions
notify.js              phone notifications with sound (Termux:API)
alerts.js              the price alerts, indexed by source and symbol
alert-recovery.js      checks alerts against the broker's M1 bars for crossings the ticks missed
public/alerts-ui.js    alerts panel, editor and drag handles
startup.js             fast start: holds requests until a source is ready; remembers the last source and symbol
digits.js              a symbol's price decimals for /api/bars: never makes the bars wait (Exness: asked after them)
backpressure.js        keeps a slow browser connection from queueing prices in memory (latest price, counts added up)
providers/lane.js      paced request lane with two priorities (used by Exness)
r2.js                  minimal Cloudflare R2 client (S3 API, Signature V4, no SDK)
barcache.js            closed-bar cache on top of r2.js, wraps each source's bars()
providers/*.js         one file per source: ctrader, deriv, oanda, capital, exness, exness-ext (+ util.js)
public/index.html      chart UI
public/appearance.js   appearance settings: defaults, validation, time formats: pure functions, shared with the tests
public/appearance-ui.js  the Settings dialog and everything that puts the settings on the chart
public/candles.js      candle engine: pure functions shared by the page and the tests
public/indicators.js   indicator registry and maths (EMA, SMA, RSI, VWAP, EMA cloud): pure functions, shared with the tests
public/indicators-ui.js  add dialog, per-indicator settings, legend rows, series and panes
public/ui.css, public/ui.js  Shared TradingView-style colours and controls: drop-down lists, date and time pickers (docs/UI-DESIGN.md)
public/goto.js           Go to (Interval dialog or Alt+G): jump to a date and time, or show a custom date range
public/mtf.js            live bars of the other timeframes the indicators calculate on (Calculation > Timeframe)
public/drawings.js     drawing tool registry and maths (fib, measure, geometry, hit testing): pure functions, shared with the tests
public/drawings-ui.js  chart layer, gestures, tools dialog, favourites and selection bars, settings sheet
public/compare.html    /compare page: Exness bars next to the rebuilt borrowed history of the same window
feed-offsets.json      per-symbol price offsets for the borrowed-history sources
tools/*.mjs            measuring and diagnostic tools (npm run compare, audit, rebuild-check, ...)
docs/FEED-TOOLS.md     how to measure a symbol and turn its borrowed history on
test/*.test.mjs        run with npm test
diff.py                compares two revisions of chart_project_rules_and_context.json
chart_project_rules_and_context.json   standing rules and decisions for feature work
```

## Multiple charts
Tools → **Select layout**: up to 8 charts. Tap a chart to make it active; the tools, watchlist and alerts list act on it.
- Drag a border to resize (Shift: every border on that line), double-click it to reset. Alt+Enter, Alt+click or the Maximize button fills the screen with one chart; Tab moves to the next.
- **Sync in layout:** Symbol, Interval, Crosshair, Time, Date range. Colour groups limit symbol and interval sync to charts of the same colour.
- Drawings are shared by charts on the same source and symbol. Indicators and chart settings are per chart (**Apply chart settings to all** copies them).
- Charts 2-8 keep their indicators, settings and symbol in this browser only. Bar Replay runs on one chart at a time and is not synced.

## Economic events

Upcoming High-impact events for the symbol's currencies are drawn along the bottom of the chart, as on TradingView: a flag for one event, a number for several on the same candle. Tap a marker for the name, time, forecast and prior value. Past events are not shown.

- Source: ForexFactory's weekly calendar export, read by the server at most once an hour and saved in `calendar.json` in the data folder. It covers the current week only, so next week's events appear once the feed rolls over (Sunday).
- Which events: a pair shows both its currencies (EURUSD: EUR and USD), gold, oil, crypto and US indices show USD, DE40 shows EUR, and so on. Synthetic indices show none.
- Turn them off in Settings, Events.

## Where your data lives
Everything you create is saved by the server in one folder, **`DATA_DIR`** (default `~/.fx-chart`, outside the repo, so
re-cloning or `git clean` cannot delete it). Set `DATA_DIR` in `.env` to put it elsewhere.

| File | What |
| --- | --- |
| `settings.json` | appearance and templates, indicators, autoscale, drawing preferences, favourites |
| `drawings/SOURCE.SYMBOL.json` | the drawings of one symbol on one source (`SYMBOL.json`: the older set shared by all sources) |
| `alerts.json`, `alerts-log.json` | alerts and their log |
| `watchlists.json`, `warm.json` | watchlists, last source/symbol/timeframe for the warm start |

- **Synced:** the first two rows follow you to every device and browser. Panel and bar positions, sort orders and the
  last chart stay in the browser they were set in.
- **Browser cache:** the page keeps a copy in localStorage so it paints at once and keeps working if the server is
  briefly out of reach; changes made meanwhile are sent as soon as it is back (a warning shows, and it retries every 5 s).
  If both sides changed, the last save wins per setting; drawings of the symbol on screen refresh when another device
  saves them, and a settings change elsewhere offers a Reload.
- **Safe writes:** every file is written to a temporary file and then renamed. A file that cannot be read is renamed
  to `*.corrupt-<time>` instead of being overwritten.
- **Upgrading:** on first start `alerts.json`, `alerts-log.json`, `watchlists.json` and `warm.json` are copied from the
  repo folder into the data folder (the old copies stay; delete them when you are happy). Settings and drawings already
  in the browser are sent to the server the first time that browser opens the page.
- Export/Import and a cloud copy are planned as the next step.
