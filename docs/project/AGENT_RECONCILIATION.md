# Options and Equity Agent reconciliation (4.1A.1.5)

The Options Agent (`lib/agent/engine.ts`) and the Equity Agent (`lib/agent/equity/engine.ts`) were built before the shared indicator library (`lib/ta`) was cross-validated. Each kept private copies of a few indicators. The rest of the app already used `lib/ta`: market scan, equity setup, regime, TradeVision, monitoring and charts.

## Findings

| Item | Options Agent (before) | Equity Agent (before) | Shared, validated (now used by both) |
|---|---|---|---|
| EMA | seeded with the first close | — | `lib/ta` EMA, seeded with the SMA of the first n closes (the XChart, TA-Lib and Python convention) |
| RSI | Wilder; **100 when prices did not move** | Wilder; **100 when prices did not move** | `lib/ta` RSI: neutral 50 when there is no movement |
| ATR | simple mean of the last 14 true ranges | — | `lib/ta` ATR, Wilder's smoothing (as charts and TA-Lib) |
| Normal CDF | uses `lib/options/bs.ts` | private Abramowitz–Stegun approximation (error up to 1.5e-7) | `lib/options/bs.ts` CDF, double precision since 4.1A.1.4 |
| VWAP | session typical-price VWAP | — | unchanged: the same formula as `lib/ta` |
| Option pricing and Greeks | `lib/options/bs.ts` | — | unchanged; cross-checked against QuantLib and Python in CI |

## Effect on the agents' numbers

Measured on 300 random-walk series of 200 five-minute bars:

| Change | Effect |
|---|---|
| EMA seeding | at most 7e-6 relative difference: the warm-up washes out |
| ATR, simple mean to Wilder | median 3.0%, 90th percentile 7.8%, max 15.6% relative difference |
| RSI flat case | only for a series with no price movement at all; 50 instead of 100 |
| CDF | under 1.5e-7 in probabilities |

**What changes in practice:** ATR sets the Options Agent's stop distance, so its plans' stops (and the targets derived from them) shift by a few percent on average. The bias score is unchanged except through the RSI bands, which the flat case never reaches.

## Input hygiene

`lib/ta/clean.ts` `cleanBars` drops bars with a missing, non-finite or non-positive price, or a high below the low. A missing volume becomes 0. It runs at the two places bars enter the app:
- `getBars` (`lib/chart-data.ts`): charts and both agents. The response notice says how many bars were dropped.
- The market scan's bar loader.

This settles the 4.1A.1.3 finding that the engines treat a missing bar differently: no incomplete bar reaches an indicator.

## Tests

`tests/agent-reconciliation.test.ts` checks that:
- the Options Agent's EMA, RSI, ATR and `technicals()` are `lib/ta`'s;
- RSI is 50 on a flat series in both agents;
- `probAbove` uses the shared CDF;
- `cleanBars` keeps and drops the right bars.

## Not changed

The agents' decision rules are unchanged: bias scoring, contract selection, conviction, the equity score, plans and Claude prompts. So are their Telegram behaviour and admin-only gating.
