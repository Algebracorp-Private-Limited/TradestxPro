"""XPortfolio Risk Manager (B.65) reference figures from the quant engine.

    uv run python -m validation.xportfolio_risk   # writes tests/fixtures/xportfolio-risk-reference.json

Four synthetic assets (seeded, correlated log-normal daily closes over 320 sessions, one with gaps) and a long/short
book. The reference uses the engine's own `var_es` (app/derivatives/risk.py) on the portfolio P&L expressed as a
fraction of gross exposure, scaled back to rupees, plus NumPy's sample covariance (ddof 1) for the parametric
figures, Euler risk contributions and correlations. The TypeScript test tests/xchart-pro-xportfolio-risk.test.ts
recomputes everything from the same inputs with lib/xchart-pro/risk/portfolio.ts, so CI needs no Python.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np

from app.derivatives.risk import var_es

OUT = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "xportfolio-risk-reference.json"
WINDOW = 250


def main() -> None:
    rng = np.random.default_rng(65)
    n = 320
    vols = np.array([0.014, 0.018, 0.011, 0.022])
    corr = np.array([[1, 0.6, 0.3, 0.1], [0.6, 1, 0.2, 0.0], [0.3, 0.2, 1, -0.2], [0.1, 0.0, -0.2, 1]])
    shocks = rng.standard_normal((n, 4)) @ np.linalg.cholesky(corr).T * vols
    shocks[150, :] -= 3 * vols  # one stress day
    closes = 1000 * np.exp(np.cumsum(shocks, axis=0))
    start = datetime(2025, 9, 1, 3, 45, tzinfo=UTC)  # 09:15 IST
    days = []
    d = start
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d)
        d += timedelta(days=1)
    syms = ["NSE:AAA", "NSE:BBB", "NSE:CCC", "NSE:DDD"]
    gaps = {syms[3]: {40, 41, 200}}  # missing sessions for one asset
    history = {s: [{"t": int(days[k].timestamp()), "c": round(float(closes[k, i]), 4)} for k in range(n) if k not in gaps.get(s, set())] for i, s in enumerate(syms)}
    qty = {syms[0]: 400, syms[1]: -150, syms[2]: 600, syms[3]: 120}
    marks = {s: history[s][-1]["c"] for s in syms}
    # Common dates, last WINDOW + 1.
    common = sorted(set.intersection(*[{b["t"] for b in history[s]} for s in syms]))[-(WINDOW + 1) :]
    c = np.array([[next(b["c"] for b in history[s] if b["t"] == t) for s in syms] for t in common])
    r = c[1:] / c[:-1] - 1
    e = np.array([qty[s] * marks[s] for s in syms])
    pnl = r @ e
    gross = float(np.abs(e).sum())
    ref: dict[str, object] = {}
    for conf in (0.95, 0.99):
        o = var_es(pnl / gross, confidence=conf)
        ref[str(conf)] = {
            "histVar": o["historical"]["var"] * gross,
            "histEs": o["historical"]["es"] * gross,
            "parVar": o["parametricNormal"]["var"] * gross,
            "parEs": o["parametricNormal"]["es"] * gross,
        }
    cov = np.cov(r, rowvar=False, ddof=1)
    se = cov @ e
    out = {
        "source": "quant engine var_es (app/derivatives/risk.py) and NumPy sample covariance",
        "window": WINDOW,
        "history": history,
        "holdings": [{"id": s, "label": s[4:], "kind": "equity", "qty": qty[s], "mark": marks[s], "symbol": s, "source": "manual"} for s in syms],
        "returns": len(pnl),
        "gross": gross,
        "net": float(e.sum()),
        "tails": ref,
        "sd": float(np.std(pnl, ddof=1)),
        "contribution": (e * se / (e @ se)).tolist(),
        "correlation": np.corrcoef(r, rowvar=False).tolist(),
        "worstDay": float(pnl.min()),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    print(f"wrote {OUT} ({len(pnl)} returns, gross {gross:.0f})")


if __name__ == "__main__":
    main()
