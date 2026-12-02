"""Option strategy payoff: value at expiry and before it, breakevens, max profit/loss, probability of
profit and aggregated Greeks. Prices and payoffs are per unit of the underlying × quantity (multiply by the
lot size for rupees per lot). Model values, not executable quotes.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Literal

import numpy as np

from .options import OptionInput, Right, greeks, ncdf, price

Kind = Literal["CE", "PE", "FUT"]


@dataclass(frozen=True)
class Leg:
    kind: Kind
    qty: float  # + long, − short (units of the underlying, e.g. lots × lot size)
    entry: float  # premium paid/received per unit, or futures entry price
    strike: float = 0.0
    sigma: float | None = None  # for value before expiry and Greeks; required for options then


def _expiry_value(leg: Leg, s: np.ndarray) -> np.ndarray:
    if leg.kind == "FUT":
        return leg.qty * (s - leg.entry)
    intrinsic = np.maximum(s - leg.strike, 0.0) if leg.kind == "CE" else np.maximum(leg.strike - s, 0.0)
    return leg.qty * (intrinsic - leg.entry)


def at_expiry(legs: list[Leg], s: np.ndarray) -> np.ndarray:
    return np.sum([_expiry_value(lg, s) for lg in legs], axis=0)


def _slope_at(legs: list[Leg], high: bool) -> float:
    """Slope of the expiry payoff beyond all strikes (as S → ∞ or S → 0)."""
    sl = 0.0
    for lg in legs:
        if lg.kind == "FUT":
            sl += lg.qty
        elif lg.kind == "CE" and high:
            sl += lg.qty
        elif lg.kind == "PE" and not high:
            sl -= lg.qty
    return sl


def analyze(legs: list[Leg], spot: float, t: float, r: float, q: float = 0.0, points: int = 401) -> dict[str, Any]:
    if not legs:
        raise ValueError("at least one leg is required")
    if spot <= 0:
        raise ValueError("spot must be positive")
    strikes = sorted({lg.strike for lg in legs if lg.kind != "FUT"} | {lg.entry for lg in legs if lg.kind == "FUT"})
    # Exact breakevens over the whole price domain [0, ∞), independent of the display grid. The expiry
    # payoff is piecewise linear with kinks only at the strikes (and futures entries): solve each segment
    # between knots, then the unbounded segment above the highest knot using its slope.
    knots = np.unique(np.array([0.0, *strikes], dtype=float))
    vals = at_expiry(legs, knots)
    be: list[float] = []
    for a, b, va, vb in zip(knots[:-1], knots[1:], vals[:-1], vals[1:], strict=False):
        if va == 0 and a > 0:
            be.append(float(a))
        elif va * vb < 0:
            be.append(float(a - va * (b - a) / (vb - va)))
    up = _slope_at(legs, True)
    top, v_top = float(knots[-1]), float(vals[-1])
    if v_top == 0 and top > 0:
        be.append(top)
    elif up != 0 and v_top * up < 0:
        be.append(top - v_top / up)
    # The price cannot fall below zero, so only the slope above the highest knot can make the payoff
    # unbounded; the downside extreme is the payoff at S = 0 (the first knot).
    max_profit: float | None = None if up > 0 else float(vals.max())
    max_loss: float | None = None if up < 0 else float(vals.min())
    # Display grid: wide enough to show the spot, every strike and every breakeven.
    lo = max(1e-9, min([spot, *strikes, *be]) * 0.5)
    hi = max([spot, *strikes, *be]) * 1.5
    grid = np.unique(np.concatenate([np.linspace(lo, hi, points), np.array([x for x in (*strikes, *be) if x > 0], dtype=float)]))
    pnl = at_expiry(legs, grid)
    out: dict[str, Any] = {
        "grid": grid.tolist(),
        "pnlAtExpiry": pnl.tolist(),
        "breakevens": sorted(set(round(x, 10) for x in be)),
        "maxProfit": max_profit,
        "maxLoss": max_loss,
        "unlimitedProfit": max_profit is None,
        "unlimitedLoss": max_loss is None,
    }
    has_vol = all(lg.sigma is not None for lg in legs if lg.kind != "FUT")
    if t > 0 and has_vol:
        now = np.zeros_like(grid)
        agg = {k: 0.0 for k in ("delta", "gamma", "theta", "vega", "rho")}
        for lg in legs:
            if lg.kind == "FUT":
                # Marked at the cost-of-carry fair value F = S·e^((r−q)T): delta e^((r−q)T), theta per day
                # −∂F/∂T ÷ 365, rho per percentage point S·T·e^((r−q)T) ÷ 100.
                carry = math.exp((r - q) * t)
                now += lg.qty * (grid * carry - lg.entry)
                agg["delta"] += lg.qty * carry
                agg["theta"] += lg.qty * (-spot * (r - q) * carry / 365.0)
                agg["rho"] += lg.qty * (spot * t * carry / 100.0)
                continue
            right: Right = lg.kind
            sig = float(lg.sigma or 0.0)
            now += lg.qty * (np.array([price(OptionInput("bsm", float(x), lg.strike, t, r, sig, right, q)) for x in grid]) - lg.entry)
            g = greeks(OptionInput("bsm", spot, lg.strike, t, r, sig, right, q))
            for k in agg:
                agg[k] += lg.qty * getattr(g, k)
        out["pnlNow"] = now.tolist()
        out["greeks"] = agg
        # Probability of profit at expiry under the risk-neutral lognormal with one volatility (the
        # average of the legs' volatilities): sum the probability of each profitable interval.
        vols = [float(lg.sigma) for lg in legs if lg.kind != "FUT" and lg.sigma is not None]
        pop_sigma = float(np.mean(vols)) if vols else None
        if pop_sigma and pop_sigma > 0:
            edges = [0.0, *sorted(out["breakevens"]), math.inf]
            pop = 0.0
            for a, b in zip(edges[:-1], edges[1:], strict=False):
                mid = (a + b) / 2 if math.isfinite(b) else a * 1.5 + 1.0
                if at_expiry(legs, np.array([mid]))[0] > 0:
                    pop += _prob_between(spot, a, b, t, r, q, pop_sigma)
            out["probabilityOfProfit"] = pop
            out["probabilityMethod"] = f"risk-neutral lognormal, sigma {pop_sigma:.4f} (mean of leg volatilities); not a real-world forecast"
    return out


def _prob_between(s: float, a: float, b: float, t: float, r: float, q: float, sig: float) -> float:
    def cdf_at(x: float) -> float:
        if x <= 0:
            return 0.0
        if not math.isfinite(x):
            return 1.0
        d2 = (math.log(s / x) + (r - q - 0.5 * sig * sig) * t) / (sig * math.sqrt(t))
        return 1.0 - ncdf(d2)  # P(S_T < x)

    return cdf_at(b) - cdf_at(a)
