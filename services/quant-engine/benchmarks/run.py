"""Quant engine benchmarks (4.1A.1.6, register PERF-001).

    uv run python -m benchmarks.run [--quick] [--md path]

Measures, on this machine:
1. Indicator formulas (NumPy) at 1,000 / 10,000 / 100,000 bars.
2. The HTTP API in-process (FastAPI TestClient: validation, calculation, JSON), same sizes: this is the
   engine's own cost per request, without the network.
3. A scan-sized workload: 50 and 500 instruments × 6 indicators × 250 daily bars through /v1/indicators/batch.
4. Options: 5,000 contracts with implied-volatility solves; payoff; chart patterns; GARCH; VaR.
5. 4.1A.3C: position Greeks, scenario repricing, strategy optimisation (MILP), portfolio optimisation and
   Monte Carlo through the API.
Medians of repeated runs; wall-clock milliseconds. Not a CI gate (runner speeds vary); the numbers feed
QUANT_ENGINE_BENCHMARKS.md and INFRASTRUCTURE_COST_MODEL.md.
"""

from __future__ import annotations

import os
import platform
import statistics
import sys
import time
from collections.abc import Callable
from typing import Any

import numpy as np

os.environ.setdefault("QUANT_ENGINE_TOKEN", "bench-token")
os.environ.setdefault("QUANT_ENGINE_ENV", "development")

from fastapi.testclient import TestClient  # noqa: E402

from app.core.config import load_settings  # noqa: E402
from app.derivatives.volatility import garch11  # noqa: E402
from app.indicators.registry import REGISTRY, resolve_params  # noqa: E402
from app.main import create_app  # noqa: E402
from app.patterns import chart  # noqa: E402
from benchmarks.matrix import chain_contracts, check_chain  # noqa: E402

AUTH = {"Authorization": "Bearer bench-token"}
IND = ["sma", "ema", "rsi", "atr", "macd", "bb", "supertrend", "adx", "vwap", "ichimoku", "maxdd", "linreg"]
SCAN_IND = ["ema", "rsi", "atr", "macd", "bb", "adx"]


def series(n: int, seed: int = 1) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.012, n)))
    o = np.concatenate([[c[0]], c[:-1]])
    return {"open": o, "high": np.maximum(o, c) * 1.005, "low": np.minimum(o, c) * 0.995, "close": c, "volume": rng.uniform(1e5, 1e6, n), "time": 1_700_000_000 + np.arange(n) * 86_400.0, "benchmark": c[::-1].copy()}


def median_ms(fn: Callable[[], Any], reps: int) -> float:
    fn()  # warm-up
    t: list[float] = []
    for _ in range(reps):
        t0 = time.perf_counter()
        fn()
        t.append((time.perf_counter() - t0) * 1000)
    return statistics.median(t)


