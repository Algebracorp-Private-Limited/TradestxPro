"""Statistics, econometrics, volatility-model and regime-evidence routes (Phase 4.1A.3B). All require the
service token. Library calls run in the calculation pool with the engine's timeout; invalid input is a 400."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, Request

from ..core.errors import BadRequest
from ..core.runtime import run_calc
from ..schemas import stats as s
from .deps import authorized

router = APIRouter(prefix="/v1")

STATS_ENGINE = "python-statistics"
STATS_VERSION = "1.0.0"


def _libraries() -> dict[str, str]:
    from importlib.metadata import version

    return {"statsmodels": version("statsmodels"), "arch": version("arch"), "scipy": version("scipy"), "numpy": version("numpy")}


async def _run(request: Request, fn: Callable[[], dict[str, Any]], validated: str | None = None) -> dict[str, Any]:
    def guarded() -> dict[str, Any]:
        try:
            return fn()
        except ValueError as e:
            raise BadRequest(str(e)) from e

    res = await run_calc(guarded, request.app.state.settings.calc_timeout_s)
    prov: dict[str, Any] = {"engine": STATS_ENGINE, "engineVersion": STATS_VERSION, "library": _libraries(), "requestId": getattr(request.state, "request_id", None)}
    if validated:
        prov["validated"] = validated
    return {"result": res, "provenance": prov}


VALIDATED = "independent reference implementations (see FINANCIAL_VALIDATION_REPORT.md, statistics section)"
AUTH = [Depends(authorized)]

# --- stationarity and cointegration ----------------------------------------------------------------------------


@router.post("/stats/stationarity", tags=["statistics"], dependencies=AUTH)
async def stats_stationarity(body: s.StationarityRequest, request: Request) -> dict[str, Any]:
    """ADF and KPSS with lag selection, critical values and a joint conclusion."""
    from ..stats.stationarity import stationarity

    return await _run(request, lambda: stationarity(body.values, list(body.tests), body.regression, body.maxLag, body.name), VALIDATED)


@router.post("/stats/cointegration/engle-granger", tags=["statistics"], dependencies=AUTH)
async def stats_engle_granger(body: s.EngleGrangerRequest, request: Request) -> dict[str, Any]:
    """Engle-Granger cointegration: hedge ratios, spread, z-score and half-life of mean reversion."""
    from ..stats.stationarity import engle_granger

    return await _run(request, lambda: engle_granger(body.y, body.x, body.trend), VALIDATED)


@router.post("/stats/cointegration/johansen", tags=["statistics"], dependencies=AUTH)
async def stats_johansen(body: s.JohansenRequest, request: Request) -> dict[str, Any]:
    """Johansen trace and maximum-eigenvalue tests with the cointegrating vectors."""
    from ..stats.stationarity import johansen

    return await _run(request, lambda: johansen(body.series, body.detOrder, body.kArDiff), VALIDATED)


@router.post("/stats/half-life", tags=["statistics"], dependencies=AUTH)
async def stats_half_life(body: s.HalfLifeRequest, request: Request) -> dict[str, Any]:
    from ..stats.stationarity import describe_half_life

    return await _run(request, lambda: describe_half_life(body.values), VALIDATED)


# --- regression ------------------------------------------------------------------------------------------------


@router.post("/stats/regression", tags=["statistics"], dependencies=AUTH)
async def stats_regression(body: s.RegressionRequest, request: Request) -> dict[str, Any]:
    """OLS, WLS or robust (Huber) regression with diagnostics, robust covariances and collinearity checks."""
    from ..stats.regression import regression

    return await _run(request, lambda: regression(body.y, body.x, body.method, body.weights, body.covariance, body.hacLags, body.constant), VALIDATED)


@router.post("/stats/regression/rolling", tags=["statistics"], dependencies=AUTH)
async def stats_rolling(body: s.RollingRegressionRequest, request: Request) -> dict[str, Any]:
    """Rolling OLS: each estimate uses only the trailing window."""
    from ..stats.regression import rolling

    return await _run(request, lambda: rolling(body.y, body.x, body.window, body.constant), VALIDATED)


@router.post("/stats/market-model", tags=["statistics"], dependencies=AUTH)
async def stats_market_model(body: s.MarketModelRequest, request: Request) -> dict[str, Any]:
    """Beta and Jensen's alpha against a benchmark (excess returns)."""
    from ..stats.regression import market_model

    return await _run(request, lambda: market_model(body.asset, body.benchmark, body.riskFree, body.periodsPerYear, body.covariance), VALIDATED)


@router.post("/stats/factor-model", tags=["statistics"], dependencies=AUTH)
async def stats_factor_model(body: s.FactorModelRequest, request: Request) -> dict[str, Any]:
    """Multi-factor exposures and alpha."""
    from ..stats.regression import factor_model

    return await _run(request, lambda: factor_model(body.asset, body.factors, body.covariance, body.periodsPerYear), VALIDATED)


# --- time series -----------------------------------------------------------------------------------------------


