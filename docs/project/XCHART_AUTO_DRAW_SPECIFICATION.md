# Auto Draw specification (S.05)

Auto Draw is the menu of automatic analytical drawings required by Addendum D. It adds no detector and no drawing
engine: every entry either runs an analytical engine that already exists in XChart PRO and draws its output with
the existing drawing primitives, or switches on the chart module that already owns that drawing. It corrects the
discoverability of B.04–B.07 (automatic tools reachable only one at a time from the drawing rail) and brings in the
B.11, B.23, B.24, B.41, B.44, B.52 and B.57 engines.

Code: `lib/xchart-pro/autodraw/catalog.ts` (entries), `lib/xchart-pro/autodraw/settings.ts` (saved settings, label
plan), `components/chart/pro/use-auto-draw.ts` (chart layer), `components/chart/pro/auto-draw-panel.tsx` (menu).
Tests: `tests/xchart-pro-auto-draw.test.ts`.

## Principles

- **Reuse.** Seven entries return exactly what the existing automatic tools return (tested for equality). The
  others are configurations of existing engines: the B.04 swing trendline, the B.05 channel fitter, the shared
  swing-pivot engine, the B.23 volume profile, the B.11 anchored-VWAP tool, B.04 zone clustering and B.41 sweeps.
  Drawings go through the SDK `DrawingManager` and its registered tools, so an Auto Draw Fibonacci or pitchfork is
  rendered by the same code as a hand-drawn one. The automatic-tool and overlay counts in the register are
  unchanged.
- **Completed bars only.** Each generator reads `bars[0..asOf]`, where `asOf` is the last completed bar of the
  chart's timeframe. No anchor lies after `asOf`, a forming bar never changes a drawing, and output at bar i is
  identical whether or not later bars exist (tested at three evaluation bars for every entry).
- **Explicit unavailability.** An entry whose data is missing (volume on an index, OI intraday, an option chain the
  instrument does not have) says why and draws nothing; nothing is estimated in its place.
- **Not advice.** Drawings are constructions from past data. None is a forecast, a probability, a target or an
  instruction to trade. Gamma levels are modelled; OI shows contracts outstanding, not who holds them or dealer
  positioning; liquidity zones are where stops are conventionally assumed, not observed orders.
- **No code execution.** Entries are a fixed catalogue; settings are sanitised data (ids and booleans).

## Entries

| Entry | Mechanism | Engine reused | Data | Method |
| --- | --- | --- | --- | --- |
| Automatic trendlines | drawing | B.04 #11 automatic swing trendline | OHLC | Most recent confirmed swing pivot paired with the nearest of its five predecessors such that no close between them is beyond the line by more than 0.25×ATR; support and resistance; extended right |
| Support and resistance | drawing | B.04 #12–13 zones | OHLC | Clusters of ≥ 2 confirmed swing pivots within 2× tolerance (0.5×ATR); the six nearest the close |
| Supply and demand zones | drawing | B.04 #14–15 zones | OHLC | Base of 1–5 bars with range ≤ 0.6×ATR followed by an impulse with body ≥ 1.5×ATR; tested on return; invalidated by a close through the base |
| Breakout levels | drawing | Swing-pivot engine (`pivots`) | OHLC | Latest confirmed swing high (breakout level) and swing low (breakdown level), each with the first completed close beyond it, if any |
| Parallel channels | drawing | B.04 #11 swing trendline + parallel-channel primitive | OHLC | Base line = the swing trendline whose second anchor is more recent; parallel line through the most extreme opposite price since the first anchor (so every bar since then lies inside) |
| Regression channels | drawing | B.05 channel fitter (regression) | OHLC | OLS of close on bar index over the last 100 completed bars, ±2 population σ of residuals; R² is in-sample fit only |
| Automatic Fibonacci retracement | drawing | B.06 #12 | OHLC | Last swing of an alternating sequence of pivots confirmed 3 bars later, legs ≥ 2×ATR(14) |
| Automatic Fibonacci extension | drawing | B.06 #13 | OHLC | C + (B − A)·r on the last three alternating confirmed pivots |
| Fibonacci confluence | drawing | B.06 #15 cluster zones | OHLC | Retracements (38.2–78.6%) of the last 6 swings and extensions (100–161.8%) clustered within 0.3×ATR; ≥ 3 levels from ≥ 2 swings |
| Automatic Pitchfork | drawing | B.07 #5 | OHLC | Andrews median from A through the midpoint of B–C; anchors as for Fibonacci |
| Volume profile levels | drawing | B.23 volume profile | OHLC + volume (≥ 80% of bars) | POC, VAH and VAL (70%) of the last 250 completed bars in 50 rows; bar volume spread evenly over the bar's range |
| Anchored VWAP | drawing | B.11 anchored-VWAP tool | OHLC + volume since the anchor | Anchored at the most recent confirmed swing pivot (5 bars each side); VWAP of typical price ± 1 volume-weighted σ |
| Liquidity zones | drawing | Swing-pivot engine with the B.04 clustering tolerance + B.41 stop-run sweeps | OHLC | Clusters of ≥ 2 swing highs only (buy-side) or ≥ 2 swing lows only (sell-side), never mixed, not closed through by more than 0.25×ATR; and the last three confirmed sweeps |
| OI concentration zones | module | B.24 XInterest strike profile | End-of-day F&O OI by strike (daily or longer charts) | Call and put OI by strike drawn at strike prices |
| Gamma Exposure levels | module | B.44 XGamma levels | Option chain with model Greeks | Call wall, put wall and gamma flip with its uncertainty band, under a stated sign scenario |
| XSmart Zones | module | B.57 XSmart Zones | OHLC (+ volume for its VWAP and profile factors) | Merged multi-factor zones with factors, formation, documented 0–100 rank (not a probability), lifecycle |
| XFrame levels | module | B.52 XFrame | OHLC | Per completed period: value area, open location, acceptance or rejection, value migration |

