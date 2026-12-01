"""Runtime configuration from environment variables (no secrets are ever logged or returned)."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    try:
        return float(raw) if raw else default
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    # Shared service token (the Next.js app sends it as `Authorization: Bearer ...`). Required unless
    # QUANT_ENGINE_ALLOW_NO_AUTH=1, which is meant only for local development and tests.
    token: str | None
    allow_no_auth: bool
    max_body_bytes: int
    max_series_len: int
    max_batch: int
    max_batch_points: int  # total output values (bars × output series) one batch may produce
    calc_timeout_s: float
    rate_per_minute: int
    environment: str


def load_settings() -> Settings:
    return Settings(
        token=os.environ.get("QUANT_ENGINE_TOKEN") or None,
        allow_no_auth=os.environ.get("QUANT_ENGINE_ALLOW_NO_AUTH") == "1",
        max_body_bytes=_int("QUANT_ENGINE_MAX_BODY_BYTES", 8_000_000),
        max_series_len=_int("QUANT_ENGINE_MAX_SERIES_LEN", 100_000),
        max_batch=_int("QUANT_ENGINE_MAX_BATCH", 500),
        max_batch_points=_int("QUANT_ENGINE_MAX_BATCH_POINTS", 2_000_000),
        calc_timeout_s=_float("QUANT_ENGINE_CALC_TIMEOUT_S", 10.0),
        rate_per_minute=_int("QUANT_ENGINE_RATE_PER_MINUTE", 600),
        environment=os.environ.get("QUANT_ENGINE_ENV", "development"),
    )
