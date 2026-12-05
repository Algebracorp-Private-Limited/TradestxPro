"""Time-series analysis: autocorrelation, ARIMA/SARIMA, exponential smoothing (ETS), STL decomposition.

Forecasts come with prediction intervals. Every model can be checked out of sample: the last `holdout` observations
are withheld, the model (including any automatic order or differencing choice) is selected and fitted on the rest,
and its forecasts are scored against naive baselines. Nothing from the holdout reaches the selection or the fit.
The forward forecast then refits the selected specification on the full series.
"""

from __future__ import annotations

import itertools
import math
from functools import partial
from typing import Any

import numpy as np

from .common import SIGNIFICANCE, flist, fnum, ljung_box, run_with_warnings, series

MAX_LEN = 5000
ARIMA_MIN = 50
ETS_MIN = 30


# Fitting cost guards. A state-space fit costs roughly (observations fitted) × (state dimension)³; measured on
# the engine at ~15 million units per second, so 90 million keeps a request near 6 s, inside the 10 s limit.
# Seasonal ETS scales with observations × period (~50 000 units per second). Larger requests are refused with
# a clear message instead of timing out and holding a worker.
SARIMA_BUDGET = 90_000_000
ETS_BUDGET = 250_000


def _state_dim(order: tuple[int, int, int], seasonal: tuple[int, int, int, int] | None) -> int:
    p, d, q = order
    sp, sd, sq, s = seasonal or (0, 0, 0, 0)
    return max(p + sp * s, q + sq * s + 1) + d + sd * s


def _check_len(x: np.ndarray) -> None:
    if len(x) > MAX_LEN:
        raise ValueError(f"time-series models accept at most {MAX_LEN} observations (got {len(x)})")


def _kpss_p(y: np.ndarray) -> float:
    from statsmodels.tsa.stattools import kpss

    return float(kpss(y, regression="c", nlags="auto", result_object=False)[1])


