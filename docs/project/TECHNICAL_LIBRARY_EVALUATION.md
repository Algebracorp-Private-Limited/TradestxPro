# Technical library evaluation (Phase 4.1A.1.2)

**How this was evaluated:**
- Versions, release dates, Python support and licence fields come from the PyPI JSON API, read on 2026-12-01.
- Licences marked "read" were confirmed from the LICENSE file inside the published wheel.
- Vulnerabilities were checked with `pip-audit` on the locked set.
- "Overlap" means the capability already exists in the repository's TypeScript code.

**Principle:** use the smallest reliable combination. A library is added only in the package that needs it.

## 1. Selected

| Library | Version | Released | Licence | Used for | Package |
|---|---|---|---|---|---|
| NumPy | 2.5.5 | 2026-11-15 | BSD-3-Clause (plus bundled permissive licences) | Arrays and every hand-written reference calculation | 4.1A.1.2 |
| SciPy | 1.18.1 | 2026-08-21 | BSD-3-Clause | Normal distribution, root finding (implied volatility), statistics | 4.1A.1.2 (used from 4.1A.1.4) |
| TA-Lib (Python wrapper with the C library bundled in the wheel) | 0.8.3.post1 | 2026-11-21 | BSD-2-Clause (read) | Reference implementations of standard indicators; candlestick patterns (4.1A.1.3) | 4.1A.1.2 |
| FastAPI | 0.165.0 | 2026-11-18 | MIT | HTTP API, OpenAPI | 4.1A.1.2 |
| Pydantic | 2.14.4 | 2026-11-19 | MIT | Request and response validation | 4.1A.1.2 |
| Uvicorn | 0.55.0 | 2026-11-28 | BSD-3-Clause | ASGI server | 4.1A.1.2 |
| pytest / ruff / mypy / pip-audit / httpx | 9.2.0 / 0.17.6 / 2.4.1 / 2.10.1 / 0.29.0 | — | MIT / MIT / MIT / Apache-2.0 / BSD-3-Clause | Development and CI only, not shipped | 4.1A.1.2 |

**Planned for later packages** (each checked again when added, with its install size measured against the deployment limit):

| Library | Version | Licence | For | Package |
|---|---|---|---|---|
| statsmodels | 0.15.0 | BSD-3-Clause | Stationarity (ADF, KPSS), cointegration (Engle-Granger), autocorrelation | 4.1A.1.3 |
| arch | 9.0.0 | NCSA (permissive) | GARCH volatility | 4.1A.1.4 |
| QuantLib (Python) | 1.44 | BSD-3-Clause | Independent reference for option prices, Greeks and implied volatility (Black-Scholes-Merton, Black-76) | 4.1A.1.4 |

## 2. Rejected or deferred

| Library | Version | Licence | Decision | Reason |
|---|---|---|---|---|
| **vectorbt** | 1.2.2 | Apache-2.0 **with the "Commons Clause"** (read) | Rejected | The Commons Clause withholds the right to "Sell" the software, including selling a service whose value derives substantially from it. That is incompatible with a commercial SaaS. |
| **Backtesting.py** | 0.6.6 | **AGPL-3.0** | Rejected | AGPL's network clause would require publishing TradestXPro's source code. There is already a TypeScript backtester (milestone 4.1G). |
| pandas-ta | 0.4.71b0 | MIT (read) | Rejected | A beta release, and TA-Lib plus our own NumPy references already cover the same indicators. |
| pandas-ta-classic | 0.9.0 | MIT | Deferred | Would only be needed for indicators TA-Lib lacks (e.g. Ichimoku, Supertrend, KST). Those are better hand-written in NumPy against documented formulas, so each one is reviewed and tested. Reconsider in 4.1A.1.3 if that proves slower. |
| pandas | 3.1.2 | BSD-3-Clause | Deferred | Not needed for array maths. Add only if statsmodels or arch require it, which they do. Their install size is measured in 4.1A.1.3/4. |
| Polars | 2.2.0 | MIT | Deferred | Fast dataframes, but the service receives arrays, not tables. Reconsider for large-universe scans in 4.1A.1.5, using benchmarks. |
| Numba | 0.68.1 | BSD-2-Clause | Deferred | Speeds up custom loops, but adds a large LLVM dependency. Add only if 4.1A.1.6 benchmarks show a bottleneck. |
| scikit-learn | 1.9.1 | BSD-3-Clause | Deferred (runtime) | Regime clustering is optional. Machine-learning models would need out-of-sample validation (4.1A.1.4/5). Since 4.1A.3C, version 1.8.0 is a dev-only validation reference (§5). |
| hmmlearn | 0.3.3 | BSD-3-Clause | Deferred | Last release 2024-10-31 (maintenance risk). Hidden Markov models are only "where justified". |
| py_vollib / py-vollib-vectorized | 1.0.12 / 1.0.0 | MIT | Deferred | QuantLib is the stronger independent reference. Reconsider as a second reference in 4.1A.1.4. |
| CVXPY / PyPortfolioOpt / Riskfolio-Lib | 1.9.4 / 1.6.0 / 7.4.1 | Apache-2.0 / MIT / BSD-3 | Evaluated in 4.1A.3C; not added | See §5: SciPy (already installed) solves every 4.1A.3C problem, so none was needed. |
| QuantStats | 0.0.86 | Apache-2.0 | Deferred | The performance statistics (Sharpe, Sortino, drawdown) are simple and will be implemented and tested directly. A 0.0.x version also signals an unstable API. |

