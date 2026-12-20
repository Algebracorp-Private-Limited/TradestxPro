"""Writes one illustrated example per pattern for the owner-only chart reference page.

The bars are a SYNTHETIC random walk with a fixed seed. They are not market data. Each example is a real detection
by the engine's own detectors (TA-Lib candlesticks plus the TradestXPro chart, harmonic and structure rules) on that
synthetic series, so each illustration shows what the detector actually matches, not a hand-drawn picture.

    python scripts/pattern_examples.py            # writes lib/xchart-pro/reference/pattern-examples.json
    python scripts/pattern_examples.py --check    # exits 1 when the committed file is out of date
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.patterns import candlestick as candle  # noqa: E402
from app.patterns import chart  # noqa: E402

OUT = ROOT.parents[1] / "lib" / "xchart-pro" / "reference" / "pattern-examples.json"
SEED, N, BEFORE, AFTER, MAX_BARS = 20261220, 6000, 8, 4, 48


def series() -> tuple[np.ndarray, ...]:
    rng = np.random.default_rng(SEED)
    c = np.empty(N)
    c[0] = 1000.0
    for i in range(1, N):
        c[i] = c[i - 1] * np.exp(rng.normal(0, 0.012) + 0.0004 * np.sin(i / 90))
    o = np.r_[c[0], c[:-1]] * np.exp(rng.normal(0, 0.004, N))
    h = np.maximum(o, c) * np.exp(np.abs(rng.normal(0, 0.006, N)))
    lo = np.minimum(o, c) * np.exp(-np.abs(rng.normal(0, 0.006, N)))
    v = rng.lognormal(12, 0.4, N)
    return o, h, lo, c, v


def window(o, h, lo, c, start: int, end: int) -> tuple[int, list[list[float]]]:
    a, b = max(0, start - BEFORE), min(N, end + AFTER + 1)
    if b - a > MAX_BARS:
        a = b - MAX_BARS
    return a, [[round(float(x[i]), 2) for x in (o, h, lo, c)] for i in range(a, b)]


def build() -> dict:
    o, h, lo, c, v = series()
    examples: dict[str, dict] = {}
    cr = candle.detect(o, h, lo, c, None, None, 3, 5)
    for d in cr["detections"]:
        code = d["pattern"]
        if f"candles:{code}" in examples:
            continue
        end, start = int(d["bar"]), int(d["startBar"])
        if start < 60:  # leave enough history before it for the trend context
            continue
        a, bars = window(o, h, lo, c, start, end)
        examples[f"candles:{code}"] = {"bars": bars, "from": start - a, "to": end - a, "direction": d["direction"], "status": d["status"], "points": []}
    ch = chart.detect(h, lo, c, v)
    for d in ch["detections"]:
        key = d["pattern"]
        f = d["formation"]
        if f"chart:{key}" in examples or f["startBar"] < 60:
            continue
        if f["endBar"] - f["startBar"] + BEFORE + AFTER + 1 > MAX_BARS * 3:
            continue
        a, b = max(0, f["startBar"] - BEFORE), min(N, max(f["endBar"], d["detectedAt"]) + AFTER + 1)
        bars = [[round(float(x[i]), 2) for x in (o, h, lo, c)] for i in range(a, b)]
        pts = [{"bar": p["bar"] - a, "price": round(float(p["price"]), 2), "label": p.get("type", "")} for p in d.get("points", []) if a <= p["bar"] < b]
        examples[f"chart:{key}"] = {"bars": bars, "from": f["startBar"] - a, "to": f["endBar"] - a, "detectedAt": d["detectedAt"] - a, "direction": d["direction"], "status": d["status"], "points": pts}
    return {
        "note": "SYNTHETIC random-walk bars (seed %d, %d bars); not market data. Each example is the first detection by the engine's own detector on this series." % (SEED, N),
        "seed": SEED,
        "candlesChecked": len(candle.PATTERNS),
        "examples": dict(sorted(examples.items())),
    }


def main() -> int:
    text = json.dumps(build(), separators=(",", ":"), sort_keys=True) + "\n"
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text() != text:
            print(f"{OUT} is out of date: run python scripts/pattern_examples.py")
            return 1
        return 0
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text)
    print(f"wrote {OUT} ({len(text)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
