# XTemplates and workspace management (B.67)

XTemplates saves a whole chart workspace as a named template, previews what applying it would change, applies it to
any instrument, and moves templates between browsers as JSON files. It also adds chart linking (symbol and
crosshair) to the multi-chart layout and turns the multi-timeframe layout preset into a working, linked preset.

The work is original. It does not copy another product's template format, wording or artwork.

Code: `lib/xchart-pro/templates/xtemplates.ts` (pure functions, tested), `components/chart/pro/xtemplates-panel.tsx`
(UI), `components/chart/pro/cross-sync.ts` (crosshair link), `components/chart/chart-terminal.tsx` and
`components/chart/pro/chart-cell.tsx` (wiring). Tests: `tests/xchart-pro-xtemplates.test.ts`.

## 1. What a template holds

A template has format `xchart-workspace-template` and version `1`. Each part is optional, chosen when saving:

| Part | Stored | Default when saving |
|---|---|---|
| Chart type | style id, and its settings for price-axis types (Renko box size, Kagi reversal…) | on |
| Timeframe | main chart timeframe | off: the template then keeps whatever timeframe you are on |
| Indicators | main chart indicators with every setting: inputs, placement, hidden, line styles and histogram colours, fills and zones, precision, timeframe visibility, scale and status-line labels | on |
| Multi-chart layout | grid id and the other charts (symbol, timeframe, type, indicators) | on |
| Linking | symbol link and crosshair link on or off | on |
| Quick toolbar | order and hidden entries | off |
| Drawing styles | per-tool default styles ("Save style as default") | off |

A part that is not included is stored as "keep": applying the template leaves that part of the workspace as it is (for example, linking stays on if it is on now). A chart that shows the same instrument as the main chart is stored as `$main`, so a template saved on RELIANCE and
applied on TCS shows TCS in those charts. Other instruments are stored as they are.

Not stored: drawings (they belong to an instrument; XFreeze keeps them with their values), analytical panels and
data. A template contains no market data, so it never carries prices, volume or OI.

## 2. Validation on load

Every template is checked whenever it is read: from browser storage, from an import file, or when the built-in
preset is applied. Nothing is repaired silently into something else.

- Unknown indicator ids, non-finite or out-of-range inputs, more than 30 indicators, unknown chart types,
  timeframes and grid ids, and grids whose chart count does not match are errors.
- Colours must be hex (`#rgb` to `#rrggbbaa`) or `rgb()`/`rgba()` with plain numbers; any other string (including `url(...)` or script text) is an error.
  Line width 0.5–10, opacity 0–1, dash `solid`/`dashed`/`dotted`, precision 0–8, at most 8 histogram colours, timeframe
  visibility as five true/false values.
- Names are 1–60 characters, descriptions up to 300, without `<` or `>`. A template is at most 60 000 characters and
  at most 30 are kept.
- Quick-toolbar entries and drawing styles for tools this build does not know are dropped with a warning shown in
  the import report; drawing styles are checked by the same function the drawing engine uses.
- A template from a newer format version is refused with a message, not half-read.
- A template is plain data. Nothing in it is executed.

## 3. Versions and migration

Version 1 is the first workspace-template format. Two older shapes are converted on import and reported as converted:

- an indicator template (`{ name, indicators }`) from the indicator templates dialog becomes a template that sets
  only indicators;
- a saved chart (`{ name, setup }`) or a bare chart setup from the Charts menu becomes a template with chart type,
  timeframe, indicators and layout.

Converted entries are validated as version 1 afterwards. The browser store accepts only version 1 entries.

## 4. Preview and apply

Before anything changes, the panel lists what applying the template would do to the current workspace: chart type,
timeframe, indicators added and removed (compared as a multiset, so a second EMA 20 counts), indicator colours, precision, placement or visibility, indicator order (panes stack in that order), settings of the current chart type, chart count and grid,
linking, quick toolbar and drawing styles. Apply is disabled when nothing would change.

Applying sets the layout first (which may change the timeframe), then the main chart type, settings and indicators,
then linking, the quick toolbar and drawing styles (an included drawing-style set replaces the stored one, so defaults saved since are removed). Drawings on the chart are left alone. A template that sets the layout but not the indicators keeps the main chart's indicators with their colours and precision.

## 5. Chart linking

The main chart's header in a multi-chart layout has two toggles, saved with the layout:

- **Symbol**: every other chart shows the main instrument; each keeps its own timeframe, type and indicators. This also applies to an arrangement opened later (a saved chart or a template) while the link is on.
  Picking an instrument in any chart changes the main chart and so all of them. Switching between an NSE instrument
  and a Delta Exchange instrument resets a chart's timeframe to that source's default.
- **Crosshair**: moving over one chart draws a dashed vertical line on the others at the bar that contains the same
  moment. The target bar is the last bar that starts before the source bar ends, so a daily bar maps to its week on
  a weekly chart and a weekly bar to its month. Weeks and months use calendar boundaries (Monday to Sunday, first to last day of the month, UTC, as the weekly
  and monthly bars are built), not fixed 7- or 31-day spans. Nothing is drawn before a chart's first bar or after its last
  bar's period. No horizontal price line is drawn: prices of different instruments or timeframes are not comparable.

A chart engine reports its crosshair on every redraw, including the redraw caused by showing another chart's
crosshair. The link drops repeated values from each chart, so two linked charts cannot keep redrawing each other
(tested). Price-axis chart types (Renko, Kagi, Point & Figure, Line break, Range bars) have no bar per period and neither send
nor show a linked crosshair.

## 6. Built-in multi-timeframe preset

"Multi-timeframe (linked)" puts the main chart on 1D with weekly and monthly charts of the same instrument beside it
(one chart on the left, two stacked on the right), with symbol and crosshair linked. It keeps your chart type and indicators; the
weekly chart has EMA 20 and the monthly EMA 12. It uses end-of-day timeframes only, because NSE intraday bars are not
stored (B.32); on a Delta Exchange instrument it says so and does nothing. The same check runs for every template, however it is applied: if the current instrument's source does not serve a timeframe the template asks for on that instrument, nothing changes and the reason is shown. If a chart asks for a timeframe its data source does not serve (broker data has no monthly bars), that chart says so and draws nothing, instead of drawing another timeframe's bars under the requested label. It is available from Templates, from
Layouts → Multi-timeframe, and in the template list, where it can be previewed and exported but not deleted.

## 7. Storage and limits

Templates are kept in this browser (`txp.xpro.workspaceTemplates.v1`). Export writes one template or all of them as
JSON; Import reads them back with fresh ids, so an import never overwrites an existing template, and a name clash is
resolved by adding "(imported)". Account sync is not built: it would need a new database table and a migration,
which need authorisation.

## 8. Counts

B.67 adds no indicator, strategy, detector, drawing tool or overlay. All counts are unchanged.
