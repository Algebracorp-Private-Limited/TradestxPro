"""Versioned internal API (v1). Every route except /v1/health requires the service token."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from ..core.errors import EngineError, TooLarge
from ..core.runtime import run_calc
from ..indicators.registry import REGISTRY, describe
from ..indicators.service import ENGINE, ENGINE_VERSION, LIBRARIES, calculate
from ..schemas.indicators import BatchRequest, BatchResponse, BatchResult, CalculateRequest, CalculateResponse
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
    ok = abs(float(probe) - 3.5) < 1e-12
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
    return {"count": len(defs), "byCategory": by_cat, "indicators": defs}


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
