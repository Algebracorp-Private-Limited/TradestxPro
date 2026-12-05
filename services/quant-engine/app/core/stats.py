"""Process-level operating statistics, reported by /v1/readiness (never secrets, never request data).

Per worker process: Cloud Run may run several instances and each runs two uvicorn workers, so these
figures describe the worker that answered. Fleet-wide request counts, latency percentiles, CPU, memory and instance
counts come from Cloud Run's own metrics (docs/project/QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md).
"""

from __future__ import annotations

import datetime as dt
import os
import platform
import threading
import time
from collections import deque

_CALC_PREFIXES = ("/v1/indicators/", "/v1/patterns/", "/v1/options/", "/v1/futures/", "/v1/volatility/", "/v1/risk/")


def deployment() -> dict[str, str | None]:
    """Where this process runs. Cloud Run sets K_SERVICE and K_REVISION; the deploy workflow sets QUANT_ENGINE_COMMIT."""
    return {
        "service": os.environ.get("K_SERVICE"),
        "revision": os.environ.get("K_REVISION"),
        "commit": os.environ.get("QUANT_ENGINE_COMMIT"),
        "python": platform.python_version(),
    }


class Stats:
    def __init__(self, window: int = 1000) -> None:
        self.started_at = dt.datetime.now(dt.UTC)
        self._lock = threading.Lock()
        self.requests = 0
        self.calculations = 0
        self.calculation_failures = 0
        self.auth_failures = 0
        self.rate_limited = 0
        self.last_success: str | None = None
        self.last_failure: str | None = None
        self._latency: deque[float] = deque(maxlen=window)

    def record(self, path: str, status: int, ms: float) -> None:
        now = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
        with self._lock:
            self.requests += 1
            if status == 401:
                self.auth_failures += 1
            elif status == 429:
                self.rate_limited += 1
            if not path.startswith(_CALC_PREFIXES) or status in (401, 429):
                return
            self.calculations += 1
            self._latency.append(ms)
            if 200 <= status < 300:
                self.last_success = now
            elif status >= 500:
                self.calculation_failures += 1
                self.last_failure = now

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            lat = sorted(self._latency)

            def pct(p: float) -> float | None:
                return round(lat[min(len(lat) - 1, int(p * len(lat)))], 1) if lat else None

            return {
                "scope": "the worker process that answered, since it started",
                "startedAt": self.started_at.isoformat(timespec="seconds"),
                "uptimeS": round(time.time() - self.started_at.timestamp()),
                "requests": self.requests,
                "calculations": self.calculations,
                "calculationFailures": self.calculation_failures,
                "authFailures": self.auth_failures,
                "rateLimited": self.rate_limited,
                "lastSuccessfulCalculation": self.last_success,
                "lastFailedCalculation": self.last_failure,
                "latencyMs": {"samples": len(lat), "p50": pct(0.5), "p95": pct(0.95), "p99": pct(0.99)},
            }
