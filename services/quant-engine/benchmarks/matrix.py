"""Benchmark matrix for Phase 4.1A.5.8: the engine as a real HTTP server (uvicorn) on this machine.

    uv run python -m benchmarks.matrix [--quick] [--md path] [--json path] [--max-body-bytes N]

Every number is labelled LOCAL + SYNTHETIC: generated random-walk candles, the engine on 127.0.0.1, one uvicorn
worker started by this script with the production defaults (body limit, series limit, batch limits) unless
--max-body-bytes overrides the body limit. Not staging, not production, not live market data.

Dimensions
- Candles 1k / 10k / 50k / 100k × indicators 5 / 10 / 20 / 50 (one /v1/indicators/calculate request per indicator).
- Instruments 50 / 100 / 200 / 500 × 6 indicators × 250 daily bars through /v1/indicators/batch (scan workload).
- Option chains of 50 / 200 / 500 / 1,000 contracts with implied-volatility solves through /v1/options/price.

Measures per cell
- calc: the indicator formula alone, in this process (NumPy/TA-Lib), no HTTP; for batches and chains this is not
  separable from the server and is reported as "—".
- serialisation: client-side JSON encoding of the request and decoding of the response.
- transport+server: total − calc − serialisation, i.e. loopback network, request parsing, validation and the
  server's own JSON encoding. On loopback the network share is small; across hosts it is not measured here.
- total: client wall-clock for the request(s), p50 / p95 / p99 over the repetitions (sample count shown; with few
  samples p95 and p99 are the largest observations, not stable tail estimates).
- CPU: server process user+system CPU seconds during the cell (from /proc); memory: server RSS after the cell and
  the process's peak RSS (VmHWM).
- failure rate: non-200 answers / requests, with the first error.
- cold start: process start → first healthy /v1/health, and → first calculation; warm: the same call repeated.
- cache hit rate: the engine has no cache (the app's CalcCache sits in front of it). A hit rate depends on real
  traffic, so it is NOT MEASURED here; the readiness dashboard reports it from production once deployed.
"""

from __future__ import annotations

import json
import os
import platform
import socket
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal

import httpx
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.derivatives import options as opt  # noqa: E402
from app.indicators.registry import REGISTRY, resolve_params  # noqa: E402

TOKEN = "bench-token"  # noqa: S105 - a throwaway token for the local engine this script starts
AUTH = {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"}
SCAN_IND = ["ema", "rsi", "atr", "macd", "bb", "adx"]
TICK = os.sysconf("SC_CLK_TCK")


def series(n: int, seed: int = 1) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.012, n)))
    o = np.concatenate([[c[0]], c[:-1]])
    return {"open": o, "high": np.maximum(o, c) * 1.005, "low": np.minimum(o, c) * 0.995, "close": c, "volume": rng.uniform(1e5, 1e6, n)}


def as_json(s: dict[str, np.ndarray]) -> dict[str, list[float]]:
    return {k: [round(float(x), 4) for x in v] for k, v in s.items()}


def pct(v: list[float], q: float) -> float:
    s = sorted(v)
    return s[min(len(s) - 1, max(0, int(round(q * (len(s) - 1)))))]


def proc_stats(pid: int) -> tuple[float, int, int]:
    """(cpu seconds, rss KiB, peak rss KiB) of a Linux process."""
    st = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
    cpu = (int(st[11]) + int(st[12])) / TICK
    rss = hwm = 0
    for line in Path(f"/proc/{pid}/status").read_text().splitlines():
        if line.startswith("VmRSS:"):
            rss = int(line.split()[1])
        elif line.startswith("VmHWM:"):
            hwm = int(line.split()[1])
    return cpu, rss, hwm


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class Engine:
    def __init__(self, max_body: int | None) -> None:
        self.port = free_port()
        env = {**os.environ, "QUANT_ENGINE_TOKEN": TOKEN, "QUANT_ENGINE_ENV": "development", "QUANT_ENGINE_RATE_PER_MINUTE": "10000000"}
        if max_body:
            env["QUANT_ENGINE_MAX_BODY_BYTES"] = str(max_body)
        self.t0 = time.perf_counter()
        cmd = [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(self.port), "--workers", "1", "--no-access-log"]
        self.proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603 - fixed argv
        self.url = f"http://127.0.0.1:{self.port}"
        self.client = httpx.Client(base_url=self.url, timeout=300)
        self.last: Any = None
        while True:
            try:
                if self.client.get("/v1/health").status_code == 200:
                    break
            except httpx.TransportError:
                pass
            if time.perf_counter() - self.t0 > 120:
                raise RuntimeError("engine did not start")
            time.sleep(0.02)
        self.healthy_ms = (time.perf_counter() - self.t0) * 1000

    def post(self, path: str, body: dict[str, Any]) -> tuple[float, float, int, str]:
        """(total ms, client serialisation ms, status, error)."""
        t0 = time.perf_counter()
        raw = json.dumps(body)
        enc = time.perf_counter() - t0
        r = self.client.post(path, content=raw, headers=AUTH)
        t1 = time.perf_counter()
        try:
            self.last = r.json()
        except ValueError:
            self.last = None
        dec = time.perf_counter() - t1
        total = (time.perf_counter() - t0) * 1000
        err = "" if r.status_code == 200 else f"{r.status_code} {r.text[:120]}"
        return total, (enc + dec) * 1000, r.status_code, err

    def stop(self) -> None:
        self.client.close()
        self.proc.terminate()
        self.proc.wait(10)


