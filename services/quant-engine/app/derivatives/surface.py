"""Implied-volatility smile, skew and term structure from option chains.

Method (per expiry):
1. Implied forward from put-call parity at the strikes where both sides are quoted:
   F = K + e^(rT)·(C − P), the median over the strikes nearest the spot (robust to one bad quote). If a
   futures price is supplied it is reported alongside for comparison.
2. Implied volatility per strike with Black-76 on that forward, using the out-of-the-money side (puts below
   F, calls above), which is the more liquid and less sensitive to the forward.
3. ATM volatility by linear interpolation in log-moneyness k = ln(K/F) at k = 0.
4. 25-delta risk reversal (σ25ΔC − σ25ΔP) and butterfly ((σ25ΔC + σ25ΔP)/2 − σATM), with the 25-delta
   strikes found by interpolating Black-76 forward delta across the smile.
5. Skew slope: least-squares dσ/dk over |k| ≤ 0.10.
6. Arbitrage checks: call prices must be non-increasing and convex in strike (butterfly), and total variance
   σ²T must not fall between expiries (calendar); violations are reported, not repaired.
Inputs are premiums (mid prices preferred). Quotes with no time value give no volatility and are skipped.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from .options import OptionInput, greeks, implied_vol


def _interp(x: np.ndarray, y: np.ndarray, at: float) -> float | None:
    if len(x) < 2 or at < x.min() or at > x.max():
        return None
    o = np.argsort(x)
    return float(np.interp(at, x[o], y[o]))


def smile(rows: list[dict[str, Any]], t: float, r: float, spot: float, futures: float | None = None) -> dict[str, Any]:
    """rows: [{strike, call, put}] premiums (either may be None)."""
    if t <= 0:
        raise ValueError("time to expiry must be positive")
    rows = sorted((x for x in rows if x.get("strike", 0) > 0), key=lambda x: x["strike"])
    if len({x["strike"] for x in rows}) != len(rows):
        raise ValueError("each strike may appear only once per expiry")
    both = [x for x in rows if (x.get("call") or 0) > 0 and (x.get("put") or 0) > 0]
    if not both:
        raise ValueError("need at least one strike with both call and put premiums to imply the forward")
    near = sorted(both, key=lambda x: abs(x["strike"] - spot))[:5]
    fwd = float(np.median([x["strike"] + math.exp(r * t) * (x["call"] - x["put"]) for x in near]))
    if fwd <= 0:
        raise ValueError("implied forward is not positive: check the premiums")
    pts: list[dict[str, Any]] = []
    for x in rows:
        k = float(x["strike"])
        side, prem = ("PE", x.get("put")) if k < fwd else ("CE", x.get("call"))
        if not prem or prem <= 0:
            side, prem = ("CE", x.get("call")) if side == "PE" else ("PE", x.get("put"))
        if not prem or prem <= 0:
            continue
        iv = implied_vol(float(prem), OptionInput("black76", fwd, k, t, r, 0.2, side))  # type: ignore[arg-type]
        if iv is None:
            continue
        call_delta = greeks(OptionInput("black76", fwd, k, t, r, iv, "CE")).delta / math.exp(-r * t)  # undiscounted forward delta
        pts.append({"strike": k, "k": math.log(k / fwd), "iv": iv, "side": side, "callDelta": call_delta})
    out: dict[str, Any] = {"t": t, "forward": fwd, "futures": futures, "forwardVsFutures": (fwd - futures) if futures else None, "points": pts}
    if len(pts) < 2:
        out["warnings"] = ["fewer than two strikes with a usable implied volatility"]
        return out
    ks = np.array([p["k"] for p in pts])
    ivs = np.array([p["iv"] for p in pts])
    cd = np.array([p["callDelta"] for p in pts])
    atm = _interp(ks, ivs, 0.0)
    c25 = _interp(cd, ivs, 0.25)
    p25 = _interp(cd, ivs, 0.75)  # put delta −0.25 ⇔ undiscounted call delta 0.75
    out["atmIv"] = atm
    out["rr25"] = (c25 - p25) if c25 is not None and p25 is not None else None
    out["bf25"] = ((c25 + p25) / 2 - atm) if c25 is not None and p25 is not None and atm is not None else None
    m = np.abs(ks) <= 0.10
    out["skewSlope"] = float(np.polyfit(ks[m], ivs[m], 1)[0]) if m.sum() >= 3 else None
    out["arbitrage"] = _strike_arbitrage(rows)
    return out


def _strike_arbitrage(rows: list[dict[str, Any]]) -> list[str]:
    calls = [(float(x["strike"]), float(x["call"])) for x in rows if (x.get("call") or 0) > 0]
    issues: list[str] = []
    for (k0, c0), (k1, c1) in zip(calls[:-1], calls[1:], strict=False):
        if c1 > c0 + 1e-9:
            issues.append(f"call price rises from strike {k0:g} to {k1:g} (monotonicity)")
    for (k0, c0), (k1, c1), (k2, c2) in zip(calls[:-2], calls[1:-1], calls[2:], strict=False):
        w = (k2 - k1) / (k2 - k0)
        if c1 > w * c0 + (1 - w) * c2 + 1e-9:
            issues.append(f"call prices not convex around strike {k1:g} (butterfly)")
    return issues


def term_structure(smiles: list[dict[str, Any]]) -> dict[str, Any]:
    pts = sorted(({"t": s["t"], "atmIv": s.get("atmIv")} for s in smiles if s.get("atmIv") is not None), key=lambda x: x["t"])
    fwd_vols: list[dict[str, Any]] = []
    issues: list[str] = []
    if len({p["t"] for p in pts}) != len(pts):
        raise ValueError("each expiry must have a different time to expiry")
    for a, b in zip(pts[:-1], pts[1:], strict=False):
        var = b["atmIv"] ** 2 * b["t"] - a["atmIv"] ** 2 * a["t"]
        if var < 0:
            issues.append(f"total variance falls between T={a['t']:.4f} and T={b['t']:.4f} (calendar arbitrage)")
            fwd_vols.append({"from": a["t"], "to": b["t"], "forwardVol": None})
        else:
            fwd_vols.append({"from": a["t"], "to": b["t"], "forwardVol": math.sqrt(var / (b["t"] - a["t"]))})
    shape = None
    if len(pts) >= 2:
        shape = "upward (contango)" if pts[-1]["atmIv"] > pts[0]["atmIv"] else "inverted (backwardation)" if pts[-1]["atmIv"] < pts[0]["atmIv"] else "flat"
    return {"points": pts, "forwardVols": fwd_vols, "shape": shape, "arbitrage": issues}
