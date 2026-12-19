# XChart PRO — chart layout and Explain panel

Owner request (follow-up to Phase 4.1B; it gets no new B.xx id): the chart had no space of
its own. Every analysis strip (XGamma, Volume, Patterns, TradeVision and others) rendered
**above** the chart inside a fixed-height viewport column, so each strip a user opened made
the chart shorter. The owner also asked to remove the "AI analysis" block from the charts
page and to have AI explain the stock or index instead.

## Root cause

`ChartTerminal`'s root was `h-[calc(100dvh-53px-64px)]` with `flex-col`, and the chart was the
`flex-1` child sitting after all the strips. Opening strips took height away from the chart. On
a 390×844 phone, with two strips open (Volume intelligence and Candlestick markers), the price
canvas shrank to **107 px**.

## Changes

| Area | Change |
|---|---|
| Layout | The root no longer has a fixed height and the page scrolls. The chart grid gets its own height: `max(420px, 100dvh − chrome)` (desktop: `max(520px, …)`). All strips render **below** the chart. |
| Chart height | A horizontal separator under the chart (`role="separator"`). Drag it with the pointer, or use ArrowUp/ArrowDown (±40 px); double-click resets it. The height is clamped to 320–2400 px and saved per browser (`txp.chart.height.v1`). |
| Sub-panes | Pane separators in the engine (`onPaneResize`) are now enabled in the terminal. Pane sizes persist in the saved layout (`paneSizes`), sanitised on load: at most 40 entries, a safe key pattern, and finite positive values. |
| Charts page | `AiAnalysisFromUrl` removed; the page renders only the terminal. |
| Explain panel | A new collapsible panel, the first item below the chart. |

## Explain panel (`/api/charts/explain`)

Applies to cash equities (`NSE:`) and indices (`NSEIDX:`), on completed end-of-day bars only
(today's bar is excluded by `completedCount`). The panel requires `MARKET_ANALYTICS` and is
rate-limited.

* **Movement:** close-to-close change over 1 session, 1 week, 1 month, 3 months and 1 year,
  plus the position in the 52-week range.
* **Trend and setup:** reuses `analyzeEquity` (no new engine). Entry, stop and targets are
  shown **only** when the existing `gate()` marks them actionable; otherwise the reasons
  (e.g. NO TRADE, stale data, restricted) are shown.
* **Price range (in place of a "confidence interval"):** historical-volatility ranges
  `close × exp(±z·σ·√h)` from the last 60 daily returns, for 5 and 20 sessions at 68% and 90%.
  Each row shows its **observed back-tested coverage**: how often past ranges built the same
  way, causally, actually held. These ranges are not forecasts and not probabilities of profit.
* **Explain with AI:** optional and only on click. The AI uses the registered prompt
  `xchart.explain@1`, is grounded in the computed facts and checked with `checkGrounded`. If AI
  is unavailable or not permitted, the panel falls back to a deterministic text. No AI request
  is made automatically.

## Measurements (synthetic fixture, two strips open)

| Viewport | Price canvas before | After |
|---|---|---|
| Desktop 1440×900 | 546 px | 730 px |
| Mobile 390×844 | 107 px | 610 px |

## Tests

`tests/xchart-pro-explain.test.ts` covers:

* the movement maths;
* the range formula;
* coverage close to nominal on normal returns, plus an exact brute-force coverage check;
* deterministic text and plan gating, with no probability wording;
* layout source checks: no fixed root height, strips after the chart, the separator, `paneSizes`
  wiring, and no AI analysis block on the charts page.
