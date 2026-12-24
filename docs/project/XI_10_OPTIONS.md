# XI.10 — Options intelligence (Options Agent upgrade)

Owner-only page `/agent/xintelligence/options?symbol=&horizon=positional|intraday`, API `GET /api/agent/xintelligence/options`.
Linked from the existing Options Agent (`/agent`), which is retained unchanged, as is the manual contract analysis (`/agent/contract`).
Research only: no order path; live execution stays disabled.

## Audit: reused, not rebuilt
| Need | Existing module |
|---|---|
| LTP, bid/ask, spread, OI, OI change, volume, IV (broker or implied), Greeks, intrinsic/extrinsic, moneyness, time to expiry | `lib/intelligence/options/contract.ts` `metrics()` |
| Contract view (direction, delta band, decay, IV vs ATM, liquidity) | `quickView()` |
| Buy plan (premium entry/stop/targets repriced at underlying levels, sizing, costs) and sell plan with disclosures | `analyzeContract()` |
| PCR, OI walls, max pain, skew, expected move, term structure | `chain-analytics.ts` via `ctx.chainAnalytics()` |
| Multi-leg ranking with expiry payoffs, net Greeks, liquidity | `strategy/evaluate.ts` via `ctx.strategyRanking("defined-risk")` |
| Pricing, Greeks, Vanna/Charm | `lib/options/bs.ts`, `options/pricing.ts` (Black-76 when the chain has a forward) |
| Directional confirmation | XI.06 `profileResearch()` (intraday or swing profile) |
| Futures context | XI.09 `contractRows()` |
| Payoff chart | `components/intelligence/fo-detail.tsx` `PayoffChart` (extended with an optional pre-expiry line) |

No new pricing, strategy or market-data engine was written.

## New
- **Contract selection** across the near and next expiries and ±5 strikes of ATM for CE and PE. Score = contract view × target feasibility (implied ±1σ move to expiry against the move to breakeven: feasible ≥ 1.2×, stretched ≥ 0.8×, unlikely below) × liquidity (no OI and no volume excludes). Ties go to the lower premium per lot. The page states why the selection is not the nearest expiry or not ATM.
- **Recommendation** A (underlying: price, trigger, zone, invalidation/stop, T1–T3 at 1.5/2.5/3.5 ATR), B (exact `NFO:OPT:…` id, strike, side, expiry, days, lot, premium, bid/ask, entry range, premium stop, T1, T2, trailing stop, time exit), C (max risk, loss at stop, profits, R:R, breakeven, worthless condition, intrinsic/extrinsic, pre-expiry value, costs, slippage, lots, capital).
- **Status**: qualified only when the engine buy plan is ENTER or WAIT, the profile agrees in direction and the target is not unlikely. End-of-day chains are watched at most; blocked data is never qualified; levels hide unless actionable.
- **Greeks** per unit, per lot, per position: Delta, Gamma, Theta, Vega, Rho, plus Vanna, Charm (closed form) and Vomma, Speed (finite differences of the engine's Greeks), each explained, each labelled broker or model.
- **Scenarios**: underlying ±1%/±2%, IV ±5 points, 1 and 3 days of decay, and combined cases, repriced with the model the IV came from.
- **Payoff**: expiry payoff (green profit, red loss) and the theoretical value today as a separate dashed purple line, for the selected option and the top strategies.
- **Selling**: the engine's sell analysis for the ~0.25-delta call and put — analysis only. Autonomous multi-leg research is limited to validated defined-risk structures.
- **Four views**: underlying XChart, futures intelligence, option contract chart (derivatives page), payoff/scenarios on the page. Chart overlays remain off by default.

## Limitations
- IV rank and IV percentile are not shown: the platform keeps no implied-volatility history yet.
- End-of-day (bhavcopy) chains have no bid/ask or depth; IV and Greeks are then model values and slippage is not estimated.
- Margin for option selling is not available from any configured source.
- Scenario and pre-expiry values are theoretical (constant rate, no dividend), not quotes.
- Scores rank candidates; they are not probabilities of profit.