def autocorrelation(values: list[float | None], nlags: int = 20, alpha: float = 0.05) -> dict[str, Any]:
    from statsmodels.tsa.stattools import acf, pacf

    x = series(values, "series", 20)
    _check_len(x)
    nlags = min(nlags, len(x) // 2 - 1)
    if nlags < 1:
        raise ValueError("too few observations for any lag")
    a, aci = acf(x, nlags=nlags, alpha=alpha, fft=True, result_object=False)
    p, pci = pacf(x, nlags=nlags, alpha=alpha, method="ywadjusted")
    pacf_band = float(np.abs(pci[1:, 1] - p[1:]).max())  # z(1 − α/2)/√n at the requested level
    band = float(np.abs(aci[1:, 1] - a[1:]).max()) if nlags else math.nan
    significant = [k for k in range(1, nlags + 1) if aci[k, 0] > 0 or aci[k, 1] < 0]
    return {
        "observations": len(x),
        "lags": list(range(nlags + 1)),
        "acf": flist(a),
        "acfConfidence": [[fnum(lo - v), fnum(hi - v)] for v, (lo, hi) in zip(a, aci, strict=True)],
        "acfBandNote": "Bartlett bands: the half-width grows with lag because earlier autocorrelations add variance.",
        "pacf": flist(p),
        "pacfBand": fnum(pacf_band),
        "significantAcfLags": significant,
        "ljungBox": ljung_box(x - x.mean(), sorted({5, 10, 20, nlags})),
        "multipleTesting": f"{nlags} lags are shown; at {alpha:.0%} about {max(1, round(alpha * nlags))} may fall outside the band by chance. Rely on the Ljung-Box joint test.",
        "maxBandHalfWidth": fnum(band),
    }


def _metrics(actual: np.ndarray, fc: np.ndarray, naive_scale: float) -> dict[str, Any]:
    e = actual - fc
    mape = float(np.mean(np.abs(e / actual))) * 100 if (actual != 0).all() else None
    return {
        "mae": fnum(np.mean(np.abs(e))),
        "rmse": fnum(math.sqrt(float(np.mean(e * e)))),
        "mapePct": fnum(mape),
        "mase": fnum(np.mean(np.abs(e)) / naive_scale) if naive_scale > 0 else None,
    }


def _evaluate(train: np.ndarray, test: np.ndarray, model_fc: np.ndarray, season: int | None) -> dict[str, Any]:
    naive_scale = float(np.mean(np.abs(np.diff(train))))
    naive = np.full(len(test), train[-1])
    out: dict[str, Any] = {
        "holdout": len(test),
        "trainObservations": len(train),
        "model": _metrics(test, model_fc, naive_scale),
        "baselines": {"naive": {"description": "last observed value", **_metrics(test, naive, naive_scale)}},
    }
    if season and len(train) >= season:
        sn = np.array([train[len(train) - season + (i % season)] for i in range(len(test))])
        out["baselines"]["seasonalNaive"] = {"description": f"value one season ({season}) earlier", **_metrics(test, sn, naive_scale)}
    best = min((b["rmse"] for b in out["baselines"].values() if b["rmse"] is not None), default=None)
    m = out["model"]["rmse"]
    out["beatsBaselines"] = bool(m is not None and best is not None and m < best)
    out["verdict"] = "The model's holdout RMSE is lower than every baseline's." if out["beatsBaselines"] else "The model does not beat the simplest baseline on the holdout: prefer the baseline."
    out["note"] = "One holdout window is a small sample; a single win or loss is weak evidence."
    return out


def _split(x: np.ndarray, holdout: int, minimum: int) -> tuple[np.ndarray, np.ndarray]:
    if holdout < 0:
        raise ValueError("holdout must be non-negative")
    if holdout and (holdout > len(x) * 0.3 or len(x) - holdout < minimum):
        raise ValueError(f"holdout {holdout} is too large: keep at most 30% of the series and at least {minimum} observations for fitting")
    return (x[:-holdout], x[-holdout:]) if holdout else (x, x[:0])


def _choose_d(x: np.ndarray) -> tuple[int, list[str]]:
    """Differencing order from ADF + KPSS on the training data only (0, 1 or 2)."""
    from statsmodels.tsa.stattools import adfuller

    notes: list[str] = []
    y = x
    for d in range(3):
        a = adfuller(y, autolag="AIC", result_object=False)[1]
        k, _ = run_with_warnings(partial(_kpss_p, y))
        if a < SIGNIFICANCE and k >= SIGNIFICANCE:
            notes.append(f"d={d}: ADF p={a:.3f}, KPSS p≥{k:.2f}: stationary")
            return d, notes
        notes.append(f"d={d}: ADF p={a:.3f}, KPSS p={k:.3f}: difference again")
        y = np.diff(y)
    return 2, notes


def _sarimax(x: np.ndarray, order: tuple[int, int, int], seasonal: tuple[int, int, int, int] | None, trend: str) -> Any:
    from statsmodels.tsa.statespace.sarimax import SARIMAX

    # SARIMAX applies the trend polynomial to the differenced equation, so a constant there is a linear drift in the
    # levels after one difference ("t" would be a quadratic one).
    return SARIMAX(x, order=order, seasonal_order=seasonal or (0, 0, 0, 0), trend="n" if trend == "none" else "c").fit(disp=False)


def _trend_for(d: int, seasonal: tuple[int, int, int, int] | None, drift: bool) -> str:
    """'constant' (no differencing), 'drift' (one difference in total: a constant in the differenced equation,
    i.e. a linear trend in the levels) or 'none'."""
    total = d + (seasonal[1] if seasonal else 0)
    if total == 0:
        return "constant"
    return "drift" if drift and total == 1 else "none"


def _select(x: np.ndarray, d: int | None, max_order: int, seasonal: tuple[int, int, int, int] | None, drift: bool) -> dict[str, Any]:
    notes: list[str] = []
    if d is None:
        d, notes = _choose_d(x)
    trend = _trend_for(d, seasonal, drift)
    best: tuple[float, tuple[int, int, int]] | None = None
    tried = 0
    failures = 0
    for p, q in itertools.product(range(max_order + 1), repeat=2):
        tried += 1
        try:
            r, _ = run_with_warnings(partial(_sarimax, x, (p, d, q), seasonal, trend))
        except (ValueError, np.linalg.LinAlgError):
            failures += 1
            continue
        if math.isfinite(r.aic) and (best is None or r.aic < best[0]):
            best = (float(r.aic), (p, d, q))
    if best is None:
        raise ValueError("no candidate ARIMA model could be estimated")
    return {"order": best[1], "trend": trend, "candidates": tried, "failedCandidates": failures, "differencing": notes, "aic": best[0]}


def arima(
    values: list[float | None],
    order: tuple[int, int, int] | None = None,
    seasonal: tuple[int, int, int, int] | None = None,
    horizon: int = 10,
    holdout: int = 0,
    alpha: float = 0.05,
    max_order: int = 2,
    drift: bool = True,
) -> dict[str, Any]:
    x = series(values, "series", ARIMA_MIN)
    _check_len(x)
    if seasonal:
        s = seasonal[3]
        if s < 2:
            raise ValueError("seasonal period must be at least 2")
        if len(x) - holdout < 3 * s + 10:
            raise ValueError(f"SARIMA with period {s} needs at least {3 * s + 10} fitting observations (three seasons and more)")
    if not 0 <= max_order <= 3:
        raise ValueError("max_order must be between 0 and 3")
    if not 1 <= horizon <= 250:
        raise ValueError("horizon must be between 1 and 250")
    train, test = _split(x, holdout, ARIMA_MIN)
    if seasonal:
        grid = (max_order + 1) ** 2 if order is None else 0
        dim = _state_dim(order or (max_order, 2, max_order), seasonal)
        cost = (grid * len(train) + (len(train) if holdout else 0) + len(x)) * dim**3
        if cost > SARIMA_BUDGET:
            raise ValueError(
                f"this seasonal specification is too large to estimate within the time limit (about {cost / SARIMA_BUDGET:.1f}× the budget): "
                "give an explicit order, lower the orders or the seasonal period, shorten the series, or use ETS"
            )
    if order is None:
        sel = _select(train, None, max_order, seasonal, drift)
        spec = sel["order"]
        trend = sel["trend"]
        selection: dict[str, Any] = {
            "method": f"differencing by ADF + KPSS, then (p, q) in 0…{max_order} by AIC, on the {len(train)} fitting observations only",
            **{k: v for k, v in sel.items() if k != "order"},
            "multipleTesting": f"{sel['candidates']} specifications were compared; choosing the lowest AIC among many overfits slightly, which the holdout check guards against.",
        }
    else:
        if any(v < 0 for v in order) or order[0] > 5 or order[2] > 5 or order[1] > 2:
            raise ValueError("order must have p, q in 0…5 and d in 0…2")
        spec, trend, selection = order, _trend_for(order[1], seasonal, drift), {"method": "fixed by the caller"}
    out: dict[str, Any] = {
        "observations": len(x),
        "specification": {
            "order": list(spec),
            "seasonalOrder": list(seasonal) if seasonal else None,
            "trend": trend,
        },
        "selection": selection,
    }
    if holdout:
        r, _ = run_with_warnings(lambda: _sarimax(train, spec, seasonal, trend))
        fc = np.asarray(r.forecast(holdout), dtype=float)
        out["outOfSample"] = _evaluate(train, test, fc, seasonal[3] if seasonal else None)
        out["outOfSample"]["forecast"] = flist(fc)
    res, warns = run_with_warnings(lambda: _sarimax(x, spec, seasonal, trend))
    pred = res.get_forecast(horizon)
    ci = np.asarray(pred.conf_int(alpha=alpha))
    resid = np.asarray(res.resid, dtype=float)[max(spec[1], 1) + (seasonal[1] * seasonal[3] if seasonal else 0) :]
    dof = spec[0] + spec[2] + ((seasonal[0] + seasonal[2]) if seasonal else 0)
    names = ["drift" if n == "intercept" and trend == "drift" else n for n in res.model.param_names]
    out.update(
        {
            "parameters": [{"name": n, "estimate": fnum(v), "stdError": fnum(se), "pValue": fnum(p)} for n, v, se, p in zip(names, res.params, res.bse, res.pvalues, strict=True)],
            "aic": fnum(res.aic),
            "bic": fnum(res.bic),
            "logLikelihood": fnum(res.llf),
            "converged": bool(res.mle_retvals.get("converged", True)) if isinstance(res.mle_retvals, dict) else True,
            "forecast": {"horizon": horizon, "mean": flist(pred.predicted_mean), "lower": flist(ci[:, 0]), "upper": flist(ci[:, 1]), "level": 1 - alpha},
            "residualDiagnostics": {"ljungBox": ljung_box(resid, [10, 20], dof), "mean": fnum(resid.mean()), "std": fnum(resid.std(ddof=1))},
            "warnings": warns,
            "limitations": (
                "Gaussian prediction intervals assume the model is correct and parameters are known; real intervals are wider. Prices rarely have forecastable means; a forecast is a statistical projection, not a target."
            ),
        }
    )
    lb = out["residualDiagnostics"]["ljungBox"]
    if any(item["autocorrelated"] for item in lb):
        out["residualDiagnostics"]["note"] = "Residuals remain autocorrelated: the model misses structure, so its intervals are unreliable."
    return out


def ets(
    values: list[float | None],
    trend: str | None = None,
    damped: bool = False,
    seasonal: str | None = None,
    period: int | None = None,
    horizon: int = 10,
    holdout: int = 0,
    alpha: float = 0.05,
) -> dict[str, Any]:
    from statsmodels.tsa.exponential_smoothing.ets import ETSModel

    x = series(values, "series", ETS_MIN)
    _check_len(x)
    if trend not in (None, "add", "mul") or seasonal not in (None, "add", "mul"):
        raise ValueError("trend and seasonal must be null, 'add' or 'mul'")
    if damped and trend is None:
        raise ValueError("a damped trend needs a trend")
    if seasonal and (period is None or period < 2):
        raise ValueError("a seasonal model needs a period of at least 2")
    if (trend == "mul" or seasonal == "mul") and (x <= 0).any():
        raise ValueError("multiplicative components need a positive series")
    if not 1 <= horizon <= 250:
        raise ValueError("horizon must be between 1 and 250")
    if seasonal and period and len(x) - holdout < 2 * period + 10:
        raise ValueError(f"seasonal ETS with period {period} needs at least {2 * period + 10} fitting observations")
    train, test = _split(x, holdout, ETS_MIN)
    if seasonal and period:
        cost = ((len(train) if holdout else 0) + len(x)) * period
        if cost > ETS_BUDGET:
            raise ValueError(f"seasonal ETS with period {period} on {len(x)} observations is too large to estimate within the time limit (about {cost / ETS_BUDGET:.1f}× the budget): shorten the series or the holdout")
    err = "mul" if (trend == "mul" or seasonal == "mul") else "add"

    def fit(y: np.ndarray) -> Any:
        import pandas as pd  # ETS prediction intervals need an indexed series

        return ETSModel(pd.Series(y), error=err, trend=trend, damped_trend=damped, seasonal=seasonal, seasonal_periods=period if seasonal else None).fit(disp=False)

    out: dict[str, Any] = {
        "observations": len(x),
        "specification": {"error": err, "trend": trend, "dampedTrend": damped, "seasonal": seasonal, "period": period if seasonal else None},
    }
    if holdout:
        r, _ = run_with_warnings(lambda: fit(train))
        fc = np.asarray(r.forecast(holdout), dtype=float)
        out["outOfSample"] = _evaluate(train, test, fc, period if seasonal else None)
        out["outOfSample"]["forecast"] = flist(fc)
    res, warns = run_with_warnings(lambda: fit(x))
    n = len(x)
    frame = res.get_prediction(start=n, end=n + horizon - 1).summary_frame(alpha=alpha)
    resid = np.asarray(res.resid, dtype=float)
    out.update(
        {
            "parameters": {k: fnum(v) for k, v in zip(res.model.param_names, res.params, strict=True)},
            "aic": fnum(res.aic),
            "bic": fnum(res.bic),
            "logLikelihood": fnum(res.llf),
            "forecast": {"horizon": horizon, "mean": flist(frame["mean"]), "lower": flist(frame["pi_lower"]), "upper": flist(frame["pi_upper"]), "level": 1 - alpha},
            "residualDiagnostics": {"ljungBox": ljung_box(resid, [10, 20], len(res.params))},
            "warnings": warns,
            "limitations": "Exponential smoothing extrapolates the recent level, trend and season; it has no view of events or regime changes.",
        }
    )
    return out


def decompose(values: list[float | None], period: int, robust: bool = True) -> dict[str, Any]:
    from statsmodels.tsa.seasonal import STL

    x = series(values, "series", 20)
    _check_len(x)
    if period < 2 or len(x) < 2 * period + 1:
        raise ValueError(f"STL needs a period of at least 2 and at least two full periods (got {len(x)} observations for period {period})")
    res, warns = run_with_warnings(lambda: STL(x, period=period, robust=robust).fit())
    t, s, r = (np.asarray(a, dtype=float) for a in (res.trend, res.seasonal, res.resid))

    def strength(comp: np.ndarray) -> float | None:
        v = float(np.var(comp + r))
        return fnum(max(0.0, 1 - float(np.var(r)) / v)) if v > 0 else None

    return {
        "method": "STL (Cleveland et al. 1990)" + (", robust to outliers" if robust else ""),
        "observations": len(x),
        "period": period,
        "trend": flist(t),
        "seasonal": flist(s),
        "residual": flist(r),
        "trendStrength": strength(t),
        "seasonalStrength": strength(s),
        "strengthNote": "Strength = max(0, 1 − Var(residual)/Var(component + residual)) (Wang, Smith & Hyndman 2006); above about 0.6 the component is pronounced.",
        "warnings": warns,
        "limitations": "STL smooths with neighbours on both sides, so the decomposition near the latest bars is revised as data arrive: do not use its last values as signals (look-ahead).",
    }
