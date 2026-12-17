# Indicator alerts: what TradingView does, and how we build it

Researched 2026-12-17 from TradingView's own documentation (not from memory). Where a source is not TradingView's it is marked **third party**. Where sources disagree or say nothing, it is listed under *Open points*; nothing there was guessed into the code.

## Which TradingView product has it

- **Advanced Charts and Trading Platform have no alerts.** TradingView's own Frequently Asked Questions lists "Alerts" under *Unsupported features* (group "Scripting & logic", next to Pine Script, Strategy Tester and Bar Replay) because both are client-side products and alerts need server-side logic. The Indicators page of the library docs mentions no alert condition or alert UI either. So no library UI could be copied: everything below is what **Supercharts** (tradingview.com) shows the user, taken from the Help Center and the Pine Script docs.
- TradingView runs alerts **24x7 on its servers**, without the user being logged in. Our equivalent of that server is the Node server in Termux: indicator alerts are evaluated there (`alerts-tech.js`), so they fire with the tab closed.

## Entry points (Help Center: How to set up alerts, Getting started with technical alerts)

| Way in | TradingView | Here |
|---|---|---|
| Right-click the indicator, **Add alert on <indicator>** | yes | the bell in the indicator's legend row; right-click on an indicator pane ("Add alert on RSI 14 at 63.20") |
| Plus button on the price scale | yes (chart and, per third-party reports, indicator panes) | the + beside the axis of the chart and of an indicator pane |
| Right-click menu on the chart | yes | mouse only (a long press on a phone does nothing, as before) |
| Alt + A | yes | yes |
| Alert manager, **Create alert** | yes | the + in the Alerts panel |
| Toolbar button, drawing panel | yes | Alerts button on the toolbar |

The indicator chosen this way is pre-selected as the condition's source. The dialog opens with the current value of the line as the level (third party: tradealert.pro, tradingheroes.com).

## The condition (Help Center: Learn how to configure alerts; Getting started with technical alerts)

