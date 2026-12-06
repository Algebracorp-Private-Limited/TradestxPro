"""Constrained option-strategy optimisation over real, quoted contracts (mixed-integer linear programming).

The caller supplies the contract universe (each contract's strike, expiry, bid, ask, implied volatility and
open interest, as quoted). The solver chooses whole lots of each contract — never a contract that was not
supplied and never a fractional lot. Every quantity in the model is linear in the lot counts:

  b_i, s_i ∈ {0, …, maxLots}   lots bought / sold of contract i;  y_i ∈ {0, 1} contract used
  premium P   = Σ lot·(ask_i·b_i − bid_i·s_i)             (buy at the ask, sell at the bid)
  costs   C   = Σ c_i·(b_i + s_i)                            (c_i = flat ₹ per lot + % of the lot's premium)
  value   V_j = Σ lot·v_ij·(b_i − s_i)                       (v_ij = value of one unit at the evaluation date at price S_j)
  P&L     PnL_j = V_j − P − C;  max loss L ≥ −PnL_j for every grid price S_j
  Greeks  Σ lot·g_i·(b_i − s_i);  stress P&L under each scenario likewise.

Evaluation date = the nearest expiry in the universe. Contracts expiring then are valued at intrinsic value
(the expiry payoff is piecewise linear, so checking every strike, S = 0 and the upside slope is exact); later
expiries are repriced with Black-Scholes-Merton at their own implied volatility (a model value, on a price
grid, labelled as such). Defined risk requires the upside slope Σ slope_i·(b_i − s_i) ≥ 0.

Solver: SciPy `milp` (HiGHS branch and bound), with no extra dependency. Reward-to-risk (a ratio) is maximised
exactly by Dinkelbach's method over each candidate maximum-profit price. Targets and exposures are solved
lexicographically: first the objective, then, holding it, the smallest maximum loss.

Results are model outputs. They are never marked executable: margin (unless supplied per lot by the caller,
and even then not verified here), liquidity at size and settlement are not verified by this calculation.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp

from ..derivatives.options import OptionInput, greeks, price

Objective = Literal["minMaxLoss", "minCapital", "maxRewardRisk", "targetDelta", "targetVega", "targetTheta", "minVolExposure", "maxScenario"]
GREEKS = ("delta", "gamma", "theta", "vega")


@dataclass(frozen=True)
class Contract:
    id: str
    right: Literal["CE", "PE", "FUT"]
    strike: float
    days: float
    bid: float | None
    ask: float | None
    iv: float | None = None
    oi: float | None = None
    margin_per_lot: float | None = None  # supplied by the caller (e.g. from the broker's margin API); not verified here


@dataclass(frozen=True)
class Scenario:
    spot_pct: float
    vol_shift: float = 0.0
    days_forward: float = 0.0
    weight: float = 1.0
    name: str | None = None


@dataclass
class Spec:
    spot: float
    lot_size: float
    contracts: list[Contract]
    objective: Objective = "minMaxLoss"
    r: float = 0.065
    q: float = 0.0
    max_lots: int = 10
    max_legs: int = 4
    min_legs: int = 1
    defined_risk: bool = True
    max_loss: float | None = None
    max_debit: float | None = None
    min_credit: float | None = None
    max_capital: float | None = None
    greek_bounds: dict[str, tuple[float | None, float | None]] = field(default_factory=dict)
    target: float | None = None  # for targetDelta / targetVega / targetTheta (position units: delta in underlying units, theta and vega in ₹)
    max_spread_pct: float | None = None
    min_oi: float | None = None
    max_oi_participation: float | None = None  # e.g. 0.05: at most 5% of a contract's open interest
    cost_per_lot: float = 0.0
    cost_pct_premium: float = 0.0
    targets: list[tuple[float, float]] = field(default_factory=list)  # (price at evaluation date, minimum P&L there)
    stress: list[Scenario] = field(default_factory=list)
    max_stress_loss: float | None = None
    scenarios: list[Scenario] = field(default_factory=list)  # for maxScenario
    vol_shift: float = 0.05  # for minVolExposure
    reward_range_pct: float = 20.0  # maxRewardRisk: reward counted at strikes within ±this % of the spot
    time_limit_s: float = 8.0


def _value(c: Contract, s: float, t_years: float, r: float, q: float, sigma: float) -> float:
    if c.right == "FUT":
        return s * math.exp((r - q) * t_years)
    if t_years <= 0:
        return max(0.0, s - c.strike) if c.right == "CE" else max(0.0, c.strike - s)
    return price(OptionInput("bsm", max(s, 1e-12), c.strike, t_years, r, max(sigma, 0.0), c.right, q))


def _exclusions(spec: Spec) -> tuple[list[Contract], list[dict[str, str]]]:
    keep: list[Contract] = []
    out: list[dict[str, str]] = []
    for c in spec.contracts:
        why = None
        if c.bid is None or c.ask is None or c.bid <= 0 or c.ask <= 0 or c.ask < c.bid:
            why = "no two-sided quote (bid and ask): an executable entry price is unknown"
        elif c.right != "FUT" and c.strike <= 0:
            why = "option without a positive strike"
        elif spec.max_spread_pct is not None and (c.ask - c.bid) / ((c.ask + c.bid) / 2) * 100 > spec.max_spread_pct:
            why = f"bid-ask spread above {spec.max_spread_pct}%"
        elif spec.min_oi is not None and (c.oi is None or c.oi < spec.min_oi):
            why = f"open interest below {spec.min_oi:g} (or not supplied)"
        elif spec.max_oi_participation is not None and c.oi is None:
            why = "open interest not supplied: the participation limit cannot be checked"
        if why:
            out.append({"id": c.id, "reason": why})
        else:
            keep.append(c)
    # The evaluation date is the nearest expiry among the usable contracts (an excluded one does not set it); later
    # expiries must then be valued there, which needs an implied volatility. This pass cannot move the horizon.
    horizon = min((c.days for c in keep), default=0.0)
    later_without_iv = [c for c in keep if c.right != "FUT" and c.days > horizon and (c.iv is None or c.iv <= 0)]
    for c in later_without_iv:
        out.append({"id": c.id, "reason": "later expiry without an implied volatility: it cannot be valued at the evaluation date"})
    return [c for c in keep if c not in later_without_iv], out


class _Model:
    """Variable layout: b (n) | s (n) | y (n) | L | extra (X, Z) | w (n: 1 = the contract may only be bought)."""

    def __init__(self, n: int, extra: int, max_lots: int, lot_caps: list[int]):
        self.n, self.extra = n, extra
        self.w0 = 3 * n + 1 + extra
        self.nv = self.w0 + n
        self.rows: list[np.ndarray] = []
        self.lo: list[float] = []
        self.hi: list[float] = []
        lb = np.zeros(self.nv)
        ub = np.full(self.nv, np.inf)
        ub[:n] = lot_caps
        ub[n : 2 * n] = lot_caps
        ub[2 * n : 3 * n] = 1
        lb[3 * n + 1 : self.w0] = -np.inf
        ub[self.w0 :] = 1
        self.bounds = Bounds(lb, ub)
        self.integrality = np.zeros(self.nv)
        self.integrality[: 3 * n] = 1
        self.integrality[self.w0 :] = 1

    def net(self, coef: np.ndarray) -> np.ndarray:
        """Row for Σ coef_i·(b_i − s_i)."""
        row = np.zeros(self.nv)
        row[: self.n] = coef
        row[self.n : 2 * self.n] = -coef
        return row

    def add(self, row: np.ndarray, lo: float = -np.inf, hi: float = np.inf) -> None:
        self.rows.append(row)
        self.lo.append(lo)
        self.hi.append(hi)

    def solve(self, c: np.ndarray, time_limit: float, extra_rows: list[tuple[np.ndarray, Any, Any]] | None = None) -> Any:
        rows = self.rows + [r for r, _, _ in extra_rows or []]
        lo = self.lo + [a for _, a, _ in extra_rows or []]
        hi = self.hi + [b for _, _, b in extra_rows or []]
        cons = LinearConstraint(np.vstack(rows), np.array(lo), np.array(hi))
        return milp(c, constraints=cons, integrality=self.integrality, bounds=self.bounds, options={"time_limit": max(0.1, time_limit), "mip_rel_gap": 1e-6})


def optimize(spec: Spec) -> dict[str, Any]:
    t0 = time.monotonic()
    if spec.spot <= 0 or spec.lot_size <= 0:
        raise ValueError("spot and lot size must be positive")
    if not spec.contracts:
        raise ValueError("at least one contract is required")
    if len({c.id for c in spec.contracts}) != len(spec.contracts):
        raise ValueError("contract ids must be unique")
    if spec.objective in ("targetDelta", "targetVega", "targetTheta") and spec.target is None:
        raise ValueError(f"{spec.objective} needs a target")
    if spec.objective == "maxScenario" and not spec.scenarios:
        raise ValueError("maxScenario needs scenarios")
    contracts, excluded = _exclusions(spec)
    if not contracts:
        return {"status": "NO ELIGIBLE CONTRACTS", "excluded": excluded}
    if min(c.days for c in contracts) < 0:
        raise ValueError("contract days must be zero or positive")
    # Volatility for Greeks and scenario repricing: supplied IV, else implied from the mid. An option whose
    # volatility can be neither is never valued at zero volatility. It is excluded when a Greek bound or target needs
    # its Greeks, or when a scenario, stress test or vol-exposure objective would reprice it before its expiry;
    # otherwise it stays tradable and any net Greek it contributes to is reported as unknown (null).
    sigmas = {c.id: _sigma(c, spec) for c in contracts}
    needs_greeks = bool(spec.greek_bounds) or spec.objective in ("targetDelta", "targetVega", "targetTheta")
    reprice_days = [sc.days_forward for sc in spec.stress]
    if spec.objective == "maxScenario":
        reprice_days += [sc.days_forward for sc in spec.scenarios]
    if spec.objective == "minVolExposure":
        reprice_days.append(0.0)
    no_vol = [c for c in contracts if c.right != "FUT" and c.days > 0 and sigmas[c.id] is None and (needs_greeks or any(d < c.days for d in reprice_days))]
    for c in no_vol:
        excluded.append({"id": c.id, "reason": "no implied volatility (none supplied and none implied by the mid): it cannot be repriced and its Greeks are unknown"})
    contracts = [c for c in contracts if c not in no_vol]
    if not contracts:
        return {"status": "NO ELIGIBLE CONTRACTS", "excluded": excluded}
    n, lot = len(contracts), spec.lot_size
    horizon_days = min(c.days for c in contracts)

    # Per-lot lot caps from open-interest participation.
    caps: list[int] = []
    for c in contracts:
        cap = spec.max_lots
        if spec.max_oi_participation is not None and c.oi is not None:
            cap = min(cap, int(math.floor(spec.max_oi_participation * c.oi / lot)))
        caps.append(max(0, cap))

    # Price grid: S = 0, every strike, the requested target prices, and a geometric grid around the spot.
    strikes = sorted({c.strike for c in contracts if c.right != "FUT"})
    geo = spec.spot * np.exp(np.linspace(math.log(0.25), math.log(4.0), 121))
    # The reward range's ends are knots too: a payoff's maximum over a restricted range can sit at either end.
    rr_ends = [spec.spot * (1 - spec.reward_range_pct / 100), spec.spot * (1 + spec.reward_range_pct / 100)]
    grid = np.unique(np.concatenate([[0.0], strikes, [p for p, _ in spec.targets], geo, [spec.spot], rr_ends]))
    single_expiry = all(c.days == horizon_days or c.right == "FUT" for c in contracts)
    if single_expiry:
        grid = np.unique(np.concatenate([[0.0], strikes, [p for p, _ in spec.targets], [spec.spot], rr_ends]))

    rem = [(c.days - horizon_days) / 365.0 for c in contracts]
    vals = np.array([[_value(c, float(s), rem[i], spec.r, spec.q, c.iv or 0.0) for s in grid] for i, c in enumerate(contracts)])  # n × G, per unit
    ask = np.array([c.ask for c in contracts], dtype=float)
    bid = np.array([c.bid for c in contracts], dtype=float)
    mid = (ask + bid) / 2
    cost = spec.cost_per_lot + spec.cost_pct_premium / 100 * mid * lot
    # Upside slope per unit as S → ∞ (calls and futures 1, discounted by the dividend yield for time left; puts 0).
    slope = np.array([math.exp(-spec.q * rem[i]) if c.right == "CE" else (math.exp((spec.r - spec.q) * rem[i]) if c.right == "FUT" else 0.0) for i, c in enumerate(contracts)])
    t_now = [c.days / 365.0 for c in contracts]
    unit_g = []
    for i, c in enumerate(contracts):
        if c.right == "FUT":
            # The same spot-based carry model as the valuation (V = S·e^{bT}, b = r − q), so Greek bounds and hedges
            # agree with scenario repricing: Δ = e^{bT}, θ = −dV/dT per calendar day, no gamma or vega.
            carry = math.exp((spec.r - spec.q) * t_now[i])
            unit_g.append({"delta": carry, "gamma": 0.0, "theta": -(spec.r - spec.q) * spec.spot * carry / 365.0, "vega": 0.0})
        else:
            sig = sigmas[c.id]
            if sig is None and c.days > 0:
                unit_g.append({k: math.nan for k in GREEKS})  # unknown, never zero
                continue
            g = greeks(OptionInput("bsm", spec.spot, c.strike, t_now[i], spec.r, sig or 0.0, c.right, spec.q))
            unit_g.append({k: getattr(g, k) for k in GREEKS})

    extra = 2  # auxiliaries: X (deviation / exposure / scenario value) and Z (capital)
    m = _Model(n, extra, spec.max_lots, caps)
    L = 3 * n
    X = 3 * n + 1
    Z = 3 * n + 2
    # premium + costs row (b·(lot·ask + cost) − s·(lot·bid − cost))
    pc = np.zeros(m.nv)
    pc[:n] = lot * ask + cost
    pc[n : 2 * n] = -lot * bid + cost
    # Upfront cash: option premiums and costs only. A future's quoted price is its P&L reference, not a payment.
    is_opt = np.array([c.right != "FUT" for c in contracts], dtype=float)
    is_fut = 1.0 - is_opt
    cash = np.zeros(m.nv)
    cash[:n] = lot * ask * is_opt + cost
    cash[n : 2 * n] = -lot * bid * is_opt + cost
    # P&L_j ≥ −L  ⇔  V_j − P − C + L ≥ 0
    for j in range(len(grid)):
        row = m.net(lot * vals[:, j]) - pc
        row[L] = 1.0
        m.add(row, lo=0.0)
    # The grid only sees finite prices, so its worst P&L is the maximum loss only when the upside slope is ≥ 0.
    # Whenever the maximum loss or capital matters (a limit or the objective), unlimited-loss positions are
    # excluded even with definedRisk = false; otherwise they are allowed and reported as unlimited loss.
    loss_used = spec.max_loss is not None or spec.max_capital is not None or spec.objective in ("minMaxLoss", "minCapital")
    if spec.objective == "maxRewardRisk":
        m.add(m.net(slope), lo=-1e-9, hi=1e-9)  # a defined maximum profit as well as a defined loss
    elif spec.defined_risk or loss_used:
        m.add(m.net(slope), lo=-1e-9)
    if spec.max_loss is not None:
        row = np.zeros(m.nv)
        row[L] = 1.0
        m.add(row, hi=spec.max_loss)
    # Legs: b + s ≤ cap·y; min/max legs.
    for i in range(n):
        row = np.zeros(m.nv)
        row[i] = row[n + i] = 1.0
        row[2 * n + i] = -max(caps[i], 0)
        m.add(row, hi=0.0)
        row = np.zeros(m.nv)
        row[i] = row[n + i] = 1.0
        row[2 * n + i] = -1.0
        m.add(row, lo=0.0)  # a contract counted as a leg carries at least one lot
        # A contract is bought or sold, never both (b ≤ cap·w, s ≤ cap·(1 − w)).
        row = np.zeros(m.nv)
        row[i], row[m.w0 + i] = 1.0, -max(caps[i], 0)
        m.add(row, hi=0.0)
        row = np.zeros(m.nv)
        row[n + i], row[m.w0 + i] = 1.0, max(caps[i], 0)
        m.add(row, hi=float(max(caps[i], 0)))
    row = np.zeros(m.nv)
    row[2 * n : 3 * n] = 1.0
    m.add(row, lo=float(spec.min_legs), hi=float(spec.max_legs))
    # Net debit / credit (premium only, before costs).
    prem = m.net(np.zeros(n))
    prem[:n] = lot * ask * is_opt
    prem[n : 2 * n] = -lot * bid * is_opt
    if spec.max_debit is not None:
        m.add(prem, hi=spec.max_debit)
    if spec.min_credit is not None:
        m.add(prem, hi=-spec.min_credit)
    # Capital: Z ≥ option debit + costs + supplied margin, and Z ≥ the maximum loss (what a defined-risk position can
    # lose, the usual floor of a broker's blocked amount). Exchange margin is not computed here.
    margin = np.array([c.margin_per_lot or 0.0 for c in contracts])
    cap_row = cash.copy()
    cap_row[n : 2 * n] += margin  # short options and short futures
    cap_row[:n] += margin * is_fut  # long futures are margined too
    zr = cap_row.copy()
    zr[Z] = -1.0
    m.add(zr, hi=0.0)
    zl = np.zeros(m.nv)
    zl[L], zl[Z] = 1.0, -1.0
    m.add(zl, hi=0.0)
    if spec.max_capital is not None:
        zc = np.zeros(m.nv)
        zc[Z] = 1.0
        m.add(zc, hi=spec.max_capital)
    # Net Greek bounds (position units).
    for k, (glo, ghi) in spec.greek_bounds.items():
        coef = np.array([lot * g[k] for g in unit_g])
        m.add(m.net(coef), lo=-np.inf if glo is None else glo, hi=np.inf if ghi is None else ghi)
    # Target prices: P&L at S ≥ minimum (e.g. 0 to place a breakeven).
    for p_, min_pnl in spec.targets:
        j = int(np.argmin(np.abs(grid - p_)))
        m.add(m.net(lot * vals[:, j]) - pc, lo=min_pnl)

    def scen_coef(sc: Scenario) -> np.ndarray:
        s1 = spec.spot * (1 + sc.spot_pct / 100)
        if sc.days_forward > horizon_days:
            raise ValueError("scenario days forward must not pass the nearest expiry")
        out = []
        for c in contracts:
            tl = (c.days - sc.days_forward) / 365.0
            base = sigmas[c.id]
            if base is None and c.right != "FUT" and tl > 0:  # excluded above; never price at an assumed volatility
                raise RuntimeError(f"{c.id}: repricing needs a volatility")
            out.append(_value(c, s1, tl, spec.r, spec.q, (base or 0.0) + sc.vol_shift))
        return lot * np.array(out)

    for sc in spec.stress:
        if spec.max_stress_loss is None:
            break
        m.add(m.net(scen_coef(sc)) - pc, lo=-spec.max_stress_loss)

    tiny = 1e-7  # tie-break: fewer lots
    c_obj = np.zeros(m.nv)
    c_obj[: 2 * n] = tiny
    notes: list[str] = []
    res: Any = None
    ratio: float | None = None

    def budget() -> float:
        return spec.time_limit_s - (time.monotonic() - t0)

    stage1_proven = True  # a two-stage objective is optimal only if both stages are proven (cleared by either)
    if spec.objective == "minMaxLoss":
        c_obj[L] = 1.0
        res = m.solve(c_obj, budget())
    elif spec.objective == "minCapital":
        c_obj[Z] = 1.0
        c_obj[L] = 1e-6
        res = m.solve(c_obj, budget())
    elif spec.objective == "maxRewardRisk":
        res, ratio = _dinkelbach(m, grid, vals, pc, lot, L, n, strikes, spec, budget, single_expiry)
    else:
        if spec.objective in ("targetDelta", "targetVega", "targetTheta"):
            k = spec.objective.removeprefix("target").lower()
            coef = np.array([lot * g[k] for g in unit_g])
            r1 = m.net(coef)
            r1[X] = -1.0
            r2 = m.net(coef)
            r2[X] = 1.0
            first = [(r1, -np.inf, spec.target), (r2, spec.target, np.inf)]  # X ≥ |net − target|
            c1 = np.zeros(m.nv)
            c1[X] = 1.0
            c1[: 2 * n] = tiny
        elif spec.objective == "minVolExposure":
            first = []
            for sh in (-spec.vol_shift, spec.vol_shift):
                coef = scen_coef(Scenario(0.0, sh, 0.0)) - scen_coef(Scenario(0.0, 0.0, 0.0))
                rr = m.net(coef)
                rr[X] = 1.0
                first.append((rr, 0.0, np.inf))  # X ≥ −(P&L from the vol shift)
            x0 = np.zeros(m.nv)
            x0[X] = 1.0
            first.append((x0, 0.0, np.inf))  # exposure is measured from zero: gaining on both shifts is not "better"
            c1 = np.zeros(m.nv)
            c1[X] = 1.0
            c1[: 2 * n] = tiny
        else:  # maxScenario
            wsum = sum(max(s.weight, 0.0) for s in spec.scenarios) or 1.0
            agg = sum((max(s.weight, 0.0) / wsum) * scen_coef(s) for s in spec.scenarios)
            rr = m.net(np.asarray(agg)) - pc
            rr[X] = -1.0
            first = [(rr, 0.0, 0.0)]  # X = weighted scenario P&L
            c1 = np.zeros(m.nv)
            c1[X] = -1.0
            c1[: 2 * n] = tiny
        r1st = m.solve(c1, budget(), first)
        stage1_proven = r1st.status == 0
        if r1st.status == 0 or (r1st.x is not None and r1st.status == 1):
            best = float(r1st.x[X])
            tol = 1e-6 * max(1.0, abs(best))
            hold = np.zeros(m.nv)
            hold[X] = 1.0
            lim = [(hold, -np.inf, best + tol)] if c1[X] > 0 else [(hold, best - tol, np.inf)]
            c_obj[L] = 1.0
            res = m.solve(c_obj, budget(), first + lim)
            if res.x is None:
                # The second stage found nothing within the budget: keep the first stage's allocation (it meets every
                # constraint) but the maximum loss was not minimised, so the result is not optimal.
                res = r1st
                stage1_proven = False
                notes.append("Solved the objective only: the second stage (smallest maximum loss that keeps it) did not finish, so the maximum loss is not minimised.")
            else:
                notes.append("Solved in two stages: the objective first, then the smallest maximum loss that keeps it.")
        else:
            res = r1st

    elapsed = time.monotonic() - t0
    if res is None or res.x is None:
        status = "INFEASIBLE" if res is not None and res.status == 2 else ("TIME LIMIT" if res is not None and res.status == 1 else "NOT SOLVED")
        return {
            "status": status,
            "message": getattr(res, "message", None),
            "excluded": excluded,
            "eligible": n,
            "elapsedS": elapsed,
            "note": "No combination of whole lots of the supplied contracts satisfies every constraint."
            if status == "INFEASIBLE"
            else (
                "The quotes allow a position with no possible loss (a riskless profit: the quotes are probably stale or "
                "inconsistent); reward-to-risk is undefined for it and no position with a positive maximum loss was proven."
                if spec.__dict__.get("_riskless_seen")
                else None
            ),
        }
    x = np.round(res.x[: 2 * n]).astype(int)
    b, s = x[:n], x[n:]
    netq = b - s
    legs = []
    for i, c in enumerate(contracts):
        if b[i] == 0 and s[i] == 0:
            continue
        for side, q_ in (("BUY", b[i]), ("SELL", s[i])):
            if q_:
                legs.append(
                    {
                        "id": c.id,
                        "right": c.right,
                        "strike": c.strike if c.right != "FUT" else None,
                        "days": c.days,
                        "side": side,
                        "lots": int(q_),
                        "price": float((c.ask if side == "BUY" else c.bid) or 0.0),
                        "iv": c.iv,
                        "oi": c.oi,
                        "marginPerLot": c.margin_per_lot,
                    }
                )
    premium = float(lot * (ask @ b - bid @ s))  # entry value of every leg (futures at their price), for P&L
    opt_premium = float(lot * ((ask * is_opt) @ b - (bid * is_opt) @ s))  # option premium actually paid / received
    costs = float(cost @ (b + s))
    pnl = lot * (vals.T @ netq) - premium - costs
    up_slope = float(slope @ netq)
    unlimited_loss = up_slope < -1e-9
    max_loss: float | None = None if unlimited_loss else float(-pnl.min())
    max_profit = None if up_slope > 1e-9 else float(pnl.max())
    if unlimited_loss:
        notes.append(
            "Unlimited loss: the position loses without bound as the underlying rises (allowed because definedRisk is false "
            "and no loss or capital limit applies). maxLoss, capital and reward-to-risk are therefore not defined."
        )
    shorts_without_margin = [c.id for i, c in enumerate(contracts) if (s[i] > 0 or (c.right == "FUT" and b[i] > 0)) and c.margin_per_lot is None]
    margin_total = float(margin @ s + (margin * is_fut) @ b)
    held = [i for i in range(n) if netq[i] != 0]
    net_g = {k: (None if any(math.isnan(unit_g[i][k]) for i in held) else float(sum(lot * unit_g[i][k] * netq[i] for i in held))) for k in GREEKS}
    # Beyond the last knot a single-expiry payoff is linear with slope lot·upSlope: a breakeven can lie out there.
    breakevens = _breakevens(grid, pnl, lot * up_slope if single_expiry else 0.0)
    stress_out = [{"name": sc.name, "spotPct": sc.spot_pct, "volShift": sc.vol_shift, "daysForward": sc.days_forward, "pnl": float(scen_coef(sc) @ netq - premium - costs)} for sc in spec.stress]
    rr_val = (max_profit / max_loss) if (max_profit is not None and max_loss is not None and max_loss > 0) else None
    lo_r, hi_r = spec.spot * (1 - spec.reward_range_pct / 100), spec.spot * (1 + spec.reward_range_pct / 100)
    in_range = (grid >= lo_r) & (grid <= hi_r)
    rr_range = float(pnl[in_range].max()) / max_loss if max_loss is not None and max_loss > 0 and in_range.any() else None
    if ratio is not None:
        notes.append(f"Reward-to-risk maximised by Dinkelbach's method (ratio {ratio:.6g} at the solved price).")
    if spec.__dict__.get("_riskless_seen"):
        notes.append(
            "The quotes allow a position with no possible loss (a riskless profit: the quotes are probably stale or "
            "inconsistent). Reward-to-risk is undefined for it, so it was skipped and the result is not proven optimal."
        )
    status = "OPTIMAL" if res.status == 0 and stage1_proven and spec.__dict__.get("_ratio_complete", True) else "FEASIBLE (time limit reached; may not be optimal)"
    if not legs:
        notes.append("The optimum is to hold nothing: no combination improves on it under these constraints.")
    return {
        "status": status,
        "objective": spec.objective,
        "legs": legs,
        "netLots": {c.id: int(netq[i]) for i, c in enumerate(contracts) if netq[i]},
        "lotSize": lot,
        "netPremium": opt_premium,
        "premiumType": "debit" if opt_premium > 0 else "credit" if opt_premium < 0 else "none",
        "costs": costs,
        "maxLoss": max_loss,
        "unlimitedLoss": unlimited_loss,
        "maxProfit": max_profit,
        "unlimitedProfit": max_profit is None,
        "rewardRisk": rr_val,
        "rewardRiskInRange": rr_range,
        "rewardRange": [lo_r, hi_r],
        "breakevens": breakevens,
        "netGreeks": net_g,
        "capital": {
            "premiumAndCosts": opt_premium + costs,
            "suppliedMargin": margin_total,
            "total": None if max_loss is None else max(opt_premium + costs + margin_total, max_loss),
            "method": "the larger of (option debit + costs + supplied margin) and the maximum loss; futures pay no premium, only margin",
            "marginVerified": False,
            "shortsWithoutMargin": shorts_without_margin,
            "note": "Margin is only what the caller supplied per lot; exchange SPAN/exposure margin is not computed or verified here.",
        },
        "stress": stress_out,
        "evaluation": {
            "days": horizon_days,
            "method": "exact expiry payoff at every strike and S = 0, with the upside slope"
            if single_expiry
            else "nearest-expiry legs at intrinsic value; later expiries repriced with BSM at their implied volatility on a price grid (model values)",
            "gridPoints": int(len(grid)),
        },
        "executable": False,
        "executionChecks": {
            "quotes": "every leg uses its quoted bid (sell) or ask (buy)",
            "liquidityAtSize": "not verified (quotes may not hold for the chosen lots)",
            "margin": "not verified" if not shorts_without_margin else f"unknown for {len(shorts_without_margin)} margined leg(s) (short options, futures)",
            "settlement": "not verified (physical settlement of stock options, expiry-day rules)",
        },
        "excluded": excluded,
        "eligible": n,
        "solver": {"name": "scipy.optimize.milp (HiGHS)", "status": int(res.status), "message": str(res.message), "elapsedS": elapsed},
        "notes": notes,
        "disclaimer": "Model optimisation over the supplied quotes; not a recommendation and not verified for execution.",
    }


def _sigma(c: Contract, spec: Spec) -> float | None:
    """Volatility for an option's Greeks: the supplied IV, else the IV implied by the mid; None if neither exists."""
    if c.right == "FUT":
        return None
    if c.iv is not None and c.iv > 0:
        return c.iv
    if c.bid is None or c.ask is None:
        return None
    sig = _iv_from_mid(c, spec, c.days / 365.0, (c.bid + c.ask) / 2)
    return sig if sig is not None and math.isfinite(sig) and sig > 0 else None