def chain_contracts(k: int) -> list[dict[str, Any]]:
    """k contracts with arbitrage-free premiums: each is the Black-Scholes price at a known volatility (a smile
    from 14% at the money), so every implied-volatility solve has a solution and every contract gets Greeks."""
    out: list[dict[str, Any]] = []
    for i in range(k):
        strike = round(24000 * (0.9 + 0.2 * i / max(1, k - 1)), 2)
        right: Literal["CE", "PE"] = "CE" if i % 2 else "PE"
        sigma = 0.14 + 0.6 * (strike / 24000 - 1) ** 2
        premium = opt.price(opt.OptionInput("bsm", 24000.0, strike, 30 / 365.0, 0.065, sigma, right, 0.0))
        out.append({"underlying": 24000, "strike": strike, "days": 30, "right": right, "premium": round(premium, 4)})
    return out


def check_chain(payload: Any) -> str:
    """An error unless every contract came back with an implied volatility and Greeks."""
    items = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(items, list) or not items:
        return "response has no results"
    bad = [x for x in items if x.get("error") or x.get("impliedVol") is None or "greeks" not in x]
    return f"{len(bad)} of {len(items)} contracts without IV and Greeks: {bad[0].get('error') or bad[0].get('note')}" if bad else ""


def usable_indicators(sample: dict[str, np.ndarray], want: int) -> list[str]:
    out: list[str] = []
    for name in sorted(REGISTRY):
        d = REGISTRY[name]
        try:
            d.compute(sample, resolve_params(d, {}))
        except Exception:  # noqa: BLE001, S112 - indicators needing inputs the benchmark does not send are skipped
            continue
        out.append(name)
        if len(out) == want:
            break
    return out


def cell(eng: Engine, label: str, calls: list[tuple[str, dict[str, Any]]], reps: int, calc_ms: float | None, check: Callable[[Any], str] | None = None) -> dict[str, Any]:
    """Time the calls. A sample fails on a non-200 status or, with `check`, on any item-level error in the response."""
    cpu0, _, _ = proc_stats(eng.proc.pid)
    totals: list[float] = []
    sers: list[float] = []
    fails = 0
    n = 0
    first_err = ""
    for _ in range(reps):
        t, s_sum = 0.0, 0.0
        for path, body in calls:
            ms, ser, code, err = eng.post(path, body)
            t += ms
            s_sum += ser
            n += 1
            if code == 200 and check is not None:
                err = check(eng.last)
            if code != 200 or err:
                fails += 1
                first_err = first_err or err
        totals.append(t)
        sers.append(s_sum)
    cpu1, rss, hwm = proc_stats(eng.proc.pid)
    p50 = pct(totals, 0.5)
    ser = pct(sers, 0.5)
    return {
        "label": label,
        "requests_per_rep": len(calls),
        "samples": reps,
        "calc_ms": calc_ms,
        "serialisation_ms": ser,
        "transport_server_ms": max(0.0, p50 - ser - (calc_ms or 0.0)),
        "p50_ms": p50,
        "p95_ms": pct(totals, 0.95),
        "p99_ms": pct(totals, 0.99),
        "cpu_s": cpu1 - cpu0,
        "rss_mib": rss / 1024,
        "peak_rss_mib": hwm / 1024,
        "failure_rate": fails / n if n else 0.0,
        "first_error": first_err,
    }


