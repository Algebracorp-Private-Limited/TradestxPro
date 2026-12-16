"""XGamma Chain (B.62) reference Greeks from QuantLib.

    uv run python -m validation.xgamma_chain        # writes tests/fixtures/xgamma-chain-quantlib.json

A synthetic NIFTY-like chain (spot 24,000; strikes 21,000…27,000 every 500; a put-skewed smile; 3, 30 and 120
days; r = 6.5%, q = 0): QuantLib's analytic BSM delta, gamma and vega (AnalyticEuropeanEngine), and vanna and
charm as Richardson-extrapolated central differences of QuantLib's analytic delta. Units match the app: vega,
vanna per 1 vol point; charm per calendar day (−∂Δ/∂T ÷ 365). The TypeScript test
tests/xchart-pro-xgamma-chain.test.ts checks `contractGreeks` against this file, so CI needs no QuantLib.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import QuantLib as ql  # noqa: N813

from validation.derivatives import _ql_bsm, _ql_delta

OUT = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "xgamma-chain-quantlib.json"
SPOT, R = 24000.0, 0.065


def smile(k: float) -> float:
    m = k / SPOT - 1
    return 0.13 + 0.9 * m * m - 0.25 * m  # higher IV for lower strikes


def rich(fn: Any, h: float) -> float:
    d1 = (fn(h) - fn(-h)) / (2 * h)
    d2 = (fn(h / 2) - fn(-h / 2)) / h
    return (4 * d2 - d1) / 3


def main() -> None:
    cases = []
    for days in (3, 30, 120):
        t = days / 365
        for k in range(21000, 27001, 500):
            sig = round(smile(k), 6)
            for right in ("CE", "PE"):
                c = {"model": "bsm", "S": SPOT, "K": float(k), "days": days, "r": R, "q": 0.0, "sigma": sig, "right": right}
                o = _ql_bsm(c)
                ht = min(1e-4, t / 4)
                cases.append(
                    {
                        "K": k,
                        "days": days,
                        "T": t,
                        "sigma": sig,
                        "right": right,
                        "delta": o.delta(),
                        "gamma": o.gamma(),
                        "vega": o.vega() / 100,
                        "vanna": rich(lambda h, c=c, t=t, sig=sig: _ql_delta(c, SPOT, t, sig + h), 1e-4) / 100,
                        "charm": -rich(lambda h, c=c, t=t, sig=sig: _ql_delta(c, SPOT, t + h, sig), ht) / 365,
                    }
                )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    source = f"QuantLib {ql.__version__} AnalyticEuropeanEngine; vanna and charm by Richardson central differences of the analytic delta"
    OUT.write_text(json.dumps({"source": source, "spot": SPOT, "r": R, "q": 0.0, "cases": cases}, indent=1) + "\n")
    print(f"wrote {OUT} ({len(cases)} contracts)")


if __name__ == "__main__":
    main()
