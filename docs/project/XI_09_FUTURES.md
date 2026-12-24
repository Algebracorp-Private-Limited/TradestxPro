# XI.09 — Futures intelligence agent

Owner-only, research only. Page: `/agent/xintelligence/futures?symbol=` (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY or an F&O stock). API: `GET /api/agent/xintelligence/futures?symbol=` (`adminHandler`).

## Reused, not rebuilt

| Part | Engine |
|---|---|
| Basis, annualised carry, roll spread, conditional plan (entry trigger, stop, T1, T2), sizing, costs | `futures/analyze.ts` `analyzeFutures` (shared `ctx.futuresAnalysis()`) |
| Directional confirmation | XI.06 swing and positional profiles of the underlying |
| Technical structure, support and resistance | XI.06 daily readings of the underlying |
| Verification | XI.04 `verify` |

## Added

- **Positioning matrix** per expiry and in aggregate (`futures-positioning.ts`): price up + OI up = long buildup; down + up = short buildup; up + down = short covering; down + down = long unwinding. Shown as an inference, never as proof of who traded.
- **Rollover**: share of futures OI beyond the near month. The previous rollover is not stored, so its pace is not compared.
- **Basis expansion or contraction** against the previous session (previous futures close minus the underlying's previous close), with sign flips called out.
- **Per-lot figures**: notional, loss at stop, profit at T1 and T2, round-trip costs for one lot, lots within the risk limit.
- **Reversal conditions** and **risk notes** for every plan.
- **Integration**: the XI.04 Futures agent adds positioning and rollover lines; the Options agent adds the futures basis and positioning beside the chain; the XI.08 Equity page shows a futures panel for F&O stocks.

## Qualification

Qualified only when the futures engine has a plan (ENTER IF CONFIRMED or WAIT FOR CONFIRMATION), the horizon's profile qualifies the same direction, the session's positioning is not an opposing buildup, and the near month has more than three days left. End-of-day prices keep the engine on WATCHLIST, so plans from the NSE bhavcopy are watched, never qualified. Blocked data never qualifies; levels are hidden unless actionable output is on.

## Limitations

- **Margin**: no SPAN or exposure margin source is configured, so required margin is never shown or estimated. Notional is not margin.
- **Futures history**: `fo_futures` holds the latest session, so futures support and resistance are the underlying's levels shifted by the current basis, and there is no futures chart history beyond what a connected broker serves (the derivatives page links each contract's chart).
- Bid, ask and depth need a broker quote.
