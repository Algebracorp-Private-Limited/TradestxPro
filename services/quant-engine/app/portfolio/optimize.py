"""Portfolio optimisation foundation: covariance estimation and constrained allocation.

Inputs are periodic simple returns (one column per asset, oldest first). Annualisation multiplies means by
`periods` and covariances by `periods` (default 252 trading days).

Estimators
- sample covariance (ddof = 1) and correlation;
- Ledoit-Wolf shrinkage towards a scaled identity (Ledoit & Wolf 2004, "A well-conditioned estimator for
  large-dimensional covariance matrices"), the estimator scikit-learn implements;
- expected returns are SUPPLIED by the caller, or estimated as the historical mean (documented; the noisiest
  input of mean-variance optimisation), or shrunk towards the cross-sectional mean (James-Stein form).

Objectives (weights sum to the budget, default 1)
- minVariance, meanVariance (maximise μᵀw − λ·wᵀΣw), maxSharpe, riskParity (equal or budgeted risk
  contributions, long-only), minExpectedShortfall (historical CVaR, Rockafellar-Uryasev linear programme).

Constraints: per-asset bounds (concentration / maximum position), sector exposure bounds, turnover from
current weights (Σ|w − w₀| ≤ τ) and proportional transaction costs (deducted from expected return). They are
linear, written in the split form w = w₀ + u − v (u, v ≥ 0), and shared by every objective except risk parity
(bounds only; its convex form has no room for them).

Solvers: SciPy SLSQP for the smooth objectives, SciPy linprog (HiGHS) for the expected-shortfall LP,
L-BFGS-B for risk parity (Spinu's convex formulation). Allocations are model outputs from historical inputs,
not forecasts and not personalised advice.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np
from scipy import sparse
from scipy.optimize import Bounds, LinearConstraint, linprog, minimize

from ..derivatives.risk import var_es

Objective = Literal["minVariance", "meanVariance", "maxSharpe", "riskParity", "minExpectedShortfall"]
ReturnMethod = Literal["supplied", "historical", "shrunk"]


def _clean(returns: list[list[float | None]]) -> np.ndarray:
    x = np.array([[np.nan if v is None else v for v in row] for row in returns], dtype=float)
    if x.ndim != 2:
        raise ValueError("returns must be a table: one row per period, one column per asset")
    x = x[np.all(np.isfinite(x), axis=1)]  # complete periods only (listwise deletion, stated in the output)
    if x.shape[1] < 2:
        raise ValueError("at least two assets are required")
    if x.shape[0] < max(30, x.shape[1] + 2):
        raise ValueError(f"at least {max(30, x.shape[1] + 2)} complete periods are required")
    return x


def ledoit_wolf(x: np.ndarray) -> tuple[np.ndarray, float]:
    """Ledoit-Wolf shrinkage of the (ddof = 0) covariance towards μ·I; returns (Σ̂, shrinkage δ ∈ [0, 1])."""
    t, _p = x.shape
    xc = x - x.mean(axis=0)
    s = xc.T @ xc / t
    mu = np.trace(s) / s.shape[0]
    d2 = float(np.sum((s - mu * np.eye(s.shape[0])) ** 2))
    # Σ_t ‖x_t x_tᵀ − S‖² = Σ_t ‖x_t‖⁴ − 2 Σ_t x_tᵀ S x_t + T‖S‖²  (vectorised)
    sq = np.sum(xc * xc, axis=1)
    b2_bar = float((np.sum(sq * sq) - 2 * np.einsum("ti,ij,tj->", xc, s, xc) + t * np.sum(s * s)) / (t * t))
    b2 = min(b2_bar, d2)
    delta = 0.0 if d2 == 0 else b2 / d2
    return delta * mu * np.eye(s.shape[0]) + (1 - delta) * s, delta


def covariance(returns: list[list[float | None]], method: Literal["sample", "ledoitWolf"] = "ledoitWolf", periods: float = 252.0, names: list[str] | None = None) -> dict[str, Any]:
    x = _clean(returns)
    if names is not None and (len(names) != x.shape[1] or len(set(names)) != len(names)):
        raise ValueError("names must be unique, with one entry per asset")
    if method == "sample":
        cov, delta = np.cov(x, rowvar=False, ddof=1), None
    else:
        cov, delta = ledoit_wolf(x)
    sd = np.sqrt(np.diag(cov))
    if np.any(sd == 0):
        raise ValueError("an asset has no return variation")
    corr = cov / np.outer(sd, sd)
    ev = np.linalg.eigvalsh(cov)
    return {
        "names": names or [f"asset{i + 1}" for i in range(x.shape[1])],
        "observations": int(x.shape[0]),
        "method": method,
        "shrinkage": delta,
        "covariance": (cov * periods).tolist(),
        "correlation": corr.tolist(),
        "volatility": (sd * math.sqrt(periods)).tolist(),
        "conditionNumber": float(ev.max() / ev.min()) if ev.min() > 0 else None,
        "units": f"annualised (× {periods:g} periods); correlation unitless",
    }


@dataclass
class PortfolioSpec:
    returns: list[list[float | None]]
    objective: Objective = "minVariance"
    names: list[str] | None = None
    expected_returns: list[float] | None = None  # annualised, required when return_method = "supplied"
    return_method: ReturnMethod = "historical"
    cov_method: Literal["sample", "ledoitWolf"] = "ledoitWolf"
    periods: float = 252.0
    risk_free: float = 0.0  # annual
    risk_aversion: float = 1.0  # λ in meanVariance
    budget: float = 1.0
    lower: list[float] | float = 0.0
    upper: list[float] | float = 1.0
    sectors: list[str] | None = None
    sector_bounds: dict[str, tuple[float | None, float | None]] = field(default_factory=dict)
    current: list[float] | None = None
    max_turnover: float | None = None
    cost_bps: list[float] | float = 0.0  # proportional cost per unit of traded weight, in basis points
    es_confidence: float = 0.95
    risk_budget: list[float] | None = None


def _vec(v: list[float] | float, n: int, what: str) -> np.ndarray:
    a = np.full(n, float(v)) if isinstance(v, (int, float)) else np.asarray(v, dtype=float)
    if a.shape != (n,):
        raise ValueError(f"{what} must be one number or one per asset")
    return a


def _es(port: np.ndarray, confidence: float) -> tuple[float | None, float | None]:
    """Historical VaR (from the existing risk engine) and ES (losses positive) of periodic portfolio returns.

    ES is the mean of the worst a·T losses, the boundary observation counted with its fractional weight: the
    Rockafellar-Uryasev value the minExpectedShortfall programme minimises, so ties at VaR are not over-averaged.
    """
    try:
        h = var_es(port, confidence)["historical"]
    except ValueError:  # e.g. a portfolio with no return variation
        return None, None
    loss = np.sort(-np.asarray(port, dtype=float)[np.isfinite(port)])[::-1]
    k = (1 - confidence) * len(loss)
    m = math.floor(k)
    tail = float(loss[:m].sum()) + ((k - m) * float(loss[m]) if m < len(loss) else 0.0)
    return float(h["var"]), tail / k


def optimize(spec: PortfolioSpec) -> dict[str, Any]:
    x = _clean(spec.returns)
    t, n = x.shape
    names = spec.names or [f"asset{i + 1}" for i in range(n)]
    if len(names) != n:
        raise ValueError("names must have one entry per asset")
    if len(set(names)) != n:
        raise ValueError("names must be unique")
    cov_p = np.cov(x, rowvar=False, ddof=1) if spec.cov_method == "sample" else ledoit_wolf(x)[0]
    cov = cov_p * spec.periods
    sd = np.sqrt(np.diag(cov))
    if np.any(sd == 0):
        raise ValueError("an asset has no return variation")
    hist_mu = x.mean(axis=0) * spec.periods
    if spec.return_method == "supplied":
        if spec.expected_returns is None or len(spec.expected_returns) != n:
            raise ValueError("expected returns must be supplied, one per asset")
        mu = np.asarray(spec.expected_returns, dtype=float)
        mu_note = "supplied by the caller"
    elif spec.return_method == "shrunk":
        # James-Stein shrinkage of the sample means towards their average (Jorion 1986 form, intensity from
        # the sampling variance of the means).
        m = x.mean(axis=0)
        grand = m.mean()
        inv = np.linalg.pinv(np.cov(x, rowvar=False, ddof=1))
        dev = m - grand
        denom = float(t * dev @ inv @ dev)
        w = min(1.0, (n - 2) / denom) if denom > 0 and n > 2 else 1.0
        mu = ((1 - w) * m + w * grand) * spec.periods
        mu_note = f"historical means shrunk {w:.3f} towards their cross-sectional average (James-Stein)"
    else:
        mu = hist_mu
        mu_note = "historical mean of the supplied returns (noisy; past means are weak forecasts)"
    lo, hi = _vec(spec.lower, n, "lower"), _vec(spec.upper, n, "upper")
    if np.any(lo > hi):
        raise ValueError("a lower bound is above its upper bound")
    if lo.sum() > spec.budget + 1e-12 or hi.sum() < spec.budget - 1e-12:
        raise ValueError("the bounds cannot sum to the budget")
    w0 = _vec(spec.current, n, "current weights") if spec.current is not None else np.zeros(n)
    cost = _vec(spec.cost_bps, n, "costs") / 10_000
    use_split = spec.max_turnover is not None or np.any(cost > 0)

    # Decision vector z = [w (n) | u (n) | v (n)] with w = w0 + u − v when turnover or costs are in play.
    nz = 3 * n if use_split else n
    rows: list[np.ndarray] = []
    rlo: list[float] = []
    rhi: list[float] = []

    def add(row: np.ndarray, a: float, b: float) -> None:
        rows.append(row)
        rlo.append(a)
        rhi.append(b)

    r = np.zeros(nz)
    r[:n] = 1.0
    add(r, spec.budget, spec.budget)
    if spec.sector_bounds and spec.sectors is None:
        raise ValueError("sector bounds need a sector for every asset")
    if spec.sectors is not None:
        if len(spec.sectors) != n:
            raise ValueError("sectors must have one entry per asset")
        for sector, (slo, shi) in spec.sector_bounds.items():
            r = np.zeros(nz)
            r[:n] = [1.0 if s_ == sector else 0.0 for s_ in spec.sectors]
            if not r.any():
                raise ValueError(f"no asset is in sector '{sector}'")
            add(r, -np.inf if slo is None else slo, np.inf if shi is None else shi)
    if use_split:
        for i in range(n):  # w_i − u_i + v_i = w0_i
            r = np.zeros(nz)
            r[i], r[n + i], r[2 * n + i] = 1.0, -1.0, 1.0
            add(r, w0[i], w0[i])
        if spec.max_turnover is not None:
            r = np.zeros(nz)
            r[n:] = 1.0
            add(r, 0.0, spec.max_turnover)
    blo = np.concatenate([lo, np.zeros(2 * n)]) if use_split else lo
    bhi = np.concatenate([hi, np.full(2 * n, np.inf)]) if use_split else hi
    A = np.vstack(rows)
    eq = [i for i in range(len(rows)) if rlo[i] == rhi[i]]
    ineq = [i for i in range(len(rows)) if rlo[i] != rhi[i]]
    lin = [LinearConstraint(A[eq], np.array(rlo)[eq], np.array(rhi)[eq])] + ([LinearConstraint(A[ineq], np.array(rlo)[ineq], np.array(rhi)[ineq])] if ineq else [])

    def wpart(z: np.ndarray) -> np.ndarray:
        return z[:n]

    def tcost(z: np.ndarray) -> float:
        return float(cost @ (z[n : 2 * n] + z[2 * n :])) if use_split else 0.0

    status: str = "OPTIMAL"
    message: str = ""
    if spec.objective == "riskParity":
        if spec.sectors or spec.max_turnover is not None or np.any(lo > 0) or np.any(hi < spec.budget):
            raise ValueError("risk parity supports long-only weights with no other constraints")
        b = np.full(n, 1.0 / n) if spec.risk_budget is None else _vec(spec.risk_budget, n, "risk budget")
        if np.any(b <= 0):
            raise ValueError("risk budgets must be positive")
        b = b / b.sum()
        f = lambda y: 0.5 * y @ cov @ y - b @ np.log(y)  # noqa: E731
        g = lambda y: cov @ y - b / y  # noqa: E731
        res = minimize(f, np.full(n, 1.0 / math.sqrt(float(np.mean(np.diag(cov))))), jac=g, method="L-BFGS-B", bounds=[(1e-12, None)] * n, options={"ftol": 1e-15, "gtol": 1e-12, "maxiter": 5000})
        w = res.x / res.x.sum() * spec.budget
        status = "OPTIMAL" if res.success else "NOT CONVERGED"
        message = str(res.message)
        z = w
    elif spec.objective == "minExpectedShortfall":
        # Rockafellar-Uryasev: min ζ + 1/(a·T) Σ s_t,  s_t ≥ −r_tᵀw − ζ,  s_t ≥ 0 (periodic returns).
        a = 1 - spec.es_confidence
        if not 0 < a < 0.5:
            raise ValueError("ES confidence must be between 0.5 and 1")
        nv = nz + 1 + t
        c = np.zeros(nv)
        c[nz] = 1.0
        c[nz + 1 :] = 1.0 / (a * t)
        c[:nz] += np.concatenate([np.zeros(n), cost, cost]) / spec.periods if use_split else 0.0  # costs as a periodic drag
        # Sparse: one slack per period, so a dense matrix would be T × T (3.2 GB at T = 20,000).
        blocks = [sparse.csr_matrix(-x)]
        if nz > n:
            blocks.append(sparse.csr_matrix((t, nz - n)))
        blocks += [sparse.csr_matrix(-np.ones((t, 1))), -sparse.identity(t, format="csr")]
        a_ub = sparse.hstack(blocks, format="csr")
        b_ub = np.zeros(t)
        a_eq_rows, b_eq, a_lin_ub, b_lin_ub = [], [], [], []
        for row, a_, b_ in zip(rows, rlo, rhi, strict=True):
            full = np.concatenate([row, np.zeros(1 + t)])
            if a_ == b_:
                a_eq_rows.append(full)
                b_eq.append(a_)
            else:
                if math.isfinite(b_):
                    a_lin_ub.append(full)
                    b_lin_ub.append(b_)
                if math.isfinite(a_):
                    a_lin_ub.append(-full)
                    b_lin_ub.append(-a_)
        bounds = list(zip(blo, bhi, strict=True)) + [(None, None)] + [(0, None)] * t
        a_ub_all = sparse.vstack([a_ub, sparse.csr_matrix(np.vstack(a_lin_ub))], format="csr") if a_lin_ub else a_ub
        lp = linprog(c, A_ub=a_ub_all, b_ub=np.concatenate([b_ub, b_lin_ub]), A_eq=sparse.csr_matrix(np.vstack(a_eq_rows)), b_eq=np.array(b_eq), bounds=bounds, method="highs")
        if lp.status != 0:
            return {"status": "INFEASIBLE" if lp.status == 2 else "NOT SOLVED", "message": lp.message}
        z = lp.x[:nz]
        message = str(lp.message)
    else:
        rf = spec.risk_free
        if spec.objective == "minVariance":
            obj = lambda z: float(wpart(z) @ cov @ wpart(z))  # noqa: E731
            jac = lambda z: np.concatenate([2 * cov @ wpart(z), np.zeros(nz - n)])  # noqa: E731
        elif spec.objective == "meanVariance":
            lam = spec.risk_aversion

            def obj(z: np.ndarray) -> float:
                w = wpart(z)
                return float(-(mu @ w - tcost(z)) + lam * w @ cov @ w)

            def jac(z: np.ndarray) -> np.ndarray:
                gz = np.zeros(nz)
                gz[:n] = -mu + 2 * lam * cov @ wpart(z)
                if use_split:
                    gz[n : 2 * n] = cost
                    gz[2 * n :] = cost
                return gz
        else:  # maxSharpe

            def obj(z: np.ndarray) -> float:
                w = wpart(z)
                vol = math.sqrt(max(float(w @ cov @ w), 1e-300))
                return -(float(mu @ w) - tcost(z) - rf * spec.budget) / vol

            jac = None
        starts = [np.clip(np.full(n, spec.budget / n), lo, hi)]
        if spec.objective == "maxSharpe":  # non-convex ratio: several feasible starts
            rng = np.random.default_rng(0)
            for _ in range(6):
                d = rng.dirichlet(np.ones(n)) * spec.budget
                starts.append(np.clip(d, lo, hi))
        best = None
        for s0 in starts:
            z0 = np.concatenate([s0, np.maximum(s0 - w0, 0), np.maximum(w0 - s0, 0)]) if use_split else s0
            res = minimize(obj, z0, jac=jac, method="SLSQP", bounds=Bounds(blo, bhi), constraints=lin, options={"ftol": 1e-14, "maxiter": 1000})
            feasible = res.success or (np.all(A @ res.x >= np.array(rlo) - 1e-7) and np.all(A @ res.x <= np.array(rhi) + 1e-7))
            if feasible and (best is None or res.fun < best.fun):
                best = res
        if best is None:
            return {"status": "INFEASIBLE", "message": "no start reached a point satisfying every constraint"}
        z = best.x
        status = "OPTIMAL" if best.success else "CONVERGENCE WARNING"
        message = str(best.message)
    w = wpart(np.asarray(z, dtype=float)) if spec.objective != "riskParity" else np.asarray(z)
    w = np.where(np.abs(w) < 1e-10, 0.0, w)
    port_var = float(w @ cov @ w)
    vol = math.sqrt(max(port_var, 0.0))
    exp_ret = float(mu @ w)
    turnover = float(np.abs(w - w0).sum())
    costs = float(cost @ np.abs(w - w0))
    rc = w * (cov @ w) / port_var if port_var > 0 else np.zeros(n)
    port_hist = x @ w
    var_p, es_p = _es(port_hist, spec.es_confidence)
    sec: dict[str, float] | None = None
    if spec.sectors is not None:
        sec = {s_: float(sum(w[i] for i in range(n) if spec.sectors[i] == s_)) for s_ in dict.fromkeys(spec.sectors)}
    binding = [names[i] for i in range(n) if abs(w[i] - hi[i]) < 1e-6 or (abs(w[i] - lo[i]) < 1e-6 and lo[i] != 0)]
    return {
        "status": status,
        "message": message,
        "objective": spec.objective,
        "weights": dict(zip(names, map(float, w), strict=True)),
        "expectedReturn": exp_ret,
        "expectedReturnAfterCosts": exp_ret - costs,
        "volatility": vol,
        "sharpe": (exp_ret - costs - spec.risk_free * spec.budget) / vol if vol > 0 else None,
        "riskContributions": dict(zip(names, map(float, rc), strict=True)),
        "historicalVaR": var_p,
        "historicalES": es_p,
        "esConfidence": spec.es_confidence,
        "turnover": turnover,
        "transactionCosts": costs,
        "sectorExposure": sec,
        "atBounds": binding,
        "inputs": {
            "observations": int(t),
            "assets": n,
            "expectedReturns": dict(zip(names, map(float, mu), strict=True)),
            "expectedReturnMethod": mu_note,
            "covariance": spec.cov_method,
            "periods": spec.periods,
        },
        "units": "weights as fractions of the budget; expected return, volatility and costs annualised; VaR/ES are periodic losses (positive) of the historical portfolio returns",
        "limitations": [
            "Allocations follow from the inputs: errors in expected returns dominate mean-variance and maximum-Sharpe results.",
            "Historical covariance and ES assume the sample period is representative; they are not forecasts.",
            "Periods with any missing return were dropped (listwise).",
            "Not personalised advice and not a guaranteed optimal future investment.",
        ],
    }