## 3. Licensing obligations for the selected set

- **BSD and MIT** (NumPy, SciPy, TA-Lib, FastAPI, Pydantic, Uvicorn): keep their copyright and licence notices when redistributing binaries. The container image includes each package's licence files in `site-packages`.
- No copyleft licence is used. AGPL and Commons Clause libraries are explicitly rejected.
- TradestXPro's own service code is proprietary (`LicenseRef-Proprietary` in `pyproject.toml`).

## 4. Security

- `pip-audit --strict` on the locked runtime set found no known vulnerabilities (2026-12-01).
- CI repeats the audit on every change to the service.
- Versions are pinned in `pyproject.toml` and resolved in `uv.lock`; CI installs with `--frozen`.

## 5. Optimisation and simulation (4.1A.3C)

Evaluated on 2026-12-05 for strategy optimisation (3.9), portfolio optimisation (3.10) and Monte Carlo (3.11). Rule (3.12): the smallest suitable combination; nothing installed without a need.

| Library | Version | Licence | Decision | Reason |
|---|---|---|---|---|
| SciPy `optimize.milp` (HiGHS) | 1.18.1 (installed) | BSD-3; HiGHS MIT | **Used** | Exact mixed-integer programs: whole lots, listed contracts, leg counts, buy/sell direction. Time limit and gap reporting. |
| SciPy `linprog` (HiGHS), `minimize` (SLSQP, L-BFGS-B) | 1.18.1 | BSD-3 | **Used** | Minimum expected shortfall (Rockafellar-Uryasev LP), minimum variance, mean-variance, maximum Sharpe, risk parity (Spinu's convex form). |
| NumPy `random.PCG64` | 2.5.5 (installed) | BSD-3 | **Used** | Seeded, reproducible Monte Carlo. |
| scikit-learn | 1.8.0 | BSD-3 | **Dev-only** | Independent Ledoit-Wolf reference in `validation/quant.py` and the tests (35 MB installed). Not in the production image. |
| CVXPY | 1.9.4 | Apache-2.0 | Not added | A modelling layer over solvers. Integer lots still need a mixed-integer solver installed alongside it, and it brings its own compiled solver packages. SciPy already reaches HiGHS directly for the LP and MILP problems here. |
| PyPortfolioOpt | 1.6.0 | MIT | Not added | Built on CVXPY. Its objectives (minimum variance, maximum Sharpe, efficient risk/return, Ledoit-Wolf) are a few hundred lines in SciPy, validated against closed forms and scikit-learn. |
| Riskfolio-Lib | 7.4.1 | BSD-3 | Not added | Broad (CVXPY, pandas, many risk measures and solvers); much larger than this foundation. Reconsider for the QuantLab programme if its risk measures are needed. |

**Result:** no runtime dependency added. Production install size and start-up are unchanged.

