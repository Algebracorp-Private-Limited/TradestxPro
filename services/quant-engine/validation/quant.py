"""Phase 4.1A.3C validation: higher-order Greeks, scenario repricing, strategy and portfolio optimisation and
Monte Carlo simulation, each against an independent reference.

    uv run python -m validation.quant [--summary] [--check]

References: QuantLib 1.44 (dividend rho; analytic vega differentiated twice for ultima), closed-form portfolio
solutions, scikit-learn's Ledoit-Wolf, SciPy's trust-constr solver from another start, brute-force enumeration
through the existing payoff engine, and analytic lognormal results for the simulations (judged in Monte Carlo
standard errors with fixed seeds, so the run is deterministic). Synthetic data only; no market data.
"""

from __future__ import annotations

import itertools
import json
import math
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import LinearConstraint, minimize
from scipy.stats import norm

from app.derivatives import payoff as po
from app.derivatives.options import OptionInput, greeks, price
from app.derivatives.positions import Position, scenarios
from app.portfolio.optimize import PortfolioSpec, ledoit_wolf
from app.portfolio.optimize import optimize as popt
from app.simulation.montecarlo import SimLeg, SimSpec, portfolio, simulate_log_returns, strategy
from app.strategy.optimize import Contract, Spec
from app.strategy.optimize import optimize as sopt

HERE = Path(__file__).parent


def _check(name: str, reference: str, tolerance: float, fn: Callable[[], tuple[float, int]]) -> dict[str, Any]:
    worst, cases = fn()
    return {"name": name, "reference": reference, "tolerance": tolerance, "cases": cases, "worst": worst, "pass": bool(worst <= tolerance)}


# --- Greeks ---------------------------------------------------------------------------------------------------


def _grid() -> list[tuple[float, float, int, float, float, float, str]]:
    out = []
    for s in (100.0, 24000.0):
        for m in (0.7, 0.9, 1.0, 1.1, 1.3):
            for days in (7, 30, 91, 365):
                for sig in (0.1, 0.3, 0.8):
                    for r, q in ((0.0, 0.0), (0.065, 0.012)):
                        for right in ("CE", "PE"):
                            out.append((s, s * m, days, sig, r, q, right))
    return out


def epsilon_vs_quantlib() -> tuple[float, int]:
    from validation.derivatives import _ql_bsm

    worst, n = 0.0, 0
    for s, k, days, sig, r, q, right in _grid():
        o = _ql_bsm({"model": "bsm", "S": s, "K": k, "days": days, "r": r, "q": q, "sigma": sig, "right": right})
        mine = greeks(OptionInput("bsm", s, k, days / 365, r, sig, right, q)).epsilon  # type: ignore[arg-type]
        worst = max(worst, abs(mine - o.dividendRho() / 100) / (s / 100))
        n += 1
    return worst, n


def ultima_vs_quantlib() -> tuple[float, int]:
    from validation.derivatives import _ql_vega

    worst, n = 0.0, 0
    for s, k, days, sig, r, q, right in _grid():
        c = {"model": "bsm", "S": s, "K": k, "days": days, "r": r, "q": q, "sigma": sig, "right": right}
        t = days / 365
        h = 1e-3
        # ∂²vega/∂σ² by a central second difference of QuantLib's analytic vega (per vol point), one Richardson
        # step; ÷10⁴ converts the two remaining σ derivatives to vol points (ultima per vol point = raw ÷ 10⁶).
        d_h = (_ql_vega(c, s, t, sig + h) - 2 * _ql_vega(c, s, t, sig) + _ql_vega(c, s, t, sig - h)) / (h * h)
        d_h2 = (_ql_vega(c, s, t, sig + h / 2) - 2 * _ql_vega(c, s, t, sig) + _ql_vega(c, s, t, sig - h / 2)) / (h * h / 4)
        ref = (4 * d_h2 - d_h) / 3 / 10_000
        mine = greeks(OptionInput("bsm", s, k, t, r, sig, right, q)).ultima  # type: ignore[arg-type]
        worst = max(worst, abs(mine - ref) / max(abs(ref), s * 1e-10))
        n += 1
    return worst, n


def stability_extremes() -> tuple[float, int]:
    """Put-call parity residual (scaled by S) and finiteness from 1 minute to 1 day, moneyness 0.3–3."""
    worst, n = 0.0, 0
    for minutes in (1, 5, 30, 375, 1440):
        t = minutes / (60 * 24 * 365)
        for m in (0.3, 0.5, 0.9, 0.99, 1.0, 1.01, 1.1, 2.0, 3.0):
            for sig in (0.02, 0.2, 1.0, 3.0):
                c, p = OptionInput("bsm", 24000, 24000 * m, t, 0.065, sig, "CE"), OptionInput("bsm", 24000, 24000 * m, t, 0.065, sig, "PE")
                g = [*greeks(c).as_dict().values(), *greeks(p).as_dict().values()]
                if not all(math.isfinite(v) for v in g):
                    return math.inf, n
                worst = max(worst, abs(price(c) - price(p) - (24000 - 24000 * m * math.exp(-0.065 * t))) / 24000)
                n += 1
    return worst, n


