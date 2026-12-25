# Object tree and Data window: what TradingView does, and how we build it

Researched 2026-12-25 from the sources below, not from memory. Where a source is not TradingView's it is marked **third party**. What the sources do not say is under *Open points*.

## Sources

- Help centre: [visual order](https://www.tradingview.com/support/solutions/43000474299-how-can-i-change-the-visual-order-layer-of-indicators-drawings-candles/), [nested groups](https://www.tradingview.com/support/solutions/43000795451-how-to-create-nested-groups-of-drawings/), [visibility of several objects](https://www.tradingview.com/support/solutions/43000660419-i-want-to-customize-the-visibility-for-several-objects/), [quick visibility](https://in.tradingview.com/support/solutions/43000686263-how-to-quickly-adjust-visibility-of-a-drawing-or-indicator/)
- Blog: [updated Object Tree](https://www.tradingview.com/blog/en/new-object-tree-15090), [naming drawings](https://www.tradingview.com/blog/en/name-and-organize-drawings-with-new-object-tree-16518), [nested groups](https://www.tradingview.com/blog/en/nested-drawings-groups-61714/), [sorting in Manage drawings](https://www.tradingview.com/blog/en/sort-your-drawings-with-ease-52037)
- Advanced Charts: [Object tree](https://www.tradingview.com/charting-library-docs/latest/ui_elements/object-tree/), chart and shapes-group API reference
- **Third party**: [Data window](https://trade-reign.com/tradingview-data-window), [Object tree guide](https://chartchampions.com/object-tree-in-tradingview/)

## What TradingView does, and what we built

| TradingView | Here |
|---|---|
| Right-toolbar button "Object tree and data window", two tabs; Alt+D shows the Data window. | Same. A column beside the chart from 760px, a resizable sheet under it on a phone. |
| Lists drawings, indicators and the symbol; each can be hidden or removed. | Same. The symbol cannot be removed. |
| Visual order: bring to front, bring forward, send backward, send to back; also by dragging. Candles and indicators take part. | Same, on the price pane. Panes of their own are listed below it. |
| Groups: Ctrl/Cmd or Shift to select, "Create a group of drawings" (button, menu) or drop a group on a group. Nested to any depth; dropping on a header puts the item at its top; selecting or deleting a group takes everything in it; an empty group disappears. | Same. A finger uses "Select multiple" from the long-press menu. |
| Rename: click the selected object again, or Rename in the menu. | Same, and F2. |
| Group or multi-selection settings; quick visibility relative to the current interval. | Settings (colour, width, style, visibility) and four quick choices. |
| Data window: date, time, open, high, low, close, volume, plotted indicator values, following the crosshair. | Same, plus change. |
| Manage drawings, sortable by name or last modified date. | Same, with Import drawings. |

## Not built

- Drawing sync (none, layout, global): drawings here belong to a board (source and symbol).
- Moving an indicator to another pane or price scale.

## Open points

- **Look.** Follows the user's desktop stills (2026-12-25); icons are redrawn, so not pixel-identical. The lock states deliberately differ from TradingView, at the user's request.
- Exact order of the row menu and of the panel's top buttons.
- The quick visibility item: one help article calls it "Intervals visibility", another "Visibility on intervals". The names of its four choices are not documented.
- The phone layout: no source describes TradingView's mobile object tree.
