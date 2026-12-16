# XChart PRO: XGamma Institutional methodology (B.64)

| | |
|---|---|
| **Module** | `lib/xchart-pro/gamma/institutional.ts` (version `xgamma-institutional-1`) |
| **UI** | `components/chart/pro/xgamma-institutional-panel.tsx`. Open it from Advanced Studies → XGamma Institutional (action `xgamma-inst`). |
| **Tests** | `tests/xchart-pro-xgamma-institutional.test.ts` |
| **Independent reference** | `services/quant-engine/validation/xgamma_institutional.py` writes `tests/fixtures/xgamma-institutional-quantlib.json` |
| **Builds on** | B.42/B.43 `greekExposure` and `modelEvaluator`, B.62 `contractGreeks` |

XGamma Institutional is an original research view built only from the platform's existing engines. It adds no pricing model, and it does not reproduce any competitor's calculations, layout or wording.

Every market figure is **modelled** from public open interest and implied volatility:

- OI does not show who is long or short.
- A signed figure is a scenario under a stated assumption about the side opposite public OI. It is not anyone's actual positioning.
- The sign of an exposure is not a direction: positive gamma is not bullish and negative gamma is not bearish.

## Units

These are the B.42/B.43 units, per contract, with OI as a quantity of the underlying:

| Greek | Formula | Unit |
|---|---|---|
| Gamma | Γ·OI·S²·1% | INR per 1% move |
| Delta | Δ·OI·S | INR of delta notional |
| Vanna | vanna·OI·S | per vol point |
| Charm | charm·OI·S | per calendar day |
| Vega | vega·OI | INR per vol point |

## 1. Term structure across expiries

The panel loads the chain for each expiry the provider lists, up to six (nearest first), with one analyze request per expiry.

For each expiry and Greek, `termStructure` keeps the **unsigned** call part C and put part P. Each Greek keeps its own sign, so put delta is negative.

- **Days.** Calendar days to 15:30 IST on the expiry, at the valuation time.
- **Coverage.** The share of OI whose contract has a usable Greek.
- **Aggregate.** C and P summed over the expiries. Each expiry is evaluated at its own time to expiry.
- **Roll-off.** For the selected Greek, the share of |C| + |P| that expires at each expiry, and cumulatively.
- **Spot check.** If the expiries' spot prices differ by more than 0.5%, a note says they were not observed at the same moment.
- **Inputs.** Duplicate expiries are ignored. Expiries beyond six are listed as not included. Chains for different underlyings are refused.

## 2. Sign sensitivity

Any sign scenario's total is s_call·C + s_put·P, with s = ±1 (`SIGN_SCENARIOS`). The panel shows every scenario side by side for each Greek.

`signDependent` is true when the signed scenarios disagree on the sign of the total. In that case the model cannot say which side of zero the market is on, and the panel says so.

The test checks every scenario total against `greekExposure` run under that scenario.

## 3. Strike totals across expiries

`strikeAggregate` sums the selected Greek's per-strike exposure across the expiries, under the chosen scenario. It keeps each expiry's part. The panel lists the 12 strikes with the largest absolute total.

## 4. Your positions beside the modelled market

The user enters option positions: expiry, strike, call or put, and lots. Lots are converted to a quantity of the underlying with the chain's lot size. Long positions are positive and short positions are negative.

Positions are stored only in this browser (`txp.xpro.gammaPositions.v1`). Each entry is validated strictly: allowed keys only, a valid date, a positive strike, CE or PE, a non-zero whole quantity, and at most 50 positions. Nothing is sent to a broker, and no order can be placed from this panel.

- **Greeks.** `positionExposure` prices each position with `contractGreeks` on the matching chain, at its spot and valuation time. Broker Greeks are used where supplied, otherwise BSM on the contract's IV. Exposure is in the same units as the market.
- **Known sign.** Unlike the market figures, the sign of the user's own positions is known.
- **Share of OI.** |quantity| ÷ the contract's observed OI. It says nothing about who holds the rest.
- **Unpriced positions.** A position whose expiry is not loaded, whose contract is not in the chain, or which has no IV and no broker Greeks is shown with the reason and left out of the totals.
- **Spot profile.** `profileComparison` re-prices the positions and the modelled market at spot ±8% (sticky strike: each contract's IV and time to expiry held fixed). The two lines are drawn each scaled to its own maximum, because their sizes differ by orders of magnitude.

## Validation against QuantLib

The fixture is a synthetic NIFTY-like chain:

- three expiries (3, 17 and 45 calendar days);
- strikes 22,000 to 26,000 every 250, which is 102 contracts;
- a put-skewed smile and deterministic OI;
- spot 24,000, r = 6.5%, q = 0.

QuantLib computes each contract's analytic BSM delta, gamma and vega (AnalyticEuropeanEngine). Vanna and charm are Richardson central differences of the analytic delta. From these it computes the unsigned call and put exposure per expiry for every Greek, and the exposure of four positions.

The TypeScript test recomputes all of this with the app's engines from the same inputs:

| Greeks | Relative error limit |
|---|---|
| Delta, gamma, vega | below 1e-9 |
| Vanna, charm (against finite differences) | below 1e-6 |

CI needs no QuantLib. All data in the tests is synthetic, not production measurements.

## Tests (summary)

1. **QuantLib agreement.** The term-structure components and position exposures agree with QuantLib. A short straddle has negative gamma, so the user's own sign is known.
2. **Consistency.**
   - Every scenario total equals `greekExposure` under that scenario, and the sensitivity range and flag are correct.
   - Roll-off shares sum to 1, and the nearest expiry carries the most gamma.
   - Strike totals and per-expiry parts add up to the aggregate.
   - Duplicates are ignored, the six-expiry cap is applied, mixed underlyings are refused, and differing spots are noted.
3. **Positions.**
   - Unmatched contracts, unloaded expiries and missing IV are reported.
   - Share of OI is observed and does not need IV.
   - The profile at the current spot equals the position totals and the sum of the market evaluators.
   - A short call's gamma is most negative near its strike.
4. **Input and labels.** Position input is validated strictly, the notes carry the modelled and no-direction labels, and the menu entry is active.

## Limits

- End-of-day OI unless a broker session supplies a live chain. Expiries are loaded one request at a time, so they may not be observed at exactly the same moment.
- Positions are entered by hand and are not read from a broker account.
- European BSM with r = 6.5% and q = 0. American exercise on stock options is not modelled.
- Research tool only. It is not investment advice, and it makes no claim about any participant's positions.
