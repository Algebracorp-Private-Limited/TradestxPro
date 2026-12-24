# XI.17: Opportunity scoring and XRisk

The page is owner-only, at `/agent/xintelligence/xrisk`. The API is `GET/POST /api/agent/xintelligence/xrisk`.

## Audit

| Found | Decision |
|---|---|
| `lib/intelligence/scoring.ts`: a generic weighted score. | Kept. XI.17 adds versioned models per trading category (`opportunity-score.ts`). |
| `risk/sizing.ts` `sizePosition`: risk, capital and lot constraints. | Reused for all XRisk sizing. |
| `xchart-pro/risk/xrisk.ts` (B.25): the chart planner (stops, targets, worst gap). | Reused (`worstGap`). |
| `xchart-pro/risk/portfolio.ts`: VaR/ES, limits and journal for paper portfolios. | Unchanged. Its scope is paper-portfolio tail risk; XI.17 checks one proposed trade against the owner's budget. |
| Scan config (`maxRiskPerTrade`, `maxPositions`…). | It is per scan, so the owner's standing budget is stored in `agent_settings.settings.xrisk`, an existing table. **No migration.** |

## Scoring

There are eight models, each summing to 100 points and versioned `model@version`:
- **futures:** the programme's proposed directional weighting: technical 25, futures 15, OI/positioning 15, volume 10, volatility/suitability 10, reward-to-risk and contract quality 15, regime/sector 10.
- long-term equity
- intraday equity
- scalping
- options
- commodity
- forex
- crypto

Each component is a 0–1 value with a stated reason, built from measured evidence only: the XI.06 groups, the futures engine status, price/OI positioning, ATR suitability, reward-to-risk and the regime.

Bands:
- 90+ exceptional
- 80–89 qualified
- 70–79 awaiting confirmation
- 60–69 developing
- below 60 weak

**Research blocked** applies when verification blocks the data, the data is stale or invalid, or more than 30 points have no data.

Caps:
- **A high score never bypasses risk.** A trade XRisk blocks shows as blocked. A trade XRisk reduces cannot rank above "awaiting".
- Points alone never qualify a setup the agent has not qualified.

The weights are initial research parameters. They are **not calibrated and not a probability of profit** (`calibrated: false` on every result). Calibration needs historical validation and paper trading.

## XRisk

XRisk sizes the trade from the owner's budget and the contract's verified lot. Futures margin has no verified source, so capital per unit is the full notional. That is conservative, and the margin check shows *unavailable*.

It reports four losses separately:
- **loss at the stop**, also with slippage;
- **loss on the worst historical gap** (250 sessions) beyond the stop;
- **maximum theoretical loss**: full value when long; unbounded for short or short-option positions; the sum of the legs' defined maximum losses for a multi-leg strategy;
- **minimum size** (one lot) for reference, when the budget allows none.

Checks by level:
- **Position:** size, risk per trade, gap, maximum loss, liquidity, spread, margin, leverage, events.
- **Strategy:** every leg's risk is defined.
- **Portfolio:** allocation, exposure, number of positions, sector concentration, correlated holdings (60-session ρ), daily and weekly loss limits. Loss limits use realised P&L from `agent_stock_positions` and `agent_positions` plus the trade's loss at the stop.

A missing input makes a check **unavailable**, never a pass.

Verdict:
- *blocked* on any hard fail: size, loss limits, positions, liquidity, spread, undefined-risk legs, leverage, margin, exposure, allocation;
- *reduce* on other fails or on risk, gap, concentration or correlation warnings;
- otherwise *approved*.

Nothing places an order.

## Live check (local, EOD data)

| Underlying | Scores | XRisk |
|---|---|---|
| NIFTY | 76 and 79 | blocked: under the default budget (₹5,000 risk, ₹1 lakh capital), one lot's planned risk and notional exceed the limits; shown as the minimum size. |
| RELIANCE | 68 and 64, SHORT | blocked |
| HDFCBANK | 89 and 79 | blocked |

The futures engine is WATCHLIST on end-of-day data, so no setup is qualified.
