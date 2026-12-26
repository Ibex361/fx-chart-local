# Long / Short position: what TradingView does, and how we build it

Researched 2026-12-25. Looks and dialog order also follow the user's stills of a desktop walkthrough (an older UI without Leverage and QTY precision).

## Sources

- Help centre: [how to use long and short position tools](https://in.tradingview.com/support/solutions/43000475660) (formulas), [Long position](https://www.tradingview.com/support/solutions/43000517002-long-position/) (inputs, style)
- Blog: [leverage](https://www.tradingview.com/blog/en/leverage-in-long-and-short-position-tools-54658/)
- Advanced Charts: [RiskrewardlongLineToolOverrides](https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.RiskrewardlongLineToolOverrides/) (defaults)

## Formulas

Qty = min(QtyRisk, QtyLvg). QtyRisk = risk / |entry - stop| / lot. QtyLvg = account x leverage / entry / lot.
Amount at a level = account +/- |level - entry| x qty x lot. Reward:risk = target distance / stop distance.
P&L in the label is a price difference, as the stills show (market 70,587.26, entry 70,486.18, P&L 101.08).

## Our choices where the sources are silent

- Point value is 1.
- The trade opens on the first bar in the box that trades at the entry. A bar reaching both stop and target counts as the stop.
- One click places equal target and stop, sized from what is on screen.
- Stat labels are kept inside the chart pane.

## Simple mode (ours)

- Lot = risk / |entry - stop| / contract size, cut to 0.01. Contract size and lot limits come from Exness instrument conditions, for the same symbol name, on every chart source.
- Shows lot, risk, target and P&L (all what the cut lot really loses or makes, not the typed budget) and reward:risk. Lot size, leverage and QTY precision are muted.
- No currency conversion: exact only where the instrument is quoted in the account's currency.

## Not built

- "Create limit order" (no broker connection), and the account currency choice.
- Alerts on a position.