@router.post("/stats/autocorrelation", tags=["statistics"], dependencies=AUTH)
async def stats_autocorrelation(body: s.AutocorrelationRequest, request: Request) -> dict[str, Any]:
    """ACF and PACF with confidence bands and Ljung-Box tests."""
    from ..stats.timeseries import autocorrelation

    return await _run(request, lambda: autocorrelation(body.values, body.nlags, body.alpha), VALIDATED)


@router.post("/stats/arima", tags=["statistics"], dependencies=AUTH)
async def stats_arima(body: s.ArimaRequest, request: Request) -> dict[str, Any]:
    """ARIMA / SARIMA with forecast intervals, residual diagnostics and optional out-of-sample evaluation."""
    from ..stats.timeseries import arima

    return await _run(
        request,
        lambda: arima(body.values, body.order, body.seasonal, body.horizon, body.holdout, body.alpha, body.maxOrder, body.drift),
        VALIDATED,
    )


@router.post("/stats/ets", tags=["statistics"], dependencies=AUTH)
async def stats_ets(body: s.EtsRequest, request: Request) -> dict[str, Any]:
    """Exponential smoothing (ETS) with prediction intervals and optional out-of-sample evaluation."""
    from ..stats.timeseries import ets

    return await _run(
        request,
        lambda: ets(body.values, body.trend, body.damped, body.seasonal, body.period, body.horizon, body.holdout, body.alpha),
        VALIDATED,
    )


@router.post("/stats/decompose", tags=["statistics"], dependencies=AUTH)
async def stats_decompose(body: s.DecomposeRequest, request: Request) -> dict[str, Any]:
    """STL decomposition into trend, seasonal and remainder."""
    from ..stats.timeseries import decompose

    return await _run(request, lambda: decompose(body.values, body.period, body.robust), VALIDATED)


# --- volatility ------------------------------------------------------------------------------------------------


@router.post("/volatility/models", tags=["volatility"], dependencies=AUTH)
async def volatility_models(body: s.VolatilityModelsRequest, request: Request) -> dict[str, Any]:
    """GARCH, GJR-GARCH and EGARCH side by side with EWMA, clustering tests, realised volatility, the
    volatility regime, out-of-sample comparison against simple baselines and (with impliedVol) the VRP."""
    from ..stats.volatility import analyze

    return await _run(
        request,
        lambda: analyze(body.returns, list(body.models), body.distribution, body.horizon, body.holdout, body.alpha, body.periodsPerYear, body.impliedVol),
        VALIDATED,
    )


@router.post("/volatility/model", tags=["volatility"], dependencies=AUTH)
async def volatility_model(body: s.VolatilityModelRequest, request: Request) -> dict[str, Any]:
    """One conditional-variance model with its conditional-volatility series."""
    from ..stats.volatility import fit_model

    return await _run(
        request,
        lambda: fit_model(body.returns, body.model, body.distribution, body.horizon, body.holdout, body.alpha, body.periodsPerYear),
        VALIDATED,
    )


@router.post("/volatility/ewma", tags=["volatility"], dependencies=AUTH)
async def volatility_ewma(body: s.EwmaRequest, request: Request) -> dict[str, Any]:
    from ..stats.volatility import ewma

    return await _run(request, lambda: ewma(body.returns, body.lam, body.periodsPerYear), VALIDATED)


@router.post("/volatility/clustering", tags=["volatility"], dependencies=AUTH)
async def volatility_clustering(body: s.ReturnsRequest, request: Request) -> dict[str, Any]:
    """ARCH-LM and Ljung-Box tests for volatility clustering."""
    from ..stats.volatility import clustering

    return await _run(request, lambda: clustering(body.returns), VALIDATED)


@router.post("/volatility/realized", tags=["volatility"], dependencies=AUTH)
async def volatility_realized(body: s.RealizedRequest, request: Request) -> dict[str, Any]:
    from ..stats.volatility import realized

    return await _run(request, lambda: realized(body.returns, tuple(body.windows), body.periodsPerYear))


@router.post("/volatility/regime", tags=["volatility"], dependencies=AUTH)
async def volatility_regime(body: s.VolRegimeRequest, request: Request) -> dict[str, Any]:
    """Deterministic volatility regime (level and direction) from trailing realised volatility."""
    from ..stats.volatility import vol_regime

    return await _run(request, lambda: vol_regime(body.returns, body.periodsPerYear, body.lookback))


# --- regimes ---------------------------------------------------------------------------------------------------


@router.post("/regime/statistical", tags=["regime"], dependencies=AUTH)
async def regime_statistical(body: s.StatisticalRegimeRequest, request: Request) -> dict[str, Any]:
    """Statistical regime evidence (Markov switching with filtered probabilities, change points, GARCH and
    volatility regime) for the deterministic regime engine. No future observations are used for the latest state."""
    from ..stats.regime import statistical_regime

    return await _run(request, lambda: statistical_regime(body.returns, body.kRegimes, body.periodsPerYear, body.asOf, body.dataVersion), VALIDATED)


@router.post("/regime/change-points", tags=["regime"], dependencies=AUTH)
async def regime_change_points(body: s.ChangePointRequest, request: Request) -> dict[str, Any]:
    from ..stats.regime import change_points

    return await _run(request, lambda: change_points(body.returns, body.maxPoints, body.minSegment, body.periodsPerYear), VALIDATED)
