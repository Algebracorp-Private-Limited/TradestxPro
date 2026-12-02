"""Volatility models: GARCH(1,1) by maximum likelihood, with forecasts.

Model (returns in percent, as the `arch` library recommends for numerical stability):
    r_t = μ + ε_t,  ε_t = σ_t·z_t,  z_t ~ N(0, 1)
    σ²_t = ω + α·ε²_{t−1} + β·σ²_{t−1},   ω > 0, α ≥ 0, β ≥ 0, α + β < 1
The first variance is the exponentially weighted backcast of the first 75 squared residuals around the sample
mean (weights 0.94^i), held fixed during the fit: the convention of `arch`, against which this implementation is validated (same likelihood to ~1e-6).
Forecast: E[σ²_{T+h}] = σ̄² + (α + β)^(h−1)·(σ²_{T+1} − σ̄²), with σ̄² = ω / (1 − α − β).
Realised-volatility estimators (close-to-close, Parkinson, Garman-Klass, Rogers-Satchell, Yang-Zhang) are in
the indicator registry.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.optimize import minimize
from scipy.signal import lfilter


def _backcast(e: np.ndarray) -> float:
    tau = min(75, len(e))
    w = 0.94 ** np.arange(tau)
    w = w / w.sum()
    return float(np.sum(e[:tau] ** 2 * w))


def _variance(e: np.ndarray, omega: float, alpha: float, beta: float, backcast: float) -> np.ndarray:
    """σ²_t = ω + α·ε²_{t−1} + β·σ²_{t−1} with ε²_{−1} = σ²_{−1} = backcast, as a linear filter (fast)."""
    lagged = np.concatenate([[backcast], e[:-1] ** 2])
    u = omega + alpha * lagged
    out, _ = lfilter([1.0], [1.0, -beta], u, zi=[beta * backcast])
    return np.asarray(out, dtype=float)


def _nll(params: np.ndarray, r: np.ndarray, backcast: float) -> float:
    mu, omega, alpha, beta = params
    e = r - mu
    s2 = _variance(e, omega, alpha, beta, backcast)
    if np.any(s2 <= 0) or not np.all(np.isfinite(s2)):
        return 1e12
    return float(0.5 * np.sum(np.log(2 * np.pi) + np.log(s2) + e * e / s2))


def garch11(returns: np.ndarray, horizon: int = 10, periods_per_year: float = 252.0) -> dict[str, Any]:
    """Fits GARCH(1,1) to simple or log returns (as decimals). Returns parameters on the percent scale,
    the conditional volatility series and annualised forecasts."""
    r = np.asarray(returns, dtype=float)
    r = r[np.isfinite(r)] * 100.0
    if len(r) < 100:
        raise ValueError("GARCH needs at least 100 returns")
    if horizon < 1 or horizon > 1000:
        raise ValueError("horizon must be between 1 and 1000")
    var = float(np.var(r))
    if np.ptp(r) == 0:
        raise ValueError("returns have no variation: GARCH cannot be estimated")
    bc = _backcast(r - np.mean(r))  # fixed during the fit, from residuals at the sample mean (as `arch`)
    best = None
    for a0, b0 in ((0.05, 0.90), (0.10, 0.80), (0.02, 0.97)):
        x0 = np.array([float(np.mean(r)), var * (1 - a0 - b0), a0, b0])
        res = minimize(
            _nll,
            x0,
            args=(r, bc),
            method="SLSQP",
            bounds=[(-10 * abs(np.mean(r)) - 1, 10 * abs(np.mean(r)) + 1), (1e-8, 10 * var), (0.0, 1.0), (0.0, 1.0)],
            constraints=[{"type": "ineq", "fun": lambda p: 0.999999 - p[2] - p[3]}],
            options={"ftol": 1e-12, "maxiter": 1000},
        )
        if best is None or res.fun < best.fun:
            best = res
    assert best is not None
    mu, omega, alpha, beta = (float(v) for v in best.x)
    e = r - mu
    s2 = _variance(e, omega, alpha, beta, bc)
    persistence = alpha + beta
    long_run = omega / (1 - persistence) if persistence < 1 else math.nan
    nxt = omega + alpha * e[-1] ** 2 + beta * s2[-1]
    fc = [long_run + persistence ** (h - 1) * (nxt - long_run) for h in range(1, horizon + 1)]
    ann = math.sqrt(periods_per_year)
    return {
        "params": {"mu": mu, "omega": omega, "alpha": alpha, "beta": beta},
        "scale": "returns in percent",
        "persistence": persistence,
        "halfLifePeriods": (math.log(0.5) / math.log(persistence)) if 0 < persistence < 1 else None,
        "logLikelihood": -float(best.fun),
        "converged": bool(best.success),
        "conditionalVolPct": np.sqrt(s2).tolist(),
        "longRunVolAnnualPct": math.sqrt(long_run) * ann if math.isfinite(long_run) else None,
        "forecastVolPct": [math.sqrt(v) for v in fc],
        "forecastVolAnnualPct": [math.sqrt(v) * ann for v in fc],
        "assumptions": "Normal innovations, constant mean; parameters are estimates with sampling error; not a guarantee of future volatility.",
    }