def taylor_small_moves() -> tuple[float, int]:
    """Full revaluation vs the delta-gamma Taylor estimate for ±0.05% spot moves (relative difference)."""
    worst, n = 0.0, 0
    for k, right, lots in ((24000, "CE", 1), (23500, "PE", -2), (25000, "CE", 3)):
        pos = [Position(right, "N", 24000, lots, 75, k, 30, 0.15)]  # type: ignore[arg-type]
        for x in scenarios(pos, [-0.05, 0.05], [0.0], [0.0])["scenarios"]:
            worst = max(worst, abs(x["taylorPnl"] - x["pnl"]) / max(abs(x["pnl"]), 1e-9))
            n += 1
    return worst, n


# --- strategy optimisation ------------------------------------------------------------------------------------


def _chain(strikes: list[int], rights: tuple[str, ...]) -> list[Contract]:
    out = []
    for k in strikes:
        for right in rights:
            p = price(OptionInput("bsm", 24000, k, 7 / 365, 0.065, 0.15, right))  # type: ignore[arg-type]
            h = max(0.05, p * 0.01)
            out.append(Contract(f"{right}{k}", right, float(k), 7, round(max(p - h, 0.05), 2), round(p + h, 2), 0.15, 1e6))  # type: ignore[arg-type]
    return out


def _enumerate(cs: list[Contract], lot: float, max_lots: int, max_legs: int) -> list[tuple[tuple[int, ...], dict[str, Any]]]:
    out = []
    for qv in itertools.product(range(-max_lots, max_lots + 1), repeat=len(cs)):
        used = sum(1 for v in qv if v)
        if not 1 <= used <= max_legs:
            continue
        legs = [po.Leg(c.right, v * lot, c.ask if v > 0 else c.bid, c.strike) for c, v in zip(cs, qv, strict=True) if v]  # type: ignore[arg-type]
        out.append((qv, po.analyze(legs, 24000, 0.0, 0.065)))
    return out


def milp_vs_enumeration() -> tuple[float, int]:
    worst, n = 0.0, 0
    universes = [_chain([23750, 24000, 24250], ("CE",)), _chain([23750, 24000, 24250], ("PE",)), _chain([23750, 24250], ("CE", "PE"))]
    for cs in universes:
        allc = _enumerate(cs, 75, 2, 3)
        defined = [(q, a) for q, a in allc if not a["unlimitedLoss"]]
        # minimum max loss with ≥ ₹1 profit at 24,250
        ok = [a for _, a in defined if np.interp(24250, a["grid"], a["pnlAtExpiry"]) >= 1]
        if ok:
            ref = min(-a["maxLoss"] for a in ok)
            r = sopt(Spec(24000, 75, cs, "minMaxLoss", max_lots=2, max_legs=3, targets=[(24250.0, 1.0)]))
            worst = max(worst, abs(r["maxLoss"] - ref) / max(1.0, ref))
            n += 1
        both = [a for _, a in defined if not a["unlimitedProfit"] and a["maxLoss"] < 0]
        if both:
            ref = max(a["maxProfit"] / -a["maxLoss"] for a in both)
            r = sopt(Spec(24000, 75, cs, "maxRewardRisk", max_lots=2, max_legs=3, reward_range_pct=100))
            worst = max(worst, abs(r["rewardRisk"] - ref) / max(1.0, abs(ref)))
            n += 1
    return worst, n


# --- portfolio ------------------------------------------------------------------------------------------------


