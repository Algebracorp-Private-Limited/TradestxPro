"""Indicator correctness against independent NumPy reference implementations (hand-written here)."""

from __future__ import annotations

import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.indicators.registry import DATA_DEPENDENT_WARMUP, REGISTRY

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
    close_enough(arr(calc(client, "sma", d, length=20)["outputs"]["sma"]), ref_sma(c, 20))
    close_enough(arr(calc(client, "ema", d, length=20)["outputs"]["ema"]), ref_ema_sma_seed(c, 20))
    w = np.arange(1, 11, dtype=float)
    ref = np.full_like(c, np.nan)
    for i in range(9, len(c)):
        ref[i] = (c[i - 9 : i + 1] * w).sum() / w.sum()
    close_enough(arr(calc(client, "wma", d, length=10)["outputs"]["wma"]), ref)


def test_rsi_wilder(client: TestClient) -> None:
    d = ohlcv()
    c = np.array(d["close"])
    diff = np.diff(c)
    gain, loss = np.where(diff > 0, diff, 0.0), np.where(diff < 0, -diff, 0.0)
    n = 14
    ag, al = ref_wilder(gain, n, n - 1), ref_wilder(loss, n, n - 1)
    ref = np.concatenate([[np.nan], 100 - 100 / (1 + ag / al)])
    close_enough(arr(calc(client, "rsi", d, length=n)["outputs"]["rsi"]), ref, 1e-7)


def test_atr_wilder(client: TestClient) -> None:
    d = ohlcv()
    h, lo, c = (np.array(d[k]) for k in ("high", "low", "close"))
    # Documented convention: TR of the first bar = H − L, ATR seeded with the mean of the first n TRs.
    tr = np.concatenate([[h[0] - lo[0]], np.maximum.reduce([h[1:] - lo[1:], np.abs(h[1:] - c[:-1]), np.abs(lo[1:] - c[:-1])])])
    n = 14
    ref = ref_wilder(tr, n, n - 1)
    close_enough(arr(calc(client, "atr", d, length=n)["outputs"]["atr"]), ref, 1e-7)


def test_bollinger_population_sd(client: TestClient) -> None:
    d = ohlcv()
    c = np.array(d["close"])
    out = calc(client, "bb", d, length=20, mult=2)["outputs"]
    mid = ref_sma(c, 20)
    sd = np.full_like(c, np.nan)
    for i in range(19, len(c)):
        sd[i] = c[i - 19 : i + 1].std(ddof=0)
    close_enough(arr(out["mid"]), mid)
    close_enough(arr(out["upper"]), mid + 2 * sd, 1e-7)
    close_enough(arr(out["lower"]), mid - 2 * sd, 1e-7)


def test_macd_relationships(client: TestClient) -> None:
    d = ohlcv(400)
    out = calc(client, "macd", d)["outputs"]
    m, s, h = (arr(out[k]) for k in ("macd", "signal", "hist"))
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
    close_enough(arr(calc(client, "obv", d)["outputs"]["obv"]), obv - v[0], 1e-6)  # OBV starts at 0 (documented); TA-Lib starts at V[0]
    roc = np.full_like(c, np.nan)
    roc[10:] = 100 * (c[10:] / c[:-10] - 1)
    close_enough(arr(calc(client, "roc", d, length=10)["outputs"]["roc"]), roc)


def test_missing_values_propagate_as_null(client: TestClient) -> None:
    d = ohlcv(60)
    closes: list[float | None] = list(d["close"])
    closes[40] = None
    # Documented policy: the missing bar is dropped (null output) and the window continues over present bars.
    out = arr(calc(client, "sma", {"close": closes}, length=5)["outputs"]["sma"])  # type: ignore[dict-item]
    assert math.isnan(out[40]) and not math.isnan(out[41])
    present = [x for i, x in enumerate(d["close"]) if i != 40]
    assert abs(out[41] - sum(present[36:41]) / 5) < 1e-9


def test_flat_prices_and_zero_volume(client: TestClient) -> None:
    flat = {"open": [100.0] * 60, "high": [100.0] * 60, "low": [100.0] * 60, "close": [100.0] * 60, "volume": [0.0] * 60}
    assert arr(calc(client, "atr", flat)["outputs"]["atr"])[-1] == 0
    assert arr(calc(client, "bb", flat)["outputs"]["upper"])[-1] == 100
    assert arr(calc(client, "obv", flat)["outputs"]["obv"])[-1] == 0
    assert arr(calc(client, "mfi", flat)["outputs"]["mfi"])[-1] == 50, "no money flow is neutral"


