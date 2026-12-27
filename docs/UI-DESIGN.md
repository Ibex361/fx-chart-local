# UI design, after TradingView

## Sources
- The owner's screenshots of TradingView's Android app (dark): interval sheet and Go to. Colours were pixel-sampled and sizes measured from them.
- Advanced Charts docs, Time Frames (the interval behind each date range): https://ar.tradingview.com/charting-library-docs/v25/core_concepts/Time-Frames
- Advanced Charts docs, CSS Color Themes and Custom themes (theming is by named roles and colour ramps; default hex values are not published in the text): https://www.tradingview.com/charting-library-docs/v29/customization/styles/CSS-Color-Themes

## Philosophy (read from the screenshots)
- Neutral greys only, no blue tint. Depth comes from surface steps (#0f0f0f chart, #1f1f1f sheet, #2e2e2e control) and hairlines (#3d3d3d), not borders around everything.
- Selected item and primary button are inverted: #f2f2f2 with dark text.
- Blue #2962ff: focus ring, date picker, badges, marks on the chart. Not selection.
- Large touch targets (48px tiles, 40px list rows), 12px radius on phone tiles and sheets.
- Groups that do not fit scroll sideways rather than wrap.

Tokens are in public/ui.css (`--tv-*`). Menus, date and time pickers are in public/ui.js.

## Menus
Every action menu is `UI.menu(items, o)`; never build another. One 20px icon column so labels line up, related actions
grouped by dividers, several variants of one action folded into a submenu (Visual order), destructive items red and last,
the current choice inverted or ticked. 36px rows, 44px on touch.
Design judgement, informed by https://www.nngroup.com/articles/contextual-menus-guidelines/: no TradingView menu spec
was found.
In the Drawing tools window, switches are tiles that say On or Off and one-off actions are in its More menu.

## Class names
Every style block applies to the whole page once added. Scope a rule to its window (`#tf-dlg .tl`) or prefix the name (`ind-n`). `test/ui-styles.test.mjs` fails on a shared bare class.

## Not verified against TradingView (send screenshots to correct)
- Drop-down list, time picker, checkboxes, switches, sliders.
- Custom range tabs inside the date picker (the Android picker shown has none).
- YTD uses 1D bars and All uses 1M bars (the docs' default list has neither).
- Dialogs without a screenshot follow the philosophy above.
