# XChart multi-chart layouts and saved charts (added with B.31)

The owner asked for these during B.31. The complete XTemplates workspace manager stays planned in B.67; this is the
part that is useful now.

## What a user can do

| Action | Where | Notes |
|---|---|---|
| Start a new chart | Charts ▾ → New chart | One chart with the default indicators; unsaved until named. |
| Add charts | Charts ▾ → Add chart to this layout | Up to 4. A new chart copies the main chart's symbol and timeframe, without indicators. |
| Arrange them | Charts ▾ → Layout | 2 charts: side by side or stacked. 3 charts: one left with two stacked on the right, or one on top with two side by side below. 4 charts: 2 × 2. |
| Delete a chart | ✕ on the chart's header | Deleting chart 1 makes the next chart the main chart. The last chart cannot be deleted. |
| Make a chart the main chart | "Main" on its header | The main chart carries drawings, studies, strategies and the analytical panels. |
| Name and save | Charts ▾ → Name → Save / Save as new | Names are 1–60 characters and unique per user, ignoring case. Up to 50 saved charts. |
| Reopen or delete a saved chart | Charts ▾ → Saved charts | Listed by name with a summary of their charts. Deleting asks for a second click. |

Every chart has its own symbol, timeframe, chart type and indicators. Every pane of every chart, the price pane and each
indicator pane, has its own **log** and **auto** price scale (log is offered only when every visible value is positive;
see `XCHART_CORE_VALIDATION_METHODOLOGY.md` §4).

## Stretching both axes

| Axis | Stretch | Move | Back to automatic |
|---|---|---|---|
| Price (vertical), any pane | Drag or scroll the pane's price axis | Drag inside the pane up or down | Double-click the price axis, or press **auto** |
| Time (horizontal) | Drag the time axis left or right; scroll over it | Drag the chart left or right | Double-click the time axis (fits all bars) |

Dragging inside an indicator pane moves only that pane's scale; the main price scale is not touched.

## Storage

* Saved to the user's account when migration `012-saved-charts` is applied (`saved_charts` table, one row per user and
  chart, unique lower-cased name per user). Until then charts are kept in this browser only, and the menu says so.
  Charts made in the browser are uploaded once when the account store becomes available, skipping name clashes.
* The migration was applied only to local scratch databases for tests. **Production needs the owner's authorisation.**
* A saved chart holds only declarative settings: symbols, timeframes, chart types and indicator parameters, validated by
  `checkSetup` / `checkSavedChart` (`lib/xchart-pro/chart-grid.ts`) on every read and write. Unknown keys are dropped
  and invalid values are rejected. No market data, drawings (they sync separately, B.16) or code are stored.
* API: `GET/PUT/DELETE /api/charts/saved`, signed-in users only, own rows only, 60 requests per minute.

## Limits

* Additional charts use time-based chart types; price-based types (Renko, Kagi, point and figure, ...) stay on the main
  chart.
* Crosshair and symbol linking between charts is not included (B.67).
* Extra charts do not carry drawings or analytical overlays; use "Main" to move a chart into the main position.