def test_every_indicator_runs_and_reports_warmup(client: TestClient) -> None:
    d = ohlcv(400)
    for ind in REGISTRY:
        r = calc(client, ind, d)
        first = min(next((i for i, x in enumerate(v) if x is not None), 10**9) for v in r["outputs"].values())  # type: ignore[union-attr]
        if ind in DATA_DEPENDENT_WARMUP:
            assert first < len(d["close"]), f"{ind}: never produced a value"
            continue
        assert first == r["warmup"], f"{ind}: first value at {first}, warm-up reported {r['warmup']}"


@pytest.mark.parametrize("ind", sorted(REGISTRY))
def test_registry_metadata_complete(ind: str) -> None:
    d = REGISTRY[ind]
    assert d.formula and d.outputs and d.inputs and d.reference and d.tolerance > 0
    assert all(p.min < p.max and p.min <= p.default <= p.max for p in d.params)
    assert d.validation == "cross-validated", f"{ind}: {d.validation}"


def test_registry_has_no_parameter_variants() -> None:
    names = [d.name for d in REGISTRY.values()]
    assert len(names) == len(set(names)), "each indicator once"
    assert len(REGISTRY) == 202


def test_alternating_missing_bars_follow_the_drop_policy() -> None:
    from app.main import create_app

    from .conftest import settings

    client = TestClient(create_app(settings(max_series_len=100_000, max_body_bytes=8_000_000)))
    n = 20_000
    closes: list[float | None] = [None if i % 2 else 100.0 + i % 7 for i in range(n)]
    r = client.post("/v1/indicators/calculate", headers=AUTH, json={"indicator": "obv", "data": {"close": closes, "volume": [1.0] * n}})
    assert r.status_code == 200
    out = r.json()["outputs"]["obv"]
    assert out[1] is None and out[0] is not None and out[2] is not None


def test_review_edge_cases() -> None:
    """Codex review: HMA length 1, Ichimoku displacement beyond the series, AVWAP anchor after the synthetic series."""
    from app.indicators.formulas import FORMULAS, shift

    x = np.arange(5.0)
    assert np.isnan(shift(x, 7)).all() and np.isnan(shift(x, -7)).all()
    c = np.linspace(100, 110, 30)
    d = {"open": c, "high": c + 1, "low": c - 1, "close": c, "volume": np.full(30, 1e3), "time": 1_800_000_000 + np.arange(30) * 86_400.0}
    out = FORMULAS["hma"][0](d, {"length": 1})["hma"]
    assert np.allclose(out, c)
    ich = FORMULAS["ichimoku"][0](d, {"conv": 9, "base": 26, "spanB": 52, "disp": 50})
    assert np.isnan(ich["spanA"]).all()
    assert "avwap" in REGISTRY and REGISTRY["avwap"].id == "avwap"
    from app.indicators.service import calculate
    from app.schemas.indicators import Series

    series = Series(**{k: [float(z) for z in v] for k, v in d.items()})
    r = calculate("avwap", {"anchor": 1_800_000_000}, series, 10_000, None)
    assert r.outputs["avwap"][0] is not None