def main() -> None:
    quick = "--quick" in sys.argv
    reps = 3 if quick else 5
    sizes = [1_000, 10_000] if quick else [1_000, 10_000, 100_000]
    lines: list[str] = []
    out = lines.append
    out(f"Machine: {platform.processor() or platform.machine()}, {os.cpu_count()} logical CPUs, Python {platform.python_version()}, NumPy {np.__version__}")
    out("")

    out("## 1. Indicator formulas (NumPy), median ms")
    out("")
    out("| Indicator | " + " | ".join(f"{n:,} bars" for n in sizes) + " |")
    out("|---|" + "---|" * len(sizes))
    data = {n: series(n) for n in sizes}
    for ind in IND:
        d = REGISTRY[ind]
        p = resolve_params(d, {})
        out(f"| {ind} | " + " | ".join(f"{median_ms(lambda d=d, p=p, n=n: d.compute(data[n], p), reps):.1f}" for n in sizes) + " |")

    settings = load_settings()
    client = TestClient(create_app(settings.__class__(**{**settings.__dict__, "rate_per_minute": 1_000_000, "max_body_bytes": 50_000_000})))

    def payload(n: int) -> dict[str, list[float]]:
        s = data[n]
        return {k: s[k].tolist() for k in ("time", "open", "high", "low", "close", "volume")}

    out("")
    out("## 2. HTTP API in-process (/v1/indicators/calculate: validation + calculation + JSON), median ms")
    out("")
    out("| Indicator | " + " | ".join(f"{n:,} bars" for n in sizes) + " |")
    out("|---|" + "---|" * len(sizes))
    bodies = {n: payload(n) for n in sizes}
    for ind in ["ema", "rsi", "supertrend", "ichimoku"]:
        cells = []
        for n in sizes:
            body = {"indicator": ind, "data": bodies[n]}

            def call(body: dict[str, Any] = body) -> None:
                r = client.post("/v1/indicators/calculate", json=body, headers=AUTH)
                assert r.status_code == 200, r.text[:200]

            cells.append(f"{median_ms(call, reps):.1f}")
        out(f"| {ind} | " + " | ".join(cells) + " |")

    out("")
    out("## 3. Scan-sized workload (/v1/indicators/batch, 6 indicators × 250 daily bars per instrument)")
    out("")
    out("| Instruments | Requests | Total ms | ms per instrument |")
    out("|---|---|---|---|")
    bars250 = [payload_n(250, seed) for seed in range(500)]
    for k in [50, 500]:
        items = [{"key": f"S{i}|{ind}", "indicator": ind, "data": bars250[i]} for i in range(k) for ind in SCAN_IND]
        chunks = [items[i : i + settings.max_batch] for i in range(0, len(items), settings.max_batch)]

        def run_scan(chunks: list[list[dict[str, Any]]] = chunks) -> None:
            for ch in chunks:
                r = client.post("/v1/indicators/batch", json={"items": ch}, headers=AUTH)
                assert r.status_code == 200 and r.json()["failed"] == 0, r.text[:200]

        ms = median_ms(run_scan, 3)
        out(f"| {k} | {len(chunks)} | {ms:.0f} | {ms / k:.1f} |")

    out("")
    out("## 4. Derivatives, patterns and risk, median ms")
    out("")
    out("| Workload | ms |")
    out("|---|---|")
    contracts = chain_contracts(5000)  # arbitrage-free premiums, so every contract is solved and gets Greeks
    priced = client.post("/v1/options/price", json={"contracts": contracts}, headers=AUTH).json()
    if err := check_chain(priced):
        raise SystemExit(f"option benchmark inputs are invalid: {err}")
    out(f"| /v1/options/price, 5,000 contracts with implied-volatility solves | {median_ms(lambda: client.post('/v1/options/price', json={'contracts': contracts}, headers=AUTH), 3):.0f} |")
    legs = [{"kind": "CE", "qty": 1, "entry": 300, "strike": 24000, "sigma": 0.15}, {"kind": "CE", "qty": -1, "entry": 120, "strike": 24500, "sigma": 0.15}]
    out(f"| /v1/options/payoff, bull call spread with Greeks and probability of profit | {median_ms(lambda: client.post('/v1/options/payoff', json={'legs': legs, 'spot': 24000, 'days': 30}, headers=AUTH), reps):.0f} |")
    for n in [1_000, 10_000]:
        s = series(n)
        out(f"| chart patterns, {n:,} bars (swings, all 19 patterns, status) | {median_ms(lambda s=s: chart.detect(s['high'], s['low'], s['close'], s['volume']), 3):.0f} |")
    rets = np.diff(np.log(series(2_500)["close"]))
    out(f"| GARCH(1,1) fit + forecast, 2,500 returns | {median_ms(lambda: garch11(rets), 3):.0f} |")
    out(f"| /v1/risk/var, 2,500 returns | {median_ms(lambda: client.post('/v1/risk/var', json={'returns': rets.tolist()}, headers=AUTH), reps):.1f} |")

    out("")
    out("## 5. Greeks, optimisation and simulation (4.1A.3C), through the API, median ms")
    out("")
    out("| Workload | ms | Solver status |")
    out("|---|---|---|")
    for name, path, body, n in quant_workloads():
        status = ""

        def call(path: str = path, body: dict[str, Any] = body) -> None:
            nonlocal status
            r = client.post(path, json=body, headers=AUTH)
            if r.status_code != 200:
                raise RuntimeError(f"{path}: {r.status_code} {r.text[:200]}")
            res = r.json().get("result", {})
            status = res.get("status", "") if isinstance(res, dict) else ""

        out(f"| {name} | {median_ms(call, n):.0f} | {status or '—'} |")

    out("")
    out("## 6. Batching (4.1A.4.4): one request against one request per calculation, median ms")
    out("")
    out("| Workload | Separate requests | One request | Speed-up |")
    out("|---|---|---|---|")
    items = [{"key": f"S{i}|{ind}", "indicator": ind, "data": bars250[i]} for i in range(50) for ind in SCAN_IND]

    def singles() -> None:
        for it in items:
            r = client.post("/v1/indicators/calculate", json={"indicator": it["indicator"], "data": it["data"]}, headers=AUTH)
            assert r.status_code == 200, r.text[:200]

    def batched() -> None:
        r = client.post("/v1/indicators/batch", json={"items": items}, headers=AUTH)
        assert r.status_code == 200 and r.json()["failed"] == 0, r.text[:200]

    a, b = median_ms(singles, 3), median_ms(batched, 3)
    out(f"| {len(SCAN_IND)} indicators × 50 instruments, 250 bars ({len(items)} calculations) | {a:.0f} | {b:.0f} | {a / b:.1f}× |")
    chain = contracts[:200]

    def chain_singles() -> None:
        for c in chain:
            assert client.post("/v1/options/price", json={"contracts": [c]}, headers=AUTH).status_code == 200

    a, b = median_ms(chain_singles, 3), median_ms(lambda: client.post("/v1/options/price", json={"contracts": chain}, headers=AUTH), 3)
    out(f"| option chain, 200 contracts with implied volatility and Greeks | {a:.0f} | {b:.0f} | {a / b:.1f}× |")
    s20 = series(20_000)
    for ind in ["tailratio", "fibretrace"]:
        d = REGISTRY[ind]
        out(f"| {ind} formula, 20,000 bars (vectorised windows; see MILESTONE_4_1A_4A_REPORT.md for before) | — | {median_ms(lambda d=d: d.compute(s20, resolve_params(d, {})), 3):.0f} | — |")

    text = "\n".join(lines)
    print(text)
    if "--md" in sys.argv:
        with open(sys.argv[sys.argv.index("--md") + 1], "w") as f:
            f.write(text + "\n")