def _returns(n: int, t: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    a = rng.normal(size=(n, n)) * 0.01
    return rng.multivariate_normal(np.linspace(0.0003, 0.0008, n), a @ a.T + np.eye(n) * 1e-4, size=t)


def portfolio_closed_forms() -> tuple[float, int]:
    worst, n = 0.0, 0
    for seed in range(5):
        x = _returns(6, 500, seed)
        sig, mu, one = np.cov(x, rowvar=False) * 252, x.mean(0) * 252, np.ones(6)
        refs = {"minVariance": np.linalg.solve(sig, one), "maxSharpe": np.linalg.solve(sig, mu)}
        for obj, w in refs.items():
            # Σ⁻¹μ normalised is the maximum-Sharpe portfolio only when 1ᵀΣ⁻¹μ > 0 (otherwise it is the minimum
            # and the supremum lies on the bounds), and only when it fits inside the ±10 bounds.
            if w.sum() <= 0 or np.abs(w / w.sum()).max() > 10:
                continue
            w = w / w.sum()
            r = popt(PortfolioSpec(x.tolist(), obj, cov_method="sample", lower=-10, upper=10))  # type: ignore[arg-type]
            worst = max(worst, float(np.abs(np.array(list(r["weights"].values())) - w).max()))
            n += 1
    return worst, n


def portfolio_constrained_vs_trust_constr() -> tuple[float, int]:
    """Constrained minimum variance (bounds + sector caps): objective value against SciPy trust-constr started
    from a different point (relative difference)."""
    worst, n = 0.0, 0
    for seed in range(5):
        x = _returns(6, 400, seed + 10)
        sec = list("aabbcc")
        r = popt(PortfolioSpec(x.tolist(), "minVariance", cov_method="sample", upper=0.35, sectors=sec, sector_bounds={"a": (None, 0.25), "b": (0.3, None)}))
        sig = np.cov(x, rowvar=False) * 252
        a = np.array([[1] * 6, [1, 1, 0, 0, 0, 0], [0, 0, 1, 1, 0, 0]], dtype=float)
        ref = minimize(
            lambda w: w @ sig @ w,
            np.array([0.05, 0.05, 0.3, 0.3, 0.15, 0.15]),
            jac=lambda w: 2 * sig @ w,
            method="trust-constr",
            bounds=[(0, 0.35)] * 6,
            constraints=[LinearConstraint(a, [1, -np.inf, 0.3], [1, 0.25, np.inf])],
            options={"gtol": 1e-12, "xtol": 1e-14, "maxiter": 5000},
        )
        mine = r["volatility"] ** 2
        worst = max(worst, abs(mine - ref.fun) / ref.fun)
        n += 1
    return worst, n


def risk_parity_contributions() -> tuple[float, int]:
    worst, n = 0.0, 0
    for seed in range(5):
        x = _returns(8, 400, seed + 20)
        b = np.random.default_rng(seed).uniform(0.5, 2, 8)
        b /= b.sum()
        r = popt(PortfolioSpec(x.tolist(), "riskParity", risk_budget=b.tolist()))
        worst = max(worst, float(np.abs(np.array(list(r["riskContributions"].values())) - b).max()))
        n += 1
    return worst, n


def ledoit_wolf_vs_sklearn() -> tuple[float, int]:
    from sklearn.covariance import ledoit_wolf as lw

    worst, n = 0.0, 0
    for seed in range(5):
        x = np.random.default_rng(seed).normal(size=(60 + 20 * seed, 10 + seed))
        a, d = ledoit_wolf(x)
        b, e = lw(x)
        worst = max(worst, float(np.abs(a - b).max() / np.abs(b).max()), abs(d - e))
        n += 1
    return worst, n


def min_es_vs_enumeration() -> tuple[float, int]:
    """Minimum historical ES (LP) against a dense grid over two-asset weights (the LP must not be worse)."""
    worst, n = 0.0, 0
    for seed in range(5):
        x = _returns(2, 400, seed + 30)
        r = popt(PortfolioSpec(x.tolist(), "minExpectedShortfall", es_confidence=0.95))

        def es(w: float) -> float:
            p = x @ np.array([w, 1 - w])
            q = np.quantile(p, 0.05)
            return float(-p[p <= q].mean())

        ref = min(es(w) for w in np.linspace(0, 1, 4001))
        worst = max(worst, max(0.0, r["historicalES"] - ref) / ref)
        n += 1
    return worst, n


# --- Monte Carlo (z-scores: |simulated − analytic| / Monte Carlo standard error) ---------------------------------


def mc_gbm_moments() -> tuple[float, int]:
    zs = []
    for seed, mu, sig in ((1, 0.1, 0.2), (2, 0.0, 0.4), (3, -0.05, 0.15)):
        r = portfolio(SimSpec("gbm", paths=100_000, steps=1, dt=1.0, mu=[mu], sigma=[sig], seed=seed), [1.0], 100.0)
        zs.append(abs(r["pnl"]["mean"] - 100 * (math.exp(mu) - 1)) / r["pnl"]["meanStdError"])
        var = 100 - 100 * math.exp(mu - 0.5 * sig * sig + sig * norm.ppf(0.01))
        zs.append(abs(r["risk"]["0.99"]["var"] - var) / r["risk"]["0.99"]["varStdError"])
        # ES of the loss: 100 − E[S | S ≤ q] with E[S·1{S≤k}] = 100·e^μ·N((ln(k/100) − (μ + σ²/2))/σ)
        k = 100 - var
        es = 100 - 100 * math.exp(mu) * norm.cdf((math.log(k / 100) - (mu + 0.5 * sig * sig)) / sig) / 0.01
        zs.append(abs(r["risk"]["0.99"]["es"] - es) / r["risk"]["0.99"]["esStdError"])
    return max(zs), len(zs)


def mc_option_vs_bsm() -> tuple[float, int]:
    zs = []
    for seed, k, right in ((4, 100, "CE"), (5, 90, "PE"), (6, 110, "CE")):
        res = strategy(SimSpec("gbm", paths=200_000, steps=1, dt=0.25, mu=[0.065], sigma=[0.2], seed=seed), 100, [SimLeg(right, 1, 0.0, k, 91.25, 0.2)], 91.25, r=0.065)  # type: ignore[arg-type]
        bs = price(OptionInput("bsm", 100, k, 0.25, 0.065, 0.2, right))  # type: ignore[arg-type]
        zs.append(abs(res["pnl"]["mean"] * math.exp(-0.065 * 0.25) - bs) / (res["pnl"]["meanStdError"] * math.exp(-0.065 * 0.25)))
    return max(zs), len(zs)


def mc_correlation() -> tuple[float, int]:
    worst, n = 0.0, 0
    for seed, rho in ((7, 0.6), (8, -0.4), (9, 0.9)):
        lr = simulate_log_returns(SimSpec("gbm", paths=50_000, steps=4, mu=[0, 0], sigma=[0.2, 0.3], corr=[[1, rho], [rho, 1]], seed=seed))
        est = float(np.corrcoef(lr.reshape(-1, 2).T)[0, 1])
        se = (1 - rho * rho) / math.sqrt(lr.shape[0] * lr.shape[1])
        worst = max(worst, abs(est - rho) / se)
        n += 1
    return worst, n


def run() -> dict[str, Any]:
    checks = [
        _check("epsilon (dividend rho) vs QuantLib dividendRho", "QuantLib 1.44 AnalyticEuropeanEngine", 1e-9, epsilon_vs_quantlib),
        _check("ultima vs second difference of QuantLib analytic vega", "QuantLib 1.44 vega, Richardson-extrapolated second difference (relative error)", 1e-4, ultima_vs_quantlib),
        _check("near-expiry and deep ITM/OTM: finite Greeks, put-call parity", "parity identity (residual / S)", 1e-12, stability_extremes),
        _check("scenario repricing vs Taylor for small moves", "delta-gamma expansion (relative difference, ±0.05% moves)", 1e-3, taylor_small_moves),
        _check("strategy MILP vs brute-force enumeration", "exhaustive search with the existing payoff engine (relative difference)", 1e-9, milp_vs_enumeration),
        _check("minimum variance and maximum Sharpe vs closed forms", "Σ⁻¹1 / 1ᵀΣ⁻¹1 and Σ⁻¹μ / 1ᵀΣ⁻¹μ (max weight difference)", 1e-5, portfolio_closed_forms),
        _check("constrained minimum variance vs trust-constr", "SciPy trust-constr from another start (relative objective difference)", 1e-6, portfolio_constrained_vs_trust_constr),
        _check("risk parity: risk contributions equal the budgets", "definition (max absolute difference)", 1e-6, risk_parity_contributions),
        _check("Ledoit-Wolf shrinkage vs scikit-learn", "sklearn.covariance.ledoit_wolf 1.8.0 (relative difference)", 1e-12, ledoit_wolf_vs_sklearn),
        _check("minimum expected shortfall LP vs grid search", "4,001-point weight grid (relative excess of the LP's ES)", 1e-9, min_es_vs_enumeration),
        _check("GBM mean, VaR and ES vs lognormal closed forms", "analytic lognormal (|z| in Monte Carlo standard errors)", 4.0, mc_gbm_moments),
        _check("risk-neutral Monte Carlo option value vs Black-Scholes", "BSM closed form (|z|)", 4.0, mc_option_vs_bsm),
        _check("correlated simulation recovers the target correlation", "target ρ (|z| with SE (1 − ρ²)/√n)", 4.0, mc_correlation),
    ]
    return {"checks": checks, "allPass": all(c["pass"] for c in checks)}


def main() -> None:
    res = run()
    for r in res["checks"]:
        print(f"{'PASS' if r['pass'] else 'FAIL'}  {r['name']}: worst {r['worst']:.3g} (tolerance {r['tolerance']:g}, {r['cases']} cases)")
    if "--summary" in sys.argv:
        summary = {"checks": [{k: v for k, v in r.items() if k in ("name", "reference", "tolerance", "cases", "pass")} for r in res["checks"]], "allPass": res["allPass"]}
        (HERE.parent / "app" / "strategy" / "validation.json").write_text(json.dumps(summary, indent=1) + "\n")
        print("wrote app/strategy/validation.json (Phase 4.1A.3C: Greeks, optimisation, simulation)")
    if "--check" in sys.argv:
        if not res["allPass"]:
            print("4.1A.3C validation: FAILED")
            sys.exit(1)
        print("4.1A.3C validation: all checks pass")


if __name__ == "__main__":
    main()