Each entry's information view (ⓘ) shows the engine, the data it needs, the methodology, what it does not mean, the
minimum number of completed bars, the bar it was computed at, and from the latest run the engine's own methodology,
evidence, invalidation rule and any unavailable reason.

## Display

- Drawing entries are drawn by a view-only `DrawingManager` (`autodraw/host.ts`) whose host holds the completed bars only, so render-time primitives such as anchored VWAP never read the forming bar. They are not part of the
  user's drawing list, are not selectable and are not saved with the layout. **Copy as drawings** adds editable
  copies through the normal drawing engine (subject to the 500-drawing limit); the copies stay fixed. An anchored VWAP is copied as the same B.05 VWAP
  channel calculation bounded at the evaluation bar, because the anchored-VWAP tool always extends to the last loaded bar.
- Module entries switch the module on (XInterest with the OI strike profile, XGamma in gamma-exposure view); the
  module's own strip shows its settings and data status. Closing the module from its strip removes the entry from
  the Auto Draw selection, so the saved configuration matches the chart.
  Hiding a module entry (or Hide all) withholds that module's layer and markers while the module keeps computing.
  When another instrument opens, modules selected only by the previous configuration are switched off.
- Price-based chart types (Renko, Kagi, point and figure, line break) have no time axis, so Auto Draw is withheld
  there with that reason.
- Labels of level drawings (horizontal levels and zones) are de-overlapped on every frame (`labelPlan`): a label
  closer than 13 px vertically to a higher-priority label in the same horizontal span is not drawn; the line stays.
  Fibonacci, channel and pitchfork tools keep their own level-label layout (as when drawn by hand). Labels can be
  switched off altogether; this also removes the text labels and markers of module entries selected in Auto Draw
  (XGamma strike, wall and flip labels, the XInterest max-pain label, XSmart Zones and XFrame markers) while their
  lines, bars and zones stay.

## Settings (Addendum F)

Stored in this browser under `txp.xpro.autodraw.v1`, apart from saved layouts (`txp.layout.*`) and server-saved
charts, which are never modified. Everything read back is sanitised (unknown ids dropped, hidden entries limited to
selected ones, at most 200 per-instrument overrides, symbol keys validated).

| Setting | Meaning |
| --- | --- |
| Selected entries | Computed and drawn |
| Hidden entries | Still computed (status and information stay current) but not drawn |
| Hide all | Hides every Auto Draw drawing, including module layers selected here, without switching anything off |
| Labels | Text labels on Auto Draw drawings |
| Scope | One configuration for all instruments; **Keep for SYMBOL only** creates a per-instrument override; **Apply to all instruments** makes the current one shared and removes overrides; **Use shared settings** drops this instrument's override; **Restore defaults** resets the configuration in force |

Settings carry no timeframe: they apply on every timeframe. An entry that cannot run on the current timeframe or
data (for example OI concentration on an intraday chart, volume entries on an index) shows the reason and keeps
its selection for timeframes where it can run.

## Limitations

- Settings live in each user's browser; server-saved charts do not carry them yet.
- Volume entries need traded volume; NSE indices have none.
- OI concentration uses end-of-day bhavcopy OI and shows the latest stored session only.
- Gamma Exposure levels need an option chain for the underlying; they are modelled from OI and IV.
- Liquidity zones are read from bars; order-book depth (B.33/B.40) is not integrated.
- No entry has historical performance statistics; sending drawings to alerts and backtests is S.06.
