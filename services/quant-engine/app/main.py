"""TradestXPro quant engine: internal analytics API (FastAPI)."""

from __future__ import annotations

import os
import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response

from .api.quant import router as quant_router
from .api.stats import router as stats_router
from .api.v1 import router
from .core.config import Settings, load_settings
from .core.errors import EngineError
from .core.logging import log
from .core.security import TokenBucket
from .core.stats import Stats


def create_app(settings: Settings | None = None) -> FastAPI:
    s = settings or load_settings()
    if s.token is None and not s.allow_no_auth and s.environment == "production":
        raise RuntimeError("QUANT_ENGINE_TOKEN must be set in production")
    app = FastAPI(title="TradestXPro Quant Engine", version="0.1.0", docs_url=None if s.environment == "production" else "/docs", redoc_url=None)
    app.state.settings = s
    app.state.limiter = TokenBucket(s.rate_per_minute)
    app.state.stats = Stats()
    revision = os.environ.get("K_REVISION", "")[:100]  # Cloud Run sets it; the app records it with shadow observations

    @app.middleware("http")
    async def envelope(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        rid = (request.headers.get("x-request-id") or uuid.uuid4().hex)[:64]
        request.state.request_id = rid
        t0 = time.perf_counter()
        length = request.headers.get("content-length")
        if length is not None and (not length.isdigit() or int(length) > s.max_body_bytes):
            resp: Response = _error(413, "payload_too_large", f"request body exceeds {s.max_body_bytes} bytes", rid)
        elif length is None and request.method in ("POST", "PUT", "PATCH"):
            resp = _error(411, "length_required", "Content-Length is required", rid)
        else:
            resp = await call_next(request)
        resp.headers["x-request-id"] = rid
        if revision:
            resp.headers["x-quant-revision"] = revision
        ms = round((time.perf_counter() - t0) * 1000, 1)
        app.state.stats.record(request.url.path, resp.status_code, ms)
        log("request", requestId=rid, method=request.method, path=request.url.path, status=resp.status_code, ms=ms, client=request.headers.get("x-client-id"))
        return resp

    @app.exception_handler(EngineError)
    async def engine_error(request: Request, e: EngineError) -> JSONResponse:
        return _error(e.status, e.code, e.message, getattr(request.state, "request_id", None))

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, e: RequestValidationError) -> JSONResponse:
        details = [{"loc": list(x.get("loc", ())), "msg": str(x.get("msg", ""))} for x in e.errors()[:20]]
        return _error(422, "invalid_request", "request failed validation", getattr(request.state, "request_id", None), details)

    @app.exception_handler(Exception)
    async def unexpected(request: Request, e: Exception) -> JSONResponse:
        rid = getattr(request.state, "request_id", None)
        log("error", requestId=rid, type=type(e).__name__)  # message withheld: may contain input data
        return _error(500, "internal_error", "internal error", rid)

    app.include_router(router)
    app.include_router(stats_router)
    app.include_router(quant_router)
    return app


def _error(status: int, code: str, message: str, rid: str | None, details: object | None = None) -> JSONResponse:
    body: dict[str, object] = {"error": {"code": code, "message": message}, "requestId": rid}
    if details is not None:
        body["error"] = {"code": code, "message": message, "details": details}
    return JSONResponse(body, status_code=status)


app = create_app()
