from __future__ import annotations

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

TOKEN = "test-token-123"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def settings(**kw: object) -> Settings:
    base = dict(token=TOKEN, allow_no_auth=False, max_body_bytes=2_000_000, max_series_len=20_000, max_batch=50, max_batch_points=2_000_000, calc_timeout_s=5.0, rate_per_minute=10_000, environment="test")
    base.update(kw)
    return Settings(**base)  # type: ignore[arg-type]


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app(settings()))


def ohlcv(n: int = 300, seed: int = 7) -> dict[str, list[float]]:
    rng = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(rng.normal(0.0004, 0.015, n)))
    o = np.concatenate([[c[0]], c[:-1]])
    h = np.maximum(o, c) * (1 + rng.uniform(0, 0.01, n))
    lo = np.minimum(o, c) * (1 - rng.uniform(0, 0.01, n))
    v = rng.integers(10_000, 1_000_000, n).astype(float)
    t = (1_704_067_200 + np.arange(n) * 86_400).tolist()
    b = (20_000 * np.exp(np.cumsum(rng.normal(0.0003, 0.009, n)))).tolist()
    return {"time": t, "open": o.tolist(), "high": h.tolist(), "low": lo.tolist(), "close": c.tolist(), "volume": v.tolist(), "benchmark": b}
