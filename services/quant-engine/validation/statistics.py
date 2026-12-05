"""Statistics validation (Phase 4.1A.3B): each library-backed result against a separate implementation.

    uv run python -m validation.statistics [--summary] [--check]

statsmodels and arch do the estimation in `app/stats`. Every check below recomputes the same quantity another
way — a second library, a textbook formula in NumPy, or an in-house likelihood evaluated at the reported
parameters — on deterministic synthetic data, and reports the worst error against a stated tolerance.
Synthetic data are generated here with fixed seeds; no market data are used or implied.
"""

from __future__ import annotations

import json
import math
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import minimize

from app.derivatives.volatility import _backcast, garch11
from app.stats import regime, regression, stationarity, timeseries, volatility
from app.stats.common import half_life

HERE = Path(__file__).parent
SQRT2_OV_PI = math.sqrt(2 / math.pi)


def ar1(n: int, phi: float, seed: int, c: float = 0.0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    x = np.full(n + 200, c / (1 - phi))
    for t in range(1, n + 200):
        x[t] = c + phi * x[t - 1] + rng.standard_normal()
    return x[200:]


def garch_sim(n: int, seed: int, omega: float = 0.02, a: float = 0.08, b: float = 0.9, g: float = 0.0) -> np.ndarray:
    """Returns in percent from GJR-GARCH(1,1,1) (g = 0: GARCH(1,1))."""
    rng = np.random.default_rng(seed)
    s2, r = omega / (1 - a - g / 2 - b), np.empty(n)
    for t in range(n):
        r[t] = math.sqrt(s2) * rng.standard_normal()
        s2 = omega + (a + g * (r[t] < 0)) * r[t] ** 2 + b * s2
    return r


def egarch_sim(n: int, seed: int, omega: float, a: float, g: float, b: float) -> np.ndarray:
    rng = np.random.default_rng(seed)
    ln, r = omega / (1 - b), np.empty(n)
    for t in range(n):
        z = rng.standard_normal()
        r[t] = math.exp(ln / 2) * z
        ln = omega + a * (abs(z) - SQRT2_OV_PI) + g * z + b * ln
    return r


def rel(a: float, b: float) -> float:
    return abs(a - b) / max(1.0, abs(b))


def check(name: str, reference: str, tolerance: float, errors: list[float], extra: bool = True) -> dict[str, Any]:
    worst = float(max(errors)) if errors else math.nan
    return {"name": name, "reference": reference, "tolerance": tolerance, "worst": worst, "cases": len(errors), "pass": bool(extra and errors and worst <= tolerance)}


# ---- stationarity --------------------------------------------------------------------------------------------


def c_adf() -> dict[str, Any]:
    from arch.unitroot import ADF

    errs = []
    for seed, phi in ((1, 0.5), (2, 0.95), (3, 1.0)):
        x = ar1(400, phi, seed) if phi < 1 else np.cumsum(np.random.default_rng(seed).standard_normal(400))
        for reg in ("c", "ct"):
            for lags in (0, 2, 5):
                ours = stationarity.adf(x, reg, max_lag=lags, autolag=None)
                ref = ADF(x, lags=lags, trend=reg)
                errs.append(rel(ours["statistic"], float(ref.stat)))
    return check("ADF statistic", "arch.unitroot.ADF, same lags and deterministic terms", 1e-8, errs)


def c_kpss() -> dict[str, Any]:
    from arch.unitroot import KPSS

    errs = []
    for seed in (4, 5):
        for x in (ar1(400, 0.5, seed), np.cumsum(np.random.default_rng(seed).standard_normal(400))):
            for reg in ("c", "ct"):
                for lags in (3, 8):
                    ours = stationarity.kpss_test(x, reg, lags)
                    errs.append(rel(ours["statistic"], float(KPSS(x, lags=lags, trend=reg).stat)))
    return check("KPSS statistic", "arch.unitroot.KPSS, same bandwidth", 1e-8, errs)


def c_engle_granger() -> dict[str, Any]:
    from arch.unitroot import engle_granger

    errs, hedge = [], []
    for seed in (6, 7, 8):
        rng = np.random.default_rng(seed)
        x = np.cumsum(rng.standard_normal(600)) + 50
        y = 3 + 1.5 * x + ar1(600, 0.7, seed + 100)
        ours = stationarity.engle_granger(y.tolist(), {"x": x.tolist()})
        ref = engle_granger(y, x, trend="c", lags=ours["residualAdf"]["lagsUsed"])
        errs.append(rel(ours["statistic"], float(ref.stat)))
        coef, *_ = np.linalg.lstsq(np.column_stack([np.ones_like(x), x]), y, rcond=None)
        hedge.append(abs(ours["hedgeRatios"]["x"] - coef[1]))
    return check("Engle-Granger statistic and hedge ratio", "arch.unitroot.engle_granger; NumPy least squares", 1e-8, errs + hedge)


def _johansen_eig(x: np.ndarray, k: int) -> np.ndarray:
    """Johansen (1991) with an unrestricted constant: residuals of Δx_t and x_{t−1} on [1, Δx_{t−1..t−k}],
    then the eigenvalues of S11⁻¹ S10 S00⁻¹ S01."""
    dx = np.diff(x, axis=0)
    t = dx.shape[0] - k
    z = np.column_stack([np.ones(t)] + [dx[k - i - 1 : k - i - 1 + t] for i in range(k)])
    y0, y1 = dx[k:], x[k:-1]

    def resid(a: np.ndarray) -> np.ndarray:
        b, *_ = np.linalg.lstsq(z, a, rcond=None)
        return a - z @ b

    r0, r1 = resid(y0), resid(y1)
    s00, s11, s01 = r0.T @ r0 / t, r1.T @ r1 / t, r0.T @ r1 / t
    m = np.linalg.solve(s11, s01.T) @ np.linalg.solve(s00, s01)
    return np.sort(np.real(np.linalg.eigvals(m)))[::-1]


def c_johansen() -> dict[str, Any]:
    errs = []
    for seed in (9, 10):
        rng = np.random.default_rng(seed)
        a = np.cumsum(rng.standard_normal(500))
        b = np.cumsum(rng.standard_normal(500))
        data = {"a": a, "b": b, "c": 0.5 * a - b + ar1(500, 0.5, seed)}
        for k in (1, 2):
            ours = stationarity.johansen({n: v.tolist() for n, v in data.items()}, 0, k)
            ref = _johansen_eig(np.column_stack(list(data.values())), k)
            errs += [abs(o - r) for o, r in zip(ours["eigenvalues"], ref, strict=True)]
    return check("Johansen eigenvalues", "in-house reduced-rank regression (NumPy)", 1e-8, errs)


def c_half_life() -> dict[str, Any]:
    import statsmodels.api as sm

    errs = []
    for seed in (11, 12):
        s = ar1(500, 0.85, seed)
        ours = half_life(s)
        res = sm.OLS(np.diff(s), sm.add_constant(s[:-1])).fit()
        errs += [abs(ours["coefficient"] - res.params[1]), abs(ours["standardError"] - res.bse[1])]
    return check("Half-life regression", "statsmodels OLS on Δs = a + b·s₋₁", 1e-10, errs)


# ---- regression ----------------------------------------------------------------------------------------------


def c_ols_wls() -> dict[str, Any]:
    errs = []
    rng = np.random.default_rng(13)
    n = 400
    x = rng.standard_normal((n, 3))
    y = 0.5 + x @ np.array([1.0, -2.0, 0.3]) + rng.standard_normal(n) * (1 + np.abs(x[:, 0]))
    w = 1 / (1 + np.abs(x[:, 0])) ** 2
    xd = {f"x{i}": x[:, i].tolist() for i in range(3)}
    design = np.column_stack([np.ones(n), x])
    for method, wt in (("ols", None), ("wls", w)):
        ours = regression.regression(y.tolist(), xd, method=method, weights=wt.tolist() if wt is not None else None)
        sw = np.sqrt(wt) if wt is not None else np.ones(n)
        xs, ys = design * sw[:, None], y * sw
        beta, *_ = np.linalg.lstsq(xs, ys, rcond=None)
        e = ys - xs @ beta
        se = np.sqrt(np.diag(np.linalg.inv(xs.T @ xs)) * (e @ e) / (n - 4))
        for c, b, s in zip(ours["coefficients"], beta, se, strict=True):
            errs += [rel(c["estimate"], b), rel(c["stdError"], s)]
    return check("OLS and WLS coefficients and standard errors", "NumPy least squares and the textbook covariance σ²(X'X)⁻¹", 1e-9, errs)


def c_robust() -> dict[str, Any]:
    rng = np.random.default_rng(14)
    n = 300
    x = rng.standard_normal(n)
    y = 1 + 0.7 * x + rng.standard_normal(n) * 0.5
    y[::25] += 8  # contamination
    ours = regression.regression(y.tolist(), {"x": x.tolist()}, method="robust")
    design = np.column_stack([np.ones(n), x])
    beta, *_ = np.linalg.lstsq(design, y, rcond=None)
    c = 1.345
    for _ in range(1000):  # IRLS with Huber weights and a re-estimated MAD scale (as statsmodels RLM)
        e = y - design @ beta
        scale = np.median(np.abs(e)) / 0.6744897501960817  # MAD about zero, as statsmodels RLM
        u = np.abs(e / scale)
        w = np.where(u <= c, 1.0, c / u)
        new = np.linalg.solve(design.T @ (design * w[:, None]), design.T @ (w * y))
        if np.max(np.abs(new - beta)) < 1e-12:
            beta = new
            break
        beta = new
    errs = [abs(cf["estimate"] - b) for cf, b in zip(ours["coefficients"], beta, strict=True)]
    return check("Robust (Huber) regression coefficients", "in-house IRLS, Huber t = 1.345, MAD scale about zero", 1e-7, errs)


def c_rolling() -> dict[str, Any]:
    rng = np.random.default_rng(15)
    n, win = 300, 40
    x = rng.standard_normal(n)
    y = np.linspace(0.5, 2.0, n) * x + rng.standard_normal(n) * 0.2
    ours = regression.rolling(y.tolist(), {"x": x.tolist()}, win)["coefficients"]["x"]["estimate"]
    errs = []
    for t in range(win - 1, n):
        d = np.column_stack([np.ones(win), x[t - win + 1 : t + 1]])
        b, *_ = np.linalg.lstsq(d, y[t - win + 1 : t + 1], rcond=None)
        errs.append(abs(ours[t] - b[1]))
    lead = all(v is None for v in ours[: win - 1])
    return check("Rolling OLS slope (trailing windows only)", "NumPy least squares per window", 1e-10, errs, lead)


# ---- time series ---------------------------------------------------------------------------------------------


def c_acf_pacf_ljung() -> dict[str, Any]:
    x = ar1(800, 0.6, 16)
    k = 10
    ours = timeseries.autocorrelation(x.tolist(), k)
    d = x - x.mean()
    denom = d @ d
    acf = np.array([1.0] + [float(d[j:] @ d[:-j]) / denom for j in range(1, k + 1)])
    errs = [abs(a - b) for a, b in zip(ours["acf"], acf, strict=True)]
    # PACF by Durbin-Levinson on the adjusted autocovariances (divisor n − k), as Yule-Walker "adjusted".
    n = len(x)
    gamma = np.array([float(d[j:] @ d[: n - j]) / (n - j) for j in range(k + 1)])
    rho = gamma / gamma[0]
    pacf, phi = [1.0], np.zeros((k + 1, k + 1))
    for m in range(1, k + 1):
        num = rho[m] - sum(phi[m - 1, j] * rho[m - j] for j in range(1, m))
        den = 1 - sum(phi[m - 1, j] * rho[j] for j in range(1, m))
        phi[m, m] = num / den
        for j in range(1, m):
            phi[m, j] = phi[m - 1, j] - phi[m, m] * phi[m - 1, m - j]
        pacf.append(phi[m, m])
    errs += [abs(a - b) for a, b in zip(ours["pacf"], pacf, strict=True)]
    for lb in ours["ljungBox"]:
        h = lb["lag"]
        q = n * (n + 2) * sum((float(d[j:] @ d[:-j]) / denom) ** 2 / (n - j) for j in range(1, h + 1))
        errs.append(rel(lb["statistic"], q))
    return check("ACF, PACF and Ljung-Box", "direct sample autocorrelations, Durbin-Levinson, the Ljung-Box formula", 1e-9, errs)


def _ar1_loglik(p: np.ndarray, x: np.ndarray) -> float:
    c, phi, s2 = p
    if not (-1 < phi < 1) or s2 <= 0:
        return -1e12
    mu = c / (1 - phi)
    v0 = s2 / (1 - phi**2)
    e = x[1:] - c - phi * x[:-1]
    return float(-0.5 * (math.log(2 * math.pi * v0) + (x[0] - mu) ** 2 / v0) - 0.5 * np.sum(np.log(2 * math.pi * s2) + e * e / s2))


def c_arima() -> dict[str, Any]:
    errs = []
    for seed, phi, c in ((17, 0.6, 4.0), (18, -0.4, 1.0), (19, 0.9, 0.5)):
        x = ar1(500, phi, seed, c)
        ours = timeseries.arima(x.tolist(), order=(1, 0, 0), drift=True)
        p = {q["name"]: q["estimate"] for q in ours["parameters"]}
        at = np.array([p["intercept"], p["ar.L1"], p["sigma2"]])
        errs.append(rel(_ar1_loglik(at, x), ours["logLikelihood"]))  # re-evaluation at the reported estimates
        best = minimize(lambda q, x=x: -_ar1_loglik(q, x), at + np.array([0.1, 0.05, 0.1]), method="Nelder-Mead", options={"xatol": 1e-10, "fatol": 1e-12, "maxiter": 20000})
        errs.append(rel(-best.fun, ours["logLikelihood"]))  # independent maximisation reaches the same optimum
    return check("ARIMA(1,0,0) exact likelihood", "in-house exact Gaussian AR(1) likelihood and its maximum (Nelder-Mead)", 1e-6, errs)


def c_ses() -> dict[str, Any]:
    errs = []
    for seed in (20, 21):
        y = np.cumsum(np.random.default_rng(seed).standard_normal(300)) + 100
        ours = timeseries.ets(y.tolist())
        a, lev = ours["parameters"]["smoothing_level"], ours["parameters"]["initial_level"]
        for v in y:
            lev = lev + a * (v - lev)
        errs.append(rel(ours["forecast"]["mean"][0], lev))
    return check("Simple exponential smoothing forecast", "in-house level recursion at the reported parameters", 1e-9, errs)


def c_stl() -> dict[str, Any]:
    t = np.arange(240)
    x = 10 + 0.05 * t + 2 * np.sin(2 * np.pi * t / 12) + np.random.default_rng(22).standard_normal(240) * 0.3
    d = timeseries.decompose(x.tolist(), 12)
    total = np.array(d["trend"]) + np.array(d["seasonal"]) + np.array(d["residual"])
    return check("STL components add up to the series", "identity trend + seasonal + residual = series", 1e-9, list(np.abs(total - x)))


# ---- volatility ----------------------------------------------------------------------------------------------


def c_ewma() -> dict[str, Any]:
    from arch.univariate import EWMAVariance, ZeroMean

    r = garch_sim(1000, 23)
    ref = ZeroMean(r, volatility=EWMAVariance(0.94), rescale=False).fit(disp="off").conditional_volatility ** 2
    ours = volatility.ewma_variance(r, 0.94)
    return check("EWMA variance (λ = 0.94)", "arch EWMAVariance", 1e-10, [rel(a, b) for a, b in zip(ours, np.asarray(ref), strict=True)])


def c_garch_cross() -> list[dict[str, Any]]:
    ll, par = [], []
    for seed in (24, 25):
        r = garch_sim(2000, seed) / 100
        a = volatility.fit_model(r.tolist(), "garch")
        b = garch11(r)
        ll.append(rel(a["logLikelihood"], b["logLikelihood"]))
        par += [abs(a["parameters"][k]["estimate"] - b["params"][j]) for k, j in (("omega", "omega"), ("alpha[1]", "alpha"), ("beta[1]", "beta"))]
    ref = "app.derivatives.volatility.garch11 (the estimator behind /volatility/garch)"
    return [
        check("GARCH(1,1) log-likelihood: arch vs the in-house estimator", ref, 1e-6, ll),
        check("GARCH(1,1) parameters: arch vs the in-house estimator", ref + "; same tolerance as the derivatives validation", 2e-3, par),
    ]


def _gjr_loglik(r: np.ndarray, mu: float, w: float, a: float, g: float, b: float) -> float:
    e = r - mu
    bc = _backcast(r - r.mean())  # arch: the backcast uses residuals at the starting (sample) mean
    s2 = np.empty(len(e))
    prev_e2, prev_neg, prev_s2 = bc, 0.5 * bc, bc
    for t in range(len(e)):
        s2[t] = w + a * prev_e2 + g * prev_neg + b * prev_s2
        prev_e2, prev_neg, prev_s2 = e[t] ** 2, e[t] ** 2 * (e[t] < 0), s2[t]
    return float(-0.5 * np.sum(np.log(2 * np.pi) + np.log(s2) + e * e / s2))


def _egarch_loglik(r: np.ndarray, mu: float, w: float, a: float, g: float, b: float) -> float:
    e = r - mu
    ln = np.empty(len(e))
    prev_ln, prev_z = math.log(_backcast(r - r.mean())), None
    for t in range(len(e)):
        ln[t] = w + b * prev_ln + (a * (abs(prev_z) - SQRT2_OV_PI) + g * prev_z if prev_z is not None else 0.0)
        prev_ln, prev_z = ln[t], e[t] / math.exp(ln[t] / 2)
    return float(-0.5 * np.sum(np.log(2 * np.pi) + ln + e * e / np.exp(ln)))


def c_gjr_egarch() -> dict[str, Any]:
    errs, recovery = [], []
    gjr = garch_sim(6000, 26, omega=0.02, a=0.04, b=0.88, g=0.1)
    eg = egarch_sim(6000, 27, omega=0.0, a=0.12, g=-0.08, b=0.96)
    for name, r, f, truth in (("gjr", gjr, _gjr_loglik, {"alpha[1]": 0.04, "gamma[1]": 0.1, "beta[1]": 0.88}), ("egarch", eg, _egarch_loglik, {"alpha[1]": 0.12, "gamma[1]": -0.08, "beta[1]": 0.96})):
        out = volatility.fit_model((r / 100).tolist(), name)
        p = {k: v["estimate"] for k, v in out["parameters"].items()}
        ll = f(r, p["mu"], p["omega"], p["alpha[1]"], p["gamma[1]"], p["beta[1]"])
        errs.append(rel(ll, out["logLikelihood"]))
        recovery += [abs(p[k] - v) for k, v in truth.items()]
    ok = max(recovery) <= 0.05
    res = check("GJR-GARCH and EGARCH likelihood at the reported estimates", "in-house variance recursions (arch's backcast initialisation)", 1e-9, errs, ok)
    res["parameterRecoveryWorst"] = float(max(recovery))
    res["parameterRecoveryTolerance"] = 0.05
    return res


def c_oos_alignment() -> dict[str, Any]:
    """The one-step forecasts scored out of sample use data up to t−1 only: changing every return after the
    first holdout date must leave every forecast up to and including that date unchanged. Also checks the
    recursion against arch's own fitted conditional variance on the training window."""
    errs, train_match = [], []
    for name in ("garch", "gjr", "egarch"):
        r = garch_sim(1200, 28, a=0.05, g=0.06 if name != "garch" else 0.0)
        n_train = 1000
        a, _, _ = volatility.one_step_variance(r, n_train, name, "normal")
        r2 = r.copy()
        r2[n_train + 1 :] = r2[n_train + 1 :] * 3 + 1  # different scale and mean after the first holdout date
        b, _, _ = volatility.one_step_variance(r2, n_train, name, "normal")
        errs.append(float(np.max(np.abs(a[: n_train + 2] - b[: n_train + 2]))))
        fit = volatility._model(r[:n_train], name, "normal").fit(disp="off")
        train_match.append(float(np.max(np.abs(a[:n_train] - np.asarray(fit.conditional_volatility) ** 2) / a[:n_train])))
    res = check("Out-of-sample volatility forecasts have no look-ahead", "forecasts unchanged when later returns change; equal to arch's in-sample variance on the training window", 1e-10, errs + train_match)
    return res


# ---- regimes -------------------------------------------------------------------------------------------------


def _hamilton(r: np.ndarray, means: np.ndarray, var: np.ndarray, p: np.ndarray) -> tuple[float, np.ndarray]:
    """Hamilton filter; p[i, j] = P(s_t = j | s_{t−1} = i); ergodic start."""
    k = len(means)
    a = np.vstack([np.eye(k) - p.T, np.ones(k)])
    pi = np.linalg.lstsq(a, np.r_[np.zeros(k), 1.0], rcond=None)[0]
    ll, out, prob = 0.0, np.empty((len(r), k)), pi
    for t, x in enumerate(r):
        pred = prob @ p if t else pi
        dens = np.exp(-0.5 * (x - means) ** 2 / var) / np.sqrt(2 * np.pi * var)
        joint = pred * dens
        f = joint.sum()
        ll += math.log(f)
        prob = joint / f
        out[t] = prob
    return ll, out


def c_markov() -> list[dict[str, Any]]:
    rng = np.random.default_rng(29)
    r = np.concatenate([rng.normal(0.0005, 0.008, 400), rng.normal(-0.001, 0.025, 120), rng.normal(0.0004, 0.009, 300)])
    ms = regime.markov_switching(r.tolist())
    ppy = 252.0
    means = np.array([s["meanReturnPct"] for s in ms["states"]])
    var = np.array([(s["volAnnualPct"] / math.sqrt(ppy)) ** 2 for s in ms["states"]])
    p = np.array(ms["transitionMatrix"]["probabilities"])
    ll, filt = _hamilton(r * 100, means, var, p)
    labels = [s["state"] for s in ms["states"]]
    probs = [float(np.max(np.abs(np.array(ms["filteredProbabilities"][lab]) - filt[:, i]))) for i, lab in enumerate(labels)]
    ref = "in-house Hamilton filter (ergodic start) at the reported parameters"
    return [
        check("Markov switching log-likelihood", ref, 1e-8, [rel(ll, ms["logLikelihood"])]),
        check("Markov switching filtered probabilities", ref + "; the API rounds them to 6 decimals", 1e-6, probs),
    ]


def c_change_point() -> dict[str, Any]:
    errs = []
    for seed in range(30, 36):
        rng = np.random.default_rng(seed)
        x = np.concatenate([rng.normal(0, 1, 70 + seed), rng.normal(0.5, 2.5, 90)])
        k, _ = regime.best_split(x, 0, len(x), 20)

        def cost(s: np.ndarray) -> float:
            return len(s) * math.log(np.var(s))

        brute = min(range(20, len(x) - 19), key=lambda j: cost(x[:j]) + cost(x[j:]))
        errs.append(float(k != brute))
    return check("Change-point split location", "brute-force search over every split", 0.0, errs)


CHECKS: list[Callable[[], dict[str, Any] | list[dict[str, Any]]]] = [
    c_adf,
    c_kpss,
    c_engle_granger,
    c_johansen,
    c_half_life,
    c_ols_wls,
    c_robust,
    c_rolling,
    c_acf_pacf_ljung,
    c_arima,
    c_ses,
    c_stl,
    c_ewma,
    c_garch_cross,
    c_gjr_egarch,
    c_oos_alignment,
    c_markov,
    c_change_point,
]


def run() -> dict[str, Any]:
    results: list[dict[str, Any]] = []
    for f in CHECKS:
        r = f()
        results += r if isinstance(r, list) else [r]
    return {"checks": results, "allPass": all(r["pass"] for r in results)}


def main() -> None:
    res = run()
    for r in res["checks"]:
        print(f"{'PASS' if r['pass'] else 'FAIL'}  {r['name']}: worst {r['worst']:.3g} (tolerance {r['tolerance']:g}, {r['cases']} cases)")
    if "--summary" in sys.argv:
        summary = {"checks": [{k: v for k, v in r.items() if k in ("name", "reference", "tolerance", "cases", "pass")} for r in res["checks"]], "allPass": res["allPass"]}
        (HERE.parent / "app" / "stats" / "validation.json").write_text(json.dumps(summary, indent=1) + "\n")
        print("wrote app/stats/validation.json")
    if "--check" in sys.argv:
        if not res["allPass"]:
            print("statistics validation: FAILED")
            sys.exit(1)
        print("statistics validation: all checks pass")


if __name__ == "__main__":
    main()
