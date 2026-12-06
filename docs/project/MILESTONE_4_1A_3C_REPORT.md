# Milestone 4.1A.3C: higher-order Greeks, strategy and portfolio optimisation, Monte Carlo (Package 4)

Date: 2026-12-05. Branch `feature/phase-4-1a-3c-derivatives-optimisation`, based on `main@b081176` (PR #45).

**Verdict: IMPLEMENTED and VALIDATED in CI; NOT deployed, NOT operationally verified.**
- Every new result is recomputed another way in CI: 13 checks, all pass (`validation/quant.py`).
- The validated pricing models and Greeks (BSM, Black-76, IV, delta to veta) are unchanged. `app/derivatives/validation.json` is identical after re-running `validation.derivatives`.
- The existing TypeScript strategy optimiser is extended, not replaced. The new Python optimiser reuses the engine's pricing, Greeks and VaR code.
- No runtime dependency was added; SciPy (already installed) solves every optimisation. scikit-learn is a dev-only validation reference.
- Deployment of the quant engine is still blocked by the Package 1 hosting decision, so nothing here is DEPLOYED or OPERATIONALLY VERIFIED.
- No market data were used. Agreement with references shows the numbers are computed correctly. It does not show that any strategy, allocation or simulation has trading value.

## 1. Scope

| Brief | Delivered | Where |
|---|---|---|
| 3.8 Higher-order Greeks | Audit: delta, gamma, theta, vega, rho, vanna, volga, charm, speed, zomma, color and veta were already implemented and validated against QuantLib (4.1A.1.4); left unchanged. Added **ultima** (∂volga/∂σ, analytic) and **epsilon** (∂V/∂q, the dividend-yield sensitivity; zero for Black-76). | `app/derivatives/options.py` |
| 3.8 Dividends, rates and volatility | Discrete dividends by the escrowed-dividend model (S* = S − Σ D·e^(−rt) for ex-dates before expiry) on `/v1/options/price` and positions; continuous yield `q` as before. Rate sensitivity: rho, plus rate shocks in scenarios. Volatility: vega, vanna, volga, ultima, plus volatility shocks. | `app/derivatives/positions.py`, `app/api/v1.py` |
| 3.8 Stability | From 1 minute to 1 day before expiry at moneyness 0.3–3 (deep ITM and OTM): every Greek finite and put-call parity holds. At expiry or zero volatility the existing intrinsic branch returns exact zero Greeks (delta 0/±1). | validation and tests |
| 3.8 Positions and portfolio | Greeks **per option unit, per lot, per position and per portfolio**. Rupee cash measures (delta for a 1% move, second-order gamma P&L of a 1% move). Per-₹1 Greeks add only within one underlying (`byUnderlying`); rupee measures add across the portfolio. Futures legs: delta 1 per unit. Every response states its units. | `/v1/options/positions` |
| 3.8 Scenario repricing | Full revaluation over spot % × volatility shift × days forward × rate shift (up to 20,000 scenarios), with the delta-gamma-vega-theta-rho Taylor estimate beside it, worst and best. Combined strategy sensitivities: the position Greeks of all legs together. | `/v1/options/scenarios` |
| 3.9 Strategy optimisation (extends the existing optimiser) | **TypeScript (existing, extended):** net delta/gamma/theta/vega bounds, maximum bid/ask spread, minimum OI, capital, debit and credit limits per lot. New objectives: lowest capital, target delta/vega/theta, lowest vega exposure. **Python (new route, same contract data):** mixed-integer program over the listed contracts. Whole lots and listed strikes and expiries only; ask to buy, bid to sell; flat and percentage costs. Constraints: legs, lots, defined risk, maximum loss, debit, credit, capital (option premium + costs + caller-supplied margin; futures pay no premium), Greek bounds, spread, OI and OI participation, target prices, stress losses. Objectives: minimum maximum loss, minimum capital, maximum reward-to-risk (Dinkelbach, exact), target delta/vega/theta, minimum adverse volatility exposure, best weighted scenario P&L. | `lib/intelligence/strategy/optimize.ts`, `app/strategy/optimize.py`, `/v1/strategy/optimize` |
| 3.9 Honesty rules | Every result has `executable: false` with `executionChecks`. Margin is `marginVerified: false` unless the exchange or broker figure is supplied, and even then it is not verified by the engine. Contracts without a two-sided quote, with a wide spread or low OI are excluded and listed with the reason. A solver stopped by its time limit is reported as `FEASIBLE`, not optimal. | same |
| 3.10 Portfolio optimisation | Covariance: sample or Ledoit-Wolf shrinkage. Expected returns: supplied, historical or shrunk (James-Stein towards the grand mean), always stated. Objectives: minimum variance, mean-variance, maximum Sharpe (multi-start), risk parity (Spinu's convex form, long-only, optional risk budgets), minimum expected shortfall (Rockafellar-Uryasev LP). Constraints: budget, per-asset bounds (concentration, maximum position, shorting by lower bound), sector bounds, turnover from current weights, per-asset transaction costs. Output: weights, risk contributions, historical VaR/ES from the existing risk engine, assets at their bounds, limitations. | `app/portfolio/optimize.py`, `/v1/portfolio/{covariance,optimize}` |
| 3.10 Gates | The routes are internal analytics. No caller presents an allocation to users in this package. Any personalised use stays behind `ACTIONABLE_RECOMMENDATIONS` and the existing regulatory gates (Package 6). Every response lists its limitations, including that it is not personalised advice or a guaranteed optimal future investment. | — |
| 3.11 Monte Carlo | Seeded PCG64 generator; GBM with correlated assets (Cholesky), i.i.d. bootstrap and circular block bootstrap of supplied history; volatility multiplier, rate shift (option repricing) and price gaps with a probability. Portfolio loss distribution and option-strategy P&L distribution (legs repriced with BSM at the horizon, intrinsic after expiry). VaR and ES with Monte Carlo standard errors, probability of loss or profit with its standard error, maximum drawdown distribution. Every result is labelled `simulated: true` with the method, seed, path count, generator and NumPy version. | `app/simulation/montecarlo.py`, `/v1/simulation/{portfolio,strategy}` |

**Out of scope here, as the brief says:** the strategy academy (Phase 4.1H) and user-facing simulation workspaces (QuantLab). No application page calls the new routes yet; that is Package 6 integration.

## 2. Units

| Measure | Unit |
|---|---|
| Delta | per ₹1 of underlying, per option unit (futures price for Black-76) |
| Gamma | change in delta per ₹1 |
| Theta | ₹ per calendar day |
| Vega, rho, epsilon | ₹ per 1 percentage point (of volatility, rate, dividend yield) |
| Vanna, volga, zomma, ultima | per 1 volatility point |
| Charm, color, veta | per calendar day passing |
| Per lot / per position | per unit × lot size / × lots (negative lots = short) |
| Portfolio | rupee measures summed; per-₹1 Greeks summed only within one underlying |
| Scenario shocks | spot in %, volatility and rate as absolute decimals (0.05 = +5 vol points) |
| Strategy target | delta in underlying units, theta ₹/day, vega ₹ per vol point, for the whole position |
| Portfolio | annualised by `periods` (default 252); VaR/ES are positive losses per period |
| Simulation | ₹ (or the unit of `value`); VaR/ES positive losses over the horizon; drawdown as a fraction of the running peak |

## 3. Library decision

| Library | Version | Licence | Decision | Reason |
|---|---|---|---|---|
| SciPy `milp` (HiGHS) | 1.18.1 (installed) | BSD-3 / MIT (HiGHS) | **Selected** | Exact mixed-integer programs for whole lots and listed contracts; time limits and gap reporting. No new dependency. |
| SciPy `linprog`, `minimize` (SLSQP, L-BFGS-B) | 1.18.1 | BSD-3 | **Selected** | The minimum-ES LP, smooth portfolio objectives, risk parity. |
| scikit-learn | 1.8.0 | BSD-3 | **Dev-only** | Independent Ledoit-Wolf reference in validation. 35 MB installed; not shipped. |
| QuantLib | 1.44 | BSD-3 | Dev-only (unchanged) | Reference for epsilon (dividendRho) and vega, from which ultima is checked. QuantLib has no ultima. |
| CVXPY | 1.9.4 | Apache-2.0 | Not added | Integer lots need a mixed-integer solver installed alongside it, and it brings its own compiled solver packages (size not measured, since it was not installed). Every problem here is an LP, MILP or small smooth program that SciPy solves directly. |
| PyPortfolioOpt | 1.6.0 | MIT | Not added | Depends on CVXPY; its objectives are reproduced in about 300 lines that are validated against closed forms. |
| Riskfolio-Lib | 7.4.1 | BSD-3 | Not added | Large (CVXPY, pandas, many solvers); far beyond this foundation. Reconsider for QuantLab. |

**Cost.** The production environment is unchanged in size, since no runtime package was added. Start-up is unchanged: the new modules import only NumPy and SciPy, which load already.

## 4. Validation evidence

`validation/quant.py` runs in CI (`--summary --check`); the committed summary is `app/strategy/validation.json`. Full table in `FINANCIAL_VALIDATION_REPORT.md` §9.

| What | Independent reference | Worst |
|---|---|---|
| Epsilon | QuantLib `dividendRho` (480 cases) | 8.9e-16 |
| Ultima | second difference of QuantLib's analytic vega (480 cases) | 7.1e-7 relative |
| Near expiry, deep ITM/OTM | finiteness and put-call parity (180 cases) | 3.0e-16 |
| Scenario repricing | Taylor expansion for small moves | 2.4e-5 relative |
| Strategy MILP | brute-force enumeration of every lot combination (6 problems) | 1.1e-16 |
| Minimum variance, maximum Sharpe | closed forms Σ⁻¹1, Σ⁻¹μ (8 cases) | 1.6e-7 |
| Constrained minimum variance | SciPy `trust-constr`, a different algorithm (5 cases) | 1.2e-7 |
| Risk parity | risk contributions equal the budgets (5 cases) | 1.8e-8 |
| Ledoit-Wolf | scikit-learn `LedoitWolf` (5 cases) | 5e-15 |
| Minimum ES | grid search over weights (5 cases) | 0 |
| GBM mean, VaR, ES | lognormal closed forms | 1.63 standard errors |
| Risk-neutral option value | Black-Scholes | 1.68 standard errors |
| Correlated simulation | target correlation | 0.73 standard errors |

**Defects found by validation and fixed.**
- **Reward-to-risk missed long puts.** The Dinkelbach candidates (prices where a defined maximum profit can occur) did not include S = 0, where a long put's profit peaks. The optimiser returned a worse strategy than enumeration. Candidates now include 0 whenever it is inside the reward range, and a regression test covers puts.
- **Validation script scaling for ultima.** The reference divided QuantLib's vega (already per vol point) by 1e6 instead of 1e4, giving a 100× mismatch. The engine's formula was right and already agreed with finite differences; the script was corrected.
- **During development** (caught by tests before any validation run): a contract could be bought and sold at once; `minLegs` was not enforced; minimum capital could sell deep in-the-money puts for "negative capital"; minimum volatility exposure could buy volga at a large loss. Each was fixed by an explicit constraint (direction binaries, a lots-to-usage link, capital ≥ maximum loss, a non-negative exposure bound).

**Defects found in code review (Codex, PR #46) and fixed, each with a regression test that fails on the earlier code.**
- **Unlimited upside loss could pass a loss limit.** With `definedRisk: false`, the model took the worst P&L on its finite price grid as the maximum loss. A naked short call passed `maxLoss: 0` with a reported maximum loss of −4. Now, whenever a loss or capital limit applies or the objective is minimum loss or capital, positions with a negative upside slope are excluded. Otherwise they are allowed and reported as `unlimitedLoss: true`, with `maxLoss`, capital and reward-to-risk set to null.
- **Strategy simulation duration.** The path ran for `steps × dt` years while options aged by `horizonDays`; with the defaults, a 7-day horizon got about a month of price variation. For GBM, `dt` is now derived as horizonDays/365/steps (an explicit inconsistent `dt` is a 400). For bootstrap methods, `steps` defaults to the trading periods in the horizon (calendar days × 252/365), and any other value is refused.
- **Expired legs settled at the horizon price.** A leg expiring before the horizon now settles at intrinsic value on the simulated step nearest its own expiry, carried forward without interest. Example: with 10% deterministic growth, a one-day ATM call is now worth 0.0274 rather than about 10.5 at a one-year horizon.
- **Minimum-ES memory.** The Rockafellar-Uryasev LP built a dense T × T block. At the 20,000-row limit, peak memory was 9.3 GB and the solve took 7.3 s; with sparse matrices it is 148 MB and 1.4 s (measured).
- **Reward-to-risk ignored the ends of the reward range** (second review). With every strike outside the range and no targets, there was no candidate price and the result was `NOT SOLVED`, although a bounded-risk spread existed. The range ends are now grid points and candidates (the payoff is linear between knots, so a range maximum sits at a knot or an end).
- **Forward scenarios kept dividend ex-dates fixed** (second review). Moving the valuation date shortened the maturity but not the time to each ex-date, so dividends still ahead were dropped too early (a 12-day call with a ₹5 dividend in 10 days showed +₹1.02 after five days instead of −₹0.10). Ex-dates now move with the valuation date, and dividends already past drop out.
- **Unbounded asset count in simulations** (third review). The path-cell limit allowed 50,000 assets with 100 paths and 1 step, and the correlation set-up would then allocate about 20 GB. Simulations now take at most 100 assets, checked (with the weights or the single underlying) before anything is allocated, and the schema bounds `sigma`, `mu`, `corr` and `history`.
- **Breakevens beyond the last strike** (third review). A long 130 call bought at 5 reported no breakeven; its breakeven is 135. For single-expiry positions, the known slope beyond the last knot now places such breakevens.
- **ES standard error returned as NaN** (fourth review). With too few tail observations (for example 100 paths at 99%), the ES standard error was NaN. The API already wrote it as `null`, but the function now returns `None` itself, and the VaR standard error does the same when the density estimate is zero.
- **Duplicate asset names** (fourth review). Names `["A", "A"]` passed the length check, and the result maps kept only the last entry while the totals described both assets. Portfolio optimisation and covariance now reject duplicate names (HTTP 400).
- **Futures notional counted as cash** (fifth review). A short future's quoted price was treated as premium received, so it offset margin and option premiums in the capital, debit and credit limits (a long call with a short future showed capital 5 instead of at least 25 with ₹20 margin). A future's price is now only its P&L reference: `netPremium`, debit and credit limits and capital count option premiums only, and the supplied margin applies to futures on both sides.
- **Targets outside the reward range drove the reward objective** (fifth review). A target price beyond the reward range was still a maximum-reward candidate, so a spread that loses throughout the range was reported `OPTIMAL` with ratio 9. Targets remain constraints, but only prices within the range are reward candidates (that example now returns `NOT SOLVED`).
- **A time-limited first stage reported as optimal** (fifth review). For the two-stage objectives, a first stage stopped by the time limit was hidden when the second stage solved. The result is now `FEASIBLE (time limit reached; may not be optimal)` unless both stages are proven optimal.
- **Portfolio drawdowns ignored residual cash** (fifth review). With weights summing to less than one, the path value left out the remaining cash, so drawdowns used a smaller base than the P&L (10% instead of 5% for weight 0.5 and a −10% return). The remainder is now held as cash (or borrowing, if negative) at zero return.
- **Costs left out of the capital floor (TypeScript optimiser)** (sixth review). Capital per lot was the larger of (debit + costs) and the maximum loss, but the maximum loss is before costs. A credit spread with ₹750 maximum loss, ₹250 credit and ₹100 costs showed ₹750 instead of ₹850 and passed an ₹800 limit. Capital is now costs plus the larger of the debit and the maximum loss.
- **Missing quotes passed the spread limit (TypeScript optimiser)** (sixth review). The worst spread was taken over the legs that had one, so a leg without bid/ask did not count. A spread limit now needs a two-sided quote on every option leg.
- **Unknown Greeks treated as zero (TypeScript optimiser)** (sixth review). With partial broker Greeks, a missing vega counted as zero in the net Greeks, so it could pass a zero-vega bound or win a vega objective. A Greek bound or Greek objective now needs that Greek on every option leg.
- **Futures held past their expiry in strategy simulations** (seventh review). Expired options settled at their expiry, but futures kept their exposure to the horizon (a one-day future over a 365-day horizon with 10% drift showed P&L ≈ 10.5 instead of ≈ 0.027). A futures leg now takes an optional `days`: before the horizon, it settles on the simulated step nearest its expiry; omitted, it is held to the horizon.
- **Unknown open interest escaped the participation limit** (seventh review). With `maxOiParticipation` set, a contract without OI kept the full `maxLots`. Such contracts are now excluded, with the reason, as `minOi` already does.
- **Ratio search reported optimal without a proof** (eighth review). A candidate price that ran out of Dinkelbach iterations, or a time-limited MILP at a candidate that did not win, still left the result `OPTIMAL`. Convergence and solver status are now tracked for every candidate, and the result is `FEASIBLE` unless each one is proven. Each candidate now starts from the best ratio so far, so a single MILP proves that most prices cannot beat it.
- **Mixed-expiry reward measured only at strikes** (eighth review). Later expiries are repriced with BSM, so the payoff is curved and its maximum can lie between strikes (near 122 in the reviewer's example). With more than one expiry, every in-range valuation-grid point is now a candidate. In that example the solved ratio rises from 0.394 to 0.498, the best on the grid. Cost, measured in this container: two expiries, 36 contracts, ≤4 legs, ≤5 lots, `maxRewardRisk` takes about 6.5 s and is `OPTIMAL` within the default 8 s limit; one expiry is unchanged (about 0.7 s).
- **Block bootstrap allocated beyond the horizon** (ninth review). With `paths: 200000`, `steps: 1` and `block: 250`, 50 million indices were built and then cut to one step (about 400 MB per temporary array, more than the 512 MiB container). The block length is now capped at the number of steps, which draws the same paths with only the indices used.
- **Drawdown capped at 100% for leveraged portfolios** (ninth review). Path values were clipped at a tiny positive number, so weights `[3]` and a −50% return showed a 100% drawdown while the P&L was −150. Equity is now measured as it is; the running peak starts at `value` > 0, so the ratio stays defined, and the drawdown here is 150%.
- **An excluded contract set the evaluation date** (tenth review). The horizon was the nearest expiry among all contracts, so an unquoted 1-day contract set a 1-day horizon and then excluded a quoted 7-day call for lacking IV. The horizon is now the nearest expiry among the usable contracts, and the IV requirement is applied after it.
- **ES standard error understated** (tenth review). It was the standard error of the tail mean, ignoring the error of estimating VaR from the same paths. Over 1,000 samples of 2,000 normal losses at 95%, the observed spread of ES was 0.055 against a reported 0.037. It now uses the ES influence function, sd((L − VaR)⁺) / (α√n), which reports 0.055.
- **ES understated when losses tie at VaR** (eleventh review). Averaging every simulated loss at or above VaR takes more than the worst α of the mass when many paths share the VaR value (bootstrap histories, option payoffs). A history of 96 flat rows and four −10% rows gave a 95% ES of ₹0.39 instead of about ₹7.8. Simulation ES is now VaR + E[(L − VaR)⁺]/α, which counts the boundary with its fractional weight. **Open follow-up:** the historical ES in `derivatives.risk.var_es` (earlier milestones) averages returns at or below the quantile in the same way. It is not changed here because it is covered by the existing cross-engine validation; it is recorded for a later fix. The portfolio optimiser no longer takes its reported ES from it (twelfth review, below).
- **Portfolio ES did not match the objective it minimised** (twelfth review). The optimiser reported ES from `derivatives.risk.var_es`, which averages every return at or below the quantile. With 96 flat rows and four rows of −10%/−20%, weights fixed at [1, 0] and 95% confidence, it reported 0.004 while the Rockafellar-Uryasev programme's worst-5% ES is 0.08. The reported ES is now the mean of the worst α·T losses with the boundary row at its fractional weight, the same value the LP minimises; VaR still comes from the existing engine. Test: `test_portfolio_es_matches_lp_objective_with_ties`.
- **Sector bounds ignored without sector labels** (twelfth review). A request with `sectorBounds` but no `sectors` skipped every sector constraint and returned `OPTIMAL` with `sectorExposure: null`. It is now rejected ("sector bounds need a sector for every asset"). Test: `test_sector_bounds_without_sectors_rejected`.
- **Simulated ES could exceed the largest loss** (thirteenth review). The excess-loss term was measured from NumPy's interpolated quantile, which is not an empirical tail boundary when α·paths is not a whole number: 100 paths of losses 0…99 at 99.9% gave ES 99.891 although the worst 0.1% is entirely at 99. Simulation ES now uses the same worst-α mean (boundary path at its fractional weight, measured from an observed loss) as the portfolio optimiser, from one shared helper `derivatives.risk.worst_tail_mean`; the ES standard error is measured from that boundary and is not estimated when α·paths ≤ 1. Test: `test_es_uses_empirical_tail_boundary`.
- **Unknown volatility treated as zero volatility** (fourteenth review). An option with no supplied IV whose mid implies none (e.g. ATM 7-day call quoted 0.01/0.02) had its Greeks computed at σ = 0, so vega and gamma read as zero and a `targetVega: 0` request returned `OPTIMAL`. Such options are now excluded ("no implied volatility … its Greeks are unknown") when a Greek bound or Greek target needs them; otherwise they stay tradable and any net Greek they contribute to is reported as null. Test: `test_unknown_vol_is_not_zero_vol_greeks`.
- **Unknown volatility in scenario repricing** (fifteenth review). The same zero-volatility substitution remained in scenario repricing, feeding `maxScenario`, `minVolExposure` and stress-loss constraints. Scenario repricing now uses the per-contract volatility resolved once for the Greeks; an option with unknown volatility is excluded whenever a requested scenario or stress test would reprice it before its expiry (a scenario at the expiry uses intrinsic value and needs no volatility), and the repricer refuses to run on an unknown volatility. Test: `test_unknown_vol_is_not_zero_vol_greeks` (extended).
- **Failed second stage reported as optimal** (sixteenth review). In a two-stage objective (Greek target, `minVolExposure`, `maxScenario`), when the first stage was proven but the second (smallest maximum loss keeping the objective) returned no solution within the time limit, the stage-1 result was returned with its OPTIMAL status. The stage-1 allocation is still returned (it meets every constraint), but the status is now FEASIBLE and a note says the maximum loss was not minimised. Test: `test_failed_second_stage_is_not_reported_optimal`.
- **Futures Greeks inconsistent with the carry model** (seventeenth review). Futures were given delta 1 and theta 0, while the optimiser values them as S·e^{(r−q)T} off the shared spot. A 365-day future at r = 6.5% passed a delta cap of 1.01 though its modelled delta is ≈ 1.0672, and mixed option/futures delta targets were distorted. Futures Greeks now come from the same model: Δ = e^{(r−q)T}, θ = −(r−q)·S·e^{(r−q)T}/365 per day, no gamma or vega. Test: `test_futures_greeks_follow_the_carry_model`.
- **Riskless quotes crashed the ratio search** (eighteenth review). Quotes that allow a position with no possible loss (90/110 call spread bought at a net credit) let the solver return a maximum loss of zero within its tolerance, and the reward-to-risk update divided by it (HTTP 500). Such incumbents are now skipped, the result is not reported optimal, and a note says the quotes allow a riskless profit (probably stale or inconsistent). Test: `test_riskless_quotes_do_not_crash_the_ratio_search`.
- **Contract test race** (CI on `891fb4a`). The client-timeout and circuit-breaker checks relied on a 1 ms budget expiring before the engine answered; a fast engine could answer first. The slow client now holds each request back 50 ms before it reaches the engine, so the budget always expires first.

**Tests.** `tests/test_quant.py`: 61 tests, including finite differences for ultima and epsilon, dividends, units, MILP against brute force (calls and puts), whole lots, exclusion and infeasibility, portfolio closed forms, singular covariance, Monte Carlo reproducibility, and all seven API routes with authentication and 400 responses. `tests/intelligence-paper.test.ts` adds a test for the extended TypeScript optimiser.

## 5. Edge cases (brief 3.14)

| Case | Behaviour |
|---|---|
| Singular or near-singular covariance (e.g. a duplicated asset) | `/v1/portfolio/covariance` reports the condition number (`null` when singular). Ledoit-Wolf, the default, is positive definite and keeps the optimisation well posed (tested with a duplicated asset). |
| Infeasible constraints | Strategy: `status: INFEASIBLE` with a note, no legs. Portfolio: `status: INFEASIBLE` with the solver message, no weights. |
| Non-convergence | Strategy: `FEASIBLE (time limit reached; may not be optimal)` when a solution exists, `TIME LIMIT` or `NOT SOLVED` otherwise. Portfolio: `NOT CONVERGED`, `CONVERGENCE WARNING` or `NOT SOLVED` with the solver message. |
| Asset with no variation | 400 ("an asset has no return variation") |
| No contract passes the liquidity filters | `status: NO ELIGIBLE CONTRACTS` with each exclusion and its reason |
| Option at expiry or zero volatility | exact intrinsic values, zero Greeks |
| Dividends exceeding spot | 400 |
| Too many scenarios, paths or cells | 400 before computing (20,000 scenarios; 5,000,000 path cells) |
| Simulation with too little history | 400 (at least 30 complete periods) |

## 6. Performance (measured, development container)

From `uv run python -m benchmarks.run` (`QUANT_ENGINE_BENCHMARKS.md` §5), through the API in-process:
- Position Greeks for 100 positions: 12 ms. 84 scenarios over 20 positions: 15 ms.
- Strategy MILP on 18 contracts (one expiry, ≤ 4 legs, ≤ 5 lots): 41 ms (minimum maximum loss) to 1.4 s (target delta). On 36 contracts over two expiries: 121 ms. All `OPTIMAL`.
- Larger universes can reach the time limit (default 8 s, capped at the calculation timeout minus 1 s). A 68-contract, multi-expiry trial did. The result is then labelled `FEASIBLE`, never optimal.
- Portfolio optimisation, 1,000 periods × 20 assets: 25–58 ms.
- Monte Carlo, 10,000 paths: 22–37 ms.

## 7. Distinct counts (brief 3.15, no inflation)

One entry per mathematically distinct method that the engines expose. Parameter variants, applications of the same estimator, scaling (per lot, per position) and diagnostics printed inside a result are not counted.

| Category | Count | Change in this package | What is counted |
|---|---|---|---|
| Technical indicators (both engines) | 202 | — | 4.1A.3A catalogue |
| Candlestick patterns | 61 | — | 4.1A.1.3 |
| Chart patterns | 24 | — | 4.1A.3A |
| Statistical functions | 24 | +2 | ADF, KPSS, Engle-Granger, Johansen, OLS, WLS, Huber robust regression, ACF, PACF, Ljung-Box, ARIMA/SARIMA, ETS, STL, Markov switching, binary-segmentation change points, Diebold-Mariano, ARCH-LM, EWMA variance, GARCH(1,1), GJR-GARCH, EGARCH, realised volatility; **new:** Ledoit-Wolf covariance shrinkage, James-Stein expected-return shrinkage. Not counted: half-life, rolling OLS, market and factor models (OLS applications), the volatility regime (a percentile rule). |
| Derivatives analytics | 22 | +4 | BSM and Black-76 prices, implied volatility, 14 Greeks (delta, gamma, theta, vega, rho, vanna, volga, charm, speed, zomma, color, veta; **new:** ultima, epsilon), volatility smile/surface, futures analytics, strategy payoff analysis; **new:** escrowed discrete dividends, full-revaluation scenario repricing. Not counted: per-lot/position/portfolio aggregation, the Taylor comparison. |
| Risk functions | 6 | +3 | Historical, parametric normal and Cornish-Fisher VaR/ES; **new:** Monte Carlo VaR/ES with standard errors, simulated maximum-drawdown distribution, Euler risk contributions. Simulation methods (GBM, bootstrap, block bootstrap) are listed separately: **3, new**. |
| Optimisation functions | 11 | +11 | Strategy: minimum maximum loss, minimum capital, maximum reward-to-risk, Greek target, minimum adverse volatility exposure, best scenario P&L. Portfolio: minimum variance, mean-variance, maximum Sharpe, risk parity, minimum expected shortfall. The TypeScript optimiser's new objectives implement the same definitions and are not counted twice. |

## 8. Status by requirement

| Register item | Status |
|---|---|
| GRK-001 (new) higher-order Greeks, dividends, positions, scenarios | VALIDATED (CI) → BLOCKED for deployment |
| SOPT-001 (new) constrained strategy optimisation | VALIDATED (CI) → BLOCKED for deployment; margin unverified (DATA-006) |
| POPT-001 (new) portfolio optimisation | VALIDATED (CI) → BLOCKED for deployment; user-facing use behind gates (Package 6) |
| MC-001 (new) Monte Carlo | VALIDATED (CI) → BLOCKED for deployment; workspaces are QuantLab |
| OPT-001, 4E-004, FV-001 | evidence added |

## 9. Tests run (this branch)

- `uv run pytest`: 614 passed (after eighteen rounds of review fixes).
- `uv run ruff format --check`, `ruff check`, `mypy app` (strict, 49 files): clean.
- `python -m validation.quant --summary --check`: 13/13. `python -m validation.derivatives --summary --check`: all pass, `validation.json` unchanged.
- `export_openapi.py --check`; `gen-types.mjs --check`: current. 7 new paths; `/v1/options/price` gains an optional `dividends` field; no other existing path changed.
- `npm test`: 419 passed. `npx tsc --noEmit` and eslint: clean.

## 10. Next

Package 5 (4.1A.4A: routing, caching, performance) on request. Deployment and operational verification remain blocked by Package 1.