def _iv_from_mid(c: Contract, spec: Spec, t: float, mid: float) -> float | None:
    from ..derivatives.options import implied_vol

    if c.right == "FUT" or t <= 0:
        return None
    return implied_vol(mid, OptionInput("bsm", spec.spot, c.strike, t, spec.r, 0.2, c.right, spec.q))


def _breakevens(grid: np.ndarray, pnl: np.ndarray, tail_slope: float = 0.0) -> list[float]:
    out: list[float] = []
    for a, b, va, vb in zip(grid[:-1], grid[1:], pnl[:-1], pnl[1:], strict=False):
        if va == 0 and a > 0:
            out.append(float(a))
        elif va * vb < 0:
            out.append(float(a - va * (b - a) / (vb - va)))
    last, v_last = float(grid[-1]), float(pnl[-1])
    if v_last == 0 and last > 0:
        out.append(last)
    elif tail_slope != 0 and v_last * tail_slope < 0:  # P&L heads back through zero beyond the last knot
        out.append(last - v_last / tail_slope)
    return sorted(set(round(x, 8) for x in out))


def _dinkelbach(m: _Model, grid: np.ndarray, vals: np.ndarray, pc: np.ndarray, lot: float, L: int, n: int, strikes: list[float], spec: Spec, budget: Any, single_expiry: bool = True) -> tuple[Any, float | None]:
    """max over x of maxProfit(x) / maxLoss(x): for each candidate price S_j (where a defined maximum profit
    occurs: a strike or a target), Dinkelbach iterations λ ← PnL_j/L solve max PnL_j − λ·L exactly."""
    lo_, hi_ = spec.spot * (1 - spec.reward_range_pct / 100), spec.spot * (1 + spec.reward_range_pct / 100)
    # A defined maximum profit sits at a knot of the payoff: a strike, S = 0 (long puts), a target price, or an end
    # of the reward range (the payoff is linear between knots, so its maximum over the range is at one of these).
    cand = sorted({float(s) for s in (0.0, *strikes) if lo_ <= s <= hi_} | {p for p, _ in spec.targets if lo_ <= p <= hi_} | {lo_, hi_})
    if not single_expiry:
        # Later expiries are repriced with BSM, so the payoff is curved between strikes: every in-range valuation
        # grid point is a candidate (the reward is then measured on that grid).
        # Knots first: a strong ratio found early lets one MILP rule out most grid points.
        cand = cand + sorted({float(g) for g in grid if lo_ <= g <= hi_} - set(cand))
    best: tuple[float, Any] | None = None
    spec.__dict__["_ratio_complete"] = True
    spec.__dict__["_riskless_seen"] = False
    minloss = np.zeros(m.nv)
    minloss[L] = 1.0
    floor = [(minloss, 1e-6, np.inf)]  # a strictly positive maximum loss (a riskless profit is not a ratio)
    for sj in cand:
        j = int(np.argmin(np.abs(grid - sj)))
        pj = m.net(lot * vals[:, j]) - pc
        # Dinkelbach from λ₀ = the best ratio so far: F(λ) = max PnL_j − λ·L. F(λ₀) ≤ 0 proves that no position beats
        # λ₀ at this price (one MILP); otherwise λ rises monotonically to this price's optimum.
        lam = best[0] if best is not None else 0.0
        last = None
        converged = False
        for _ in range(30):
            if budget() <= 0:
                break
            c = -pj.copy()
            c[L] += lam
            r = m.solve(c, budget(), floor)
            if r.x is None:
                if r.status == 2 and last is None:
                    converged = True  # no position meets the constraints at all: nothing to prove
                break
            if r.status != 0:  # time-limited incumbent: this step is not proven optimal
                spec.__dict__["_ratio_complete"] = False
            num, den = float(pj @ r.x), float(r.x[L])
            if den <= 1e-9:
                # A position with no loss within the solver's tolerance (the floor on L is not exact): the quotes allow
                # a riskless profit, for which reward-to-risk is undefined. It is skipped, not divided by, and the
                # search can no longer prove its result optimal.
                spec.__dict__["_riskless_seen"] = True
                break
            if num - lam * den <= 1e-9 * max(1.0, abs(num)):
                converged = True  # F(λ) ≤ 0: λ is this price's optimum (or no improvement on λ₀)
                break
            last = r
            lam = num / den
        if not converged:  # iterations or time exhausted before λ settled, or a riskless position was skipped
            spec.__dict__["_ratio_complete"] = False
        if last is not None and lam > 0 and (best is None or lam > best[0]):
            best = (lam, last)
    if best is None:
        return None, None
    return best[1], best[0]