def main() -> None:
    quick = "--quick" in sys.argv
    md_path = sys.argv[sys.argv.index("--md") + 1] if "--md" in sys.argv else None
    json_path = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    max_body = int(sys.argv[sys.argv.index("--max-body-bytes") + 1]) if "--max-body-bytes" in sys.argv else None
    candles = [1_000, 10_000] if quick else [1_000, 10_000, 50_000, 100_000]
    ind_counts = [5, 10] if quick else [5, 10, 20, 50]
    instruments = [50, 100] if quick else [50, 100, 200, 500]
    chains = [50, 200] if quick else [50, 200, 500, 1_000]

    data = {n: series(n) for n in candles}
    inds = usable_indicators({k: v for k, v in data[candles[0]].items() if k != "benchmark"}, max(ind_counts))
    bodies = {n: as_json(data[n]) for n in candles}

    eng = Engine(max_body)
    first_body = {"indicator": "ema", "data": bodies[candles[0]]}
    cold_first, _, _, _ = eng.post("/v1/indicators/calculate", first_body)
    warm = sorted(eng.post("/v1/indicators/calculate", first_body)[0] for _ in range(20))
    results: dict[str, Any] = {
        "label": "local synthetic",
        "machine": f"{platform.processor() or platform.machine()}, {os.cpu_count()} logical CPUs, Python {platform.python_version()}, NumPy {np.__version__}",
        "engine": f"uvicorn, 1 worker, 127.0.0.1, body limit {max_body or 'default (8,000,000 bytes)'}",
        "cold_start": {"process_to_healthy_ms": eng.healthy_ms, "first_calculation_ms": cold_first, "warm_same_call_p50_ms": pct(warm, 0.5), "warm_same_call_p95_ms": pct(warm, 0.95)},
        "candles": [],
        "instruments": [],
        "chains": [],
    }
    try:
        for n in candles:
            for k in ind_counts:
                names = inds[:k]
                calc = 0.0
                for name in names:
                    d = REGISTRY[name]
                    p = resolve_params(d, {})
                    t0 = time.perf_counter()
                    d.compute(data[n], p)
                    calc += (time.perf_counter() - t0) * 1000
                reps = 3 if n >= 50_000 else 10 if n >= 10_000 else 20
                calls: list[tuple[str, dict[str, Any]]] = [("/v1/indicators/calculate", {"indicator": name, "data": bodies[n]}) for name in names]
                r = cell(eng, f"{n:,} candles × {k} indicators", calls, reps, calc)
                r.update(candles=n, indicators=k)
                results["candles"].append(r)
                print(r["label"], f"p50 {r['p50_ms']:.0f} ms", f"fail {r['failure_rate']:.0%}", flush=True)

        bars250 = [as_json(series(250, seed)) for seed in range(max(instruments))]
        for k in instruments:
            items: list[dict[str, Any]] = [{"key": f"S{i}|{ind}", "indicator": ind, "data": bars250[i]} for i in range(k) for ind in SCAN_IND]
            calls = [("/v1/indicators/batch", {"items": items[i : i + 500]}) for i in range(0, len(items), 500)]
            r = cell(eng, f"{k} instruments × 6 indicators × 250 bars", calls, 5, None)
            r.update(instruments=k)
            results["instruments"].append(r)
            print(r["label"], f"p50 {r['p50_ms']:.0f} ms", flush=True)

        for k in chains:
            contracts = chain_contracts(k)
            r = cell(eng, f"chain of {k:,} contracts (IV + Greeks)", [("/v1/options/price", {"contracts": contracts})], 10, None, check_chain)
            r.update(contracts=k)
            results["chains"].append(r)
            print(r["label"], f"p50 {r['p50_ms']:.0f} ms", flush=True)
    finally:
        eng.stop()

    if json_path:
        Path(json_path).write_text(json.dumps(results, indent=1) + "\n")
    if md_path:
        Path(md_path).write_text(render(results))


def f(v: float | None) -> str:
    return "—" if v is None else f"{v:,.1f}"


def render(r: dict[str, Any]) -> str:
    out = [f"Label: **{r['label'].upper()}**. {r['machine']}. Engine: {r['engine']}.", ""]
    c = r["cold_start"]
    warm = f"{c['warm_same_call_p50_ms']:,.1f} / {c['warm_same_call_p95_ms']:,.1f} ms"
    out += ["| Cold start: process → healthy | First calculation | Warm same call p50 / p95 |", "|---|---|---|", f"| {c['process_to_healthy_ms']:,.0f} ms | {c['first_calculation_ms']:,.1f} ms | {warm} |", ""]
    head = "| Workload | Requests | Samples | Calc | Serialisation | Transport+server | Total p50 | p95 | p99 | Server CPU s (all samples) | RSS / peak MiB | Failures |"
    sep = "|---|---|---|---|---|---|---|---|---|---|---|---|"
    for key in ("candles", "instruments", "chains"):
        out += [head, sep]
        for x in r[key]:
            fail = f"{x['failure_rate']:.0%}" + (f" ({x['first_error'][:60]})" if x["first_error"] else "")
            times = " | ".join(f(x[k]) for k in ("calc_ms", "serialisation_ms", "transport_server_ms", "p50_ms", "p95_ms", "p99_ms"))
            out.append(f"| {x['label']} | {x['requests_per_rep']} | {x['samples']} | {times} | {x['cpu_s']:.2f} | {x['rss_mib']:.0f} / {x['peak_rss_mib']:.0f} | {fail} |")
        out.append("")
    return "\n".join(out)


if __name__ == "__main__":
    main()
