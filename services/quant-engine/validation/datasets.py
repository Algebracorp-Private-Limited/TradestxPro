"""Deterministic reference datasets for cross-engine validation (synthetic, labelled; never shown as market data).

Each scenario stresses a different behaviour: trend persistence, mean reversion, volatility clustering,
degenerate input (flat prices, zero volume), missing bars, extreme magnitudes, an unadjusted corporate
action (1:2 split) and intraday sessions (for session-anchored indicators).
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

OUT = Path(__file__).parent / "datasets"
DAY = 86_400
T0 = 1_704_067_200  # 2024-01-01 00:00 UTC


def _ohlcv(close: np.ndarray, rng: np.random.Generator, spread: float = 0.008, vol: tuple[int, int] = (50_000, 2_000_000)) -> dict[str, list[float]]:
    o = np.concatenate([[close[0]], close[:-1]]) * (1 + rng.normal(0, spread / 4, len(close)))
    h = np.maximum(o, close) * (1 + rng.uniform(0, spread, len(close)))
    lo = np.minimum(o, close) * (1 - rng.uniform(0, spread, len(close)))
    v = rng.integers(vol[0], vol[1], len(close)).astype(float)
    return {"open": o.tolist(), "high": h.tolist(), "low": lo.tolist(), "close": close.tolist(), "volume": v.tolist()}


def _bench(n: int, seed: int) -> list[float]:
    r = np.random.default_rng(seed)
    return (20_000 * np.exp(np.cumsum(r.normal(0.0003, 0.009, n)))).tolist()


def build() -> dict[str, dict[str, object]]:
    sets: dict[str, dict[str, object]] = {}
    n = 600
    days = [T0 + i * DAY for i in range(n)]

    r = np.random.default_rng(1)
    sets["trend_up"] = {"description": "Persistent uptrend with noise", "time": days, **_ohlcv(100 * np.exp(np.cumsum(r.normal(0.0015, 0.012, n))), r), "benchmark": _bench(n, 101)}
    r = np.random.default_rng(2)
    sets["trend_down"] = {"description": "Persistent downtrend", "time": days, **_ohlcv(500 * np.exp(np.cumsum(r.normal(-0.0015, 0.013, n))), r), "benchmark": _bench(n, 102)}
    r = np.random.default_rng(3)
    x = np.zeros(n)
    for i in range(1, n):
        x[i] = 0.9 * x[i - 1] + r.normal(0, 0.01)
    sets["sideways"] = {"description": "Mean-reverting range (AR(1) around 250)", "time": days, **_ohlcv(250 * np.exp(x), r), "benchmark": _bench(n, 103)}
    r = np.random.default_rng(4)
    sig = np.where((np.arange(n) // 60) % 2 == 0, 0.008, 0.04)
    sets["volatile"] = {"description": "Volatility regimes alternating 0.8% / 4% daily", "time": days, **_ohlcv(1_000 * np.exp(np.cumsum(r.normal(0, sig))), r, 0.03), "benchmark": _bench(n, 104)}
    m = 150
    sets["flat"] = {
        "description": "Constant price, constant volume (degenerate input)",
        "time": days[:m],
        "open": [100.0] * m,
        "high": [100.0] * m,
        "low": [100.0] * m,
        "close": [100.0] * m,
        "volume": [1000.0] * m,
        "benchmark": [20_000.0] * m,
    }
    r = np.random.default_rng(5)
    base = _ohlcv(300 * np.exp(np.cumsum(r.normal(0.0005, 0.01, n))), r)
    base["volume"] = [0.0 if (i // 40) % 3 == 1 else v for i, v in enumerate(base["volume"])]
    sets["zero_volume"] = {"description": "Blocks of zero-volume bars", "time": days, **base, "benchmark": _bench(n, 105)}
    r = np.random.default_rng(6)
    sets["penny"] = {"description": "Very small prices (~0.05)", "time": days, **_ohlcv(0.05 * np.exp(np.cumsum(r.normal(0.0005, 0.02, n))), r), "benchmark": _bench(n, 106)}
    r = np.random.default_rng(7)
    sets["large"] = {"description": "Very large prices (~1e6)", "time": days, **_ohlcv(1e6 * np.exp(np.cumsum(r.normal(0.0005, 0.01, n))), r), "benchmark": _bench(n, 107)}
    r = np.random.default_rng(8)
    c = 2_000 * np.exp(np.cumsum(r.normal(0.0008, 0.011, n)))
    c[300:] /= 2  # unadjusted 1:2 split: a 50% gap that is not a market move
    d = _ohlcv(c, r)
    sets["split_unadjusted"] = {"description": "Unadjusted 1:2 split at bar 300 (corporate action, not a market move)", "time": days, **d, "benchmark": _bench(n, 108)}
    r = np.random.default_rng(9)
    d = _ohlcv(150 * np.exp(np.cumsum(r.normal(0.0005, 0.01, n))), r)
    holes = set(range(200, 205)) | {350, 420, 421}
    for k in ("open", "high", "low", "close", "volume"):
        d[k] = [None if i in holes else v for i, v in enumerate(d[k])]  # type: ignore[misc]
    sets["missing"] = {"description": "Missing bars (nulls) at 200-204, 350, 420-421", "time": days, **d, "benchmark": _bench(n, 109)}
    # Intraday: 4 sessions of 75 five-minute bars, 09:15-15:30 IST (03:45 UTC open).
    r = np.random.default_rng(10)
    times = [T0 + s * DAY + 3 * 3600 + 45 * 60 + k * 300 for s in range(4) for k in range(75)]
    sets["intraday_5m"] = {
        "description": "4 NSE sessions of 5-minute bars",
        "intraday": True,
        "time": times,
        **_ohlcv(24_000 * np.exp(np.cumsum(r.normal(0, 0.0012, len(times)))), r, 0.0015, (1_000, 50_000)),
        "benchmark": _bench(len(times), 110),
    }
    for k, v in sets.items():
        v.setdefault("intraday", False)
        assert all(len(v[c]) == len(v["time"]) for c in ("open", "high", "low", "close", "volume", "benchmark")), k  # type: ignore[arg-type]
        assert all(x is None or math.isfinite(x) for c in ("open", "high", "low", "close", "volume") for x in v[c]), k  # type: ignore[attr-defined]
    return sets


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for name, data in build().items():
        (OUT / f"{name}.json").write_text(json.dumps(data, separators=(",", ":")))
    print(f"wrote {len(build())} datasets to {OUT}")


if __name__ == "__main__":
    main()
