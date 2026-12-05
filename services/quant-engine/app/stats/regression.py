"""Linear regression: OLS, WLS, robust (Huber M-estimation), rolling and multivariate, with diagnostics.

statsmodels estimates the models; validation/statistics.py checks OLS/WLS against a closed-form NumPy solution,
Huber against an in-house IRLS, and rolling OLS against a per-window least-squares loop.
Market-model alpha/beta and factor exposures are regressions of (excess) returns, reported with Newey-West
standard errors by default because return residuals are often autocorrelated and heteroskedastic.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from .common import SIGNIFICANCE, flist, fnum, run_with_warnings

METHODS = ("ols", "wls", "robust")
COVARIANCES = ("nonrobust", "HC3", "HAC")
MIN_OBS = 20


def _aligned(y: list[float | None], x: dict[str, list[float | None]], weights: list[float | None] | None) -> tuple[np.ndarray, np.ndarray, np.ndarray | None, int]:
    if not x:
        raise ValueError("at least one regressor is needed")
    if len(x) > 20:
        raise ValueError("at most 20 regressors are supported")
    n = len(y)
    if any(len(v) != n for v in x.values()) or (weights is not None and len(weights) != n):
        raise ValueError("y, every regressor and the weights must have the same length")
    cols = [np.array([math.nan if v is None else v for v in col], dtype=float) for col in [y, *x.values()]]
    if weights is not None:
        cols.append(np.array([math.nan if v is None else v for v in weights], dtype=float))
    m = np.column_stack(cols)
    keep = np.isfinite(m).all(axis=1)
    m = m[keep]
    w = m[:, -1] if weights is not None else None
    if w is not None and (w <= 0).any():
        raise ValueError("WLS weights must be positive")
    yv, xv = m[:, 0], m[:, 1 : 1 + len(x)]
    return yv, xv, w, int((~keep).sum())


def _design(xv: np.ndarray, names: list[str], constant: bool) -> tuple[np.ndarray, list[str]]:
    if "const" in names:
        raise ValueError("'const' is reserved for the intercept; rename that regressor")
    if constant:
        return np.column_stack([np.ones(len(xv)), xv]), ["const", *names]
    return xv, names


def _vif(x: np.ndarray, names: list[str]) -> dict[str, float | None]:
    """Variance inflation factor of each non-constant regressor: 1/(1 − R²) of it on the others."""
    out: dict[str, float | None] = {}
    idx = [i for i, n in enumerate(names) if n != "const"]
    if len(idx) < 2:
        return {names[i]: 1.0 for i in idx}
    for i in idx:
        others = np.column_stack([np.ones(len(x))] + [x[:, j] for j in idx if j != i])
        coef, *_ = np.linalg.lstsq(others, x[:, i], rcond=None)
        resid = x[:, i] - others @ coef
        tss = float(((x[:, i] - x[:, i].mean()) ** 2).sum())
        r2 = 1 - float(resid @ resid) / tss if tss > 0 else math.nan
        out[names[i]] = fnum(1 / (1 - r2)) if r2 < 1 else None
    return out


def _diagnostics(resid: np.ndarray, exog: np.ndarray, has_const: bool) -> dict[str, Any]:
    from statsmodels.stats.diagnostic import acorr_ljungbox, het_breuschpagan
    from statsmodels.stats.stattools import durbin_watson, jarque_bera

    jb, jbp, skew, kurt = jarque_bera(resid)
    lag = int(min(10, max(1, len(resid) // 5)))
    lb = acorr_ljungbox(resid, lags=[lag])
    out: dict[str, Any] = {
        "durbinWatson": fnum(durbin_watson(resid)),
        "durbinWatsonNote": "≈2 means no first-order autocorrelation; well below 2 means positive autocorrelation (standard errors too small unless HAC).",
        "jarqueBera": {"statistic": fnum(jb), "pValue": fnum(jbp), "normalResiduals": bool(jbp >= SIGNIFICANCE)},
        "ljungBox": {"lags": lag, "statistic": fnum(lb["lb_stat"].iloc[0]), "pValue": fnum(lb["lb_pvalue"].iloc[0]), "autocorrelated": bool(lb["lb_pvalue"].iloc[0] < SIGNIFICANCE)},
        "residuals": {
            "mean": fnum(resid.mean()),
            "std": fnum(resid.std(ddof=1)),
            "skewness": fnum(skew),
            "excessKurtosis": fnum(kurt - 3),
            "quantiles": {q: fnum(np.quantile(resid, p)) for q, p in (("p5", 0.05), ("p25", 0.25), ("p50", 0.5), ("p75", 0.75), ("p95", 0.95))},
        },
    }
    if has_const and exog.shape[1] > 1:
        bp, bpp, _, _ = het_breuschpagan(resid, exog)
        out["breuschPagan"] = {"statistic": fnum(bp), "pValue": fnum(bpp), "heteroskedastic": bool(bpp < SIGNIFICANCE)}
    return out


def regression(
    y: list[float | None],
    x: dict[str, list[float | None]],
    method: str = "ols",
    weights: list[float | None] | None = None,
    covariance: str = "nonrobust",
    hac_lags: int | None = None,
    constant: bool = True,
) -> dict[str, Any]:
    import statsmodels.api as sm

    if method not in METHODS:
        raise ValueError(f"method must be one of {', '.join(METHODS)}")
    if covariance not in COVARIANCES:
        raise ValueError(f"covariance must be one of {', '.join(COVARIANCES)}")
    if method == "wls" and weights is None:
        raise ValueError("WLS needs weights")
    if method != "wls" and weights is not None:
        raise ValueError("weights are only used by WLS")
    names = list(x)
    yv, xv, w, dropped = _aligned(y, x, weights)
    exog, cols = _design(xv, names, constant)
    n, k = exog.shape
    if n < max(MIN_OBS, k + 10):
        raise ValueError(f"{n} complete observations for {k} coefficients; at least {max(MIN_OBS, k + 10)} are needed")
    if np.linalg.matrix_rank(exog) < k:
        raise ValueError("the regressors are perfectly collinear (or a regressor is constant alongside the intercept)")
    cov_kw: dict[str, Any] = {}
    if covariance == "HAC":
        cov_kw = {"maxlags": hac_lags if hac_lags is not None else int(math.floor(4 * (n / 100) ** (2 / 9)))}

    def fit() -> Any:
        if method == "robust":
            return sm.RLM(yv, exog, M=sm.robust.norms.HuberT()).fit(conv="coefs", tol=1e-10, maxiter=200)
        model = sm.WLS(yv, exog, weights=w) if method == "wls" else sm.OLS(yv, exog)
        return model.fit(cov_type=covariance, cov_kwds=cov_kw or None)

    res, warns = run_with_warnings(fit)
    ci = np.asarray(res.conf_int(alpha=0.05))
    coefs = [
        {
            "name": c,
            "estimate": fnum(res.params[i]),
            "stdError": fnum(res.bse[i]),
            "t": fnum(res.tvalues[i]),
            "pValue": fnum(res.pvalues[i]),
            "ci95": [fnum(ci[i, 0]), fnum(ci[i, 1])],
            "significant": bool(res.pvalues[i] < SIGNIFICANCE),
        }
        for i, c in enumerate(cols)
    ]
    resid = np.asarray(res.resid, dtype=float)
    out: dict[str, Any] = {
        "method": {"ols": "ordinary least squares", "wls": "weighted least squares", "robust": "robust (Huber M-estimator, IRLS)"}[method],
        "covariance": "Huber scale (robust fit)" if method == "robust" else {"nonrobust": "classical", "HC3": "heteroskedasticity-robust (HC3)", "HAC": f"Newey-West HAC, {cov_kw.get('maxlags')} lags"}[covariance],
        "observations": n,
        "droppedIncompleteRows": dropped,
        "coefficients": coefs,
        "residualStd": fnum(math.sqrt(float(res.scale))) if method != "robust" else fnum(res.scale),
        "conditionNumber": fnum(np.linalg.cond(exog)),
        "vif": _vif(exog, cols),
        "diagnostics": _diagnostics(resid, exog, constant),
        "warnings": warns,
    }
    if method != "robust":
        out.update(
            {
                "rSquared": fnum(res.rsquared),
                "adjRSquared": fnum(res.rsquared_adj),
                "fStatistic": fnum(res.fvalue) if k > int(constant) else None,
                "fPValue": fnum(res.f_pvalue) if k > int(constant) else None,
                "aic": fnum(res.aic),
                "bic": fnum(res.bic),
                "logLikelihood": fnum(res.llf),
            }
        )
    else:
        out["downweighted"] = int((np.asarray(res.weights) < 1).sum())
        out["robustNote"] = "Observations with large residuals get weights below 1; R² is not defined for M-estimation."
    tested = [c for c in coefs if c["name"] != "const"]
    if len(tested) > 1:
        alpha_bonf = SIGNIFICANCE / len(tested)
        out["multipleTesting"] = {
            "coefficientsTested": len(tested),
            "bonferroniLevel": alpha_bonf,
            "significantAfterBonferroni": [c["name"] for c in tested if isinstance(c["pValue"], float) and c["pValue"] < alpha_bonf],
            "note": "With several coefficients, some look significant by chance; the Bonferroni level is a conservative correction.",
        }
    big_vif = [k2 for k2, v in out["vif"].items() if v is not None and v > 10]
    if big_vif:
        out["collinearityWarning"] = f"VIF above 10 for {', '.join(big_vif)}: coefficients are unstable and hard to interpret separately."
    out["limitations"] = "An in-sample linear fit: significance is not causality or a forecast, and relationships between returns change over time. Check stability with a rolling regression and out-of-sample data."
    return out


def rolling(y: list[float | None], x: dict[str, list[float | None]], window: int, constant: bool = True) -> dict[str, Any]:
    """Rolling OLS: the estimate at bar t uses bars t − window + 1 … t only (no look-ahead)."""
    from statsmodels.regression.rolling import RollingOLS

    n = len(y)
    if any(len(v) != n for v in x.values()):
        raise ValueError("y and every regressor must have the same length")
    names = list(x)
    m = np.column_stack([np.array([math.nan if v is None else v for v in c], dtype=float) for c in [y, *x.values()]])
    if not np.isfinite(m).all():
        raise ValueError("rolling regression needs complete rows (drop incomplete bars first)")
    exog, cols = _design(m[:, 1:], names, constant)
    k = exog.shape[1]
    if window < k + 10:
        raise ValueError(f"window must be at least {k + 10} for {k} coefficients")
    if window > n:
        raise ValueError(f"window {window} is longer than the {n} observations")
    res, warns = run_with_warnings(lambda: RollingOLS(m[:, 0], exog, window=window).fit())
    params = np.asarray(res.params, dtype=float)
    bse = np.asarray(res.bse, dtype=float)
    return {
        "method": "rolling ordinary least squares",
        "window": window,
        "observations": n,
        "coefficients": {c: {"estimate": flist(params[:, i]), "stdError": flist(bse[:, i])} for i, c in enumerate(cols)},
        "rSquared": flist(res.rsquared),
        "noLookAhead": "Each value uses only the window ending at that bar; the first window − 1 values are null.",
        "warnings": warns,
        "limitations": "Overlapping windows make consecutive estimates strongly dependent; a change in one window is not by itself a significant break.",
    }


def market_model(asset: list[float | None], benchmark: list[float | None], risk_free: float = 0.0, periods_per_year: float = 252.0, covariance: str = "HAC") -> dict[str, Any]:
    """Jensen's alpha and beta: (r_a − r_f) = α + β·(r_m − r_f) + ε, returns as decimals per period."""
    if not -0.01 < risk_free < 0.01:
        raise ValueError("risk_free is a per-period rate as a decimal (e.g. 0.065/252 for 6.5% a year)")
    ex_a = [None if v is None else v - risk_free for v in asset]
    ex_m = [None if v is None else v - risk_free for v in benchmark]
    r = regression(ex_a, {"market": ex_m}, covariance=covariance)
    a, b = r["coefficients"][0], r["coefficients"][1]
    resid_sd = r["residualStd"] or math.nan
    alpha_ann = (a["estimate"] or 0.0) * periods_per_year
    return {
        "model": "single-index market model on excess returns",
        "observations": r["observations"],
        "droppedIncompleteRows": r["droppedIncompleteRows"],
        "alpha": {**a, "annualised": fnum(alpha_ann), "annualisation": f"× {periods_per_year:g} periods (simple)"},
        "beta": b,
        "rSquared": r["rSquared"],
        "correlation": fnum(math.copysign(math.sqrt(max(r["rSquared"] or 0.0, 0.0)), b["estimate"] or 0.0)),
        "idiosyncraticVolAnnualised": fnum(resid_sd * math.sqrt(periods_per_year)),
        "covariance": r["covariance"],
        "diagnostics": r["diagnostics"],
        "interpretation": (
            f"Beta {b['estimate']:.2f}: a 1% benchmark move has gone with about {b['estimate']:.2f}% in the asset. "
            + (f"Alpha is {'positive' if alpha_ann > 0 else 'negative'} and significant at 5%" if a["significant"] else "Alpha is not significantly different from zero at 5%")
            + "."
        ),
        "limitations": "Historical, in-sample estimates. Beta drifts over time (check a rolling estimate); a significant past alpha is not evidence of future outperformance.",
    }


def factor_model(asset: list[float | None], factors: dict[str, list[float | None]], covariance: str = "HAC", periods_per_year: float = 252.0) -> dict[str, Any]:
    """Factor exposures: r_a = α + Σ β_k·f_k + ε, factor returns supplied by the caller (none are bundled)."""
    if not factors:
        raise ValueError("at least one factor return series is needed")
    r = regression(asset, factors, covariance=covariance)
    coefs = {c["name"]: c for c in r["coefficients"]}
    alpha = coefs.pop("const")
    return {
        "model": "multivariate factor regression",
        "observations": r["observations"],
        "droppedIncompleteRows": r["droppedIncompleteRows"],
        "alpha": {**alpha, "annualised": fnum((alpha["estimate"] or 0.0) * periods_per_year)},
        "exposures": coefs,
        "rSquared": r["rSquared"],
        "adjRSquared": r["adjRSquared"],
        "vif": r["vif"],
        "collinearityWarning": r.get("collinearityWarning"),
        "multipleTesting": r.get("multipleTesting"),
        "covariance": r["covariance"],
        "diagnostics": r["diagnostics"],
        "limitations": "Exposures depend on the factor definitions supplied; correlated factors make individual exposures unstable. In-sample estimates only.",
    }
