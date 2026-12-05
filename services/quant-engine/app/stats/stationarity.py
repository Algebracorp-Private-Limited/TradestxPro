"""Stationarity and cointegration.

ADF (null: unit root) and KPSS (null: stationary) from statsmodels, with MacKinnon (1994, 2010) p-values for ADF and
Kwiatkowski et al. (1992) tables for KPSS. Engle-Granger uses MacKinnon p-values that account for the estimated
hedge ratio; Johansen uses Osterwald-Lenum critical values (up to 12 variables). Validated against the independent
implementations in `arch.unitroot` and an in-house Johansen eigenvalue computation (validation/statistics.py).
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .common import SIGNIFICANCE, flist, fnum, half_life, run_with_warnings, series

ADF_MIN = 25
KPSS_MIN = 25
EG_MIN = 50
JOHANSEN_MIN = 60
REGRESSIONS = {"c": "constant", "ct": "constant and linear trend", "n": "none"}


def _sample_note(n: int, recommended: int = 100) -> str | None:
    if n < recommended:
        return f"Only {n} observations: unit-root tests have low power in small samples, so failing to reject is weak evidence."
    return None


def adf(x: np.ndarray, regression: str = "c", max_lag: int | None = None, autolag: str | None = "AIC") -> dict[str, Any]:
    from statsmodels.tsa.stattools import adfuller

    if regression not in REGRESSIONS:
        raise ValueError("ADF regression must be 'c', 'ct' or 'n'")
    if max_lag is not None and max_lag >= len(x) // 2:
        raise ValueError(f"ADF max lag {max_lag} is too large for {len(x)} observations")
    r, warns = run_with_warnings(lambda: adfuller(x, maxlag=max_lag, regression=regression, autolag=autolag, result_object=False))
    stat, p, lag, nobs, crit = r[0], r[1], r[2], r[3], r[4]
    return {
        "test": "Augmented Dickey-Fuller",
        "nullHypothesis": "the series has a unit root (non-stationary)",
        "regression": REGRESSIONS[regression],
        "statistic": fnum(stat),
        "pValue": fnum(p),
        "criticalValues": {k: fnum(v) for k, v in crit.items()},
        "lagsUsed": int(lag),
        "lagSelection": f"{autolag} (maximum {max_lag if max_lag is not None else '12·(n/100)^¼'})" if autolag else f"fixed at {max_lag}",
        "observationsUsed": int(nobs),
        "rejectNull": bool(p < SIGNIFICANCE),
        "interpretation": "Reject the unit root at 5%: evidence of stationarity." if p < SIGNIFICANCE else "Cannot reject the unit root at 5%: no evidence of stationarity.",
        "warnings": warns,
    }


def kpss_test(x: np.ndarray, regression: str = "c", lags: int | None = None) -> dict[str, Any]:
    from statsmodels.tsa.stattools import kpss

    if regression not in ("c", "ct"):
        raise ValueError("KPSS regression must be 'c' or 'ct'")
    r, warns = run_with_warnings(lambda: kpss(x, regression=regression, nlags="auto" if lags is None else lags, result_object=False))
    stat, p, used, crit = r
    bound = None
    if any("smaller than the p-value returned" in w for w in warns):
        bound = "<0.01" if p <= 0.01 else None
    if any("greater than the p-value returned" in w for w in warns):
        bound = ">0.10"
    return {
        "test": "KPSS",
        "nullHypothesis": "the series is stationary" + (" around a trend" if regression == "ct" else " around a constant"),
        "regression": REGRESSIONS[regression],
        "statistic": fnum(stat),
        "pValue": fnum(p),
        "pValueBound": bound,
        "pValueNote": "KPSS p-values are interpolated from a table covering 0.01–0.10; outside it only the bound is known." if bound else None,
        "criticalValues": {k: fnum(v) for k, v in crit.items() if k in ("1%", "5%", "10%")},
        "lagsUsed": int(used),
        "lagSelection": "Hobijn et al. (1998) automatic bandwidth" if lags is None else f"fixed at {lags}",
        "rejectNull": bool(p < SIGNIFICANCE),
        "interpretation": "Reject stationarity at 5%: evidence of a unit root." if p < SIGNIFICANCE else "Cannot reject stationarity at 5%.",
        "warnings": [w for w in warns if "p-value" not in w],
    }


def stationarity(values: list[float | None], tests: list[str], regression: str = "c", max_lag: int | None = None, name: str = "series") -> dict[str, Any]:
    x = series(values, name, max(ADF_MIN, KPSS_MIN))
    out: dict[str, Any] = {"observations": len(x), "tests": {}}
    if "adf" in tests:
        out["tests"]["adf"] = adf(x, regression, max_lag)
    if "kpss" in tests:
        out["tests"]["kpss"] = kpss_test(x, "ct" if regression == "ct" else "c")
    a, k = out["tests"].get("adf"), out["tests"].get("kpss")
    if a and k:
        ar, kr = a["rejectNull"], k["rejectNull"]
        out["conclusion"] = "stationary" if ar and not kr else "unit root" if kr and not ar else "conflicting" if ar and kr else "inconclusive"
        out["explanation"] = {
            "stationary": "ADF rejects a unit root and KPSS does not reject stationarity: both tests agree the series is stationary.",
            "unit root": "ADF cannot reject a unit root and KPSS rejects stationarity: both tests agree the series is non-stationary (consider differencing).",
            "conflicting": "Both tests reject their null. This often means a structural break, changing volatility or a near-unit root; treat the series as non-stationary unless a break is modelled.",
            "inconclusive": "Neither test rejects its null: the sample does not discriminate between the two (low power).",
        }[out["conclusion"]]
        out["multipleTesting"] = "Two tests were run on the same series; each is at the 5% level, so the chance that at least one rejects by luck is higher than 5%."
    out["sampleNote"] = _sample_note(len(x))
    out["limitations"] = "Results describe this sample. Structural breaks, volatility clustering and the choice of deterministic terms change the outcome; stationarity is not a trading signal."
    return out


def engle_granger(y_values: list[float | None], x_values: dict[str, list[float | None]], trend: str = "c") -> dict[str, Any]:
    from statsmodels.tsa.stattools import adfuller, coint

    if trend not in ("c", "ct"):
        raise ValueError("Engle-Granger trend must be 'c' or 'ct'")
    if not 1 <= len(x_values) <= 6:
        raise ValueError("Engle-Granger needs one to six right-hand series")
    y = series(y_values, "y", EG_MIN)
    xs = {k: series(v, k, EG_MIN) for k, v in x_values.items()}
    if any(len(v) != len(y) for v in xs.values()):
        raise ValueError("all series must have the same length")
    x = np.column_stack(list(xs.values()))
    r, warns = run_with_warnings(lambda: coint(y, x, trend=trend, autolag="aic"))
    stat, p, crit = r
    t = np.arange(len(y), dtype=float)
    design = np.column_stack([np.ones_like(y), x] + ([t] if trend == "ct" else []))
    coef, *_ = np.linalg.lstsq(design, y, rcond=None)
    spread = y - design @ coef
    hl = half_life(spread)
    sd = float(np.std(spread, ddof=1))
    adf_resid = adfuller(spread, regression="n", autolag="AIC", result_object=False)
    reject = bool(p < SIGNIFICANCE)
    return {
        "test": "Engle-Granger two-step",
        "nullHypothesis": "no cointegration (the regression residual has a unit root)",
        "observations": len(y),
        "statistic": fnum(stat),
        "pValue": fnum(p),
        "criticalValues": {"1%": fnum(crit[0]), "5%": fnum(crit[1]), "10%": fnum(crit[2])},
        "rejectNull": reject,
        "hedgeRatios": {k: fnum(c) for k, c in zip(xs, coef[1 : 1 + len(xs)], strict=True)},
        "intercept": fnum(coef[0]),
        "trend": fnum(coef[-1]) if trend == "ct" else None,
        "spreadDefinition": "spread = y − intercept − Σ hedgeRatio·x" + (" − trend·t" if trend == "ct" else ""),
        "spread": flist(spread),
        "spreadStd": fnum(sd),
        "spreadZScore": fnum(spread[-1] / sd) if sd > 0 else None,
        "residualAdf": {
            "statistic": fnum(adf_resid[0]),
            "lagsUsed": int(adf_resid[2]),
            "note": ("Plain ADF on the residual for reference; its p-value is not valid for cointegration (the hedge ratio is estimated). Use pValue above."),
        },
        "meanReversion": hl,
        "interpretation": (
            f"Reject no-cointegration at 5%: the spread is mean-reverting in this sample{f' with a half-life of about {hl["halfLifePeriods"]:.1f} periods' if hl['halfLifePeriods'] else ''}."
            if reject
            else "Cannot reject no-cointegration at 5%: no evidence of a stable long-run relationship."
        ),
        "warnings": warns,
        "limitations": (
            "The hedge ratio and the spread's mean and standard deviation are estimated on the whole sample, so the z-score is "
            "in-sample. The result depends on which series is the dependent one, and relationships break down; re-test out of "
            "sample before relying on it."
        ),
    }


def johansen(values: dict[str, list[float | None]], det_order: int = 0, k_ar_diff: int = 1) -> dict[str, Any]:
    from statsmodels.tsa.vector_ar.vecm import coint_johansen

    if not 2 <= len(values) <= 12:
        raise ValueError("Johansen needs two to twelve series (critical values are tabulated up to 12)")
    if det_order not in (-1, 0, 1):
        raise ValueError("Johansen det_order must be −1 (none), 0 (constant) or 1 (trend)")
    if not 0 <= k_ar_diff <= 12:
        raise ValueError("Johansen lagged differences must be between 0 and 12")
    cols = {k: series(v, k, JOHANSEN_MIN) for k, v in values.items()}
    lengths = {len(v) for v in cols.values()}
    if len(lengths) != 1:
        raise ValueError("all series must have the same length")
    data = np.column_stack(list(cols.values()))
    m = data.shape[1]
    effective = data.shape[0] - k_ar_diff - 1
    dof = effective - m * k_ar_diff - (det_order + 1)
    if dof < 3 * m:
        raise ValueError(
            f"too few observations for {m} series with {k_ar_diff} lagged differences: {effective} effective observations leave "
            f"{dof} residual degrees of freedom, and at least {3 * m} are needed to estimate the residual covariances. "
            "Use fewer lagged differences or fewer series, or a longer sample."
        )
    r, warns = run_with_warnings(lambda: coint_johansen(data, det_order, k_ar_diff))
    eig, evec = np.real(r.eig), np.real(r.evec)  # real for a valid VECM; LAPACK may return a zero imaginary part
    trace_rank = next((i for i in range(m) if r.lr1[i] < r.cvt[i, 1]), m)
    maxeig_rank = next((i for i in range(m) if r.lr2[i] < r.cvm[i, 1]), m)
    vec = evec[:, : max(trace_rank, 1)]
    names = list(cols)
    vectors = [{n: fnum(v / col[0]) for n, v in zip(names, col, strict=True)} for col in vec.T] if abs(vec[0, 0]) > 1e-12 else []
    return {
        "test": "Johansen",
        "observations": int(data.shape[0]),
        "series": names,
        "deterministic": {-1: "none", 0: "constant", 1: "linear trend"}[det_order],
        "laggedDifferences": k_ar_diff,
        "eigenvalues": flist(eig),
        "trace": [{"rankAtMost": i, "statistic": fnum(r.lr1[i]), "critical90": fnum(r.cvt[i, 0]), "critical95": fnum(r.cvt[i, 1]), "critical99": fnum(r.cvt[i, 2])} for i in range(m)],
        "maxEigenvalue": [{"rankAtMost": i, "statistic": fnum(r.lr2[i]), "critical90": fnum(r.cvm[i, 0]), "critical95": fnum(r.cvm[i, 1]), "critical99": fnum(r.cvm[i, 2])} for i in range(m)],
        "rankTrace95": trace_rank,
        "rankMaxEigenvalue95": maxeig_rank,
        "cointegratingVectors": vectors if trace_rank > 0 else [],
        "vectorNormalisation": f"each vector divided by its {names[0]} coefficient",
        "interpretation": (f"The trace test finds {trace_rank} cointegrating relationship(s) at 5%." if trace_rank else "The trace test finds no cointegrating relationship at 5%.")
        + ("" if trace_rank == maxeig_rank else f" The maximum-eigenvalue test finds {maxeig_rank}; the tests disagree, which is common in small samples."),
        "warnings": warns,
        "limitations": (
            "Asymptotic critical values; Johansen over-rejects in small samples and is sensitive to the lag length and "
            "deterministic terms. A rank equal to the number of series means the series are themselves stationary."
        ),
        "sampleNote": _sample_note(int(data.shape[0]), 200),
    }


def describe_half_life(values: list[float | None]) -> dict[str, Any]:
    s = series(values, "spread", 30)
    hl = half_life(s)
    hl["observations"] = len(s)
    hl["interpretation"] = (
        f"Deviations halve in about {hl['halfLifePeriods']:.1f} periods (AR(1) fit on the spread)." if hl["halfLifePeriods"] else "No mean reversion in this sample (the AR(1) coefficient is not between −1 and 0)."
    )
    hl["limitations"] = "Assumes an Ornstein-Uhlenbeck (AR(1)) spread; the estimate is noisy and biased towards faster reversion in short samples."
    return hl
