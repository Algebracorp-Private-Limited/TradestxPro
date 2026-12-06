# TradeVision chart specification: quant-engine elements (4.1A.1.5)

The base specification is **`docs/intelligence/tradevision.md` (Phase 4F)**. It covers:
- the declarative chart spec `{ version, instrument, timeframe, window, elements, notes }`;
- element kinds: level, zone, marker, indicator;
- `validateChartSpec`, which treats specs as data and never evaluates them as code;
- deterministic support/resistance and demand/supply annotations;
- rule-based indicator selection;
- grounded AI annotation;
- the scenario engine.

Charts render only through the proprietary XChart engine; XChart is not replaced.

This document specifies how results of the Python quant engine and the derivatives work (4.1A.1.3–4.1A.1.5) appear on TradeVision charts.

**Status (Package 6, 4.1A.4.7): contract revision 1.1 IMPLEMENTED and rendered.**

**Built in `lib/intelligence/tradevision/`:**
- `spec.ts` (`CONTRACT_REVISION = "1.1"`):
  - provenance on every element;
  - the `series` element for precomputed indicator output;
  - the `Analytics` block (regime, volatility, risk, statistical, Greeks, payoff, unavailable) with `validateAnalytics`.
- `quant-elements.ts`: pattern overlays (§2) and analytics from the engine evidence.
- `render.ts`: one renderer for every element kind. It is used by the page and by the XChart browser test.

**Not built yet:**
- Candlestick markers (§3).
- Option-workspace Greek tiles on TradeVision (§4). Strategy AI shows engine Greeks in its own panel instead.

See `QUANT_ENGINE_INTEGRATION_REPORT.md` §3.

## 1. New element sources and provenance

Every element already carries `source` (`engine` | `ai`), a `label` and its `evidence`. The following are added.

**Provenance per element**
- `engine` values: `typescript` (the app's validated engines) or `python-quant-engine`.
- `validation` values: `cross-validated`, `converges` or `unvalidated`, copied from the indicator registry (`GET /v1/indicators`) or the derivatives validation summary.

**Unavailable inputs**
- When the router reports an engine-only analytic as unavailable, the chart shows the reason in the elements table. It never draws a placeholder.

## 2. Chart-pattern overlays (from `POST /v1/patterns/chart`)

| Spec element | Drawn as | From the detection |
|---|---|---|
| `marker` × points | small labelled dots at each swing (`swing high` / `swing low`) | `points[]` |
| `level` role `confirmation` | dashed price line | `confirmationLevel` (both sides for neutral formations) |
| `level` role `invalidation` | red dashed price line | `invalidationLevel` |
| `level` role `target` | dotted line, labelled "measured move" | `target` |
| `zone` (optional) | translucent rectangle from `formation.startBar` to `endBar` | the formation's high/low envelope |

**Rules**
- **Time:** an overlay is anchored at `detectedAt`, the bar its last swing was confirmed. Nothing is drawn earlier, so there is no look-ahead.
- **Status:**
  - `forming` and `confirmed` are drawn;
  - `invalidated` and `expired` appear in the table only;
  - neutral formations show both sides until a breakout sets `direction`.
- **Limits:** at most 3 pattern overlays per chart, the most recent first. Each counts toward the 80-element limit.
- **Label:** "Rule-based pattern; supporting evidence, not a trade signal."

## 3. Candlestick markers (from `POST /v1/patterns/candlestick`)

- **Drawn:** markers above or below the bar, bullish or bearish by `direction`, with the pattern name.
- **Selection:** only those with status `confirmed` within the visible window. Each one's evidence includes its in-sample statistics, labelled as in-sample for this series.
- **Limits:** at most 10 per chart. Off by default, behind a layer toggle.

## 4. Option workspaces: Greeks in rupees

These reuse the Options Agent's `GreekPnl` (`lib/agent/opportunities.ts`) for single options and strategies.
- A table per position, per lot:
  - delta: ₹ for a 1% move;
  - gamma: extra ₹ on a 1% move, and how much delta shifts;
  - theta: ₹ per day;
  - vega: ₹ per IV point.
- Four situations, shown as tiles: +1%, −1%, flat for the hold, IV −2 points.
- Second-order Greeks (vanna, volga, charm and others) are shown only when the quant engine is available, under "Advanced". They are omitted, not estimated, when it is not.
- The payoff chart keeps the scenario engine's curves. Breakevens use the exact solver over [0, ∞) (`/v1/options/payoff`) when the engine is available.

## 5. Indicators

- Indicator elements keep the SDK id. The XChart SDK and the quant engine share ids (`catalog.json`).
- The chart computes indicators in XChart. The engine is used only for the shadow comparison (`QUANT_ENGINE_INTEGRATION.md`), never to replace chart rendering.

## 6. Validation additions to `validateChartSpec`

- New roles: `confirmation`, `invalidation` and `target` for levels; `pattern` for zones.
- A pattern element's `detectedAt` must be within the data window and not after the last bar.
- `engine` must be `typescript` or `python-quant-engine`. `validation` must be one of the registry statuses.
- All existing rules still apply: finite prices within 0.5×–1.5× of the window range, plain-text labels, the element cap, and no evaluation of spec content.

## 7. Flags

Unchanged from Phase 4F:
- Trade-plan elements need `ACTIONABLE_RECOMMENDATIONS`.
- Pattern overlays and Greek tables are analytics. They follow the page's existing flag (`MARKET_ANALYTICS` or `RESEARCH`).
