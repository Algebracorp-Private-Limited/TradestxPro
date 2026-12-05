"""Volatility models and evidence (4.1A.3.6): EWMA, GARCH, GJR-GARCH and EGARCH; clustering tests; persistence;
simulation-based forecast intervals; realised volatility; a volatility-regime label; and the volatility risk
premium when an implied-volatility observation is supplied.

The in-house GARCH(1,1) in `app.derivatives.volatility.garch11` (served at /volatility/garch) is preserved
unchanged. The model comparison here fits GARCH(1,1) through `arch` so that all three conditional-variance
models share one estimator, one forecast simulator and one out-of-sample harness; the validation suite checks
that both GARCH(1,1) implementations agree.

Returns are decimals on input and are scaled to percent for estimation (the `arch` convention for numerical
stability). Every out-of-sample comparison fits on the training window only, holds the parameters fixed, and
scores one-step-ahead variance forecasts against simple baselines; a model is only described as better when the
measured loss says so.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy import stats as sps
from scipy.signal import lfilter

from ..derivatives.volatility import _backcast
from ..indicators.formulas import rstd
from .common import SIGNIFICANCE, flist, fnum, ljung_box, run_with_warnings, series

VOL_MIN = 100
MAX_LEN = 20000
SEED = 20261205
SIMULATIONS = 2000
EWMA_LAMBDA = 0.94
MODELS: dict[str, dict[str, Any]] = {
    "garch": {"vol": "GARCH", "p": 1, "o": 0, "q": 1},
    "gjr": {"vol": "GARCH", "p": 1, "o": 1, "q": 1},
    "egarch": {"vol": "EGARCH", "p": 1, "o": 1, "q": 1},
}
DISTRIBUTIONS = ("normal", "t")
LABELS = {"garch": "GARCH(1,1)", "gjr": "GJR-GARCH(1,1,1)", "egarch": "EGARCH(1,1,1)"}
# Volatility-regime thresholds (percentile of the current 20-period realised volatility within its trailing year).
REGIME_LOW, REGIME_HIGH, REGIME_EXTREME = 20.0, 80.0, 95.0
EXPANSION, CONTRACTION = 1.25, 0.8


def returns_series(values: list[float | None], min_len: int = VOL_MIN) -> np.ndarray:
    x = series(values, "returns", min_len)
    if len(x) > MAX_LEN:
        raise ValueError(f"at most {MAX_LEN} returns are accepted")
    if (x <= -1).any():
        raise ValueError("returns must be decimals greater than −1 (−100%)")
    return x


# ---------------------------------------------------------------------------------------------------------------
# Building blocks
# ---------------------------------------------------------------------------------------------------------------


def ewma_variance(e: np.ndarray, lam: float = EWMA_LAMBDA) -> np.ndarray:
    """σ²_t = λ·σ²_{t−1} + (1 − λ)·e²_{t−1}, σ²_0 = backcast (RiskMetrics). σ²_t uses data up to t−1 only, so
    the series is a sequence of genuine one-step-ahead forecasts."""
    bc = _backcast(e)
    lagged = np.concatenate([[bc], e[:-1] ** 2])
    out, _ = lfilter([1 - lam], [1.0, -lam], lagged, zi=[lam * bc])
    return np.asarray(out, dtype=float)


def ewma(values: list[float | None], lam: float = EWMA_LAMBDA, periods_per_year: float = 252.0) -> dict[str, Any]:
    if not 0 < lam < 1:
        raise ValueError("lambda must be between 0 and 1")
    r = returns_series(values, 30) * 100
    s2 = ewma_variance(r, lam)
    nxt = lam * s2[-1] + (1 - lam) * r[-1] ** 2
    ann = math.sqrt(periods_per_year)
    return {
        "lambda": lam,
        "scale": "returns in percent; zero mean",
        "conditionalVolPct": flist(np.sqrt(s2)),
        "nextVolPct": fnum(math.sqrt(nxt)),
        "nextVolAnnualPct": fnum(math.sqrt(nxt) * ann),
        "note": "EWMA has no mean reversion: its forecast is flat at the next-period value for every horizon.",
    }


def clustering(values: list[float | None]) -> dict[str, Any]:
    """Evidence of volatility clustering: Engle's ARCH-LM test and Ljung-Box on squared demeaned returns."""
    from statsmodels.stats.diagnostic import het_arch

    r = returns_series(values, 30)
    e = r - r.mean()
    lags = 5 if len(e) < 250 else 10
    lm, lm_p, _, _ = het_arch(e, nlags=lags, result_object=False)
    lb = ljung_box(e * e, [k for k in (5, 10, 20) if k < len(e) // 4])
    abs_acf = [fnum(np.corrcoef(np.abs(e[k:]), np.abs(e[:-k]))[0, 1]) for k in range(1, 6)]
    clustered = bool(lm_p < SIGNIFICANCE)
    return {
        "archLm": {"lags": lags, "statistic": fnum(lm), "pValue": fnum(lm_p)},
        "ljungBoxSquared": lb,
        "absReturnAutocorrelation": abs_acf,
        "clustered": clustered,
        "conclusion": "Volatility clustering is present: large moves tend to follow large moves (ARCH-LM rejects constant variance at 5%)."
        if clustered
        else "No significant volatility clustering at 5%: a conditional-variance model may add little over a constant variance.",
    }


def realized(values: list[float | None], windows: tuple[int, ...] = (10, 20, 60), periods_per_year: float = 252.0) -> dict[str, Any]:
    """Rolling close-to-close realised volatility (sample standard deviation, the `hv` indicator's estimator),
    annualised in percent. Each value uses the trailing window only."""
    r = returns_series(values, 30)
    ann = math.sqrt(periods_per_year) * 100
    out: dict[str, Any] = {"windows": {}}
    for w in windows:
        if w < 2 or w > len(r):
            continue
        rv = rstd(r, w, ddof=1) * ann
        out["windows"][str(w)] = {"latestAnnualPct": fnum(rv[-1]), "series": flist(rv)}
    return out


def _percentile_rank(history: np.ndarray, current: float) -> float:
    """Mid-rank percentile: ties count half, so a value equal to most of its history sits mid-distribution
    rather than at the top. Values within a relative 1e-9 of the current one count as ties."""
    tol = 1e-9 * max(abs(current), float(np.max(np.abs(history))) if len(history) else 0.0, 1e-300)
    below = float((history < current - tol).sum())
    ties = float((np.abs(history - current) <= tol).sum())
    return (below + 0.5 * ties) / len(history) * 100


def vol_regime(values: list[float | None], periods_per_year: float = 252.0, lookback: int = 252) -> dict[str, Any]:
    """Deterministic volatility regime from past data only: the current 20-period realised volatility's
    percentile within its trailing `lookback` values, and the 10/60 realised-volatility ratio for direction."""
    r = returns_series(values, 30)
    ann = math.sqrt(periods_per_year) * 100
    rv20 = rstd(r, 20, ddof=1) * ann
    rv10 = rstd(r, 10, ddof=1) * ann
    rv60 = rstd(r, 60, ddof=1) * ann if len(r) >= 60 else np.full(len(r), math.nan)
    hist = rv20[np.isfinite(rv20)][-lookback:]
    evidence: dict[str, Any] = {"rv20AnnualPct": fnum(rv20[-1]), "rv10AnnualPct": fnum(rv10[-1]), "rv60AnnualPct": fnum(rv60[-1])}
    if len(hist) < 60:
        return {
            "level": "insufficient data",
            "direction": "insufficient data",
            "evidence": evidence,
            "missing": f"needs at least 60 realised-volatility observations ({len(hist)} available; {79 - len(r) if len(r) < 79 else 0} more returns)",
        }
    pct = _percentile_rank(hist, float(rv20[-1]))
    flat = float(rv20[-1]) <= 1e-9 * max(float(np.max(hist)), 1e-300)
    # No price movement over the window is the lowest possible volatility, whatever the tied history says.
    level = "low" if flat else "extreme" if pct >= REGIME_EXTREME else "high" if pct >= REGIME_HIGH else "low" if pct <= REGIME_LOW else "normal"
    ratio = float(rv10[-1] / rv60[-1]) if np.isfinite(rv60[-1]) and rv60[-1] > 0 else math.nan
    direction = "insufficient data" if not math.isfinite(ratio) else "expansion" if ratio >= EXPANSION else "contraction" if ratio <= CONTRACTION else "stable"
    evidence.update({"rv20Percentile": fnum(pct, 2), "noPriceMovement": flat, "historyLength": len(hist), "rv10ToRv60": fnum(ratio, 4)})
    return {
        "level": level,
        "direction": direction,
        "evidence": evidence,
        "thresholds": {
            "percentile": {"low": REGIME_LOW, "high": REGIME_HIGH, "extreme": REGIME_EXTREME},
            "rv10ToRv60": {"expansion": EXPANSION, "contraction": CONTRACTION},
        },
        "limitations": "Percentiles are relative to this instrument's own recent history, not to other instruments; a short history makes them unstable.",
    }


# ---------------------------------------------------------------------------------------------------------------
# Conditional-variance models
# ---------------------------------------------------------------------------------------------------------------


def _model(r100: np.ndarray, name: str, dist: str) -> Any:
    from arch.univariate import EGARCH, GARCH, ConstantMean, Normal, StudentsT

    # A seeded distribution makes the simulated forecast paths (and so the intervals) reproducible.
    seed = np.random.default_rng(SEED)
    spec = MODELS[name]
    vol = (EGARCH if spec["vol"] == "EGARCH" else GARCH)(p=spec["p"], o=spec["o"], q=spec["q"])
    return ConstantMean(r100, volatility=vol, distribution=StudentsT(seed=seed) if dist == "t" else Normal(seed=seed), rescale=False)


def _persistence(name: str, p: dict[str, float], dist: str) -> tuple[float, bool, str]:
    a, b = p.get("alpha[1]", 0.0), p.get("beta[1]", 0.0)
    if name == "garch":
        pers = a + b
        ok = p["omega"] > 0 and a >= 0 and b >= 0 and pers < 1
        rule = "ω > 0, α ≥ 0, β ≥ 0, α + β < 1"
    elif name == "gjr":
        g = p.get("gamma[1]", 0.0)
        pers = a + g / 2 + b  # E[1{ε<0}] = 1/2 for symmetric innovations
        ok = p["omega"] > 0 and a >= 0 and a + g >= 0 and b >= 0 and pers < 1
        rule = "ω > 0, α ≥ 0, α + γ ≥ 0, β ≥ 0, α + γ/2 + β < 1"
    else:
        pers = b
        ok = abs(b) < 1
        rule = "|β| < 1 (log-variance is stationary)"
    return pers, bool(ok), rule


def _std_resid_diagnostics(z: np.ndarray) -> dict[str, Any]:
    z = z[np.isfinite(z)]
    lag = 10 if len(z) > 40 else max(1, len(z) // 4)
    lb, lb2 = ljung_box(z, [lag])[0], ljung_box(z * z, [lag])[0]
    jb = sps.jarque_bera(z)
    return {
        "ljungBox": lb,
        "ljungBoxSquared": lb2,
        "jarqueBera": {"statistic": fnum(jb.statistic), "pValue": fnum(jb.pvalue)},
        "skewness": fnum(sps.skew(z)),
        "excessKurtosis": fnum(sps.kurtosis(z)),
        "remainingVolatilityClustering": lb2["autocorrelated"],
        "note": "Standardised residuals should show no autocorrelation in levels or squares; remaining structure in squares means the variance model is mis-specified.",
    }


def _forecast(res: Any, horizon: int, alpha: float, periods_per_year: float) -> dict[str, Any]:
    f = res.forecast(horizon=horizon, method="simulation", simulations=SIMULATIONS, reindex=False)
    var = np.asarray(f.variance.values[-1], dtype=float)
    sims_var = np.asarray(f.simulations.variances[-1], dtype=float)  # (simulations, horizon)
    sims_ret = np.asarray(f.simulations.values[-1], dtype=float)
    lo, hi = 100 * alpha / 2, 100 * (1 - alpha / 2)
    ann = math.sqrt(periods_per_year)
    # Simple returns compound; a simulated draw below −100% (possible with unbounded innovations) is a total loss.
    cum = 100 * (np.cumprod(np.maximum(1 + sims_ret / 100, 0.0), axis=1) - 1)
    return {
        "horizon": horizon,
        "method": f"simulation ({SIMULATIONS} paths, seed {SEED})",
        "level": 1 - alpha,
        "volPct": flist(np.sqrt(var)),
        "volAnnualPct": flist(np.sqrt(var) * ann),
        "volLowerPct": flist(np.sqrt(np.percentile(sims_var, lo, axis=0))),
        "volUpperPct": flist(np.sqrt(np.percentile(sims_var, hi, axis=0))),
        "averageVolAnnualPct": fnum(math.sqrt(float(var.mean())) * ann),
        "cumulativeReturnLowerPct": flist(np.percentile(cum, lo, axis=0)),
        "cumulativeReturnUpperPct": flist(np.percentile(cum, hi, axis=0)),
    }


VAR_FLOOR_FRACTION = 1e-6


def _qlike(s2: np.ndarray, proxy: np.ndarray) -> np.ndarray:
    return np.asarray(np.log(s2) + proxy / s2, dtype=float)


def _diebold_mariano(d: np.ndarray) -> dict[str, Any]:
    """Diebold-Mariano test on a loss differential with a Newey-West long-run variance (Bartlett kernel)."""
    n = len(d)
    u = d - d.mean()
    lag = int(math.floor(4 * (n / 100) ** (2 / 9)))
    lrv = float(u @ u) / n
    for k in range(1, lag + 1):
        lrv += 2 * (1 - k / (lag + 1)) * float(u[k:] @ u[:-k]) / n
    if lrv <= 0:
        return {"statistic": None, "pValue": None, "lags": lag}
    stat = float(d.mean() / math.sqrt(lrv / n))
    return {"statistic": stat, "pValue": float(2 * sps.norm.sf(abs(stat))), "lags": lag}


def _baselines(e: np.ndarray, n_train: int) -> dict[str, np.ndarray]:
    """One-step variance forecasts that use data up to t−1 only."""
    s2_ewma = ewma_variance(e)
    roll = np.full(len(e), math.nan)
    var20 = rstd(e, 20, ddof=1) ** 2
    roll[1:] = var20[:-1]
    const = np.full(len(e), float(np.var(e[:n_train], ddof=1)))
    return {"ewma0.94": s2_ewma, "rolling20": roll, "trainingVariance": const}


def one_step_variance(r100: np.ndarray, n_train: int, name: str, dist: str) -> tuple[np.ndarray, float, list[str]]:
    """Fit on the first n_train returns, then run the fitted variance recursion over the whole series with the
    parameters held fixed. σ²_t uses returns up to t−1 only, so values from n_train on are genuine one-step
    forecasts. The recursion's starting value comes from the training window and no sample-wide clipping
    bounds are used, so nothing after a date can change the forecast for it. (arch's `fix()` is not used: it
    rebuilds the starting value from residuals around the whole-sample mean.)"""
    train = r100[:n_train]
    rt, warns = run_with_warnings(lambda: _model(train, name, dist).fit(disp="off"))
    vol = rt.model.volatility
    mu = float(rt.params["mu"])
    pv = np.asarray(rt.params.values[1 : 1 + vol.num_params], dtype=float)
    e = r100 - mu
    backcast = vol.backcast(train - train.mean())  # arch's own convention: residuals at the starting mean
    s2 = np.zeros(len(e))
    bounds = np.column_stack([np.full(len(e), 1e-12), np.full(len(e), 1e12)])
    vol.compute_variance(pv, e, s2, backcast, bounds)
    return s2, mu, warns


def _out_of_sample(r100: np.ndarray, name: str, dist: str, holdout: int) -> dict[str, Any]:
    n_train = len(r100) - holdout
    s2_model, mu, warns = one_step_variance(r100, n_train, name, dist)
    e = r100 - mu
    proxy = (e * e)[n_train:]
    # A flat stretch can make a baseline forecast zero variance, where QLIKE is undefined; every forecast is floored
    # at a millionth of the training variance before scoring.
    floor = VAR_FLOOR_FRACTION * float(np.var(e[:n_train], ddof=1))
    rows: dict[str, Any] = {}
    losses: dict[str, np.ndarray] = {}
    forecasts = {"model": s2_model, **_baselines(e, n_train)}
    for k, s2 in forecasts.items():
        f = np.maximum(s2[n_train:], floor)
        ql = _qlike(f, proxy)
        losses[k] = ql
        rows[k] = {"qlike": fnum(ql.mean()), "mse": fnum(np.mean((proxy - f) ** 2))}
    best_base = min((k for k in rows if k != "model"), key=lambda k: float(rows[k]["qlike"]))
    dm = _diebold_mariano(losses["model"] - losses[best_base])
    dm_all = {k: _diebold_mariano(losses["model"] - losses[k]) for k in rows if k != "model"}
    beats = all(rows["model"]["qlike"] < rows[k]["qlike"] for k in rows if k != "model")
    not_sig = [k for k, d in dm_all.items() if d["pValue"] is None or d["statistic"] is None or d["statistic"] >= 0 or d["pValue"] >= SIGNIFICANCE]
    # Significance against the best baseline does not carry over to the others, so each is tested separately.
    significant = beats and not not_sig
    verdict = (
        "Lower holdout QLIKE than every baseline, and significantly better than each of them by Diebold-Mariano at 5%."
        if significant
        else f"Lower holdout QLIKE than every baseline, but not significantly better than {', '.join(not_sig)} (Diebold-Mariano p ≥ 0.05)."
        if beats
        else f"Does not beat the baselines on holdout QLIKE (best baseline: {best_base}); prefer the simpler model."
    )
    return {
        "trainObservations": n_train,
        "holdoutObservations": holdout,
        "target": "squared demeaned return (a noisy but unbiased proxy for the variance)",
        "loss": rows,
        "bestBaseline": best_base,
        "dieboldMariano": dm,
        "dieboldMarianoByBaseline": dm_all,
        "beatsBaselines": beats,
        "significantlyBetter": significant,
        "verdict": verdict,
        "warnings": warns,
    }


def fit_model(
    values: list[float | None],
    name: str = "garch",
    dist: str = "normal",
    horizon: int = 10,
    holdout: int = 0,
    alpha: float = 0.05,
    periods_per_year: float = 252.0,
) -> dict[str, Any]:
    if name not in MODELS:
        raise ValueError(f"model must be one of {', '.join(MODELS)}")
    if dist not in DISTRIBUTIONS:
        raise ValueError(f"distribution must be one of {', '.join(DISTRIBUTIONS)}")
    if not 1 <= horizon <= 250:
        raise ValueError("horizon must be between 1 and 250")
    r = returns_series(values)
    if holdout and (holdout < 20 or len(r) - holdout < VOL_MIN or holdout > len(r) // 2):
        raise ValueError(f"holdout must be at least 20, at most half the sample, and leave {VOL_MIN} returns for fitting")
    r100 = r * 100
    res, warns = run_with_warnings(lambda: _model(r100, name, dist).fit(disp="off"))
    params = {k: float(v) for k, v in res.params.items()}
    pers, ok, rule = _persistence(name, params, dist)
    converged = int(res.convergence_flag) == 0
    long_run = params["omega"] / (1 - pers) if name != "egarch" and 0 <= pers < 1 else None
    out: dict[str, Any] = {
        "model": LABELS[name],
        "distribution": dist,
        "observations": len(r),
        "scale": "returns in percent",
        "parameters": {k: {"estimate": fnum(params[k]), "standardError": fnum(res.std_err[k]), "pValue": fnum(res.pvalues[k])} for k in params},
        "logLikelihood": fnum(res.loglikelihood),
        "aic": fnum(res.aic),
        "bic": fnum(res.bic),
        "converged": converged,
        "constraints": {"rule": rule, "satisfied": ok},
        "persistence": fnum(pers),
        "halfLifePeriods": fnum(math.log(0.5) / math.log(pers)) if 0 < pers < 1 else None,
        "longRunVolAnnualPct": fnum(math.sqrt(long_run * periods_per_year)) if long_run is not None else None,
        "conditionalVolPct": flist(res.conditional_volatility),
        "residualDiagnostics": _std_resid_diagnostics(np.asarray(res.std_resid, dtype=float)),
        "forecast": _forecast(res, horizon, alpha, periods_per_year),
        "warnings": warns,
    }
    if name == "egarch":
        out["persistenceNote"] = "For EGARCH, persistence is β on the log-variance; no closed-form long-run variance is reported."
    if not converged or not ok:
        out["reliability"] = "The optimiser did not converge or the estimates break the stationarity constraints: do not rely on the forecast."
    if holdout:
        out["outOfSample"] = _out_of_sample(r100, name, dist, holdout)
    return out


def vrp(forecast_avg_vol_annual_pct: float | None, rv20_annual_pct: float | None, implied_vol: float | None) -> dict[str, Any]:
    """Volatility risk premium: implied minus forecast (and trailing) realised volatility. Needs an implied
    volatility observation for the same horizon; historical IV rank and surfaces belong to Phase 4.1E."""
    if implied_vol is None:
        return {
            "status": "not computed",
            "reason": "requires an implied-volatility observation for the forecast horizon; historical IV rank/percentile and surfaces are a Phase 4.1E dependency",
        }
    iv = implied_vol * 100
    out: dict[str, Any] = {"status": "computed", "impliedVolAnnualPct": fnum(iv)}
    if forecast_avg_vol_annual_pct is not None:
        f = forecast_avg_vol_annual_pct
        out["vsForecast"] = {"forecastVolAnnualPct": fnum(f), "volSpreadPct": fnum(iv - f), "varianceSpread": fnum((iv / 100) ** 2 - (f / 100) ** 2)}
    if rv20_annual_pct is not None:
        out["vsTrailingRealised20"] = {"realisedVolAnnualPct": fnum(rv20_annual_pct), "volSpreadPct": fnum(iv - rv20_annual_pct)}
    out["interpretation"] = (
        "A positive spread means options price more volatility than the model forecasts. It is one observation, not a trading signal: the premium varies over time and both sides carry estimation error."
    )
    return out


def analyze(
    values: list[float | None],
    models: list[str] | None = None,
    dist: str = "normal",
    horizon: int = 10,
    holdout: int = 0,
    alpha: float = 0.05,
    periods_per_year: float = 252.0,
    implied_vol: float | None = None,
) -> dict[str, Any]:
    """Clustering evidence, realised volatility, the volatility regime, EWMA and the requested
    conditional-variance models side by side, with an evidence-based comparison."""
    names = models or ["garch", "gjr", "egarch"]
    if len(set(names)) != len(names):
        raise ValueError("models must not repeat")
    if implied_vol is not None and not 0 < implied_vol < 5:
        raise ValueError("impliedVol must be an annualised decimal between 0 and 5")
    r = returns_series(values)
    fits = {n: fit_model(values, n, dist, horizon, holdout, alpha, periods_per_year) for n in names}
    for f in fits.values():
        f.pop("conditionalVolPct", None)  # the per-model series are available from /volatility/model
    regime = vol_regime(values, periods_per_year)
    ranking_ic = sorted(names, key=lambda n: float(fits[n]["bic"]) if fits[n]["bic"] is not None else math.inf)
    comparison: dict[str, Any] = {"byBic": [LABELS[n] for n in ranking_ic]}
    if holdout:
        ql = {n: fits[n]["outOfSample"]["loss"]["model"]["qlike"] for n in names}
        comparison["byHoldoutQlike"] = [LABELS[n] for n in sorted(names, key=lambda n: ql[n] if ql[n] is not None else math.inf)]
        winners = [LABELS[n] for n in names if fits[n]["outOfSample"]["significantlyBetter"]]
        comparison["conclusion"] = (
            f"Significantly better than every simple baseline out of sample: {', '.join(winners)}."
            if winners
            else "No model is significantly better than the simple baselines out of sample; the more complex models are not shown to be superior."
        )
    else:
        comparison["conclusion"] = "In-sample information criteria only; request a holdout to measure out-of-sample performance before preferring a model."
    best = fits[ranking_ic[0]]
    return {
        "observations": len(r),
        "clustering": clustering(values),
        "ewma": {k: v for k, v in ewma(values, EWMA_LAMBDA, periods_per_year).items() if k != "conditionalVolPct"},
        "regime": regime,
        "models": fits,
        "comparison": comparison,
        "vrp": vrp(best["forecast"]["averageVolAnnualPct"], regime["evidence"].get("rv20AnnualPct"), implied_vol),
        "limitations": [
            "Models assume the conditional-variance form holds over the whole sample; structural breaks (policy, index inclusion, crises) violate it.",
            "Forecast intervals come from simulating the fitted model and ignore parameter uncertainty, so they are too narrow.",
            "Squared returns are a noisy volatility proxy; QLIKE ranks forecasts consistently despite the noise, but small differences are not meaningful.",
        ],
    }
