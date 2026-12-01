"""Service-to-service authentication and per-client rate limiting."""

from __future__ import annotations

import hmac
import threading
import time

from .config import Settings
from .errors import RateLimited, Unauthorized


def check_token(header: str | None, settings: Settings) -> None:
    """Constant-time bearer check. Fails closed when no token is configured (unless explicitly allowed)."""
    if settings.token is None:
        if settings.allow_no_auth:
            return
        raise Unauthorized("The service token is not configured (QUANT_ENGINE_TOKEN).")
    expected = f"Bearer {settings.token}".encode()
    given = (header or "").encode()
    if not hmac.compare_digest(given, expected):
        raise Unauthorized("Missing or invalid service token.")


class TokenBucket:
    """Requests per minute per client id, refilled continuously. Per process (one bucket set per worker)."""

    def __init__(self, per_minute: int) -> None:
        self.capacity = max(1, per_minute)
        self.rate = self.capacity / 60.0
        self._state: dict[str, tuple[float, float]] = {}
        self._lock = threading.Lock()

    def take(self, client: str, now: float | None = None) -> None:
        t = time.monotonic() if now is None else now
        with self._lock:
            tokens, last = self._state.get(client, (float(self.capacity), t))
            tokens = min(self.capacity, tokens + (t - last) * self.rate)
            if tokens < 1:
                self._state[client] = (tokens, t)
                raise RateLimited(f"Rate limit of {self.capacity} requests per minute exceeded.")
            self._state[client] = (tokens - 1, t)
            if len(self._state) > 10_000:  # bound memory if client ids are abused
                self._state.pop(next(iter(self._state)))
