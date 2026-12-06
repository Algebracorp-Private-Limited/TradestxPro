"""Option and futures positions: Greeks per option unit, per lot, per position and per portfolio, discrete
dividends, and full-revaluation scenario repricing.

Units (stated in every response):
- per unit: one unit of the underlying (the exchange quotes premiums per unit). Same scaling as options.py:
  delta per ₹1 of underlying, gamma per ₹1 (change in delta), theta per calendar day, vega/rho/epsilon per
  1 percentage point, vanna/volga/zomma/ultima per vol point, charm/color/veta per day passing.
- per lot: per unit × lot size. per position: per lot × lots (negative lots = short).
- cash measures per position, in rupees: deltaCash1Pct = delta·S·1% (P&L for a 1% move, first order);
  gammaCash1Pct = ½·gamma·(S·1%)² (the second-order P&L of a 1% move); gammaDelta1Pct = gamma·S·1% (change in
  delta, in underlying units, for a 1% move).
- portfolio: rupee measures add across underlyings; delta, gamma and the other per-₹1 Greeks add only within
  one underlying, so they are reported per underlying.
Black-76 positions take the futures price as their underlying; their delta and gamma are with respect to it.
Futures legs are marked at their own quoted price (delta 1 per unit, no carry Greeks).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

from .options import Greeks, OptionInput, Right, greeks, price

GREEK_KEYS = tuple(Greeks.__dataclass_fields__)
RUPEE_KEYS = ("theta", "vega", "rho", "epsilon", "deltaCash1Pct", "gammaCash1Pct")


@dataclass(frozen=True)
class Dividend:
    days: float  # calendar days from today to the ex-date
    amount: float  # rupees per share


def escrowed_spot(spot: float, dividends: list[Dividend], days_to_expiry: float, r: float) -> tuple[float, float]:
    """Escrowed-dividend model: S* = S − Σ D·e^(−r·t) over dividends going ex before expiry.
    Returns (S*, present value of the dividends). Greeks then hold that present value fixed."""
    pv = sum(d.amount * math.exp(-r * d.days / 365.0) for d in dividends if 0 <= d.days < days_to_expiry and d.amount > 0)
    adj = spot - pv
    if adj <= 0:
        raise ValueError("dividends' present value is not below the spot price")
    return adj, pv


@dataclass(frozen=True)
class Position:
    kind: Literal["CE", "PE", "FUT"]
    underlying: str
    spot: float  # spot (bsm) or futures price (black76 / FUT)
    lots: float
    lot_size: float
    strike: float = 0.0
    days: float = 0.0
    sigma: float = 0.0
    r: float = 0.065  # the API's default
    q: float = 0.0
    model: Literal["bsm", "black76"] = "bsm"
    dividends: tuple[Dividend, ...] = field(default_factory=tuple)
    label: str | None = None

    def units(self) -> float:
        return self.lots * self.lot_size

    def option_input(self, spot: float | None = None, sigma: float | None = None, days: float | None = None, r: float | None = None, elapsed: float = 0.0) -> OptionInput:
        """`elapsed`: calendar days the valuation date has moved forward (scenarios). Ex-dates move closer by the
        same amount, and dividends whose ex-date has passed drop out (the scenario spot is then ex-dividend)."""
        s = self.spot if spot is None else spot
        d = self.days if days is None else days
        rr = self.r if r is None else r
        if self.dividends and self.model == "bsm":
            ahead = [Dividend(x.days - elapsed, x.amount) for x in self.dividends if x.days - elapsed >= 0]
            s, _ = escrowed_spot(s, ahead, d, rr)
        right: Right = "CE" if self.kind == "CE" else "PE"
        return OptionInput(self.model, s, self.strike, max(d, 0.0) / 365.0, rr, self.sigma if sigma is None else max(sigma, 0.0), right, self.q)

    def value_per_unit(self, spot: float | None = None, sigma: float | None = None, days: float | None = None, r: float | None = None, elapsed: float = 0.0) -> float:
        if self.kind == "FUT":
            return self.spot if spot is None else spot
        return price(self.option_input(spot, sigma, days, r, elapsed))

    def unit_greeks(self) -> dict[str, float]:
        if self.kind == "FUT":
            return {k: (1.0 if k == "delta" else 0.0) for k in GREEK_KEYS}
        return greeks(self.option_input()).as_dict()


def _scale(g: dict[str, float], m: float) -> dict[str, float]:
    return {k: v * m for k, v in g.items()}


def aggregate(positions: list[Position]) -> dict[str, Any]:
    if not positions:
        raise ValueError("at least one position is required")
    rows: list[dict[str, Any]] = []
    by_und: dict[str, dict[str, float]] = {}
    totals = {k: 0.0 for k in RUPEE_KEYS}
    value = 0.0
    for p in positions:
        if p.lot_size <= 0 or not math.isfinite(p.lots):
            raise ValueError("lot size must be positive and lots finite")
        unit = p.unit_greeks()
        per_lot = _scale(unit, p.lot_size)
        per_pos = _scale(unit, p.units())
        s = p.spot
        cash = {
            "deltaCash1Pct": per_pos["delta"] * s * 0.01,
            "gammaCash1Pct": 0.5 * per_pos["gamma"] * (s * 0.01) ** 2,
            "gammaDelta1Pct": per_pos["gamma"] * s * 0.01,
        }
        v_unit = p.value_per_unit()
        mv = v_unit * p.units()
        value += mv if p.kind != "FUT" else 0.0
        rows.append(
            {
                "label": p.label,
                "underlying": p.underlying,
                "kind": p.kind,
                "strike": p.strike or None,
                "days": p.days,
                "lots": p.lots,
                "lotSize": p.lot_size,
                "valuePerUnit": v_unit,
                "marketValue": mv if p.kind != "FUT" else None,
                "perUnit": unit,
                "perLot": per_lot,
                "perPosition": per_pos,
                "cash": cash,
            }
        )
        u = by_und.setdefault(p.underlying, {k: 0.0 for k in (*GREEK_KEYS, "deltaCash1Pct", "gammaCash1Pct", "gammaDelta1Pct")})
        for k, v in per_pos.items():
            u[k] += v
        for k, v in cash.items():
            u[k] += v
        for k in RUPEE_KEYS:
            totals[k] += cash[k] if k in cash else per_pos[k]
    return {
        "positions": rows,
        "byUnderlying": by_und,
        "portfolio": {**totals, "optionMarketValue": value},
        "units": {
            "perUnit": "one unit of the underlying; delta per ₹1, gamma per ₹1, theta ₹/calendar day, vega/rho/epsilon ₹ per 1 percentage point, vanna/volga/zomma/ultima per vol point, charm/color/veta per day passing",
            "perLot": "per unit × lot size",
            "perPosition": "per lot × lots (negative = short)",
            "cash": "deltaCash1Pct ₹ for a 1% underlying move (first order); gammaCash1Pct ₹ second-order P&L of a 1% move; gammaDelta1Pct change in delta (underlying units) for a 1% move",
            "portfolio": "rupee measures summed across underlyings; per-₹1 Greeks only within an underlying (byUnderlying)",
        },
    }


def scenarios(
    positions: list[Position],
    spot_shocks_pct: list[float],
    vol_shocks: list[float],
    days_forward: list[float],
    rate_shocks: list[float] | None = None,
) -> dict[str, Any]:
    """Full revaluation of every position under each (spot %, vol points, days forward, rate) scenario, with
    the delta-gamma-vega-theta Taylor estimate beside it. Spot shocks apply to every underlying alike (each
    position's own spot × (1 + shock)); vol shocks add to each option's volatility (floored at 0)."""
    if not positions:
        raise ValueError("at least one position is required")
    rates = rate_shocks or [0.0]
    n = len(spot_shocks_pct) * len(vol_shocks) * len(days_forward) * len(rates)
    if n > 20000:
        raise ValueError("at most 20,000 scenarios per request")
    base = sum(p.value_per_unit() * p.units() for p in positions)
    g = [p.unit_greeks() for p in positions]
    out: list[dict[str, Any]] = []
    for dd in days_forward:
        if dd < 0:
            raise ValueError("days forward must be zero or positive")
        for ds in spot_shocks_pct:
            if ds <= -100:
                raise ValueError("spot shocks must be above −100%")
            for dv in vol_shocks:
                for dr in rates:
                    val = 0.0
                    approx = 0.0
                    for p, gu in zip(positions, g, strict=True):
                        s1 = p.spot * (1 + ds / 100)
                        if p.kind == "FUT":
                            val += s1 * p.units()
                            approx += p.units() * (p.spot + (s1 - p.spot))
                            continue
                        val += p.value_per_unit(spot=s1, sigma=p.sigma + dv, days=p.days - dd, r=p.r + dr, elapsed=dd) * p.units()
                        dS = s1 - p.spot
                        approx += p.units() * (p.value_per_unit() + gu["delta"] * dS + 0.5 * gu["gamma"] * dS * dS + gu["vega"] * dv * 100 + gu["theta"] * min(dd, p.days) + gu["rho"] * dr * 100)
                    out.append({"spotShockPct": ds, "volShock": dv, "daysForward": dd, "rateShock": dr, "pnl": val - base, "taylorPnl": approx - base})
    worst = min(out, key=lambda x: x["pnl"])
    best = max(out, key=lambda x: x["pnl"])
    return {
        "baseValue": base,
        "scenarios": out,
        "worst": worst,
        "best": best,
        "method": (
            "Full revaluation with the pricing model (expired legs at intrinsic value). taylorPnl = delta·ΔS + ½·gamma·ΔS² + vega·Δσ + theta·days + rho·Δr per unit × units, for comparison; it diverges for large moves."
        ),
        "units": "₹ per portfolio. volShock in absolute volatility (0.05 = +5 vol points); rateShock in absolute rate (0.01 = +1 percentage point).",
    }