def quant_workloads() -> list[tuple[str, str, dict[str, Any], int]]:
    from app.derivatives.options import OptionInput, price

    spot = 24000.0

    def chain(strikes: range, days: float = 7, iv: float = 0.15) -> list[dict[str, Any]]:
        out = []
        for k in strikes:
            for right in ("CE", "PE"):
                p = price(OptionInput("bsm", spot, k, days / 365, 0.065, iv, right))  # type: ignore[arg-type]
                h = max(0.05, p * 0.01)
                out.append({"id": f"{right}{k}-{days}", "right": right, "strike": k, "days": days, "bid": round(max(p - h, 0.05), 2), "ask": round(p + h, 2), "iv": iv, "oi": 200000})
        return out

    pos = [{"kind": "CE", "underlying": "NIFTY", "spot": spot, "lots": 1, "lotSize": 75, "strike": k, "days": 30, "sigma": 0.15} for k in range(22000, 26000, 40)]
    one = chain(range(23000, 25001, 250))
    two = one + chain(range(23000, 25001, 250), days=35)
    rng = np.random.default_rng(1)
    rets = (rng.standard_normal((1000, 20)) * 0.01).tolist()
    hist = (rng.standard_normal((1000, 3)) * 0.01).tolist()
    condor = [
        {"kind": "CE", "qty": -75, "entry": 100, "strike": 24500, "days": 30, "sigma": 0.15},
        {"kind": "CE", "qty": 75, "entry": 40, "strike": 24800, "days": 30, "sigma": 0.15},
        {"kind": "PE", "qty": -75, "entry": 100, "strike": 23500, "days": 30, "sigma": 0.15},
        {"kind": "PE", "qty": 75, "entry": 40, "strike": 23200, "days": 30, "sigma": 0.15},
    ]
    w: list[tuple[str, str, dict[str, Any], int]] = [
        ("/v1/options/positions, 100 positions (per unit, lot, position, portfolio)", "/v1/options/positions", {"positions": pos}, 5),
        ("/v1/options/scenarios, 20 positions, 84 scenarios (full revaluation + Taylor)", "/v1/options/scenarios", {"positions": pos[:20], "daysForward": [0, 1, 5, 10]}, 5),
    ]
    for obj in ("minMaxLoss", "minCapital", "maxRewardRisk", "targetDelta", "minVolExposure"):
        b: dict[str, Any] = {"spot": spot, "lotSize": 75, "contracts": one, "objective": obj, "maxLots": 5, "maxLegs": 4}
        if obj == "targetDelta":
            b["target"] = 0
        w.append((f"/v1/strategy/optimize {obj}, 18 contracts, one expiry, ≤4 legs, ≤5 lots", "/v1/strategy/optimize", b, 3))
    w.append(("/v1/strategy/optimize minMaxLoss, 36 contracts, two expiries", "/v1/strategy/optimize", {"spot": spot, "lotSize": 75, "contracts": two, "objective": "minMaxLoss", "maxLots": 5, "maxLegs": 4}, 3))
    w.append(("/v1/portfolio/covariance, 1,000 periods × 20 assets, Ledoit-Wolf", "/v1/portfolio/covariance", {"returns": rets}, 5))
    for obj in ("minVariance", "maxSharpe", "riskParity", "minExpectedShortfall"):
        w.append((f"/v1/portfolio/optimize {obj}, 1,000 × 20", "/v1/portfolio/optimize", {"returns": rets, "objective": obj, **({} if obj == "riskParity" else {"upper": 0.2})}, 3))
    w.append(("/v1/simulation/portfolio gbm, 3 assets, 10,000 paths × 21 steps", "/v1/simulation/portfolio", {"sigma": [0.2, 0.25, 0.3], "weights": [0.4, 0.3, 0.3], "paths": 10000}, 5))
    w.append(("/v1/simulation/portfolio blockBootstrap, 3 assets, 10,000 paths × 21 steps", "/v1/simulation/portfolio", {"method": "blockBootstrap", "history": hist, "weights": [0.4, 0.3, 0.3], "paths": 10000}, 5))
    w.append(("/v1/simulation/strategy, iron condor, 10,000 paths, 5-day horizon", "/v1/simulation/strategy", {"sigma": [0.15], "spot": spot, "horizonDays": 5, "steps": 5, "legs": condor}, 5))
    return w


def payload_n(n: int, seed: int) -> dict[str, list[float]]:
    s = series(n, seed)
    return {k: s[k].tolist() for k in ("time", "open", "high", "low", "close", "volume")}


if __name__ == "__main__":
    main()
