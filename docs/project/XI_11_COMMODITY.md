# XI.11 — Commodity intelligence agent

Owner-only page: `/agent/xintelligence/commodity` · API: `GET /api/agent/xintelligence/commodity?symbol=GOLD`.
Research only: no order path.

## Audit (before building)

| Area | Found | Decision |
|---|---|---|
| MCX market data | None. The XI.02 provider matrix lists Dhan, ICICI, Angel and Kotak as offering MCX, but no adapter call, instrument master or session calendar exists. | Build the engine on a pluggable feed; report the gap instead of estimating. |
| Futures maths | `futures/analyze.ts` (ATR plan), `xi/futures-positioning.ts` (price/OI matrix), `risk/sizing.ts`. | Reused. The ATR plan rule was moved into `atrPlan()` so the futures engine and the asset agents share one rule. |
| Technical research | XI.06 `analyzeFrame` / `combineProfile`. | Reused on the commodity's own bars (`technicalOnBars`). |
| Withholding | `redact.ts` (XI.08–XI.10). | Reused. |
| Orchestrator | XI.04 `commodity` agent was "not built". | Now reports the register's gaps (`sourceGap`). |

## What the agent provides

- Catalogue: gold, silver, crude oil, natural gas, copper, aluminium, zinc, lead, nickel, cotton, mentha oil. Lot sizes and ticks come from the instrument master only.
- Futures curve per expiry: basis to spot, annualised carry and spread; shape (contango, backwardation, flat, mixed).
- Open interest and positioning per contract (an inference, not proof of intention), rollover share, volume.
- Realised volatility and ATR; seasonality from at least 3 years of complete months (flagged as weak evidence).
- XI.06 swing and positional profiles on the contract's bars; a conditional plan (entry, zone, stop, two targets, trailing), per-lot P&L, sizing within the risk limits.
- Margin only when the feed supplies it from a broker or exchange; otherwise "not verified".
- Macro drivers (global benchmark, Dollar Index, rates, USD/INR, inventories, supply, weather, industrial demand, events): each "not configured" until a licensed source supplies it.

## Gates

- A plan qualifies only when the profile qualifies a direction, prices are real-time or delayed by at most 5 minutes, and positioning does not oppose it.
- `ACTIONABLE_RECOMMENDATIONS` off, or verification blocking: levels and the narrative that restates them are withheld.
- `PERSONALIZED_RECOMMENDATIONS` off: sizing is withheld.

## Limitations and owner actions

- No MCX source: the page shows the gap. Integrating one needs a broker adapter call for the MCX segment, an MCX instrument master (contract months, lot sizes, tick sizes, tender periods) and the MCX session calendar.
- Commodity transaction tax and exchange charges are not modelled; per-lot P&L is gross.
- XChart has no MCX series yet.
