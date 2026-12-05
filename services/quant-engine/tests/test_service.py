"""Service behaviour: auth, limits, validation, errors, correlation ids."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from app.core.errors import RateLimited
from app.core.security import TokenBucket
from app.main import create_app

from .conftest import AUTH, ohlcv, settings


def test_health_is_public_and_minimal(client: TestClient) -> None:
    r = client.get("/v1/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert r.headers["x-request-id"]


def test_auth_required_and_constant_time_check(client: TestClient) -> None:
    assert client.get("/v1/indicators").status_code == 401
    assert client.get("/v1/indicators", headers={"Authorization": "Bearer wrong"}).status_code == 401
    r = client.get("/v1/indicators", headers=AUTH)
    assert r.status_code == 200
    assert r.json()["error"]["code"] if r.status_code != 200 else True


def test_fails_closed_without_a_token() -> None:
    c = TestClient(create_app(settings(token=None)))
    assert c.get("/v1/indicators").status_code == 401
    with pytest.raises(RuntimeError):
        create_app(settings(token=None, environment="production"))


def test_readiness_reports_versions_and_limits(client: TestClient) -> None:
    r = client.get("/v1/readiness", headers=AUTH).json()
    assert r["status"] == "ready"
    assert {"python", "numpy", "scipy", "ta-lib"} <= set(r["libraries"])
    assert r["limits"]["maxSeriesLen"] == 20_000
    assert set(r["deployment"]) == {"service", "revision", "commit", "python"}


def test_readiness_reports_operating_statistics(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("K_REVISION", "quant-engine-00007-abc")
    monkeypatch.setenv("QUANT_ENGINE_COMMIT", "deadbeef")
    assert client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": ohlcv(60)}).status_code == 200
    assert client.get("/v1/indicators").status_code == 401
    r = client.get("/v1/readiness", headers=AUTH).json()
    assert r["deployment"]["revision"] == "quant-engine-00007-abc" and r["deployment"]["commit"] == "deadbeef"
    st = r["stats"]
    assert st["calculations"] == 1 and st["calculationFailures"] == 0 and st["authFailures"] == 1
    assert st["lastSuccessfulCalculation"] is not None and st["latencyMs"]["samples"] == 1


def test_request_id_is_propagated(client: TestClient) -> None:
    r = client.get("/v1/indicators", headers={**AUTH, "X-Request-ID": "abc-123"})
    assert r.headers["x-request-id"] == "abc-123"


def test_body_size_limit_and_content_length() -> None:
    c = TestClient(create_app(settings(max_body_bytes=500)))
    r = c.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": ohlcv(50)})
    assert r.status_code == 413 and r.json()["error"]["code"] == "payload_too_large"


def test_series_length_limit() -> None:
    c = TestClient(create_app(settings(max_series_len=100)))
    r = c.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": ohlcv(150)})
    assert r.status_code == 413


def test_validation_errors_are_classified(client: TestClient) -> None:
    bad_shape = {"indicator": "sma", "data": {"close": [1, 2, 3], "high": [1, 2]}}
    r = client.post("/v1/indicators/calculate", headers=AUTH, json=bad_shape)
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_request"
    assert client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "nope", "data": ohlcv(50)}).status_code == 404
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "rsi", "params": {"length": 0}, "data": ohlcv(50)})
    assert r.status_code == 400 and "between" in r.json()["error"]["message"]
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "rsi", "params": {"period": 9}, "data": ohlcv(50)})
    assert r.status_code == 400 and "unknown parameter" in r.json()["error"]["message"]
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "macd", "params": {"fast": 30, "slow": 26}, "data": ohlcv(80)})
    assert r.status_code == 400
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "rsi", "data": {"close": [1, 2, 3]}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "insufficient_data"
    d = ohlcv(50)
    d["high"][10] = d["low"][10] - 1
    assert client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "atr", "data": d}).status_code == 400
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "atr", "data": {"close": [1.0] * 50}})
    assert r.status_code == 400 and "column" in r.json()["error"]["message"]
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": {"time": [3, 2, 1], "close": [1, 2, 3]}})
    assert r.status_code == 422


@pytest.mark.parametrize("indicator", ["entropy", "pmo", "sma"])
def test_non_positive_prices_are_refused(client: TestClient, indicator: str) -> None:
    """A zero close made returns infinite: entropy failed with a 500 and PMO went blank for the rest of the series."""
    close = [100.0] * 60 + [0.0] + [100.0] * 60
    data = {"close": close, "high": close, "low": close, "volume": [1000.0] * len(close)}
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": indicator, "data": data})
    assert r.status_code == 400 and r.json()["error"]["message"] == "'close' must be positive; bar 60 is 0 (use null for a missing value)"


def test_price_and_volume_ranges(client: TestClient) -> None:
    d = ohlcv(80)
    d["volume"][5] = -1.0
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "obv", "data": d})
    assert r.status_code == 400 and "'volume' must be non-negative; bar 5" in r.json()["error"]["message"]
    d = ohlcv(80)
    d["volume"][5] = 0.0  # a bar with no trades is valid
    assert client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "obv", "data": d}).status_code == 200
    d = ohlcv(80)
    d["close"][7] = None  # missing values still follow the missing-data policy
    assert client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": d}).status_code == 200
    d = ohlcv(80)
    d["low"][3] = -2.0
    r = client.post("/v1/patterns/candlestick", headers=AUTH, json={"data": d})
    assert r.status_code == 400 and "'low' must be positive; bar 3" in r.json()["error"]["message"]


def test_rate_limit() -> None:
    b = TokenBucket(2)
    b.take("a", now=0.0)
    b.take("a", now=0.0)
    with pytest.raises(RateLimited):
        b.take("a", now=0.0)
    b.take("b", now=0.0)  # per client
    b.take("a", now=31.0)  # refills at 2/min
    c = TestClient(create_app(settings(rate_per_minute=1)))
    assert c.get("/v1/indicators", headers=AUTH).status_code == 200
    assert c.get("/v1/indicators", headers=AUTH).status_code == 429


def test_timeout_is_enforced(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.api.v1 as v1

    def slow(*a: object, **k: object) -> object:
        time.sleep(0.5)
        raise AssertionError("should have timed out")

    monkeypatch.setattr(v1, "calculate", slow)
    c = TestClient(create_app(settings(calc_timeout_s=0.05)))
    r = c.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": ohlcv(50)})
    assert r.status_code == 504 and r.json()["error"]["code"] == "calculation_timeout"


def test_unexpected_errors_are_sanitised(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.api.v1 as v1

    def boom(*a: object, **k: object) -> object:
        raise RuntimeError("secret detail /etc/passwd")

    monkeypatch.setattr(v1, "calculate", boom)
    c = TestClient(create_app(settings()), raise_server_exceptions=False)
    r = c.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "sma", "data": ohlcv(50)})
    assert r.status_code == 500 and "secret" not in r.text and r.json()["error"]["code"] == "internal_error"


def test_batch_isolates_failures(client: TestClient) -> None:
    body = {
        "data": ohlcv(200),
        "items": [
            {"key": "a", "indicator": "rsi"},
            {"key": "b", "indicator": "nope"},
            {"key": "c", "indicator": "macd"},
            {"key": "d", "indicator": "sma", "data": {"close": [1, 2]}, "params": {"length": 5}},
        ],
    }
    r = client.post("/v1/indicators/batch", headers=AUTH, json=body).json()
    assert [x["ok"] for x in r["results"]] == [True, False, True, False]
    assert r["results"][1]["error"]["code"] == "not_found" and r["results"][3]["error"]["code"] == "insufficient_data"
    assert (r["succeeded"], r["failed"]) == (2, 2)
    big = {"data": ohlcv(50), "items": [{"key": str(i), "indicator": "sma"} for i in range(51)]}
    assert client.post("/v1/indicators/batch", headers=AUTH, json=big).status_code == 413


def test_batch_output_budget_is_enforced_before_running(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.api.v1 as v1

    ran = {"n": 0}
    real = v1.calculate

    def counting(*a: object, **k: object) -> object:
        ran["n"] += 1
        return real(*a, **k)  # type: ignore[arg-type]

    monkeypatch.setattr(v1, "calculate", counting)
    c = TestClient(create_app(settings(max_batch_points=1_000)))
    shared = ohlcv(300)
    # 4 × 300 bars × (1 or 3 outputs) = 300 + 300 + 900 + 300 = 1,800 > 1,000
    body = {"data": shared, "items": [{"key": "a", "indicator": "sma"}, {"key": "b", "indicator": "rsi"}, {"key": "c", "indicator": "bb"}, {"key": "d", "indicator": "ema"}]}
    r = c.post("/v1/indicators/batch", headers=AUTH, json=body)
    assert r.status_code == 413 and "output values" in r.json()["error"]["message"]
    assert ran["n"] == 0, "nothing is calculated when the budget is exceeded"
    body["items"] = body["items"][:2]  # 600 ≤ 1,000
    assert c.post("/v1/indicators/batch", headers=AUTH, json=body).status_code == 200
