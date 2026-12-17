# Multi-chart: what TradingView does, and how we build it

Researched 2026-12-17 from TradingView's own documentation (not from memory). Where a source is not TradingView's, it is marked **third party**. Where sources disagree or say nothing, it is listed under *Open points*; nothing there was guessed into the code.

## Which TradingView product has it

- **Advanced Charts** has no multi-chart layout. TradingView documents it under **Trading Platform** ("Multiple-chart layout"). The widget API (`setLayout`, `layout`, `chartsCount`, `chart(i)`, `activeChart`, `activeChartIndex`, `setLayoutSizes`, `resetLayoutSizes`, `unloadUnusedCharts`, event `layout_changed`) is the only public description, and the library source is not public. So the *behaviour* below comes from Trading Platform docs plus the Supercharts help centre, which is what the user sees on tradingview.com.
- Limit: Trading Platform and Advanced Charts docs say **up to 8 charts**. Supercharts help says 1 to 16 by plan. We use 8 (`Multi.MAX`).

## Layouts (Trading Platform docs, "Multiple-chart layout")

42 ids, all in `public/multichart.js`. Grammar: `s` single; `<n>h` n side by side; `<n>v` n stacked; `<a>-<b>` a on top, b below; `<n>` two rows, filled column by column (0 2 / 1 3); `<n>c` two columns, filled row by row; `<n>s` one full-height chart plus a column of n-1 (`-l`: column on the left); `3r`; `<a>-<b>-l|r` a full-height charts plus one column of b. Chart indexes follow the doc's diagrams. Default sizes are equal.

## Behaviour (Supercharts help centre, folder "How to work in the multi-chart mode")

| Feature | What TradingView does |
|---|---|
| Open | **Layout setup** button on the top toolbar (left of Save). |
| Maximize | Maximize button on a chart, **Alt+Enter**, or **Alt+click**. |
| Switch chart | **Tab**. |
| Resize | Drag any border; **double-click** a border resets to default; **Shift+drag** moves several borders; on mobile web, tap a border then move it, double-tap resets. |
| Sync in layout | Switches: **Symbol, Interval, Crosshair, Time, Date range**. |
| Crosshair | Crosshair moves to the same point on all charts. |
| Time | Click a point on one chart and all charts show that point of time. |
| Date range | Scrolling or zooming one chart changes the visible dates on all; time-based chart types only. Shown across timeframes: a 1m chart zooms out, a 1D chart zooms in. |
| Groups | Symbol and interval can also be synced per group: status-line or series-menu **chart sync button**, pick an emoji; charts with the same emoji follow each other; uncheck to leave. |
| Indicators | New charts get the first chart's **indicators**, not its **chart settings**. "Add this indicator to the entire layout" and "Apply these indicators to the entire layout" (copies, and replaces the others' indicators). |
| Settings | Per chart. **Apply to all** in chart settings copies them to every chart. |
| Drawings | Per symbol. Sync **in layout** or **globally**; only on charts with the same symbol. |
| Not in layouts | Watchlists and alerts. |

## What our own rules already give us

- `drawing_boards`: a drawing board is one symbol on one source and is shared by its timeframes. Two charts in a layout on the same board therefore already show the same drawings, which is TradingView's "sync drawings in layout". No new drawing sync is needed.
- Alerts and watchlists stay outside the layout, as in TradingView.

## How it is built on Lightweight Charts v5 (official docs and examples)

- Crosshair: `subscribeCrosshairMove` on one chart, `setCrosshairPosition(price, time, series)` and `clearCrosshairPosition()` on the others. The official example syncs two charts with the same data; `setCrosshairPosition` needs a time the target series has, so across timeframes we first map the time to the bar that holds it (`Multi.crosshairBar`) and clear when there is none. TradingView's own issue tracker lists the cross-timeframe case as unsupported.
- Range: `subscribeVisibleLogicalRangeChange` and `setVisibleLogicalRange`. The official example copies the logical range, which is only right for equal timeframes; we convert through time (`Multi.mapRange`).
- Feedback: setting one chart from another triggers its own handlers; `Multi.guard` drops the echo.

## Constraints found in this repo

1. **One chart in globals.** `chart`, `cs`, `vs`, `candles`, `st` and the appearance object `S` are top-level in `index.html`; `drawings-ui`, `alerts-ui`, `indicators-ui`, `replay-ui`, `goto`, `events-ui`, `appearance-ui`, `pickers` and `watchlist-ui` read them or `$('chart')` directly (about 8,300 lines). Multi-chart needs these as a per-chart context.
2. **One live subscription per socket.** `server.js` keeps `src`, `sym`, `tf` on each WebSocket client and sends ticks and bars by matching them. Charts on different symbols or timeframes need more than one subscription. Cheapest fix: one extra feed socket per additional chart (same server code, each with its own backpressure), with alerts, store and status messages kept on the main socket.
3. **Broker limits.** Exness shares one prioritised candle lane per account; OANDA allows about 2 new streams a second (`oanda_stream`). Several charts load at once, so loads must queue through the existing lane and the first paint must come from the IndexedDB bar cache.
4. **Replay** is global (`Replay.on()`); in a layout it belongs to the active chart.

## Open points (not guessed)

- **`2-1` and `2-2` diagrams.** In the doc, the `2-1` diagram numbers its top row `0 2` and the bottom `1`, and the `2-2` diagram draws one row of two over two full-width rows, while the table defines `<a>-<b>` as a on top, b below. We follow the table (`2-2` = two over two). Needs a screenshot of TradingView's Layout setup menu to settle.
- **Mobile.** TradingView's docs describe only desktop and web (with a mobile-web resize note). Third-party pages disagree on whether the mobile app has multi-chart. Nothing official was found, so phone behaviour (which layouts to offer in portrait, how a border is dragged) is our design, not a copy.
- **Shift+drag.** The help says several borders move; not which. We move borders on the same line.
- **Sync defaults.** Only Crosshair is on in a fresh layout (third party observation).
- **Group rule.** Docs do not say how charts without an emoji behave when others have one; we treat "no emoji" as one shared group.
- **Visual styling** (active-chart border, splitter thickness and colour, Layout setup menu spacing) is not in any text source. Screenshots from the TradingView Android app, as for the other features, are needed before styling is claimed 1:1.

## How it was built (steps 1-6 delivered together)

- Chart 1 is the page; charts 2-8 are frames of the same page (`/?cell=N`). This replaced the planned "chart context" refactor: every chart gets drawings, indicators, alerts and replay without rewriting the modules that assume one chart. Cost: each extra chart is a whole page with its own socket and memory.
- `public/multicell.js`: per-chart storage keys. `public/multichart-ui.js`: layouts, borders, active chart, sync, menu.
- Differences from TradingView: the layout is kept in this browser (not saved on the server); "indicators to the whole layout" is covered by "Apply chart settings to all"; Bar Replay is not synced across charts.
