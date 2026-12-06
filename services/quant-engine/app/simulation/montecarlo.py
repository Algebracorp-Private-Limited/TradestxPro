"""Monte Carlo and scenario analytics. Every output here is SIMULATED and labelled as such; simulated paths
never stand in for observed market data.

Reproducibility: NumPy's PCG64 generator seeded by the caller (`seed`); the same request reproduces the same
numbers on the same NumPy version (the version is reported).

Return models (periodic log returns unless stated)
- gbm: geometric Brownian motion, exact discretisation  ln(S_{t+Δ}/S_t) = (μ − ½σ²)Δ + σ√Δ·Z.
- bootstrap: i.i.d. resampling of the supplied historical returns.
- blockBootstrap: circular moving-block bootstrap (blocks of `block` consecutive returns), which keeps
  short-range dependence and volatility clustering inside each block.
Several assets are simulated jointly: gbm via the Cholesky factor of the covariance (correlated normals);
bootstrap methods resample whole rows (dates), which keeps the historical cross-correlation.

Scenarios: volatility multipliers, an interest-rate shift (for option repricing), and price gaps applied at
the start (a one-off jump of the given size, optionally with a probability per path).

Risk measures: VaR and ES of the simulated loss (positive = loss) with their Monte Carlo standard errors
(VaR via the asymptotic order-statistic variance α(1−α)/(n·f(q)²) with a kernel density estimate f; ES via the
standard error of the tail mean), and maximum drawdown along each path.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from typing import Any, Literal

import numpy as np

from ..derivatives.options import OptionInput, price
from ..derivatives.risk import worst_tail_mean

Method = Literal["gbm", "bootstrap", "blockBootstrap"]
MAX_CELLS = 5_000_000  # paths × steps × assets
MAX_ASSETS = 100  # bounds the k × k correlation work independently of the path-cell limit


@dataclass
class SimSpec:
    method: Method = "gbm"
    paths: int = 10_000
    steps: int = 21
    seed: int = 12345
    dt: float = 1 / 252  # years per step (gbm)
    mu: list[float] | None = None  # annual drift per asset (gbm)
    sigma: list[float] | None = None  # annual volatility per asset (gbm)
    corr: list[list[float]] | None = None
    history: list[list[float]] | None = None  # periodic simple returns, rows = dates, cols = assets (bootstrap)
    block: int = 5
    vol_multiplier: float = 1.0
    gaps: list[tuple[float, float]] = field(default_factory=list)  # (gap as a fraction, probability per path)


def asset_count(spec: SimSpec) -> int:
    """Number of simulated assets, checked against MAX_ASSETS before anything is allocated."""
    if spec.method == "gbm":
        k = len(spec.sigma or [])
    else:
        h = spec.history or []
        k = len(h[0]) if h and isinstance(h[0], (list, tuple)) else (1 if h else 0)
    if not 1 <= k <= MAX_ASSETS:
        raise ValueError(f"simulations take 1–{MAX_ASSETS} assets")
    return k


def _rng(seed: int) -> np.random.Generator:
    return np.random.Generator(np.random.PCG64(seed))


def simulate_log_returns(spec: SimSpec) -> np.ndarray:
    """Array (paths, steps, assets) of simulated log returns."""
    if not 1 <= spec.paths <= 200_000 or not 1 <= spec.steps <= 2520:
        raise ValueError("paths must be 1–200,000 and steps 1–2,520")
    if spec.method == "gbm" and spec.sigma is None:
        raise ValueError("gbm needs sigma (annual volatility per asset)")
    if spec.method != "gbm" and not spec.history:
        raise ValueError("bootstrap methods need historical returns")
    asset_count(spec)
    rng = _rng(spec.seed)
    if spec.method == "gbm":
        if spec.sigma is None:
            raise ValueError("gbm needs sigma (annual volatility per asset)")
        sig = np.asarray(spec.sigma, dtype=float) * spec.vol_multiplier
        k = len(sig)
        mu = np.zeros(k) if spec.mu is None else np.asarray(spec.mu, dtype=float)
        if mu.shape != (k,) or np.any(sig < 0):
            raise ValueError("mu and sigma need one value per asset; sigma ≥ 0")
        if spec.paths * spec.steps * k > MAX_CELLS:
            raise ValueError(f"paths × steps × assets must be at most {MAX_CELLS:,}")
        c = np.eye(k) if spec.corr is None else np.asarray(spec.corr, dtype=float)
        if c.shape != (k, k) or not np.allclose(c, c.T) or not np.allclose(np.diag(c), 1):
            raise ValueError("corr must be a symmetric matrix with a unit diagonal")
        ev = np.linalg.eigvalsh(c)
        if ev.min() < -1e-10:
            raise ValueError("corr is not positive semi-definite")
        chol = np.linalg.cholesky(c + np.eye(k) * max(0.0, 1e-12 - ev.min()))
        z = rng.standard_normal((spec.paths, spec.steps, k)) @ chol.T
        out = (mu - 0.5 * sig**2) * spec.dt + sig * math.sqrt(spec.dt) * z
    else:
        if not spec.history:
            raise ValueError("bootstrap methods need historical returns")
        h = np.asarray(spec.history, dtype=float)
        if h.ndim == 1:
            h = h[:, None]
        h = h[np.all(np.isfinite(h), axis=1)]
        if len(h) < 30:
            raise ValueError("at least 30 complete historical periods are required")
        if np.any(h <= -1):
            raise ValueError("simple returns must be above −100%")
        lh = np.log1p(h)
        k = lh.shape[1]
        if spec.paths * spec.steps * k > MAX_CELLS:
            raise ValueError(f"paths × steps × assets must be at most {MAX_CELLS:,}")
        mean = lh.mean(axis=0)
        lh = mean + (lh - mean) * spec.vol_multiplier  # volatility scenario: scale deviations, keep the mean
        if spec.method == "bootstrap":
            idx = rng.integers(0, len(lh), size=(spec.paths, spec.steps))
        else:
            b = max(1, min(spec.block, len(lh), spec.steps))  # a block longer than the horizon only allocates unused indices
            nb = math.ceil(spec.steps / b)
            starts = rng.integers(0, len(lh), size=(spec.paths, nb))
            idx = ((starts[:, :, None] + np.arange(b)[None, None, :]) % len(lh)).reshape(spec.paths, nb * b)[:, : spec.steps]
        out = lh[idx]
    for g, p in spec.gaps:
        if g <= -1:
            raise ValueError("a gap must be above −100%")
        hit = rng.random(spec.paths) < p
        out[hit, 0, :] += math.log1p(g)
    return out


def _var_es_se(loss: np.ndarray, conf: float) -> dict[str, float | None]:
    """VaR/ES with standard errors; a standard error that cannot be estimated is None (JSON null)."""
    n = len(loss)
    a = 1 - conf
    var = float(np.quantile(loss, conf))
    # ES over exactly the worst α of the paths, the boundary path at its fractional weight. With ties at VaR
    # (bootstrap histories, option payoffs), averaging every L ≥ VaR would take a larger tail and understate ES; and
    # the interpolated quantile is not an empirical tail boundary, so the excess is measured from an observed loss.
    es, b = worst_tail_mean(loss, a)
    # Density at the quantile by a Gaussian kernel (Silverman bandwidth) for the order-statistic SE.
    sd = float(loss.std(ddof=1))
    iqr = float(np.subtract(*np.quantile(loss, [0.75, 0.25])))
    bw = 0.9 * min(sd, iqr / 1.34 if iqr > 0 else sd) * n ** (-0.2)
    var_se: float | None
    if bw > 0:
        f = float(np.mean(np.exp(-0.5 * ((loss - var) / bw) ** 2)) / (bw * math.sqrt(2 * math.pi)))
        var_se = math.sqrt(a * (1 - a) / n) / f if f > 0 else None
    else:
        var_se = 0.0
    # ES standard error from its influence function, ζ* + (L − ζ*)⁺/α − ES: it includes the error of estimating the
    # tail boundary from the same paths. One path's worth of tail or less (α·n ≤ 1): not estimated.
    es_se = float(np.maximum(loss - b, 0.0).std(ddof=1) / (a * math.sqrt(n))) if a * n > 1 + 1e-9 else None
    return {"var": var, "varStdError": var_se, "es": es, "esStdError": es_se}


def _drawdowns(values: np.ndarray) -> np.ndarray:
    """Maximum drawdown (fraction, positive) of each path; values shape (paths, steps + 1)."""
    peak = np.maximum.accumulate(values, axis=1)
    return np.max(1 - values / peak, axis=1)


def _summary(x: np.ndarray) -> dict[str, float]:
    q = np.quantile(x, [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99])
    return {
        "mean": float(x.mean()),
        "meanStdError": float(x.std(ddof=1) / math.sqrt(len(x))),
        "sd": float(x.std(ddof=1)),
        "p1": float(q[0]),
        "p5": float(q[1]),
        "p25": float(q[2]),
        "p50": float(q[3]),
        "p75": float(q[4]),
        "p95": float(q[5]),
        "p99": float(q[6]),
    }


def _meta(spec: SimSpec) -> dict[str, Any]:
    return {
        "simulated": True,
        "method": spec.method,
        "paths": spec.paths,
        "steps": spec.steps,
        "seed": spec.seed,
        "generator": "NumPy PCG64",
        "numpy": np.__version__,
        "volMultiplier": spec.vol_multiplier,
        "gaps": [{"gap": g, "probability": p} for g, p in spec.gaps],
        "note": "SIMULATED results from the stated model and seed. They are not historical observations or forecasts.",
    }


def portfolio(spec: SimSpec, weights: list[float], value: float = 1.0, confidence: list[float] | None = None) -> dict[str, Any]:
    """Loss distribution of a buy-and-hold portfolio (initial weights, no rebalancing) over the horizon."""
    w = np.asarray(weights, dtype=float)
    if w.shape != (asset_count(spec),):  # checked before simulating
        raise ValueError("one weight per asset is required")
    lr = simulate_log_returns(spec)
    growth = np.exp(np.cumsum(lr, axis=1))  # (paths, steps, assets), relative to the start
    # Weights need not sum to one: the remainder is cash (or borrowing, if negative) held at zero return, so the
    # path value starts at `value` and drawdowns use the same capital base as the P&L.
    cash = 1.0 - float(w.sum())
    vals = value * (cash + np.concatenate([np.full((lr.shape[0], 1), w.sum()), growth @ w], axis=1))
    pnl = vals[:, -1] - vals[:, 0]
    loss = -pnl
    conf = confidence or [0.95, 0.99]
    return {
        **_meta(spec),
        "horizonSteps": spec.steps,
        "pnl": _summary(pnl),
        "probabilityOfLoss": float(np.mean(pnl < 0)),
        "risk": {f"{c:g}": _var_es_se(loss, c) for c in conf},
        "maxDrawdown": _summary(_drawdowns(vals)),  # the running peak starts at `value` > 0; equity may go negative
        "units": "₹ (or the currency of `value`); VaR/ES are losses (positive) over the horizon; drawdown as a fraction of the running peak",
    }


@dataclass(frozen=True)
class SimLeg:
    kind: Literal["CE", "PE", "FUT"]
    qty: float  # units of the underlying (+ long, − short)
    entry: float  # premium or futures price paid/received per unit
    strike: float = 0.0
    days: float | None = None  # calendar days to expiry from today (options: required, None = 0; futures: None = held to the horizon)
    sigma: float = 0.0  # implied volatility used to reprice the leg at the horizon


def horizon_steps(horizon_days: float) -> int:
    """Trading periods in a calendar-day horizon (≈ calendar days × 252/365), at least 1."""
    return max(1, round(horizon_days * 252 / 365))


def strategy(
    spec: SimSpec, spot: float, legs: list[SimLeg], horizon_days: float, r: float = 0.065, q: float = 0.0, rate_shift: float = 0.0, iv_shift: float = 0.0, confidence: list[float] | None = None
) -> dict[str, Any]:
    """P&L distribution of an option strategy at the horizon: the underlying is simulated (one asset), each leg
    is repriced with BSM at its remaining time (intrinsic value once expired), with optional IV and rate shifts."""
    if spot <= 0 or not legs:
        raise ValueError("a positive spot and at least one leg are required")
    if horizon_days <= 0:
        raise ValueError("horizon days must be positive")
    if asset_count(spec) != 1:  # checked before simulating
        raise ValueError("strategy simulation takes one underlying")
    # The simulated path must span exactly the valuation horizon.
    if spec.method == "gbm":
        spec = replace(spec, dt=horizon_days / 365.0 / spec.steps)  # calendar time, as the BSM repricing uses
    elif spec.steps != horizon_steps(horizon_days):
        raise ValueError(f"bootstrap steps are historical trading periods: a {horizon_days:g}-day horizon needs steps = {horizon_steps(horizon_days)} (calendar days × 252/365)")
    lr = simulate_log_returns(spec)
    if lr.shape[2] != 1:
        raise ValueError("strategy simulation takes one underlying")
    cum = np.cumsum(lr[:, :, 0], axis=1)
    st = spot * np.exp(cum[:, -1])

    def price_at_day(day: float) -> np.ndarray:
        """Simulated underlying on the step nearest the given calendar day (0 = today)."""
        k = min(max(round(day / horizon_days * spec.steps), 0), spec.steps)
        return np.full(len(st), spot) if k == 0 else spot * np.exp(cum[:, k - 1])

    rr = r + rate_shift
    pnl = np.zeros(len(st))
    for lg in legs:
        if lg.kind == "FUT":
            # A future expiring before the horizon settles on the underlying at its expiry (carried without interest).
            fut_end = price_at_day(lg.days) if lg.days is not None and lg.days < horizon_days else st
            pnl += lg.qty * (fut_end - lg.entry)
            continue
        days = lg.days or 0.0
        rem = (days - horizon_days) / 365.0
        if rem <= 0:
            # Settled at its own expiry on each path; the proceeds are carried to the horizon without interest.
            se = price_at_day(days)
            v = np.maximum(se - lg.strike, 0.0) if lg.kind == "CE" else np.maximum(lg.strike - se, 0.0)
        else:
            sig = max(lg.sigma + iv_shift, 0.0)
            # Price on a sorted grid and interpolate (BSM is smooth in S): exact at the grid points.
            grid = np.unique(np.quantile(st, np.linspace(0, 1, 2001)))
            pg = np.array([price(OptionInput("bsm", float(s), lg.strike, rem, rr, sig, lg.kind, q)) for s in grid])
            v = np.interp(st, grid, pg)
        pnl += lg.qty * (v - lg.entry)
    conf = confidence or [0.95, 0.99]
    return {
        **_meta(spec),
        "horizonDays": horizon_days,
        "dt": spec.dt if spec.method == "gbm" else None,
        "underlyingAtHorizon": _summary(st),
        "pnl": _summary(pnl),
        "probabilityOfProfit": float(np.mean(pnl > 0)),
        "probabilityOfProfitStdError": float(math.sqrt(max(np.mean(pnl > 0) * (1 - np.mean(pnl > 0)), 0) / len(pnl))),
        "risk": {f"{c:g}": _var_es_se(-pnl, c) for c in conf},
        "scenario": {"ivShift": iv_shift, "rateShift": rate_shift},
        "units": "₹ for the stated quantities (units of the underlying); VaR/ES losses positive",
        "assumptions": (
            "Legs not expired by the horizon are repriced with Black-Scholes-Merton at their implied volatility (+ shift); "
            "legs expiring earlier (options, and futures given `days`) settle on the simulated step nearest their expiry, carried to the horizon without interest; "
            "a future without `days` is held to the horizon. "
            "The path spans the horizon: gbm steps of horizonDays/365/steps years (calendar time); bootstrap steps are trading periods (calendar days × 252/365). "
            "The simulated drift is the caller's (real-world) assumption, not the risk-neutral rate."
        ),
    }
