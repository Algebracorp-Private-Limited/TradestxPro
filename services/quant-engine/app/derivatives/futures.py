"""Futures analytics: fair value, basis, carry and rollover.

Conventions:
- T in years = calendar days to expiry / 365; rates continuously compounded.
- Fair value by cost of carry: F* = S·e^((r − q)·T), or with discrete dividends F* = (S − PV(dividends))·e^(r·T).
- basisPct and the simple annualised carry (basisPct × 365 / days) match the app's futures analysis
  (lib/intelligence/futures/analyze.ts); the continuously compounded implied carry ln(F/S)/T is also given,
  because the simple figure overstates carry for long tenors.
- Rollover % is next-month OI / (near + next) OI (with far month: (next + far)/(near + next + far)), the
  usual NSE convention.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Contract:
    price: float
    days: float  # calendar days to expiry
    oi: float | None = None


def fair_value(spot: float, days: float, r: float, q: float = 0.0, dividends: list[tuple[float, float]] | None = None) -> float:
    """Cost-of-carry fair value. dividends: (amount, days until ex-date) paid before expiry."""
    if spot <= 0 or days < 0:
        raise ValueError("spot must be positive and days non-negative")
    t = days / 365.0
    if dividends:
        pv = sum(a * math.exp(-r * d / 365.0) for a, d in dividends if 0 <= d <= days)
        return (spot - pv) * math.exp(r * t)
    return spot * math.exp((r - q) * t)


def analyze(spot: float, near: Contract, r: float | None = None, q: float = 0.0, nxt: Contract | None = None, far: Contract | None = None) -> dict[str, Any]:
    if spot <= 0 or near.price <= 0:
        raise ValueError("spot and futures prices must be positive")
    if near.days <= 0:
        raise ValueError("near-month days to expiry must be positive")
    t = near.days / 365.0
    basis = near.price - spot
    basis_pct = basis / spot * 100.0
    out: dict[str, Any] = {
        "basis": basis,
        "basisPct": basis_pct,
        "annualisedCarryPctSimple": basis_pct * 365.0 / near.days,
        "impliedCarryPctContinuous": math.log(near.price / spot) / t * 100.0,
        "state": "contango" if basis > 0 else "backwardation" if basis < 0 else "flat",
    }
    if r is not None:
        fv = fair_value(spot, near.days, r, q)
        out["fairValue"] = fv
        out["mispricing"] = near.price - fv
        out["mispricingPct"] = (near.price - fv) / fv * 100.0
        out["impliedDividendYieldPct"] = (r - math.log(near.price / spot) / t) * 100.0
    if nxt is not None:
        if nxt.days <= near.days or nxt.price <= 0:
            raise ValueError("next-month contract must expire after the near month and have a positive price")
        dt = (nxt.days - near.days) / 365.0
        out["rollSpread"] = nxt.price - near.price
        out["rollSpreadPct"] = (nxt.price - near.price) / near.price * 100.0
        out["rollCarryPctContinuous"] = math.log(nxt.price / near.price) / dt * 100.0
        ois = [c.oi for c in (near, nxt, far) if c is not None]
        if all(o is not None and o >= 0 for o in ois) and sum(o for o in ois if o is not None) > 0:
            later = sum(c.oi or 0.0 for c in (nxt, far) if c is not None)
            total = later + (near.oi or 0.0)
            out["rolloverPct"] = later / total * 100.0
    return out
