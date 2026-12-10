"""Versioned internal API (v1). Every route except /v1/health requires the service token."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from ..core.errors import BadRequest, EngineError, TooLarge
from ..core.runtime import run_calc
from ..core.stats import deployment
from ..indicators.registry import REGISTRY, describe
from ..indicators.service import ENGINE, ENGINE_VERSION, LIBRARIES, calculate, check_range
from ..patterns import candlestick as candle
from ..patterns import chart
from ..schemas.derivatives import FuturesRequest, GarchRequest, OptionsRequest, PayoffRequest, SurfaceRequest, VarRequest
from ..schemas.indicators import BatchRequest, BatchResponse, BatchResult, CalculateRequest, CalculateResponse
from ..schemas.patterns import CandlestickRequest, ChartPatternRequest
from .deps import authorized

router = APIRouter(prefix="/v1")


@router.get("/health", tags=["service"])
def health() -> dict[str, str]:
    """Liveness: the process is up. No authentication, no details."""
    return {"status": "ok"}


@router.get("/readiness", tags=["service"], dependencies=[Depends(authorized)])
def readiness(request: Request) -> dict[str, object]:
    """Readiness: libraries load and a reference calculation matches its known value."""
    import numpy as np
    import talib

    probe = talib.SMA(np.array([1.0, 2.0, 3.0, 4.0]), timeperiod=2)[-1]
    from ..indicators.formulas import sma

    ok = abs(float(probe) - 3.5) < 1e-12 and abs(float(sma(np.array([1.0, 2.0, 3.0, 4.0]), 2)[-1]) - 3.5) < 1e-12
    s = request.app.state.settings
    return {
        "status": "ready" if ok else "degraded",
        "engine": ENGINE,
        "engineVersion": ENGINE_VERSION,
        "libraries": LIBRARIES,
        "indicators": len(REGISTRY),
        "deployment": deployment(),
        "stats": request.app.state.stats.snapshot(),
        "limits": {"maxSeriesLen": s.max_series_len, "maxBatch": s.max_batch, "maxBatchPoints": s.max_batch_points, "calcTimeoutS": s.calc_timeout_s, "maxBodyBytes": s.max_body_bytes, "ratePerMinute": s.rate_per_minute},
    }


@router.get("/indicators", tags=["indicators"], dependencies=[Depends(authorized)])
def list_indicators() -> dict[str, object]:
    defs = [describe(d) for d in REGISTRY.values()]
    by_cat: dict[str, int] = {}
    for d in defs:
        by_cat[str(d["category"])] = by_cat.get(str(d["category"]), 0) + 1
    by_val: dict[str, int] = {}
    for d in defs:
        by_val[str(d["validation"])] = by_val.get(str(d["validation"]), 0) + 1
    return {"count": len(defs), "byCategory": by_cat, "byValidation": by_val, "indicators": defs}


@router.post("/indicators/calculate", tags=["indicators"], response_model=CalculateResponse, dependencies=[Depends(authorized)])
async def calculate_one(body: CalculateRequest, request: Request) -> CalculateResponse:
    s = request.app.state.settings
    rid = getattr(request.state, "request_id", None)
    return await run_calc(lambda: calculate(body.indicator, body.params, body.data, s.max_series_len, rid), s.calc_timeout_s)


@router.post("/indicators/batch", tags=["indicators"], response_model=BatchResponse, dependencies=[Depends(authorized)])
async def calculate_batch(body: BatchRequest, request: Request) -> BatchResponse:
    s = request.app.state.settings
    if len(body.items) > s.max_batch:
        raise TooLarge(f"batch has {len(body.items)} items; the maximum is {s.max_batch}")
    # Bound memory before running anything: every output value becomes a Python float in the response.
    points = 0
    for it in body.items:
        data = it.data or body.data
        d = REGISTRY.get(it.indicator)
        if data is not None and d is not None:
            points += data.length() * len(d.outputs)
    if points > s.max_batch_points:
        raise TooLarge(f"batch would produce {points:,} output values; the maximum is {s.max_batch_points:,}. Split it into smaller batches.")
    rid = getattr(request.state, "request_id", None)

    def run() -> BatchResponse:
        results: list[BatchResult] = []
        for it in body.items:
            data = it.data or body.data
            if data is None:
                results.append(BatchResult(key=it.key, ok=False, error={"code": "invalid_request", "message": "no data for this item"}))
                continue
            try:
                results.append(BatchResult(key=it.key, ok=True, result=calculate(it.indicator, it.params, data, s.max_series_len, rid)))
            except EngineError as e:  # one bad item does not fail the batch
                results.append(BatchResult(key=it.key, ok=False, error={"code": e.code, "message": e.message}))
        ok = sum(r.ok for r in results)
        return BatchResponse(results=results, succeeded=ok, failed=len(results) - ok)

    return await run_calc(run, s.calc_timeout_s)


# ----------------------------------------------------------------------------- patterns
def _ohlc(series: Any, need_volume: bool = False) -> tuple[Any, ...]:
    import numpy as np

    cols = []
    for k in ("open", "high", "low", "close") + (("volume",) if need_volume else ()):
        v = getattr(series, k)
        if v is None:
            raise BadRequest(f"patterns need the '{k}' column")
        if any(x is None for x in v):
            raise BadRequest(f"'{k}' has missing values: drop incomplete bars before pattern detection")
        a = np.asarray(v, dtype=float)
        check_range(k, a)
        cols.append(a)
    return tuple(cols)


@router.post("/patterns/candlestick", tags=["patterns"], dependencies=[Depends(authorized)])
async def candlestick_patterns(body: CandlestickRequest, request: Request) -> dict[str, Any]:
    s = request.app.state.settings
    if body.data.length() > s.max_series_len:
        raise TooLarge(f"series has {body.data.length()} bars; the maximum is {s.max_series_len}")
    o, h, lo, c = _ohlc(body.data)

    def run() -> dict[str, Any]:
        try:
            return candle.detect(o, h, lo, c, body.data.time, body.patterns, body.confirmBars, body.horizonBars)
        except ValueError as e:
            raise BadRequest(str(e)) from e

    res = await run_calc(run, s.calc_timeout_s)
    return {"result": res, "provenance": {"engine": "python-talib-cdl+txp", "engineVersion": ENGINE_VERSION, "library": LIBRARIES, "inputBars": len(c), "requestId": getattr(request.state, "request_id", None)}}


@router.post("/patterns/chart", tags=["patterns"], dependencies=[Depends(authorized)])
async def chart_patterns(body: ChartPatternRequest, request: Request) -> dict[str, Any]:
    s = request.app.state.settings
    if body.data.length() > s.max_series_len:
        raise TooLarge(f"series has {body.data.length()} bars; the maximum is {s.max_series_len}")
    o, h, lo, c = _ohlc(body.data)
    vol = None
    if body.data.volume is not None and all(x is not None for x in body.data.volume):
        import numpy as np

        vol = np.asarray(body.data.volume, dtype=float)
    res = await run_calc(lambda: chart.detect(h, lo, c, vol, body.swingBars, body.tolerancePct, body.minDepthPct, body.minSwingPct), s.calc_timeout_s)
    return {"result": res, "provenance": {"engine": "python-numpy-patterns", "engineVersion": ENGINE_VERSION, "inputBars": len(c), "requestId": getattr(request.state, "request_id", None)}}


@router.get("/patterns", tags=["patterns"], dependencies=[Depends(authorized)])
def list_patterns() -> dict[str, Any]:
    return {
        "candlestick": {
            "count": len(candle.PATTERNS),
            "bySource": {"talib": len(candle.TALIB_CODES), "tradestxpro": len(candle.PATTERNS) - len(candle.TALIB_CODES)},
            "patterns": [{"code": k, "name": v[0], "bias": v[1], "type": candle.KIND[k], "source": "talib" if k in candle.TALIB_CODES else "tradestxpro"} for k, v in candle.PATTERNS.items()],
        },
        "chart": {"count": len(chart.SUPPORTED), "patterns": chart.SUPPORTED},
        "note": "Pattern counts are reported separately from indicator counts.",
    }


# ----------------------------------------------------------------------------- derivatives and risk
DERIV_ENGINE = "python-derivatives"
DERIV_VERSION = "0.1.0"


def _prov(request: Request, **extra: Any) -> dict[str, Any]:
    return {"engine": DERIV_ENGINE, "engineVersion": DERIV_VERSION, "library": LIBRARIES, "requestId": getattr(request.state, "request_id", None), **extra}


@router.post("/options/price", tags=["derivatives"], dependencies=[Depends(authorized)])
async def options_price(body: OptionsRequest, request: Request) -> dict[str, Any]:
    """Price, Greeks (first and second order) and implied volatility for European options."""
    from ..derivatives import options as opt

    def run() -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        from ..derivatives.positions import Dividend, escrowed_spot

        for c in body.contracts:
            item: dict[str, Any] = {"input": c.model_dump()}
            und = c.underlying
            if c.dividends:
                if c.model != "bsm":
                    item["error"] = "discrete dividends apply to bsm (spot) pricing only"
                    out.append(item)
                    continue
                try:
                    und, pv = escrowed_spot(c.underlying, [Dividend(d.days, d.amount) for d in c.dividends], c.days, c.r)
                except ValueError as e:
                    item["error"] = str(e)
                    out.append(item)
                    continue
                item["dividends"] = {"presentValue": pv, "adjustedSpot": und, "model": "escrowed dividends: S − PV(dividends before expiry); Greeks hold that PV fixed"}
            base = opt.OptionInput(c.model, und, c.strike, c.days / 365.0, c.r, c.sigma or 0.0, c.right, c.q)
            try:
                sigma = c.sigma
                if c.premium is not None:
                    iv = opt.implied_vol(c.premium, base)
                    item["impliedVol"] = iv
                    if iv is None:
                        lo, hi = opt.bounds(base)
                        item["note"] = f"no implied volatility: premium outside ({lo:.6g}, {hi:.6g}) or no time value"
                    sigma = sigma if sigma is not None else iv
                if sigma is None:
                    item["error"] = "give sigma, or a premium with time value"
                else:
                    i = opt.OptionInput(c.model, und, c.strike, c.days / 365.0, c.r, sigma, c.right, c.q)
                    item.update({"sigma": sigma, "price": opt.price(i), "greeks": opt.greeks(i).as_dict(), "bounds": opt.bounds(i)})
            except ValueError as e:
                item["error"] = str(e)
            out.append(item)
        return out

    res = await run_calc(run, request.app.state.settings.calc_timeout_s)
    return {
        "results": res,
        "conventions": (
            "Per option unit (multiply by lot size for per lot). T = days/365; theta per calendar day; vega, rho, epsilon per 1 percentage point; "
            "vanna, volga, zomma, ultima per vol point; charm, color, veta per day passing; Black-76 delta/gamma w.r.t. the futures price."
        ),
        "provenance": _prov(request, validated="QuantLib 1.44 (see FINANCIAL_VALIDATION_REPORT.md)"),
    }


@router.post("/options/payoff", tags=["derivatives"], dependencies=[Depends(authorized)])
async def options_payoff(body: PayoffRequest, request: Request) -> dict[str, Any]:
    from ..derivatives import payoff as po

    legs = [po.Leg(lg.kind, lg.qty, lg.entry, lg.strike, lg.sigma) for lg in body.legs]
    for lg in legs:
        if lg.kind != "FUT" and lg.strike <= 0:
            raise BadRequest("option legs need a positive strike")

    def run() -> dict[str, Any]:
        try:
            return po.analyze(legs, body.spot, body.days / 365.0, body.r, body.q, body.points)
        except ValueError as e:
            raise BadRequest(str(e)) from e

    res = await run_calc(run, request.app.state.settings.calc_timeout_s)
    return {"result": res, "provenance": _prov(request), "disclaimer": "Model payoff per unit of the underlying × quantity; excludes costs and taxes; not a recommendation."}


@router.post("/options/surface", tags=["derivatives"], dependencies=[Depends(authorized)])
async def options_surface(body: SurfaceRequest, request: Request) -> dict[str, Any]:
    from ..derivatives import surface as sf

    def run() -> dict[str, Any]:
        smiles = []
        for e in body.expiries:
            try:
                smiles.append({"days": e.days, **sf.smile([r.model_dump() for r in e.rows], e.days / 365.0, body.r, body.spot, e.futures)})
            except ValueError as err:
                smiles.append({"days": e.days, "t": e.days / 365.0, "error": str(err)})
        return {"smiles": smiles, "termStructure": sf.term_structure([x for x in smiles if "error" not in x])}

    res = await run_calc(run, request.app.state.settings.calc_timeout_s)
    return {"result": res, "provenance": _prov(request)}


@router.post("/futures/analytics", tags=["derivatives"], dependencies=[Depends(authorized)])
def futures_analytics(body: FuturesRequest, request: Request) -> dict[str, Any]:
    from ..derivatives import futures as fu

    def leg(x: Any) -> fu.Contract | None:
        return None if x is None else fu.Contract(x.price, x.days, x.oi)

    near = leg(body.near)
    assert near is not None
    try:
        res = fu.analyze(body.spot, near, body.r, body.q, leg(body.next), leg(body.far))
    except ValueError as e:
        raise BadRequest(str(e)) from e
    return {"result": res, "provenance": _prov(request)}


@router.post("/volatility/garch", tags=["volatility"], dependencies=[Depends(authorized)])
async def volatility_garch(body: GarchRequest, request: Request) -> dict[str, Any]:
    import numpy as np

    from ..derivatives.volatility import garch11

    def run() -> dict[str, Any]:
        try:
            return garch11(np.asarray(body.returns, dtype=float), body.horizon, body.periodsPerYear)
        except ValueError as e:
            raise BadRequest(str(e)) from e

    res = await run_calc(run, request.app.state.settings.calc_timeout_s)
    return {"result": res, "provenance": _prov(request, validated="arch (see FINANCIAL_VALIDATION_REPORT.md)")}


@router.post("/risk/var", tags=["risk"], dependencies=[Depends(authorized)])
async def risk_var(body: VarRequest, request: Request) -> dict[str, Any]:
    import numpy as np

    from ..derivatives.risk import var_es

    def run() -> dict[str, Any]:
        try:
            return var_es(np.asarray(body.returns, dtype=float), body.confidence, body.horizon)
        except ValueError as e:
            raise BadRequest(str(e)) from e

    res = await run_calc(run, request.app.state.settings.calc_timeout_s)
    return {"result": res, "provenance": _prov(request)}
