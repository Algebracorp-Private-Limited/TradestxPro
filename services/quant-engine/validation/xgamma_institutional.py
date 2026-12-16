"""XGamma Institutional (B.64) reference exposure from QuantLib.

    uv run python -m validation.xgamma_institutional   # writes tests/fixtures/xgamma-institutional-quantlib.json

A synthetic NIFTY-like chain at three expiries (3, 17 and 45 calendar days; spot 24,000; strikes 22,000…26,000
every 250; a put-skewed smile; deterministic OI; r = 6.5%, q = 0). For every Greek the unsigned call and put
exposure components per expiry are computed from QuantLib's analytic BSM Greeks (vanna and charm as Richardson
central differences of the analytic delta), in the app's units:
    gamma Γ·OI·S²·1%, delta Δ·OI·S, vanna vanna·OI·S, charm charm·OI·S, vega vega·OI.
Also the exposure of a few user positions. The TypeScript test tests/xchart-pro-xgamma-institutional.test.ts
recomputes everything with the app's engines from the same inputs, so CI needs no QuantLib.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import QuantLib as ql  # noqa: N813

from validation.derivatives import _ql_bsm, _ql_delta

OUT = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "xgamma-institutional-quantlib.json"
SPOT, R = 24000.0, 0.065
DAYS = (3, 17, 45)
KINDS = ("gamma", "delta", "vanna", "charm", "vega")


def smile(k: float, days: int) -> float:
    m = k / SPOT - 1
    return 0.12 + 0.02 * (days / 45) + 0.8 * m * m - 0.2 * m


def oi(k: int, right: str, days: int) -> int:
    base = 400_000 if days == 3 else 250_000 if days == 17 else 120_000
    d = abs(k - SPOT) / 250
    tilt = 1.2 if (right == "CE" and k > SPOT) or (right == "PE" and k < SPOT) else 0.7
    return int(base * tilt / (1 + 0.15 * d * d)) + 1000


def rich(fn: Any, h: float) -> float:
    d1 = (fn(h) - fn(-h)) / (2 * h)
    d2 = (fn(h / 2) - fn(-h / 2)) / h
    return (4 * d2 - d1) / 3


def greeks(k: float, right: str, days: int, sig: float) -> dict[str, float]:
    t = days / 365
    c = {"model": "bsm", "S": SPOT, "K": k, "days": days, "r": R, "q": 0.0, "sigma": sig, "right": right}
    o = _ql_bsm(c)
    ht = min(1e-4, t / 4)
    return {
        "delta": o.delta(),
        "gamma": o.gamma(),
        "vega": o.vega() / 100,
        "vanna": rich(lambda h: _ql_delta(c, SPOT, t, sig + h), 1e-4) / 100,
        "charm": -rich(lambda h: _ql_delta(c, SPOT, t + h, sig), ht) / 365,
    }


def exposure(g: dict[str, float], q: float) -> dict[str, float]:
    s = SPOT
    return {"gamma": g["gamma"] * q * s * s * 0.01, "delta": g["delta"] * q * s, "vanna": g["vanna"] * q * s, "charm": g["charm"] * q * s, "vega": g["vega"] * q}


def main() -> None:
    expiries = []
    for days in DAYS:
        legs = []
        comp = {k: {"call": 0.0, "put": 0.0} for k in KINDS}
        for k in range(22000, 26001, 250):
            sig = round(smile(k, days), 6)
            for right in ("CE", "PE"):
                q = oi(k, right, days)
                e = exposure(greeks(float(k), right, days, sig), q)
                for kind in KINDS:
                    comp[kind]["call" if right == "CE" else "put"] += e[kind]
                legs.append({"K": k, "right": right, "oi": q, "sigma": sig})
        expiries.append({"days": days, "legs": legs, "components": comp})
    positions = [
        {"days": 3, "K": 24000, "right": "CE", "qty": -750},
        {"days": 3, "K": 24000, "right": "PE", "qty": -750},
        {"days": 17, "K": 24500, "right": "CE", "qty": 1500},
        {"days": 45, "K": 23000, "right": "PE", "qty": 375},
    ]
    for p in positions:
        p["exposure"] = exposure(greeks(float(p["K"]), str(p["right"]), int(p["days"]), round(smile(float(p["K"]), int(p["days"])), 6)), float(p["qty"]))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    source = f"QuantLib {ql.__version__} AnalyticEuropeanEngine; vanna and charm by Richardson central differences of the analytic delta"
    OUT.write_text(json.dumps({"source": source, "spot": SPOT, "r": R, "q": 0.0, "expiries": expiries, "positions": positions}, indent=1) + "\n")
    print(f"wrote {OUT} ({sum(len(e['legs']) for e in expiries)} contracts, {len(positions)} positions)")


if __name__ == "__main__":
    main()
