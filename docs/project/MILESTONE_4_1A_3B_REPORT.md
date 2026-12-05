# Milestone 4.1A.3B: statistics, econometrics, volatility models and regimes (Package 3)

Date: 2026-12-05. Branch `phase-4-1a-3b-statistics`, based on `main@b2101f8` (PR #42).

**Verdict: IMPLEMENTED and VALIDATED in CI; NOT deployed, NOT operationally verified.**
- Every statistical result the engine returns is recomputed by an independent reference in CI: 19 checks, all pass.
- The regime engine is extended, not replaced.
- The existing GARCH endpoint is unchanged.
- Deployment of the quant engine is still blocked by the Package 1 hosting decision, so nothing here is DEPLOYED or OPERATIONALLY VERIFIED.
- No market data were used. Agreement with references shows the numbers are computed correctly, not that any model has trading value.

## 1. Scope

| Brief | Delivered | Where |
|---|---|---|
| 3.5 Stationarity | ADF (AIC lag selection up to 12·(n/100)^¼, or a fixed maximum) and KPSS (automatic bandwidth). Each gives the statistic, p-value (KPSS bound outside its table), critical values and lags. A joint conclusion (stationary / unit root / conflicting / inconclusive) comes with an explanation, a multiple-testing note and a small-sample note. Minimum 25 observations. | `app/stats/stationarity.py`, `/v1/stats/stationarity` |
| 3.5 Cointegration | Engle-Granger with OLS hedge ratios, spread, in-sample z-score and residual stationarity (with the warning that a plain ADF p-value is invalid on an estimated residual). Johansen (trace and maximum eigenvalue, ranks, normalised vectors). Half-life of mean reversion. | `/v1/stats/cointegration/*`, `/v1/stats/half-life` |
| 3.5 Regression | OLS, WLS and robust (Huber) estimation, with nonrobust, HC3 or HAC covariance. Diagnostics: residuals, Durbin-Watson, Jarque-Bera, Ljung-Box, Breusch-Pagan, VIF and condition number, and a Bonferroni level for several coefficients. Also rolling OLS (trailing windows only), the market model (beta, Jensen's alpha) and factor exposures. Incomplete rows are dropped listwise and counted. | `app/stats/regression.py`, `/v1/stats/regression*`, `/v1/stats/market-model`, `/v1/stats/factor-model` |
| 3.5 Time series | ACF/PACF with bands and Ljung-Box. ARIMA/SARIMA with d chosen by ADF+KPSS and (p, q) by AIC, on the training window only. ETS. STL. Forecast intervals and residual diagnostics. A holdout evaluation compares against naive and seasonal-naive baselines (MAE, RMSE, MAPE, MASE). | `app/stats/timeseries.py`, `/v1/stats/{autocorrelation,arima,ets,decompose}` |
| 3.5 Statistical validation | Sample-size minimums and notes; multiple-testing notes; refusal of gaps (time series) or listwise deletion with a count (regression); library warnings returned in the result; holdout evaluation; train-only selection. | all of the above |
| 3.6 Volatility | Existing `garch11` and `/v1/volatility/garch` kept unchanged. Added: EWMA; GARCH(1,1), GJR-GARCH(1,1,1) and EGARCH(1,1,1) with normal or Student-t innovations; clustering tests (ARCH-LM, Ljung-Box on r², \|r\| autocorrelation); persistence and half-life; constraint and convergence checks; standardised-residual diagnostics; simulated forecast intervals (2,000 seeded paths, reproducible); out-of-sample QLIKE/MSE against EWMA, rolling and constant baselines with Diebold-Mariano; realised volatility; a volatility regime; and VRP when an implied volatility is supplied. | `app/stats/volatility.py`, `/v1/volatility/{models,model,ewma,clustering,realized,regime}` |
| 3.7 Regimes | The deterministic engine is extended (details in §4). New statistical evidence: Markov switching with filtered probabilities only, change points, the GARCH ratio and the volatility regime. | `lib/intelligence/technical/regime.ts`, `app/stats/regime.py`, `/v1/regime/*` |

## 2. Dependency decision

| Library | Version | Licence | Why | Alternatives considered |
|---|---|---|---|---|
| statsmodels | 0.15.0 | BSD-3-Clause | Reference implementations of ADF/KPSS (MacKinnon p-values), Engle-Granger, Johansen, OLS/WLS/RLM with HC/HAC covariance, SARIMAX, ETS, STL and Markov switching. Writing these in-house would create a second, unvalidated econometrics engine. | In-house NumPy: rejected (duplicate engine, no p-value tables). |
| arch | 9.0.0 | NCSA (permissive) | Maintained GARCH-family estimation, EGARCH/GJR, Student-t, simulation forecasts. It was already the validation reference for the in-house GARCH. | Extending `garch11` to EGARCH/GJR: rejected (duplicate engine). |
| pandas 3.1.2, patsy 1.0.3 | transitive | BSD-3 | Required by statsmodels and arch. | — |

Not added:
- scikit-learn and hmmlearn: statsmodels' Markov-switching model covers HMM-style regimes.
- ruptures: change-point detection is a short, exact in-house binary segmentation, validated against brute force.

**Cost.** The production environment (`uv sync --frozen --no-dev`, as the Dockerfile installs it) grows from 212 MB to 314 MB (+102 MB uncompressed), measured on a fresh install of `main` and of this branch. The Docker daemon was not available here to measure the image itself.

**Startup.** The libraries are imported inside the functions, so service start-up is unchanged. The first statistics call in a process pays about 1 s of import (statsmodels or arch), measured with `python -X importtime`. On Cloud Run with min-instances 0 this adds to a cold start only when the first request is a statistics call.

**Security.** `pip-audit --strict` runs in CI over the locked set. Both libraries are pure computation with no network access.

## 3. Validation evidence

`validation/statistics.py` runs in CI (`--summary --check`), and the summary is committed (`app/stats/validation.json`, pass/fail only). The full table with measured errors is in `FINANCIAL_VALIDATION_REPORT.md` §8.

| What | Independent reference | Worst error |
|---|---|---|
| ADF, KPSS statistics | arch.unitroot (same lags) | 3e-16, 1e-14 |
| Engle-Granger statistic, hedge ratio | arch.unitroot.engle_granger; NumPy lstsq | 0 |
| Johansen eigenvalues | in-house reduced-rank regression | 3e-15 |
| OLS/WLS coefficients and standard errors | NumPy lstsq, σ²(X'X)⁻¹ | 1e-15 |
| Robust regression | in-house IRLS (Huber, MAD about zero) | 4e-12 |
| Rolling OLS | per-window lstsq | 3e-15 |
| ACF, PACF, Ljung-Box | direct formulas, Durbin-Levinson | 2e-16 |
| ARIMA(1,0,0) likelihood | in-house exact AR(1) likelihood and its maximum | 1.5e-8 |
| SES forecast, STL identity | recursion; trend + seasonal + residual | 0; 4e-15 |
| EWMA | arch EWMAVariance | 4e-16 |
| GARCH(1,1) arch vs in-house `garch11` | — | log-lik 5e-11, params 4e-6 |
| GJR/EGARCH likelihood at reported estimates | in-house recursions | 0; parameter recovery within 0.05 |
| Out-of-sample forecasts have no look-ahead | change every later return | 2e-16 |
| Markov switching | in-house Hamilton filter | log-lik 4e-16; probabilities 5e-7 (API rounds to 6 dp) |
| Change-point location | brute-force search | identical |

**Defect found and fixed during validation.** The first out-of-sample volatility comparison used `arch`'s `fix()`. That rebuilds the starting value of the variance recursion from residuals around the whole-sample mean, holdout included, so forecasts moved (by up to 3e-3) when later data changed. This is a look-ahead. The engine now runs the fitted recursion itself, with a training-window starting value and no sample-wide clipping bounds; the check above proves the forecasts no longer change. Two other differences were conventions, not defects: statsmodels scales robust regression by the MAD about zero, and arch starts GARCH recursions from residuals at the sample mean. Both are documented in the report.

**Defects found in code review and fixed.**
- ARIMA drift: with one difference, the engine passed SARIMAX `trend="t"`, which SARIMAX applies to the differenced equation, so the "drift" became a quadratic trend in the levels (a (0,1,0) fit to a line rising 0.5 per step forecast 207.2 instead of 204.5 ten steps ahead). It now uses a constant in the differenced equation, reported as the `drift` parameter; a test checks the forecast is linear with the right slope.
- PACF band: it was fixed at 95% whatever `alpha` was requested. It now follows `alpha`, and a test checks z(1−α/2)/√n at 5% and 1%.
- Change-point detection date: `detectableFrom` was `index + minSegment − 1`, a lower bound that could predate any real detection (look-ahead for historical users). It is now the first observation at which the same detector, run on data up to that observation only, finds the change. If that search exceeds its budget (about 1.5 s of work), the last observation is reported with `detectionConfirmed: false`. A test checks the change is found on the prefix ending at `detectableFrom` and not one observation earlier.
- Volatility holdout with a flat stretch: a rolling baseline could forecast zero variance, QLIKE became undefined and the endpoint failed. Forecasts are now floored at a millionth of the training variance before scoring; a test covers 45 zero returns in the holdout.
- Cumulative-return intervals: simulated simple returns were summed instead of compounded (+10% twice gave +20%, not +21%). They now compound, with a draw below −100% treated as a total loss; a test checks the example.
- Johansen with too many lagged differences: a design with more lagged regressors than effective observations was estimated with a pseudoinverse and gave arbitrary ranks. Requests now need at least 3 × (number of series) residual degrees of freedom; otherwise a 400 explains what to reduce.
- Regressor named `const`: it collided with the intercept, so a factor loading could be reported as alpha. The name is now reserved (422 at the API, ValueError in the library).
- Volatility significance: "significantly better" was decided by a Diebold-Mariano test against the best baseline only, which does not carry over to the others. Each baseline is now tested (`dieboldMarianoByBaseline`), and the claim needs all of them significant; the verdict names any that are not.
- Half-life on a spread that is flat until its last value: the lagged regressor had zero variance and the endpoint returned 500. It is now a 400 explaining the coefficient is not identified.
- Volatility regime after a flat stretch: the percentile counted every tied value as below the current one, so zero realised volatility after 260 flat returns ranked at the 96th percentile and was labelled extreme. Percentiles now use mid-ranks (ties count half) in both the Python endpoint and the TypeScript engine, and zero realised volatility is always `low` (`noPriceMovement: true`).

**Tests with known answers.** `tests/test_stats.py` has 39 tests, including the API routes, authentication, 400/422 responses and the cost guards. `tests/intelligence-core.test.ts` has three regime tests: the existing behaviour, the new fields and a no-look-ahead test. The contract test calls six statistics endpoints through the typed client against a running engine, and the engine verification adds three checks (25/25 pass locally).

**Honest outcomes on test data.** On i.i.d. returns, every model's holdout comparison concludes that "no model is significantly better than the simple baselines". On GARCH data, GARCH beat every baseline on QLIKE, but not significantly against EWMA (Diebold-Mariano p ≥ 0.05), and the result says exactly that. The engine never calls a complex model superior without a significant measured loss improvement.

## 4. Regime engine (deterministic, extended)

`detectRegime` keeps its labels for existing callers. Changes:
- Additions mapped to the brief:
  - **Low-volatility consolidation** and **high-volatility consolidation**: a sideways market with decisive volatility evidence (percentile, contraction, or the Markov turbulent state).
  - **Event-driven uncertainty**: conflicting evidence with a scheduled event.
  - The brief's "weak" trends are the existing "Moderate" labels.
- New evidence: a 50-bar log-price regression slope (annualised, t, R²). R² below 0.3 lowers a trend label's confidence. The t-statistic is shown with a note that serial correlation inflates it.
- New optional context:
  - sector participation (scored like breadth);
  - cross-sectional dispersion and its percentile (evidence);
  - statistical evidence from `/v1/regime/statistical`: Markov turbulent probability, GARCH ratio to long-run, periods since the last change point. A change within 20 bars lowers confidence.
- Provenance on every result:
  - `classifiedAt` (the caller's `asOf`), `modelVersion` (`regime-2.0.0`), `inputDataVersion`;
  - `stability` (re-classification with the last 1–5 bars removed);
  - `missingInputs`, `limitations`.
- `lib/intelligence/equity/setup.ts` treats consolidations as range-bound and event-driven uncertainty like "Uncertain market" (watchlist), so no trade is proposed for the new labels.
- No look-ahead: every input is a trailing value. The new test confirms that replacing all later bars leaves a classification unchanged, and that the EMA, ADX and ATR behind it equal the full-history indicator values at that bar.
- Deterministic fallback: without the statistical context, the engine works exactly as before, plus the new price-only evidence.

**Brief inputs, by status:**
- Implemented:
  - from price: ADX/DM, ATR/NATR, regression slope, relative volume, realised volatility;
  - from context: breadth, dispersion, sector participation;
  - from the statistical endpoint: GARCH volatility, clustering, HMM (Markov switching), change points.
- Not yet fed by an application caller: breadth, sector and dispersion feeds, and the statistical evidence. Wiring them is application integration (Package 6). The existing callers (market scan, options, equity, dashboard) pass none of these today and behave as before.

**Not done (acceptance criterion of register item 4B-004):** an accuracy evaluation of the labels against realised outcomes on stored history. It needs stored history and is listed as remaining.

## 5. Limits and guards

- Series are capped at 20,000 points and time-series models at 5,000; Markov switching uses the latest 2,000 returns (3 states: about 5 s).
- Seasonal models have explicit cost guards:
  - SARIMA cost ≈ observations fitted × (state dimension)³, measured at about 15 million units per second, so the budget is 90 million (about 6 s);
  - seasonal ETS cost = observations × period, budget 250,000.
  - Larger requests get a 400 that says how to reduce them, instead of a 504 after 10 s.
  - Example: SARIMA(1,0,1)(1,1,1,52) on 1,000 points took 127 s before the guard; it is now refused at once.
- Measured worst cases within limits: all volatility models with 20,000 returns, horizon 250 and holdout 5,000 take 1.6 s. Rolling regression with 20,000 rows, 10 regressors and window 2,000 takes 2.2 s. Auto ARIMA with 5,000 points and holdout 1,500 takes 6.0 s.

## 6. Status by requirement

| Register item | Status |
|---|---|
| STAT-001 (new) statistics and econometrics | VALIDATED (CI) → BLOCKED for deployment |
| VOL-001 (new) volatility models | VALIDATED (CI) → BLOCKED for deployment; IV rank/percentile/surfaces are Phase 4.1E |
| 4B-004 regime engine | extended; IN_PROGRESS (accuracy evaluation on history outstanding) |
| FV-001 financial validation layer | evidence added |

## 7. Tests run (this branch)

- `uv run pytest`: 531 passed.
- `uv run ruff format --check`, `ruff check`, `mypy app` (strict): clean.
- `python -m validation.statistics --summary --check`: 19/19.
- `python -m validation.report`: regenerated.
- `export_openapi.py --check`; `gen-types.mjs --check`: current. 20 new paths and 20 new schemas; no existing path or schema changed.
- `npm test`: 410 passed. `npx tsc --noEmit`, `npm run lint`: clean. `xchart-api-reference --check`: current.
- Contract test and engine verification against a locally running engine: pass (25/25).

## 8. Next

Package 4 (4.1A.3C): higher-order Greeks, strategy and portfolio optimisation, simulation. Package 1's owner steps (hosting decision) still block every deployment.