def test_rolling_chunks_are_identical(monkeypatch: pytest.MonkeyPatch) -> None:
    """Codex review: rolling windows are processed in bounded chunks; results must not depend on the chunk size (beyond rounding)."""
    from app.indicators import formulas

    rng = np.random.default_rng(3)
    c = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, 3000)))
    c[500] = np.nan
    d = {"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "volume": np.full(3000, 1e3), "time": np.arange(3000) * 86_400.0, "benchmark": c[::-1].copy()}
    ids = ("maxdd", "median", "skew", "kurtosis", "cci", "wma", "bb", "linreg", "lrslope", "stderr", "correl", "beta")
    full = {i: formulas.FORMULAS[i][0](d, formulas.FORMULAS[i][1] | ({"length": 50} if "length" in formulas.FORMULAS[i][1] else {})) for i in ids}
    monkeypatch.setattr(formulas, "ROLLING_CHUNK_ELEMENTS", 37)
    for i in ids:
        part = formulas.FORMULAS[i][0](d, formulas.FORMULAS[i][1] | ({"length": 50} if "length" in formulas.FORMULAS[i][1] else {}))
        for k in full[i]:
            # Same per-row arithmetic; matrix products (WMA) may differ in the last bit with the BLAS block size.
            np.testing.assert_allclose(part[k], full[i][k], rtol=1e-9, atol=1e-12, equal_nan=True, err_msg=f"{i}.{k}")


def test_warmup_probe_extends_for_chained_smoothers() -> None:
    """Codex review: T3 (six chained SMA-seeded EMAs) at length 100 first outputs at bar 594; the probe must find it."""
    from app.indicators.registry import resolve_params

    d = REGISTRY["t3"]
    assert d.warmup(resolve_params(d, {"length": 100})) == 594


@pytest.mark.parametrize("ind", sorted(REGISTRY))
def test_every_parameter_minimum_can_produce_values(ind: str) -> None:
    """Codex review: a parameter value the specification allows must be able to produce a result.

    Each parameter is set to its minimum (the others at their defaults) on 2,000 bars. Event-driven
    indicators whose first value depends on the data are exempt.
    """
    from app.indicators.registry import DATA_DEPENDENT_WARMUP, resolve_params

    d = REGISTRY[ind]
    if ind in DATA_DEPENDENT_WARMUP:
        return
    rng = np.random.default_rng(5)
    n = 2000
    c = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, n)))
    data = {"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "volume": np.full(n, 1e3), "time": 1.7e9 + np.arange(n) * 86_400.0, "benchmark": c[::-1].copy()}
    for p in d.params:
        try:
            prm = resolve_params(d, {p.name: p.min})
        except ValueError:
            continue  # e.g. fast must stay below slow
        with np.errstate(all="ignore"):
            out = d.compute(data, prm)
        assert any((~np.isnan(v)).any() for v in out.values()), f"{ind}.{p.name}={p.min:g} never produces a value"


def test_cross_parameter_limits() -> None:
    from app.indicators.formulas import FORMULAS
    from app.indicators.registry import resolve_params

    with pytest.raises(ValueError, match="varratio.q must be smaller than varratio.length"):
        resolve_params(REGISTRY["varratio"], {"length": 10, "q": 12})
    with pytest.raises(ValueError, match="varratio.q must be smaller"):
        resolve_params(REGISTRY["varratio"], {"length": 10, "q": 10})
    with pytest.raises(ValueError, match="dymoi.min must be at most dymoi.max"):
        resolve_params(REGISTRY["dymoi"], {"min": 30, "max": 5})
    assert resolve_params(REGISTRY["varratio"], {"length": 10, "q": 9})["q"] == 9
    # the formulas themselves never produce a value from an impossible horizon (negative "variance ratio")
    c = 100 * np.exp(np.cumsum(np.random.default_rng(3).normal(0, 0.01, 200)))
    vr = FORMULAS["varratio"][0]({"close": c}, {"length": 10, "q": 12})["vr"]
    assert np.isnan(vr).all()
    base = {"base": 14, "std": 5, "avg": 10}
    a = FORMULAS["dymoi"][0]({"close": c}, {**base, "min": 5, "max": 30})["dymoi"]
    b = FORMULAS["dymoi"][0]({"close": c}, {**base, "min": 30, "max": 5})["dymoi"]
    np.testing.assert_array_equal(a, b)


def test_tii_flat_closes_are_neutral() -> None:
    from app.indicators.formulas import FORMULAS

    c = np.array([100.1, 101.2, 100.3, 102.4, 99.5, 98.6] + [98.7] * 6 + [100.3] * 4)
    at = lambda n: np.round(FORMULAS["tii"][0]({"close": c}, {"length": n})["tii"], 2).tolist()  # noqa: E731
    assert at(2)[7:] == [50, 50, 50, 50, 50, 100, 50, 50, 50]
    assert at(3)[8:] == [50, 50, 50, 50, 100, 100, 50, 50]
    assert at(4)[10:] == [50, 50, 100, 100, 100, 100]


@pytest.mark.parametrize(
    ("ind", "key", "want"),
    [
        ("bbpb", "pb", math.nan),
        ("zscore", "z", math.nan),
        ("skew", "skew", math.nan),
        ("kurtosis", "kurt", math.nan),
        ("r2", "r2", math.nan),
        ("kratio", "k", math.nan),
        ("hilo", "dir", math.nan),
        ("cci", "cci", 0.0),
        ("reflex", "reflex", 0.0),
        ("trendflex", "trendflex", 0.0),
        ("tii", "tii", 50.0),
        ("dymoi", "dymoi", 50.0),
        ("vprofile", "poc", 100.1),
    ],
)
def test_unchanged_prices_give_the_documented_degenerate_value(ind: str, key: str, want: float) -> None:
    """100.1 is not exactly representable: rounding residue below 1e-9 of the price must not become a reading."""
    from app.indicators.formulas import FORMULAS
    from app.indicators.registry import resolve_params

    c = np.full(600, 100.1)
    d = {"open": c, "high": c, "low": c, "close": c, "volume": np.full(600, 1000.0)}
    tail = np.asarray(FORMULAS[ind][0](d, resolve_params(REGISTRY[ind], {}))[key], float)[-50:]
    if math.isnan(want):
        assert np.isnan(tail).all(), tail[-3:]
    else:
        assert np.allclose(tail, want, rtol=0, atol=1e-9), tail[-3:]


def test_volume_profile_counts_a_bar_whose_rounded_typical_price_is_below_the_low() -> None:
    from app.indicators.formulas import FORMULAS

    c = np.array([100.1] * 10 + [101, 102, 103, 104, 105], float)
    d = {"open": c, "high": c, "low": c, "close": c, "volume": np.array([1000.0] * 10 + [1.0] * 5)}
    poc = FORMULAS["vprofile"][0](d, {"length": 15, "bins": 4, "area": 70})["poc"]
    assert poc[-1] == pytest.approx(100.1 + 4.9 / 8)


def test_pmo_smoothing_lengths_start_at_two() -> None:
    """Custom smoothing uses alpha = 2/n: at n = 1 the pole at -1 amplifies alternating returns (millions on a 1% range)."""
    from app.indicators.registry import resolve_params

    for key in ("first", "second"):
        with pytest.raises(ValueError, match=f"pmo.{key} must be between 2"):
            resolve_params(REGISTRY["pmo"], {key: 1})
    assert resolve_params(REGISTRY["pmo"], {"first": 2, "second": 2, "signal": 1})["signal"] == 1


def test_bandpass_rejects_unstable_parameters() -> None:
    from app.indicators.formulas import FORMULAS
    from app.indicators.registry import resolve_params

    with pytest.raises(ValueError, match="bandpass.bandwidth must be smaller than bandpass.length / 4"):
        resolve_params(REGISTRY["bandpass"], {"length": 2, "bandwidth": 0.75})
    c = 100 + np.sin(np.arange(500) / 3)
    assert np.isnan(FORMULAS["bandpass"][0]({"close": c}, {"length": 2, "bandwidth": 0.75})["bp"]).all()
    ok = FORMULAS["bandpass"][0]({"close": c}, {"length": 20, "bandwidth": 0.3})["bp"]
    assert np.isfinite(ok).all() and np.abs(ok).max() < 5


def test_vectorised_rolling_windows_match_the_per_bar_loop() -> None:
    """Package 5: Tail Ratio and Fibonacci retracement compute on 2-D windows; the bars, windows and values
    must be exactly those of the per-bar loop, including around gaps."""
    from app.indicators import formulas_ext as fx

    rng = np.random.default_rng(3)
    n = 900
    c = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, n)))
    h = c * (1 + np.abs(rng.normal(0, 0.004, n)))
    lo = c * (1 - np.abs(rng.normal(0, 0.004, n)))
    h[::41] = np.round(h[::41])  # ties for the "most recent extreme" rule
    lo[[150, 151, 600]] = np.nan
    c[[400]] = np.nan

    ret = fx.returns(c)
    for w in (20, 100):

        def tail(x: np.ndarray) -> float:
            left = abs(np.percentile(x, 5))
            return math.nan if left == 0 else float(abs(np.percentile(x, 95)) / left)

        want = fx._roll([ret], w, tail)
        got = REGISTRY["tailratio"].compute({"close": c}, {"length": w})["tail"]
        np.testing.assert_array_equal(np.isnan(got), np.isnan(want))
        np.testing.assert_allclose(got[~np.isnan(want)], want[~np.isnan(want)], rtol=0, atol=1e-12)

        def level(r: float | None):  # the previous per-bar implementation
            def f(hw: np.ndarray, lw: np.ndarray) -> float:
                hh, ll = hw.max(), lw.min()
                ih = len(hw) - 1 - int(np.argmax(hw[::-1] == hh))
                il = len(lw) - 1 - int(np.argmax(lw[::-1] == ll))
                up = ih >= il
                return (1.0 if up else -1.0) if r is None else float(hh - r * (hh - ll) if up else ll + r * (hh - ll))

            return f

        fib = REGISTRY["fibretrace"].compute({"high": h, "low": lo}, {"length": w})
        for k, r in {"l236": 0.236, "l382": 0.382, "l500": 0.5, "l618": 0.618, "l786": 0.786, "dir": None}.items():
            want = fx._roll([h, lo], w, level(r))
            assert np.isfinite(want).sum() > 0
            np.testing.assert_array_equal(fib[k], want)