- **Fields:** Symbol, Condition (price, indicator, drawing or strategy), operator, value(s), **Interval** (may differ from the chart's), Trigger, Expiration (date or *Open-ended alert*), Message (name and body with placeholders), Notifications.
- **13 operators**, in this order: Crossing, Crossing Up, Crossing Down, Greater Than, Less Than, Entering Channel, Exiting Channel, Inside Channel, Outside Channel, Moving Up, Moving Down, Moving Up %, Moving Down %.
  - Crossing / Crossing Up / Crossing Down: the value reaches a level, from either side or from a given side. Greater / Less Than: the value is past the level (a state, not only a touch). Entering / Exiting Channel: the value reaches a channel boundary coming from outside / inside (events). Inside / Outside Channel: states. Moving Up / Down (and %): the value rises or falls by an amount or a percentage within a number of bars.
  - Channel and Moving operators are always **technical** alerts. The others are **price** alerts only when they use just the symbol and a price; applied to an indicator they are technical (Help Center: Alerts separation by type).
- **Second operand:** a fixed value, the price, or **another plot** of an indicator (third party: RSI / Crossing Up / 70; MACD / Crossing Up / Signal).
- **Multi-condition alerts** (Help Center: Multi-condition alerts): up to **5** conditions, **all** must be true (AND only, no OR), same symbol, may mix intervals; the alert's frequency follows the smallest interval; not for watchlist alerts. Counts as one technical alert. Plus plan and above on TradingView; no plan limit here.
- **Crossing semantics:** Pine's `ta.crossover(a, b)` is true when `a > b` on this bar and `a <= b` on the previous bar (`ta.crossunder` mirrors it). That is the rule used on a closed bar.

## Triggers (Help Center: Differences between alert frequencies; Pine Script docs: Alerts)

| TradingView | Meaning |
|---|---|
| Only once | fires once, then the alert stops |
| Every time | fires whenever the condition is met (the Help Center lists it with *Once per minute* as one option: "checks every minute and fires whenever met") |
| Once per bar | first time the condition is met on each bar, while the bar is still forming |
| Once per bar close | only when the bar closes with the condition met |
| Once per minute | at most once a minute |

- Alerts only evaluate **realtime** bars. Any trigger other than *Once per bar close* can fire on an unfinished bar, whose high, low and close still change, so the alert can fire when the chart, looked at after the close, shows no crossing (Help Center: Issue with Once per bar alert, with an RSI-under-30 and a Bollinger Band example). *Once per bar close* avoids that.
- **Too often:** an alert that triggers **more than 15 times in 3 minutes is stopped** (Help Center: Alert was triggered too often and stopped; watchlist alerts also stop at 1,000 in 3 minutes, which has no equivalent here).
- Multi-condition alerts offer the per-bar triggers only (this build: *Once per bar* and *Once per bar close*).

## Snapshots (Pine Script docs: Alerts; Help Center: Getting started with technical alerts)

When an alert is created, TradingView saves a copy of the script, **its inputs**, and the chart's symbol and timeframe. Later changes to the indicator, its inputs or the chart **do not touch the alert**; to apply them the user deletes it and creates a new one. So the operand stored in each alert is a snapshot (`id`, inputs, plot): removing or editing the indicator on the chart never changes it, and an edited alert can still pick its saved indicator.

## Message placeholders (Help Center: How to use a variable value in alert)

`{{ticker}}`, `{{exchange}}`, `{{open}}`, `{{high}}`, `{{low}}`, `{{close}}`, `{{volume}}` (the bar that triggered; for indicator alerts they follow the alert's interval), `{{time}}` (bar time, UTC, `yyyy-MM-ddTHH:mm:ssZ`), `{{timenow}}` (fire time, same format), `{{interval}}`, `{{plot_0}}` to `{{plot_19}}` (the indicator's plots by order), `{{plot("Name")}}` (by name). Only the first indicator's values are substituted if several are used. Strategy placeholders do not apply.

## Manager and log (Help Center: Manage alerts)

Status per alert (Active green; Stopped, Triggered orange; stopped for another reason with the reason), customisable list, sorting by Ticker, Name, Message, Date created, Time triggering, a Log of firings. Already in the Alerts panel; indicator alerts use the same rows.

## How the code follows this

| Piece | Where |
|---|---|
| Operators, triggers, operand snapshot, rules (`met`, `remember`, text) | `public/alert-rules.js` (pure; shared by page, server and tests) |
| Live evaluation per tick, bar-close evaluation, replay of missed bars, too-often stop | `alerts-tech.js` |
| Same indicator maths as the chart | `public/indicators.js` (one incremental step per indicator per tick) |
| Dialog, legend bell, pane +, manager rows | `public/alerts-ui.js`, `public/indicators-ui.js` |
| Storage, placeholders, notifications, log | `alerts.js`, `server.js` (same book, log and notifier as price alerts) |
| Tests | `test/alerts-tech.test.mjs`, `test/alert-recovery.test.mjs` |

Choices that go beyond the sources:

- **Live crossing:** a live value resting exactly on the level is on neither side, so touching, staying and leaving is one crossing. Crossing needs a previous value, so there is none on the first sample.
- **Once per bar close** judges each closed bar of the alert's interval once, from the broker's own closed bars, so a late look gives the same answer as a prompt one. The newest bar is trusted only after a short settle time (the broker's history can lag the stream).
- **Missed alerts** (server off, phone asleep, stream down) are replayed from the broker's M1 bars and say they are late, as the project's `alert_recovery` rule requires.
- A plain price level with *Only once* or *Once per minute* stays the price alert it always was; everything else is saved with `conds`.

## Open points (not settled by any source we could read)

- The exact layout, labels and default values of TradingView's Create alert dialog: the Help Center describes the flow in screenshots we cannot read. The dialog here follows the described fields and the project's earlier Android measurements.
- How many bars a *Moving Up/Down* alert looks back and whether the reference is the bar's close or the extreme: not stated. We compare against any of the last N bars' values.
- Whether *Every time* and *Once per minute* differ in practice: the Help Center merges them. Here *Every time* fires on each qualifying tick (bounded by the too-often rule) and *Once per minute* at most once a minute.
- Whether TradingView's too-often rule counts firings per alert from the moment of the first: taken as a sliding 3-minute window.
- Standard TradingView alerts expire after two months unless open-ended (Premium and Ultimate). Here expiration is the user's choice and open-ended is the default.

## Sources

- https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/
- https://www.tradingview.com/support/solutions/43000763315-getting-started-with-technical-alerts/
- https://www.tradingview.com/support/solutions/43000595315-how-to-set-up-alerts/
- https://www.tradingview.com/support/solutions/43000520149-introduction-to-tradingview-alerts/
- https://www.tradingview.com/support/solutions/43000761492-multi-condition-alerts/
- https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/
- https://www.tradingview.com/support/solutions/43000690939-alert-was-triggered-too-often-and-stopped/
- https://www.tradingview.com/support/solutions/43000741171-issue-with-once-per-bar-alert/
- https://www.tradingview.com/support/solutions/43000531021-how-to-use-a-variable-value-in-alert/
- https://www.tradingview.com/support/solutions/43000696403-alerts-separation-by-type/
- https://www.tradingview.com/support/solutions/43000595311-manage-alerts/
- https://www.tradingview.com/pine-script-docs/concepts/alerts/
- https://www.tradingview.com/charting-library-docs/latest/resources/Frequently-Asked-Questions/ (alerts unsupported in Advanced Charts)
- https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/
- Third party (UI flow only): https://www.tradealert.pro/blog/tradingview-set-up-alert-any-indicator, https://www.tradingheroes.com/rsi-alerts-tradingview/, https://github.com/deepentropy/opentrader/issues/63, https://pineify.app/pine-script/reference/ta/crossover
