"""Value at Risk and Expected Shortfall for a return series.

Losses are reported as positive numbers (fractions of the position value). Methods:
- historical: empirical quantile of the returns (linear interpolation between order statistics, NumPy's
  default) and the mean of the returns at or below it;
- parametric normal: −(μ + σ·z_α) and −(μ − σ·φ(z_α)/α), with σ the sample standard deviation;
- Cornish-Fisher: the normal quantile adjusted for sample skewness and excess kurtosis.
A horizon of h periods scales by √h (i.i.d. returns, mean scaled by h); this is an assumption, stated in
the output, and understates risk when volatility clusters.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.stats import kurtosis, norm, skew


def var_es(returns: np.ndarray, confidence: float = 0.99, horizon: int = 1) -> dict[str, Any]:
    r = np.asarray(returns, dtype=float)
    r = r[np.isfinite(r)]
    if len(r) < 30:
        raise ValueError("VaR needs at least 30 returns")
    if not 0.5 < confidence < 1:
        raise ValueError("confidence must be between 0.5 and 1 (e.g. 0.95 or 0.99)")
    if horizon < 1 or horizon > 250:
        raise ValueError("horizon must be between 1 and 250 periods")
    a = 1 - confidence
    mu, sd = float(np.mean(r)), float(np.std(r, ddof=1))
    if np.ptp(r) == 0:  # every return identical (the sample sd can be a rounding-level, non-zero number)
        raise ValueError("returns have no variation: VaR is undefined")
    z = float(norm.ppf(a))
    sc = math.sqrt(horizon)
    q = float(np.quantile(r, a))
    hist_var = -q
    hist_es = -float(np.mean(r[r <= q]))
    s, k = float(skew(r)), float(kurtosis(r))  # excess kurtosis
    zcf = z + (z * z - 1) * s / 6 + (z**3 - 3 * z) * k / 24 - (2 * z**3 - 5 * z) * s * s / 36
    out = {
        "confidence": confidence,
        "horizon": horizon,
        "observations": len(r),
        "historical": {"var": hist_var * sc, "es": hist_es * sc},
        "parametricNormal": {"var": -(mu * horizon + sd * sc * z), "es": -(mu * horizon - sd * sc * float(norm.pdf(z)) / a)},
        "cornishFisher": {"var": -(mu * horizon + sd * sc * zcf), "skew": s, "excessKurtosis": k},
        "assumptions": f"Losses as positive fractions; {horizon}-period figures scale 1-period ones by √{horizon} (i.i.d. returns). Historical VaR is limited to the sample's worst moves.",
    }
    return out


def worst_tail_mean(loss: np.ndarray, alpha: float) -> tuple[float, float]:
    """Mean of the worst α of an empirical loss sample (losses positive), the boundary observation at its fractional
    weight: the Rockafellar-Uryasev value min_ζ ζ + E[(L − ζ)⁺]/α. Returns (ES, the boundary loss ζ*); ζ* is an
    observed loss, so ES never exceeds the largest loss and ties at the boundary are not over-averaged."""
    lo = np.sort(np.asarray(loss, dtype=float))[::-1]
    k = alpha * len(lo)
    m = min(math.floor(k), len(lo) - 1)
    b = float(lo[m])
    return float(lo[:m].sum() + (k - m) * b) / k, b


def portfolio_greeks(positions: list[dict[str, float]]) -> dict[str, float]:
    """Sums quantity × Greek over positions: [{qty, delta, gamma, theta, vega, rho}]."""
    keys = ("delta", "gamma", "theta", "vega", "rho")
    return {k: float(sum(p.get("qty", 0.0) * p.get(k, 0.0) for p in positions)) for k in keys}
