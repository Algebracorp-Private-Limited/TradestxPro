"""Versioned internal API (v1). Every route except /v1/health requires the service token."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from ..core.errors import BadRequest, EngineError, TooLarge
from ..core.runtime import run_calc
from ..indicators.registry import REGISTRY, describe
from ..indicators.service import ENGINE, ENGINE_VERSION, LIBRARIES, calculate
from ..patterns import candlestick as candle
from ..patterns import chart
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
        cols.append(np.asarray(v, dtype=float))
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
    return {"result": res, "provenance": {"engine": "python-talib-cdl", "engineVersion": ENGINE_VERSION, "library": LIBRARIES, "inputBars": len(c), "requestId": getattr(request.state, "request_id", None)}}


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
        "candlestick": {"count": len(candle.PATTERNS), "patterns": [{"code": k, "name": v[0], "bias": v[1]} for k, v in candle.PATTERNS.items()]},
        "chart": {"count": len(chart.SUPPORTED), "patterns": chart.SUPPORTED},
        "note": "Pattern counts are reported separately from indicator counts.",
    }
