# XChart PRO — Python Library and Quant Engine Assessment (B.01.7)

Existing engine: `services/quant-engine` (FastAPI). Installed today (pyproject): numpy 2.5.5, scipy 1.18.1,
TA-Lib 0.8.3.post1, statsmodels 0.15.0, arch 9.0.0; dev: pytest, httpx, ruff, mypy, pip-audit, QuantLib 1.44,
scikit-learn 1.8.0. Coordination: Phase 4.1A (engine, router, cross-validation), Phase 4.1G-P (library policy).

**Decision for B.01–B.07: no new dependency.** All B.04–B.07 geometry and statistics are small, deterministic
TypeScript functions (to run in the browser with the drawing engine), cross-checked against independent reference
implementations in tests; heavier statistics remain in the existing engine.

| Library | Responsibility | Status | Overlap | Licence | Commercial | Maintenance | Accuracy | Performance / memory | Security | Deployment | Benefit → decision |
|---|---|---|---|---|---|---|---|---|---|---|---|
| NumPy | Numerics | Installed | Core | BSD-3 | Yes | Active | Reference | Vectorised, low | pip-audit clean in CI | Wheels | Keep |
| SciPy | Stats, regression, optimisation, signal | Installed | — | BSD-3 | Yes | Active | Reference | Good | CI audited | Wheels | Keep (quantile regression reference via `scipy.optimize.linprog` if needed server-side) |
| TA-Lib | Indicators, candlesticks | Installed | 202-indicator registry cross-validation | BSD (C lib) | Yes | Active (0.8) | Matches TS within tolerance | C speed | C extension | Requires wheel | Keep |
| Statsmodels | Statistical models | Installed | 4.1A regression/time series | BSD-3 | Yes | Active | Reference | Moderate | CI | Wheels | Keep (QuantReg as server-side check) |
| ARCH | Volatility models | Installed | 4.1A volatility | NCSA | Yes | Active | Reference | Moderate | CI | Wheels | Keep |
| Polars | Large datasets | Not installed | pandas-free engine today | MIT | Yes | Active | n/a | Fast, columnar | Rust ext. | Wheels (~30 MB) | **Defer** to B.33 (tick recording) if datasets exceed NumPy comfort |
| Pandas | Compatible workflows | Not installed (transitive only if any) | — | BSD-3 | Yes | Active | — | Higher memory | — | Wheels | **Do not add**; NumPy suffices |
| Numba | JIT acceleration | Not installed | — | BSD-2 | Yes | Active | — | Fast after JIT; LLVM size | LLVM | Heavy image | **Defer**; benchmark first (Section 5) |
| Scikit-learn | Validated classification | Dev only | 4.1A regimes evidence | BSD-3 | Yes | Active | — | Moderate | — | Wheels | Keep dev; runtime only with a validated use-case |
| PyWavelets | Cycles/signal | Not installed | Hurst/entropy indicators exist | MIT | Yes | Active | — | Light | — | Wheels | **Defer** to B.09 cycles |
| QuantLib | Derivatives pricing | Dev (validation) | Black-Scholes in TS/Python | BSD-modified | Yes | Active | Reference | C++ | — | Large wheel | Keep for validation; B.42 GEX validation |
| Vollib (py_vollib) | Fast IV/Greeks | Not installed | Own IV/Greeks validated vs QuantLib | MIT | Yes | **Low activity** | Good (Jäckel) | Fast | Pure Python + deps | Wheels | **Reject for now**; existing validated IV |
| CVXPY | Constrained optimisation | Not installed | 4.1A strategy optimiser uses discrete search/SciPy | Apache-2 | Yes | Active | Solver-dependent | Solver memory | Native solvers | Heavy | **Defer** to B.22/B.65 if needed |
| Riskfolio-Lib | Portfolio risk | Not installed | 4.1A portfolio foundation | BSD-3 | Yes | Active | — | Pulls CVXPY, pandas | Large dep tree | Heavy | **Reject for now** (dependency growth) |
| DhanHQ Python SDK | Market-data integration | Not installed | TS Dhan client (auth, quotes) | MIT (per PyPI summary, UNVERIFIED) | Check terms | Active | n/a | — | Handles tokens: server-side only | Light | **Defer** to B.32/B.33 owner-tested integration; TS client preferred to avoid a second gateway |

No library was installed by B.01. Any addition requires: licence check, pip-audit, benchmark, and a validated
benefit over existing code.
