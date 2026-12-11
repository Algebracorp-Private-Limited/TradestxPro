# XRisk entry, exit and stop-loss planner — methodology (B.25)

| Part | File |
|---|---|
| Calculations | `lib/xchart-pro/risk/xrisk.ts` |
| Planner strip | `components/chart/pro/xrisk-panel.tsx` |
| Terminal wiring (action `xrisk`, Bottom panel → Risk Simulator) | `components/chart/chart-terminal.tsx`, `lib/xchart-pro/workspace.ts` |
| Tests | `tests/xchart-pro-xrisk.test.ts` |

The planner is a **research tool**. It places no order, connects to no broker and does not change any regulatory
feature flag. A stop-loss is a price level, **not a guaranteed exit price**: prices can open beyond it.

## 1. Reused code (no second engine)

| Need | Reused from |
|---|---|
| ATR, confirmed swing pivots | `lib/xchart-pro/analytics/core.ts` (`atrAt`, `pivots`; a pivot is used only after its confirmation bar) |
| Quantity, lots, money risk and reward, ticks | `lib/xchart-sdk/drawings/risk.ts` `positionSizing` — the same function as the Long/Short position drawings |
| Bar-by-bar outcome (target, stop, gap fill, ambiguous bar, time exit) | `positionOutcome` in the same file |
| Brokerage, taxes and fees | `lib/intelligence/risk/costs.ts` `estimateCosts` (dated statutory schedule) |
| Relative volume | B.23 `relativeVolume` |
| Price/OI combination | B.24 summary (Futures AI `priceOiPattern`) |
| 95% interval | `wilson` in `lib/intelligence/backtest/stats.ts` |

## 2. As-of bar and causality

The plan is computed at the **last completed bar** (`completedCount`; a forming bar is excluded). Every input — ATR,
pivots, relative volume, the gap scan and the rule history — uses bars up to that bar only. A test changes later bars
and checks the plan is identical.

## 3. Entry

- Entry price: the user's price, or the last completed close.
- Entry zone: entry ± 0.25 × ATR(14) (a tolerance band, not a forecast).
- Entry confirmation: a completed bar closing beyond the last bar's high (long) or low (short), or the entry if
  further. Invalidation: a close beyond the stop before entry.

## 4. Stop-loss methods

| Method | Rule |
|---|---|
| ATR | entry ∓ k × ATR(14) (default k = 2) |
| Swing | latest confirmed swing low (long) / high (short) beyond the entry, ∓ buffer × ATR (default 0.1) |
| Percent | entry × (1 ∓ x%), 0 < x < 50 |
| Manual | the user's price; must be below the entry for a long and above for a short |

An impossible stop (wrong side, no swing, too few bars for ATR) returns `invalid` with the reason; no level is invented.

## 5. Targets, trailing stop and time exit

- **R multiples:** entry ± m × risk per unit (default 1R, 2R, 3R).
- **Structure:** the next confirmed swing highs (long) / lows (short) beyond the entry, nearest first; a missing level
  falls back to its R multiple and says so.
- **Manual:** three prices on the correct side replace the computed targets.
- **Trailing stop:** chandelier rule — highest high (long) / lowest low (short) since entry ∓ k × ATR (default 3),
  moving only in the trade's favour. At planning time the extreme is the entry, so the initial level is shown.
- **Time exit:** after N bars (default 20) if neither level is reached.

## 6. Sizing, costs and margin

- Quantity: explicit quantity, else floor(account × risk% / risk per unit / lot) × lot (`positionSizing`).
- Costs: with a cost segment (equity delivery, equity intraday, futures), a round trip at the entry and at each exit
  level is estimated with the dated schedule. Without a schedule for the date the estimate is omitted, not guessed.
- Money at risk = quantity × risk per unit + estimated costs at the stop. Planned risk is **not** the maximum loss
  (gaps).
- Margin: **not shown**. There is no verified margin source per instrument.

## 7. Confirmations

| Name | Rule | When unavailable |
|---|---|---|
| Volume | relative volume of the last completed bar ≥ 1.5× | the series has no volume or too little history |
| Open interest | latest session's combination agrees with the side (long: long build-up or short covering; short: short build-up or long unwinding) | OI off, intraday, non-F&O symbol |
| Order flow | — | always: needs classified trades (B.34–B.36) |
| Liquidity | — | always: needs recorded market depth (B.40); the B.39 DOM shows the current book only |

Confirmations are labels, not scores. The price/OI combination describes price and OI changes, not who traded.

## 8. Rule history

At each past bar (up to 500 bars back, with the whole exit window known), the same stop rule and target 1 are set
at that bar's close (a manual stop replays the same distance as a percent of each past entry) and `positionOutcome` decides target first, stop first (and whether the stop gapped), both in one
bar (ambiguous) or time exit. The planner reports counts and the target-first share of decided cases with a 95%
Wilson interval. Samples overlap and are not independent: this is **observed history, not a probability of profit**,
and no confidence score is derived from it.

## 9. Worst gap

The largest adverse open-versus-previous-close gap in the last 250 bars, as a reminder that stops can be gapped.

## 10. Chart integration

- **Draw on chart** adds a Long/Short position drawing (entry, target 1, stop; spanning the time-exit horizon, with
  the plan's sizing settings and estimated stop costs) and horizontal rays for targets 2 and 3 and the initial
  trailing stop, as one undo step.
- The planner stays **linked** to the position drawing: moving its entry, stop or target recalculates the plan
  (`planFromPosition`). **Use selected position** links any selected Long/Short position drawing.
- The drawing itself already recalculates sizing and the outcome when moved (B.12).

## 11. Limitations

- No margin, no slippage model beyond gap fills, no partial fills or liquidity check.
- One position at a time; portfolio risk is B.65.
- Intraday OI and order-flow confirmations depend on data not integrated.
