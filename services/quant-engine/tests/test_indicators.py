"""Indicator correctness against independent NumPy reference implementations (hand-written here)."""

from __future__ import annotations

import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.indicators.registry import REGISTRY

from .conftest import AUTH, ohlcv

TOL = 1e-8


def calc(client: TestClient, ind: str, data: dict[str, list[float]], **params: float) -> dict[str, object]:
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": ind, "params": params, "data": data})
    assert r.status_code == 200, r.text
    return r.json()  # type: ignore[no-any-return]


def arr(v: list[float | None]) -> np.ndarray:
    return np.array([math.nan if x is None else x for x in v])


def close_enough(a: np.ndarray, b: np.ndarray, tol: float = TOL) -> None:
    m = ~np.isnan(b)
    assert np.array_equal(np.isnan(a), np.isnan(b)), "warm-up/null pattern differs"
    assert np.max(np.abs(a[m] - b[m])) < tol


def ref_sma(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full_like(x, np.nan)
    c = np.cumsum(np.insert(x, 0, 0.0))
    out[n - 1 :] = (c[n:] - c[:-n]) / n
    return out


def ref_ema_sma_seed(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full_like(x, np.nan)
    a = 2 / (n + 1)
    out[n - 1] = x[:n].mean()
    for i in range(n, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


def ref_wilder(x: np.ndarray, n: int, start: int) -> np.ndarray:
    """Wilder average seeded with the mean of x[start-n+1 .. start]."""
    out = np.full_like(x, np.nan)
    out[start] = x[start - n + 1 : start + 1].mean()
    for i in range(start + 1, len(x)):
        out[i] = (out[i - 1] * (n - 1) + x[i]) / n
    return out


def test_sma_ema_wma(client: TestClient) -> None:
    d = ohlcv()
    c = np.array(d["close"])
    close_enough(arr(calc(client, "sma", d, period=20)["outputs"]["value"]), ref_sma(c, 20))
    close_enough(arr(calc(client, "ema", d, period=20)["outputs"]["value"]), ref_ema_sma_seed(c, 20))
    w = np.arange(1, 11, dtype=float)
    ref = np.full_like(c, np.nan)
    for i in range(9, len(c)):
        ref[i] = (c[i - 9 : i + 1] * w).sum() / w.sum()
    close_enough(arr(calc(client, "wma", d, period=10)["outputs"]["value"]), ref)


def test_rsi_wilder(client: TestClient) -> None:
    d = ohlcv()
    c = np.array(d["close"])
    diff = np.diff(c)
    gain, loss = np.where(diff > 0, diff, 0.0), np.where(diff < 0, -diff, 0.0)
    n = 14
    ag, al = ref_wilder(gain, n, n - 1), ref_wilder(loss, n, n - 1)
    ref = np.concatenate([[np.nan], 100 - 100 / (1 + ag / al)])
    close_enough(arr(calc(client, "rsi", d, period=n)["outputs"]["value"]), ref, 1e-7)


def test_atr_wilder(client: TestClient) -> None:
    d = ohlcv()
    h, lo, c = (np.array(d[k]) for k in ("high", "low", "close"))
    tr = np.maximum.reduce([h[1:] - lo[1:], np.abs(h[1:] - c[:-1]), np.abs(lo[1:] - c[:-1])])
    n = 14
    ref = np.concatenate([[np.nan], ref_wilder(tr, n, n - 1)])
    close_enough(arr(calc(client, "atr", d, period=n)["outputs"]["value"]), ref, 1e-7)


def test_bollinger_population_sd(client: TestClient) -> None:
    d = ohlcv()
    c = np.array(d["close"])
    out = calc(client, "bbands", d, period=20, stddev=2)["outputs"]
    mid = ref_sma(c, 20)
    sd = np.full_like(c, np.nan)
    for i in range(19, len(c)):
        sd[i] = c[i - 19 : i + 1].std(ddof=0)
    close_enough(arr(out["middle"]), mid)
    close_enough(arr(out["upper"]), mid + 2 * sd, 1e-7)
    close_enough(arr(out["lower"]), mid - 2 * sd, 1e-7)


def test_macd_relationships(client: TestClient) -> None:
    d = ohlcv(400)
    out = calc(client, "macd", d)["outputs"]
    m, s, h = (arr(out[k]) for k in ("macd", "signal", "histogram"))
    ok = ~np.isnan(h)
    assert np.max(np.abs(h[ok] - (m[ok] - s[ok]))) < 1e-10
    # Far from the start, the TA-Lib seeding convention no longer matters: MACD ≈ EMA12 − EMA26.
    c = np.array(d["close"])
    ref = ref_ema_sma_seed(c, 12) - ref_ema_sma_seed(c, 26)
    assert abs(m[-1] - ref[-1]) < 1e-6


def test_obv_and_roc(client: TestClient) -> None:
    d = ohlcv(60)
    c, v = np.array(d["close"]), np.array(d["volume"])
    obv = np.concatenate([[v[0]], v[0] + np.cumsum(np.sign(np.diff(c)) * v[1:])])
    close_enough(arr(calc(client, "obv", d)["outputs"]["value"]), obv, 1e-6)
    roc = np.full_like(c, np.nan)
    roc[10:] = 100 * (c[10:] / c[:-10] - 1)
    close_enough(arr(calc(client, "roc", d, period=10)["outputs"]["value"]), roc)


def test_missing_values_propagate_as_null(client: TestClient) -> None:
    d = ohlcv(60)
    closes: list[float | None] = list(d["close"])
    closes[40] = None
    out = arr(calc(client, "sma", {"close": closes}, period=5)["outputs"]["value"])  # type: ignore[dict-item]
    assert all(math.isnan(out[i]) for i in range(40, 45)) and not math.isnan(out[45])


def test_flat_prices_and_zero_volume(client: TestClient) -> None:
    flat = {"open": [100.0] * 60, "high": [100.0] * 60, "low": [100.0] * 60, "close": [100.0] * 60, "volume": [0.0] * 60}
    assert arr(calc(client, "atr", flat)["outputs"]["value"])[-1] == 0
    assert arr(calc(client, "bbands", flat)["outputs"]["upper"])[-1] == 100
    assert arr(calc(client, "obv", flat)["outputs"]["value"])[-1] == 0


def test_every_indicator_runs_and_reports_warmup(client: TestClient) -> None:
    d = ohlcv(400)
    for ind in REGISTRY:
        r = calc(client, ind, d)
        primary = r["outputs"][REGISTRY[ind].outputs[0]]  # type: ignore[index]
        first = next(i for i, x in enumerate(primary) if x is not None)
        assert first == r["warmup"], f"{ind}: first value at {first}, warm-up reported {r['warmup']}"


@pytest.mark.parametrize("ind", sorted(REGISTRY))
def test_registry_metadata_complete(ind: str) -> None:
    d = REGISTRY[ind]
    assert d.formula and d.outputs and d.inputs and d.reference and d.tolerance > 0
    assert all(p.min < p.max and p.min <= p.default <= p.max for p in d.params)


def test_registry_has_no_parameter_variants() -> None:
    names = [d.name for d in REGISTRY.values()]
    assert len(names) == len(set(names))
    assert not any(any(ch.isdigit() for ch in i) for i in REGISTRY), "ids must not encode parameters"


def test_many_gaps_allocate_each_output_once(monkeypatch: pytest.MonkeyPatch) -> None:
    """Alternating complete/missing bars must not allocate a full-length buffer per gap (was quadratic)."""
    import app.indicators.service as svc
    from app.main import create_app

    from .conftest import settings

    calls = {"n": 0}
    real_full = np.full

    def counting_full(*a: object, **k: object) -> np.ndarray:
        calls["n"] += 1
        return real_full(*a, **k)  # type: ignore[call-overload,no-any-return]

    monkeypatch.setattr(svc.np, "full", counting_full)
    client = TestClient(create_app(settings(max_series_len=100_000, max_body_bytes=8_000_000)))
    n = 20_000
    closes: list[float | None] = [None if i % 2 else 100.0 + i % 7 for i in range(n)]
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "obv", "data": {"close": closes, "volume": [1.0] * n}})
    assert r.status_code == 200
    out = r.json()["outputs"]["value"]
    assert out[1] is None and out[0] is not None
    assert calls["n"] == 1, f"np.full called {calls['n']} times for one output"
