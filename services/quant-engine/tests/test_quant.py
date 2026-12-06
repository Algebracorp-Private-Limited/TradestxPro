"""Phase 4.1A.3C: higher-order Greeks and positions, scenario repricing, strategy and portfolio optimisation,
Monte Carlo simulation. Independent checks: finite differences, closed forms, brute-force enumeration and the
existing payoff engine."""

from __future__ import annotations

import itertools
import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.derivatives import payoff as po
from app.derivatives.options import OptionInput, greeks, price
from app.derivatives.positions import Dividend, Position, aggregate, escrowed_spot, scenarios
from app.portfolio.optimize import PortfolioSpec, covariance, ledoit_wolf
from app.portfolio.optimize import optimize as popt
from app.simulation.montecarlo import SimLeg, SimSpec, portfolio, simulate_log_returns, strategy
from app.strategy import optimize as sopt_mod
from app.strategy.optimize import Contract, Scenario, Spec
from app.strategy.optimize import optimize as sopt

from .conftest import AUTH

# --- 3.8 higher-order Greeks ---------------------------------------------------------------------------------


@pytest.mark.parametrize("model", ["bsm", "black76"])
@pytest.mark.parametrize("right", ["CE", "PE"])
@pytest.mark.parametrize("m,days,sig", [(0.8, 30, 0.2), (1.0, 7, 0.15), (1.2, 365, 0.4), (1.0, 1, 0.6)])
def test_ultima_and_epsilon_match_finite_differences(model: str, right: str, m: float, days: int, sig: float) -> None:
    s, k, t, r, q = 100.0, 100.0 * m, days / 365, 0.065, 0.012 if model == "bsm" else 0.0
    g = greeks(OptionInput(model, s, k, t, r, sig, right, q))  # type: ignore[arg-type]
    h = 1e-4

    def volga(v: float) -> float:
        return greeks(OptionInput(model, s, k, t, r, v, right, q)).volga  # type: ignore[arg-type]

    fd_ultima = (volga(sig + h) - volga(sig - h)) / (2 * h) / 100
    assert g.ultima == pytest.approx(fd_ultima, rel=1e-5, abs=s * 1e-12)
    pq = lambda qq: price(OptionInput(model, s, k, t, r, sig, right, qq))  # type: ignore[arg-type]  # noqa: E731
    assert g.epsilon == pytest.approx((pq(q + h) - pq(q - h)) / (2 * h) / 100, rel=1e-6, abs=1e-12)
    if model == "black76":
        assert g.epsilon == 0.0


def test_epsilon_at_expiry_and_zero_vol() -> None:
    g = greeks(OptionInput("bsm", 120, 100, 0.25, 0.05, 0.0, "CE", 0.02))
    eq = math.exp(-0.02 * 0.25)
    assert g.epsilon == pytest.approx(-0.25 * 120 * eq / 100)
    assert greeks(OptionInput("bsm", 80, 100, 0.25, 0.05, 0.0, "CE", 0.02)).epsilon == 0.0
    assert greeks(OptionInput("bsm", 120, 100, 0.0, 0.05, 0.2, "CE")).ultima == 0.0


@pytest.mark.parametrize("m", [0.3, 0.5, 0.9, 1.0, 1.1, 2.0, 3.0])
@pytest.mark.parametrize("minutes", [1, 30, 375])
def test_near_expiry_and_deep_moneyness_stay_finite_and_arbitrage_free(m: float, minutes: int) -> None:
    t = minutes / (60 * 24 * 365)
    for sig in (0.05, 0.3, 2.0):
        c = OptionInput("bsm", 24000, 24000 * m, t, 0.065, sig, "CE", 0.0)
        p = OptionInput("bsm", 24000, 24000 * m, t, 0.065, sig, "PE", 0.0)
        gc, gp = greeks(c), greeks(p)
        assert all(math.isfinite(v) for v in (*gc.as_dict().values(), *gp.as_dict().values()))
        assert price(c) - price(p) == pytest.approx(24000 - 24000 * m * math.exp(-0.065 * t), abs=1e-7 * 24000)
        assert 0 <= gc.delta <= 1 and -1 <= gp.delta <= 0 and gc.gamma >= 0


def test_escrowed_dividends() -> None:
    adj, pv = escrowed_spot(1000, [Dividend(10, 20.0), Dividend(400, 50.0)], 90, 0.07)
    assert pv == pytest.approx(20 * math.exp(-0.07 * 10 / 365)) and adj == pytest.approx(1000 - pv)
    with pytest.raises(ValueError):
        escrowed_spot(10, [Dividend(1, 20.0)], 30, 0.05)
    p = Position("CE", "X", 1000, 1, 1, 1000, 90, 0.25, 0.07, 0.0, "bsm", (Dividend(10, 20.0),))
    assert p.value_per_unit() == pytest.approx(price(OptionInput("bsm", adj, 1000, 90 / 365, 0.07, 0.25, "CE")))


def test_greek_units_per_unit_lot_position_portfolio() -> None:
    pos = [
        Position("CE", "NIFTY", 24000, 2, 75, 24000, 30, 0.15),
        Position("PE", "NIFTY", 24000, -1, 75, 23500, 30, 0.16),
        Position("FUT", "NIFTY", 24100, -1, 75),
        Position("CE", "TCS", 4000, 3, 175, 4100, 30, 0.22),
    ]
    out = aggregate(pos)
    row = out["positions"][0]
    unit = greeks(OptionInput("bsm", 24000, 24000, 30 / 365, 0.065, 0.15, "CE")).as_dict()
    for k, v in unit.items():
        assert row["perUnit"][k] == pytest.approx(v)
        assert row["perLot"][k] == pytest.approx(v * 75)
        assert row["perPosition"][k] == pytest.approx(v * 150)
    assert row["cash"]["deltaCash1Pct"] == pytest.approx(unit["delta"] * 150 * 240)
    assert row["cash"]["gammaCash1Pct"] == pytest.approx(0.5 * unit["gamma"] * 150 * 240**2)
    assert out["positions"][2]["perPosition"]["delta"] == -75
    nifty = out["byUnderlying"]["NIFTY"]
    assert nifty["delta"] == pytest.approx(sum(r["perPosition"]["delta"] for r in out["positions"][:3]))
    assert set(out["byUnderlying"]) == {"NIFTY", "TCS"}
    for k in ("theta", "vega", "rho", "deltaCash1Pct"):
        src = (lambda r: r["cash"][k]) if k == "deltaCash1Pct" else (lambda r: r["perPosition"][k])
        assert out["portfolio"][k] == pytest.approx(sum(src(r) for r in out["positions"]))


def test_scenario_repricing() -> None:
    pos = [Position("CE", "N", 24000, 1, 75, 24000, 30, 0.15), Position("PE", "N", 24000, -1, 75, 23000, 30, 0.18)]
    out = scenarios(pos, [-0.1, 0.0, 0.1, -10.0], [0.0, 0.01], [0.0, 40.0])
    zero = next(x for x in out["scenarios"] if x["spotShockPct"] == 0 and x["volShock"] == 0 and x["daysForward"] == 0)
    assert zero["pnl"] == pytest.approx(0.0, abs=1e-9)
    small = next(x for x in out["scenarios"] if x["spotShockPct"] == 0.1 and x["volShock"] == 0 and x["daysForward"] == 0)
    assert small["taylorPnl"] == pytest.approx(small["pnl"], rel=1e-3)
    exp = next(x for x in out["scenarios"] if x["spotShockPct"] == -10 and x["volShock"] == 0 and x["daysForward"] == 40)
    s1 = 21600
    base = sum(p.value_per_unit() * p.units() for p in pos)
    assert exp["pnl"] == pytest.approx(75 * (max(s1 - 24000, 0) - max(23000 - s1, 0)) - base)
    assert out["worst"]["pnl"] <= exp["pnl"]


# --- 3.9 strategy optimisation -------------------------------------------------------------------------------


def _chain(spot: float = 24000, days: float = 7, iv: float = 0.15, strikes: range = range(23000, 25001, 250), spread: float = 0.02) -> list[Contract]:
    out = []
    for k in strikes:
        for right in ("CE", "PE"):
            p = price(OptionInput("bsm", spot, k, days / 365, 0.065, iv, right))  # type: ignore[arg-type]
            h = max(0.05, p * spread / 2)
            out.append(Contract(f"{right}{k}", right, float(k), days, round(max(p - h, 0.05), 2), round(p + h, 2), iv, 200000))  # type: ignore[arg-type]
    return out


def _brute(contracts: list[Contract], lot: float, max_lots: int, max_legs: int, score: object, ok: object) -> tuple[float, tuple[int, ...]]:
    """Exhaustive search over net lots in [−max_lots, max_lots] per contract (single expiry, exact payoff)."""
    best = (math.inf, ())
    for q in itertools.product(range(-max_lots, max_lots + 1), repeat=len(contracts)):
        legs_used = sum(1 for v in q if v)
        if legs_used == 0 or legs_used > max_legs:
            continue
        legs = [po.Leg(c.right, v * lot, (c.ask if v > 0 else c.bid), c.strike) for c, v in zip(contracts, q, strict=True) if v]  # type: ignore[arg-type]
        a = po.analyze(legs, 24000, 0.0, 0.065)
        if not ok(a):  # type: ignore[operator]
            continue
        val = score(a)  # type: ignore[operator]
        if val < best[0]:
            best = (val, q)
    return best


def test_optimizer_matches_brute_force_on_small_universe() -> None:
    cs = [c for c in _chain(strikes=range(23750, 24251, 250)) if c.right == "CE"]  # 3 calls
    lot = 75.0
    # Minimise maximum loss subject to a profit of at least ₹1 at 24,250 (defined risk).
    spec = Spec(24000, lot, cs, "minMaxLoss", max_lots=2, max_legs=3, targets=[(24250.0, 1.0)])
    res = sopt(spec)
    assert res["status"] == "OPTIMAL"

    def ok(a: dict) -> bool:  # type: ignore[type-arg]
        if a["unlimitedLoss"]:
            return False
        grid = np.array(a["grid"])
        return bool(np.interp(24250, grid, a["pnlAtExpiry"]) >= 1)

    bf, q = _brute(cs, lot, 2, 3, lambda a: -a["maxLoss"], ok)
    assert res["maxLoss"] == pytest.approx(bf, rel=1e-9, abs=1e-6)
    # Reward-to-risk (defined profit): Dinkelbach equals enumeration.
    res2 = sopt(Spec(24000, lot, cs, "maxRewardRisk", max_lots=2, max_legs=3))
    bf2, _ = _brute(cs, lot, 2, 3, lambda a: -(a["maxProfit"] / -a["maxLoss"]) if a["maxLoss"] < 0 and a["maxProfit"] is not None else math.inf, lambda a: not a["unlimitedLoss"] and not a["unlimitedProfit"])
    assert res2["rewardRisk"] == pytest.approx(-bf2, rel=1e-6)
    # Puts: the maximum profit of a long put is at S = 0, which must be a candidate when inside the range.
    ps = [c for c in _chain(strikes=range(23750, 24251, 250)) if c.right == "PE"]
    res3 = sopt(Spec(24000, lot, ps, "maxRewardRisk", max_lots=2, max_legs=3, reward_range_pct=100))
    bf3, _ = _brute(ps, lot, 2, 3, lambda a: -(a["maxProfit"] / -a["maxLoss"]) if a["maxLoss"] < 0 and a["maxProfit"] is not None else math.inf, lambda a: not a["unlimitedLoss"] and not a["unlimitedProfit"])
    assert res3["rewardRisk"] == pytest.approx(-bf3, rel=1e-6)


def test_optimizer_whole_lots_quotes_costs_and_independent_payoff() -> None:
    cs = _chain()
    res = sopt(Spec(24000, 75, cs, "minMaxLoss", max_lots=5, targets=[(24500.0, 1000.0)], cost_per_lot=20, cost_pct_premium=0.1))
    assert res["status"] == "OPTIMAL" and res["legs"]
    ids = {c.id: c for c in cs}
    for leg in res["legs"]:
        assert leg["id"] in ids and isinstance(leg["lots"], int) and leg["lots"] > 0
        c = ids[leg["id"]]
        assert leg["price"] == (c.ask if leg["side"] == "BUY" else c.bid)
    # Independent check with the existing payoff engine (premium per unit at the traded prices).
    legs = [po.Leg(lg["right"], (1 if lg["side"] == "BUY" else -1) * lg["lots"] * 75, lg["price"], lg["strike"]) for lg in res["legs"]]
    a = po.analyze(legs, 24000, 0.0, 0.065)
    assert -a["maxLoss"] + res["costs"] == pytest.approx(res["maxLoss"], rel=1e-9)
    assert res["executable"] is False and res["capital"]["marginVerified"] is False


def test_optimizer_constraints_exclusions_and_infeasible() -> None:
    cs = _chain()
    cs.append(Contract("NOQUOTE", "CE", 24100, 7, None, 12.0, 0.15, 1000))
    cs.append(Contract("WIDE", "CE", 24150, 7, 1.0, 50.0, 0.15, 1000))
    res = sopt(Spec(24000, 75, cs, "targetDelta", target=0.0, max_spread_pct=10, greek_bounds={"vega": (-100.0, 100.0)}))
    reasons = {e["id"]: e["reason"] for e in res["excluded"]}
    assert "NOQUOTE" in reasons and "WIDE" in reasons
    assert abs(res["netGreeks"]["delta"]) < 5 and -100 <= res["netGreeks"]["vega"] <= 100
    bad = sopt(Spec(24000, 75, cs, "minMaxLoss", max_loss=0.0, targets=[(24000.0, 1e9)]))
    assert bad["status"] == "INFEASIBLE"
    stress = sopt(Spec(24000, 75, cs, "minMaxLoss", targets=[(24500.0, 1.0)], stress=[Scenario(-8.0, 0.1, 0.0)], max_stress_loss=2000.0))
    assert all(s["pnl"] >= -2000 - 1e-6 for s in stress["stress"])
    with pytest.raises(ValueError):
        sopt(Spec(24000, 75, cs, "targetVega"))


def test_optimizer_never_hides_unlimited_upside_loss() -> None:
    """Review finding: with definedRisk off, a naked short call passed maxLoss 0 using the finite grid's worst P&L."""
    call = [Contract("C100", "CE", 100.0, 7, 4.0, 5.0, 0.2, 1e6)]
    bear = [Scenario(-10.0)]
    r = sopt(Spec(100, 1, call, "maxScenario", defined_risk=False, max_loss=0.0, scenarios=bear))
    assert not any(leg["side"] == "SELL" for leg in r.get("legs", []))  # a loss limit excludes unlimited-loss positions
    r = sopt(Spec(100, 1, call, "minCapital", defined_risk=False, min_legs=1))
    assert not any(leg["side"] == "SELL" for leg in r.get("legs", []))
    # Without loss or capital limits it is allowed, and reported as unlimited loss (no maxLoss, capital or ratio).
    r = sopt(Spec(100, 1, call, "maxScenario", defined_risk=False, scenarios=bear))
    assert r["legs"][0]["side"] == "SELL"
    assert r["unlimitedLoss"] is True and r["maxLoss"] is None and r["capital"]["total"] is None and r["rewardRisk"] is None


# --- 3.10 portfolio optimisation -----------------------------------------------------------------------------


def _returns(n: int = 5, t: int = 600, seed: int = 1) -> np.ndarray:
    rng = np.random.default_rng(seed)
    a = rng.normal(size=(n, n)) * 0.01
    c = a @ a.T + np.eye(n) * 1e-4
    mu = np.linspace(0.0003, 0.0008, n)
    return rng.multivariate_normal(mu, c, size=t)


def test_portfolio_closed_forms() -> None:
    x = _returns()
    sig = np.cov(x, rowvar=False) * 252
    one = np.ones(5)
    w_mv = np.linalg.solve(sig, one)
    w_mv /= w_mv.sum()
    r = popt(PortfolioSpec(x.tolist(), "minVariance", cov_method="sample", lower=-10, upper=10))
    assert np.allclose(list(r["weights"].values()), w_mv, atol=1e-6)
    mu = x.mean(0) * 252
    w_ms = np.linalg.solve(sig, mu)
    w_ms /= w_ms.sum()
    r = popt(PortfolioSpec(x.tolist(), "maxSharpe", cov_method="sample", lower=-10, upper=10))
    assert np.allclose(list(r["weights"].values()), w_ms, atol=1e-5)
    lam = 3.0  # unconstrained mean-variance with a budget: w = (Σ⁻¹μ − γΣ⁻¹1)/(2λ), γ fixing the budget
    a_, b_ = np.linalg.solve(sig, mu), np.linalg.solve(sig, one)
    gamma = (one @ a_ - 2 * lam) / (one @ b_)
    w_mvo = (a_ - gamma * b_) / (2 * lam)
    r = popt(PortfolioSpec(x.tolist(), "meanVariance", cov_method="sample", risk_aversion=lam, lower=-10, upper=10))
    assert np.allclose(list(r["weights"].values()), w_mvo, atol=1e-6)


def test_risk_parity_and_constraints() -> None:
    x = _returns()
    r = popt(PortfolioSpec(x.tolist(), "riskParity"))
    assert np.allclose(list(r["riskContributions"].values()), 0.2, atol=1e-6)
    b = [0.4, 0.3, 0.1, 0.1, 0.1]
    r = popt(PortfolioSpec(x.tolist(), "riskParity", risk_budget=b))
    assert np.allclose(list(r["riskContributions"].values()), b, atol=1e-6)
    r = popt(PortfolioSpec(x.tolist(), "minVariance", upper=0.3, sectors=list("aabbc"), sector_bounds={"a": (None, 0.2), "b": (0.4, None)}))
    w = np.array(list(r["weights"].values()))
    assert w.max() <= 0.3 + 1e-8 and w[:2].sum() <= 0.2 + 1e-8 and w[2:4].sum() >= 0.4 - 1e-8 and w.sum() == pytest.approx(1)
    r = popt(PortfolioSpec(x.tolist(), "meanVariance", current=[0.2] * 5, max_turnover=0.1, cost_bps=25))
    assert r["turnover"] <= 0.1 + 1e-8 and r["transactionCosts"] == pytest.approx(0.0025 * r["turnover"])
    with pytest.raises(ValueError):
        popt(PortfolioSpec(x.tolist(), "minVariance", upper=0.1))  # bounds cannot reach the budget
    with pytest.raises(ValueError):
        popt(PortfolioSpec(x.tolist(), "minVariance", return_method="supplied"))


def test_min_expected_shortfall_against_enumeration() -> None:
    x = _returns(2, 400, seed=5)
    r = popt(PortfolioSpec(x.tolist(), "minExpectedShortfall", es_confidence=0.95))
    best = min((_es_hist(x @ np.array([w, 1 - w]), 0.05), w) for w in np.linspace(0, 1, 2001))
    assert r["historicalES"] <= best[0] + 1e-9
    assert r["weights"]["asset1"] == pytest.approx(best[1], abs=2e-3)


def _es_hist(p: np.ndarray, a: float) -> float:
    q = np.quantile(p, a)
    return float(-p[p <= q].mean())


def test_covariance_shrinkage_and_singular_input() -> None:
    x = _returns(4, 200)
    lw, d = ledoit_wolf(x)
    assert 0 <= d <= 1 and np.all(np.linalg.eigvalsh(lw) > 0)
    dup = np.column_stack([x, x[:, 0]])  # a duplicated asset: the sample covariance is singular
    c = covariance(dup.tolist(), "sample")
    assert c["conditionNumber"] is None or c["conditionNumber"] > 1e10
    assert covariance(dup.tolist(), "ledoitWolf")["conditionNumber"] < 1e6
    r = popt(PortfolioSpec(dup.tolist(), "minVariance"))  # shrinkage keeps the problem well posed
    assert sum(r["weights"].values()) == pytest.approx(1)
    with pytest.raises(ValueError):
        covariance(np.ones((50, 3)).tolist())


def test_ledoit_wolf_matches_scikit_learn_when_available() -> None:
    sk = pytest.importorskip("sklearn.covariance")
    x = np.random.default_rng(3).normal(size=(80, 12))
    a, d = ledoit_wolf(x)
    b, e = sk.ledoit_wolf(x)
    assert np.allclose(a, b, atol=1e-14) and d == pytest.approx(e, abs=1e-12)


# --- 3.11 Monte Carlo ----------------------------------------------------------------------------------------


def test_gbm_moments_and_reproducibility() -> None:
    s = SimSpec("gbm", paths=100_000, steps=1, dt=1.0, mu=[0.1], sigma=[0.2], seed=1)
    r = portfolio(s, [1.0], 100.0)
    assert r["simulated"] is True and r["seed"] == 1
    assert abs(r["pnl"]["mean"] - 100 * (math.exp(0.1) - 1)) < 4 * r["pnl"]["meanStdError"]
    from scipy.stats import norm

    var99 = 100 - 100 * math.exp(0.08 + 0.2 * norm.ppf(0.01))
    assert abs(r["risk"]["0.99"]["var"] - var99) < 4 * r["risk"]["0.99"]["varStdError"]
    assert portfolio(s, [1.0], 100.0) == r


def test_risk_neutral_option_price_and_correlation() -> None:
    s = SimSpec("gbm", paths=200_000, steps=1, dt=0.25, mu=[0.065], sigma=[0.2], seed=2)
    res = strategy(s, 100, [SimLeg("CE", 1, 0.0, 100, 91.25, 0.2)], 91.25, r=0.065)
    bs = price(OptionInput("bsm", 100, 100, 0.25, 0.065, 0.2, "CE"))
    assert abs(res["pnl"]["mean"] * math.exp(-0.065 * 0.25) - bs) < 4 * res["pnl"]["meanStdError"]
    lr = simulate_log_returns(SimSpec("gbm", paths=50_000, steps=4, mu=[0, 0], sigma=[0.2, 0.3], corr=[[1, 0.6], [0.6, 1]], seed=3))
    assert np.corrcoef(lr.reshape(-1, 2).T)[0, 1] == pytest.approx(0.6, abs=0.01)
    with pytest.raises(ValueError):
        simulate_log_returns(SimSpec("gbm", sigma=[0.2, 0.2], corr=[[1, 2], [2, 1]]))


def test_bootstrap_gaps_and_strategy_repricing() -> None:
    h = np.random.default_rng(0).normal(0.0005, 0.01, size=(500, 1))
    lr = simulate_log_returns(SimSpec("bootstrap", paths=100, steps=10, history=h.tolist(), seed=4))
    assert np.all(np.isin(np.round(lr, 12), np.round(np.log1p(h[:, 0]), 12)))  # only observed returns
    blk = simulate_log_returns(SimSpec("blockBootstrap", paths=20, steps=10, history=h.tolist(), block=5, seed=4))
    lh = np.log1p(h[:, 0])
    i0 = int(np.where(np.isclose(lh, blk[0, 0, 0]))[0][0])
    assert np.allclose(blk[0, :5, 0], lh[[(i0 + j) % len(lh) for j in range(5)]])  # consecutive within a block
    g = simulate_log_returns(SimSpec("gbm", paths=1000, steps=1, mu=[0], sigma=[0.0], gaps=[(-0.1, 1.0)], seed=5))
    assert np.allclose(g[:, 0, 0], math.log(0.9))
    # Short strangle under a 10% gap down: every path loses on the put.
    r = strategy(SimSpec("gbm", paths=2000, steps=1, mu=[0], sigma=[0.0001], gaps=[(-0.1, 1.0)], seed=6), 100, [SimLeg("PE", -1, 1.0, 95, 7, 0.2), SimLeg("CE", -1, 1.0, 105, 7, 0.2)], 7)
    assert r["pnl"]["p99"] < 0 and r["probabilityOfProfit"] == 0


def test_strategy_simulation_spans_the_horizon_and_settles_at_expiry() -> None:
    """Review findings: the path must span horizonDays, and legs expiring earlier settle at their own expiry."""
    r = strategy(SimSpec("gbm", paths=20000, steps=21, mu=[0.0], sigma=[0.2], seed=8), 100, [SimLeg("FUT", 1, 100.0)], 7)
    assert r["dt"] == pytest.approx(7 / 365 / 21)
    sd = r["underlyingAtHorizon"]["sd"]
    assert sd == pytest.approx(100 * 0.2 * math.sqrt(7 / 365), rel=0.05)  # one week of variation, not 21 trading days
    # Deterministic 10% growth: a one-day ATM call settles at S(1 day) − K ≈ 0.0274, not at the one-year price.
    r = strategy(SimSpec("gbm", paths=100, steps=365, mu=[0.1], sigma=[0.0], seed=1), 100, [SimLeg("CE", 1, 0.0, 100, 1, 0.2)], 365)
    assert r["pnl"]["mean"] == pytest.approx(100 * math.expm1(0.1 / 365), rel=1e-9)
    h = np.random.default_rng(0).normal(0, 0.01, size=(300, 1)).tolist()
    with pytest.raises(ValueError, match="steps"):
        strategy(SimSpec("bootstrap", paths=100, steps=21, history=h), 100, [SimLeg("FUT", 1, 100.0)], 7)
    ok = strategy(SimSpec("bootstrap", paths=100, steps=5, history=h), 100, [SimLeg("FUT", 1, 100.0)], 7)
    assert ok["horizonDays"] == 7


def test_min_expected_shortfall_handles_long_histories() -> None:
    """Review finding: the LP had one dense T × T block; at the 20,000-row limit it must stay sparse."""
    x = np.random.default_rng(3).normal(0.0004, 0.01, size=(20000, 3))
    r = popt(PortfolioSpec(x.tolist(), "minExpectedShortfall"))
    assert r["status"] == "OPTIMAL" and sum(r["weights"].values()) == pytest.approx(1)


# --- API -----------------------------------------------------------------------------------------------------


def test_quant_routes(client: TestClient) -> None:
    pos = {"kind": "CE", "underlying": "NIFTY", "spot": 24000, "lots": 1, "lotSize": 75, "strike": 24000, "days": 30, "sigma": 0.15}
    x = _returns(3, 120).tolist()
    calls = [
        ("/v1/options/positions", {"positions": [pos]}),
        ("/v1/options/scenarios", {"positions": [pos]}),
        (
            "/v1/strategy/optimize",
            {
                "spot": 24000,
                "lotSize": 75,
                "contracts": [{"id": c.id, "right": c.right, "strike": c.strike, "days": c.days, "bid": c.bid, "ask": c.ask, "iv": c.iv, "oi": c.oi} for c in _chain()],
                "targets": [{"price": 24500, "minPnl": 1}],
            },
        ),
        ("/v1/portfolio/covariance", {"returns": x}),
        ("/v1/portfolio/optimize", {"returns": x, "objective": "riskParity"}),
        ("/v1/simulation/portfolio", {"weights": [1.0], "sigma": [0.2], "paths": 1000}),
        ("/v1/simulation/strategy", {"spot": 100, "sigma": [0.2], "paths": 1000, "horizonDays": 7, "legs": [{"kind": "CE", "qty": 1, "entry": 2, "strike": 100, "days": 30, "sigma": 0.2}]}),
    ]
    for path, body in calls:
        assert client.post(path, json=body).status_code == 401
        res = client.post(path, json=body, headers=AUTH)
        assert res.status_code == 200, (path, res.text)
        assert res.json()["provenance"]["engine"] == "python-quant"
    price_res = client.post(
        "/v1/options/price", json={"contracts": [{"underlying": 1000, "strike": 1000, "days": 90, "right": "CE", "sigma": 0.25, "r": 0.07, "dividends": [{"days": 10, "amount": 20}]}]}, headers=AUTH
    ).json()
    item = price_res["results"][0]
    assert item["dividends"]["presentValue"] > 0 and "ultima" in item["greeks"] and "epsilon" in item["greeks"]
    assert client.post("/v1/strategy/optimize", json={"spot": 1, "lotSize": 1, "contracts": [{"id": "a", "right": "CE", "strike": 1, "days": 1}], "objective": "targetDelta"}, headers=AUTH).status_code == 400
    assert client.post("/v1/portfolio/optimize", json={"returns": [[0.01, 0.02]]}, headers=AUTH).status_code == 400
    assert client.post("/v1/simulation/portfolio", json={"weights": [1.0], "paths": 1000}, headers=AUTH).status_code == 400  # gbm without sigma


def test_simulation_strategy_route_aligns_the_horizon(client: TestClient) -> None:
    leg = [{"kind": "FUT", "qty": 1, "entry": 100}]
    bad = client.post("/v1/simulation/strategy", json={"spot": 100, "sigma": [0.2], "paths": 1000, "horizonDays": 7, "dt": 1 / 252, "legs": leg}, headers=AUTH)
    assert bad.status_code == 400 and "dt" in bad.json()["error"]["message"]
    hist = [[v] for v in np.random.default_rng(1).normal(0, 0.01, 200).tolist()]
    ok = client.post("/v1/simulation/strategy", json={"method": "bootstrap", "history": hist, "spot": 100, "paths": 1000, "horizonDays": 7, "legs": leg}, headers=AUTH)
    assert ok.status_code == 200 and ok.json()["result"]["steps"] == 5  # derived: 7 calendar days ≈ 5 trading periods


def test_reward_risk_considers_the_ends_of_the_reward_range() -> None:
    """Review finding: with every strike outside the reward range, maxRewardRisk found no candidate price."""
    calls = [Contract("C130", "CE", 130.0, 7, 1.0, 1.1, 0.2, 1e6), Contract("C140", "CE", 140.0, 7, 0.1, 0.2, 0.2, 1e6)]
    r = sopt(Spec(100, 1, calls, "maxRewardRisk", max_lots=1))
    assert r["status"] == "OPTIMAL"
    assert r["maxProfit"] == pytest.approx(0.8) and r["maxLoss"] == pytest.approx(9.2)  # the bear call spread


def test_scenarios_move_dividend_dates_forward() -> None:
    """Review finding: days forward shortened the maturity but left ex-dates where they were."""
    p = Position("CE", "X", 100.0, 1, 1, strike=100.0, days=12, sigma=0.2, r=0.065, dividends=(Dividend(10, 5.0),))
    res = scenarios([p], [0.0], [0.0], [5.0])
    # Five days on, the dividend is 5 days away and still before the 7-day expiry.
    moved = Position("CE", "X", 100.0, 1, 1, strike=100.0, days=7, sigma=0.2, r=0.065, dividends=(Dividend(5, 5.0),))
    assert res["scenarios"][0]["pnl"] == pytest.approx(moved.value_per_unit() - p.value_per_unit(), abs=1e-12)
    assert res["scenarios"][0]["pnl"] == pytest.approx(-0.105, abs=0.01)
    # Past the ex-date the dividend drops out (the scenario spot is then ex-dividend).
    past = scenarios([p], [0.0], [0.0], [11.0])["scenarios"][0]["pnl"]
    plain = Position("CE", "X", 100.0, 1, 1, strike=100.0, days=1, sigma=0.2, r=0.065)
    assert past == pytest.approx(plain.value_per_unit() - p.value_per_unit(), abs=1e-12)


def test_simulation_bounds_assets_before_allocating(client: TestClient) -> None:
    """Review finding: 50,000 sigmas with 100 paths × 1 step passed the cell limit and allocated a 50,000² matrix."""
    with pytest.raises(ValueError, match="assets"):
        simulate_log_returns(SimSpec("gbm", paths=100, steps=1, sigma=[0.2] * 50_000))
    with pytest.raises(ValueError, match="weight"):  # wrong weights are refused before any simulation
        portfolio(SimSpec("gbm", paths=100, steps=1, sigma=[0.2] * 3), [1.0])
    with pytest.raises(ValueError, match="one underlying"):
        strategy(SimSpec("gbm", paths=100, steps=1, sigma=[0.2, 0.2]), 100, [SimLeg("FUT", 1, 100.0)], 7)
    big = client.post("/v1/simulation/portfolio", json={"sigma": [0.2] * 5000, "weights": [1.0], "paths": 100, "steps": 1}, headers=AUTH)
    assert big.status_code == 422


def test_breakeven_beyond_the_last_strike() -> None:
    """Review finding: a long 130 call (premium 5) has its breakeven at 135, beyond every grid knot."""
    r = sopt(Spec(100, 1, [Contract("C130", "CE", 130.0, 7, 4.0, 5.0, 0.5, 1e6)], "maxScenario", max_lots=1, scenarios=[Scenario(50.0)]))
    assert r["legs"][0]["side"] == "BUY"
    assert r["breakevens"] == [pytest.approx(135.0)]


def test_unavailable_es_std_error_is_json_null(client: TestClient) -> None:
    # 100 paths at 99% leave a single tail observation: no ES standard error can be estimated.
    r = client.post("/v1/simulation/portfolio", json={"weights": [1.0], "sigma": [0.2], "paths": 100, "seed": 1}, headers=AUTH)
    assert r.status_code == 200, r.text
    risk = r.json()["result"]["risk"]["0.99"]
    assert risk["esStdError"] is None
    assert math.isfinite(risk["es"])
    from app.simulation.montecarlo import _var_es_se

    direct = _var_es_se(np.random.default_rng(1).normal(size=100), 0.99)
    assert direct["esStdError"] is None  # None at the source, not NaN


def test_duplicate_asset_names_rejected(client: TestClient) -> None:
    rng = np.random.default_rng(3)
    x = rng.normal(0, 0.01, size=(120, 2)).tolist()
    with pytest.raises(ValueError, match="unique"):
        popt(PortfolioSpec(returns=x, names=["A", "A"]))
    with pytest.raises(ValueError, match="unique"):
        covariance(x, names=["A", "A"])
    assert client.post("/v1/portfolio/optimize", json={"returns": x, "names": ["A", "A"]}, headers=AUTH).status_code == 400
    assert client.post("/v1/portfolio/covariance", json={"returns": x, "names": ["A", "A"]}, headers=AUTH).status_code == 400


def test_futures_notional_is_not_upfront_cash() -> None:
    """Review finding: a short future's quoted price was counted as cash received, offsetting margin and premium."""
    cs = [Contract("C100", "CE", 100.0, 7, 4.0, 5.0, 0.2, 1e6), Contract("FUT", "FUT", 0.0, 7, 100.0, 101.0, None, 1e6, margin_per_lot=20.0)]
    # Every two-leg combination needs at least 16 (short call credit 4 + margin 20) of capital.
    tight = sopt(Spec(100, 1, cs, "minMaxLoss", max_lots=1, min_legs=2, max_legs=2, max_capital=10.0))
    assert tight["status"] == "INFEASIBLE"
    ok = sopt(Spec(100, 1, cs, "minMaxLoss", max_lots=1, min_legs=2, max_legs=2, max_capital=30.0, greek_bounds={"delta": (None, 0.0)}))
    assert ok["netLots"] == {"C100": 1, "FUT": -1}
    assert ok["netPremium"] == pytest.approx(5.0)  # the call's ask only; the future pays no premium
    assert ok["capital"]["suppliedMargin"] == pytest.approx(20.0)
    assert ok["capital"]["total"] >= 25.0
    long_fut = sopt(Spec(100, 1, [cs[1]], "minMaxLoss", max_lots=1, min_legs=1, max_capital=200.0, greek_bounds={"delta": (0.5, None)}))
    assert long_fut["capital"]["suppliedMargin"] == pytest.approx(20.0)  # long futures are margined too


def test_out_of_range_target_is_not_a_reward_candidate() -> None:
    """Review finding: a target outside the reward range became a maximum-reward price, advertising a ratio for
    a spread that loses throughout the range."""
    cs = [Contract("C130", "CE", 130.0, 7, 1.0, 1.1, 0.2, 1e6), Contract("C140", "CE", 140.0, 7, 0.1, 0.2, 0.2, 1e6)]
    res = sopt(Spec(100, 1, cs, "maxRewardRisk", max_lots=1, targets=[(200.0, 0.0)]))
    assert not (res.get("rewardRiskInRange") is not None and res["rewardRiskInRange"] < 0 and res["legs"])


def test_first_stage_time_limit_is_not_reported_optimal(monkeypatch: pytest.MonkeyPatch) -> None:
    """Review finding: a time-limited first stage was reported OPTIMAL when the second stage solved."""
    real = sopt_mod._Model.solve
    calls = {"n": 0}

    def solve(self: object, *a: object, **k: object) -> object:
        r = real(self, *a, **k)  # type: ignore[arg-type]
        calls["n"] += 1
        if calls["n"] == 1:
            r.status = 1  # the first stage stopped at its time limit with an incumbent
        return r

    monkeypatch.setattr(sopt_mod._Model, "solve", solve)
    cs = _chain()
    res = sopt(Spec(24000, 75, cs, "targetDelta", target=0.0, max_lots=2))
    assert calls["n"] == 2
    assert res["status"].startswith("FEASIBLE")


def test_portfolio_drawdown_includes_residual_cash() -> None:
    """Review finding: with weights summing below one, drawdowns ignored the cash and used a smaller base."""
    spec = SimSpec("bootstrap", paths=10, steps=1, history=[[-0.10]] * 30)
    out = portfolio(spec, [0.5], value=100.0)
    assert out["pnl"]["mean"] == pytest.approx(-5.0)
    assert out["maxDrawdown"]["mean"] == pytest.approx(0.05)


def test_future_expiring_before_horizon_settles_at_expiry() -> None:
    """Review finding: a future expiring before the horizon kept its exposure to the horizon."""
    spec = SimSpec("gbm", paths=100, steps=365, mu=[0.1], sigma=[0.0], seed=1)
    early = strategy(spec, 100, [SimLeg("FUT", 1, 100.0, days=1)], 365)
    assert early["pnl"]["mean"] == pytest.approx(100 * (math.exp(0.1 / 365) - 1), rel=1e-6)  # ≈ 0.027, not ≈ 10.5
    held = strategy(spec, 100, [SimLeg("FUT", 1, 100.0)], 365)  # no expiry given: held to the horizon
    assert held["pnl"]["mean"] == pytest.approx(100 * (math.exp(0.1) - 1), rel=1e-6)


def test_unknown_oi_is_excluded_under_a_participation_limit() -> None:
    """Review finding: a contract without open interest escaped the participation limit with the full lot cap."""
    c = Contract("C24000", "CE", 24000.0, 7, 100.0, 101.0, 0.15, None)
    res = sopt(Spec(24000, 75, [c], "targetDelta", target=1e6, max_lots=10, max_oi_participation=0.01))
    assert res["status"] == "NO ELIGIBLE CONTRACTS"
    assert "participation" in res["excluded"][0]["reason"]


def _mixed_expiry_spread() -> list[Contract]:
    t = 0.25 + 7 / 365
    c100 = price(OptionInput("bsm", 100, 100, t, 0.0, 0.4, "CE", 0.0))
    c110 = price(OptionInput("bsm", 100, 110, t, 0.0, 0.2, "CE", 0.0))
    return [
        Contract("P50", "PE", 50.0, 7, 0.05, 0.1, 0.3, 1e6),  # the near expiry sets a 7-day horizon
        Contract("C100", "CE", 100.0, 7 + 91.25, c100 - 0.05, c100 + 0.05, 0.4, 1e6),
        Contract("C110", "CE", 110.0, 7 + 91.25, c110 - 0.05, c110 + 0.05, 0.2, 1e6),
    ]


def test_mixed_expiry_reward_is_searched_on_the_whole_grid() -> None:
    """Review finding: with later expiries repriced by BSM the payoff is curved, and its maximum (near 122 here)
    lies between strikes; the ratio search only looked at strikes and the range ends."""
    spec = Spec(100, 1, _mixed_expiry_spread(), "maxRewardRisk", max_lots=1, min_legs=2, max_legs=2, reward_range_pct=50, r=0.0, q=0.0, greek_bounds={"delta": (0.0, None)})
    res = sopt(spec)
    assert res["netLots"] == {"C100": 1, "C110": -1}
    assert res["status"] == "OPTIMAL"
    ratio = float(next(x for x in res["notes"] if "Dinkelbach" in x).split("ratio ")[1].split(" ")[0])
    assert ratio == pytest.approx(res["rewardRiskInRange"], rel=1e-5)  # the solved ratio is the best on the grid (0.498, not 0.394)


def test_unproven_ratio_search_is_not_reported_optimal(monkeypatch: pytest.MonkeyPatch) -> None:
    """Review finding: a time-limited MILP inside the ratio search could still be reported OPTIMAL."""
    real = sopt_mod._Model.solve
    calls = {"n": 0}

    def solve(self: object, *a: object, **k: object) -> object:
        r = real(self, *a, **k)  # type: ignore[arg-type]
        calls["n"] += 1
        if calls["n"] == 1 and r.x is not None:
            r.status = 1  # the first candidate's MILP stops at its time limit (not the winning candidate)
        return r

    spec = Spec(24000, 75, _chain(), "maxRewardRisk", max_lots=2, max_legs=3)
    assert sopt(spec)["status"] == "OPTIMAL"
    monkeypatch.setattr(sopt_mod._Model, "solve", solve)
    res = sopt(Spec(24000, 75, _chain(), "maxRewardRisk", max_lots=2, max_legs=3))
    assert res["status"].startswith("FEASIBLE")


def test_block_bootstrap_does_not_allocate_beyond_the_horizon() -> None:
    """Review finding: block 250 with steps 1 built paths × 250 indices before slicing to one step."""
    import tracemalloc

    h = (np.random.default_rng(2).standard_normal((300, 1)) * 0.01).tolist()
    long_block = SimSpec("blockBootstrap", paths=20_000, steps=1, history=h, block=250, seed=4)
    short_block = SimSpec("blockBootstrap", paths=20_000, steps=1, history=h, block=1, seed=4)
    tracemalloc.start()
    a = simulate_log_returns(long_block)
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    assert peak < 5_000_000  # 20,000 × 250 int64 indices alone would be 40 MB
    assert np.array_equal(a, simulate_log_returns(short_block))  # same draws: a block is cut to the horizon


def test_leveraged_portfolio_drawdown_can_exceed_100_percent() -> None:
    """Review finding: clipping equity at zero capped drawdown at 100% while the P&L kept the full loss."""
    out = portfolio(SimSpec("bootstrap", paths=10, steps=1, history=[[-0.5]] * 30), [3.0], value=100.0)
    assert out["pnl"]["mean"] == pytest.approx(-150.0)
    assert out["maxDrawdown"]["mean"] == pytest.approx(1.5)


def test_es_standard_error_includes_quantile_estimation() -> None:
    """Review finding: the ES standard error ignored the error of estimating VaR from the same paths, so it understated
    the spread of ES across independent samples (≈ 0.037 reported against ≈ 0.054 observed)."""
    from app.simulation.montecarlo import _var_es_se

    rng = np.random.default_rng(0)
    runs = [_var_es_se(rng.standard_normal(2000), 0.95) for _ in range(400)]
    observed = float(np.std([r["es"] for r in runs]))
    reported = float(np.mean([r["esStdError"] for r in runs]))
    assert reported == pytest.approx(observed, rel=0.12)


def test_excluded_contract_does_not_set_the_horizon() -> None:
    """Review finding: an unquoted 1-day contract set a 1-day horizon, which then excluded a quoted 7-day call for
    lacking IV although that call is valued at its own expiry."""
    call = Contract("C100", "CE", 100.0, 7, 4.0, 5.0, None, 1e6)
    unquoted = Contract("C101-1d", "CE", 101.0, 1, None, None, None, 1e6)
    res = sopt(Spec(100, 1, [call, unquoted], "minMaxLoss", max_lots=1))
    assert res["status"] != "NO ELIGIBLE CONTRACTS"
    assert res["eligible"] == 1
    assert [e["id"] for e in res["excluded"]] == ["C101-1d"]
    assert res["evaluation"]["days"] == 7


def test_es_weights_ties_at_var() -> None:
    """Review finding: with an atom at VaR, averaging every loss ≥ VaR took a tail larger than 5% and understated ES."""
    h = [[0.0]] * 96 + [[-0.10]] * 4
    out = portfolio(SimSpec("bootstrap", paths=10_000, steps=1, history=h, seed=12345), [1.0], value=100.0)
    risk = out["risk"]["0.95"]
    p_loss = out["probabilityOfLoss"]  # share of paths that drew −10%
    assert risk["var"] == pytest.approx(0.0)
    assert risk["es"] == pytest.approx(10.0 * p_loss / 0.05, rel=1e-9)  # ≈ 7.8, not ≈ 0.4


def test_portfolio_es_matches_lp_objective_with_ties() -> None:
    """Review finding: the reported ES averaged every loss ≥ VaR, understating the worst-5% ES the LP minimises."""
    x = [[0.0, 0.0]] * 96 + [[-0.1, -0.2]] * 4
    r = popt(PortfolioSpec(x, "minExpectedShortfall", lower=[1.0, 0.0], upper=[1.0, 0.0], cov_method="sample"))
    assert r["historicalES"] == pytest.approx(0.08)  # 4 × 0.1 / 5, not 0.004
    from app.portfolio.optimize import _es

    rng = np.random.default_rng(3)
    p = rng.normal(0, 0.01, 1000)
    loss = np.sort(-p)[::-1]
    assert _es(p, 0.95)[1] == pytest.approx(loss[:50].mean())  # no ties: the plain worst-5% mean


def test_sector_bounds_without_sectors_rejected() -> None:
    """Review finding: sector bounds with no sector labels were skipped and the result reported OPTIMAL."""
    rng = np.random.default_rng(4)
    x = rng.normal(0.0005, 0.01, (200, 3)).tolist()
    with pytest.raises(ValueError, match="sector bounds need"):
        popt(PortfolioSpec(x, "minVariance", sector_bounds={"IT": (None, 0.3)}))


def test_es_uses_empirical_tail_boundary() -> None:
    """Review finding: with a non-integral α·n the interpolated quantile is not a tail boundary; ES exceeded max loss."""
    from app.simulation.montecarlo import _var_es_se

    r = _var_es_se(np.arange(100, dtype=float), 0.999)
    assert r["es"] == pytest.approx(99.0)  # the worst 0.1% of 100 paths is all at 99, not 99.891
    r = _var_es_se(np.arange(1000, dtype=float), 0.95)
    assert r["es"] == pytest.approx(np.arange(950, 1000).mean())  # integral α·n: the plain worst-5% mean


def test_unknown_vol_is_not_zero_vol_greeks() -> None:
    """Review finding: an option with no IV and none implied by its mid got zero-volatility Greeks (vega 0)."""
    # bid/ask 0.01/0.02 on an ATM 7-day call is below any BSM price for a positive vol: no IV can be implied.
    bad = Contract("C100", "CE", 100.0, 7, 0.01, 0.02, None, 1e6)
    good = Contract("P100", "PE", 100.0, 7, 1.0, 1.2, 0.2, 1e6)
    r = sopt(Spec(100, 1, [bad], "targetVega", target=0.0, max_lots=1))
    assert r["status"] == "NO ELIGIBLE CONTRACTS"
    assert "no implied volatility" in r["excluded"][0]["reason"]
    # Scenario repricing before expiry needs the volatility too (maxScenario, stress tests, minVolExposure).
    r = sopt(Spec(100, 1, [bad], "maxScenario", scenarios=[Scenario(0.0)], max_lots=1))
    assert r["status"] == "NO ELIGIBLE CONTRACTS"
    r = sopt(Spec(100, 1, [bad, good], "minMaxLoss", stress=[Scenario(-10.0)], max_stress_loss=1e6, max_lots=1))
    assert [e["id"] for e in r["excluded"]] == ["C100"]
    r = sopt(Spec(100, 1, [bad, good], "minMaxLoss", greek_bounds={"vega": (0.0, 0.0)}, max_lots=1))
    assert [e["id"] for e in r["excluded"]] == ["C100"]
    # A scenario at the expiry needs no volatility (intrinsic value): the contract stays tradable, but any Greek it
    # touches is unknown, not zero.
    r = sopt(Spec(100, 1, [bad], "maxScenario", scenarios=[Scenario(20.0, days_forward=7)], max_lots=1))
    assert r["legs"] and r["netGreeks"]["vega"] is None and r["netGreeks"]["delta"] is None


def test_failed_second_stage_is_not_reported_optimal(monkeypatch: pytest.MonkeyPatch) -> None:
    """Review finding: a second stage that found nothing fell back to the stage-1 result and still read OPTIMAL."""
    real = sopt_mod._Model.solve
    calls = {"n": 0}

    def solve(self: object, *a: object, **k: object) -> object:
        r = real(self, *a, **k)  # type: ignore[arg-type]
        calls["n"] += 1
        if calls["n"] == 2:  # the second stage stops at its time limit with no incumbent
            r.status, r.x = 1, None
        return r

    spec = Spec(24000, 75, _chain(), "targetDelta", target=0.0, max_lots=2, max_legs=3)
    assert sopt(spec)["status"] == "OPTIMAL"
    monkeypatch.setattr(sopt_mod._Model, "solve", solve)
    res = sopt(Spec(24000, 75, _chain(), "targetDelta", target=0.0, max_lots=2, max_legs=3))
    assert res["status"].startswith("FEASIBLE") and res["legs"]
    assert any("did not finish" in n_ for n_ in res["notes"])


def test_futures_greeks_follow_the_carry_model() -> None:
    """Review finding: a future was given delta 1 and theta 0 although it is valued as S·e^{(r−q)T} off the spot."""
    fut = Contract("FUT", "FUT", 0.0, 365, 106.0, 107.0, None, 1e6, margin_per_lot=20.0)
    spec = Spec(100, 1, [fut], "maxScenario", scenarios=[Scenario(10.0)], r=0.065, q=0.0, max_lots=1)
    r = sopt(spec)
    carry = math.exp(0.065)
    assert r["netGreeks"]["delta"] == pytest.approx(carry)  # ≈ 1.06716, not 1
    assert r["netGreeks"]["theta"] == pytest.approx(-0.065 * 100 * carry / 365)
    # A delta cap of 1.01 is no longer met by one long future.
    capped = sopt(Spec(100, 1, [fut], "maxScenario", scenarios=[Scenario(10.0)], r=0.065, q=0.0, max_lots=1, greek_bounds={"delta": (None, 1.01)}))
    assert not capped.get("legs")


def test_riskless_quotes_do_not_crash_the_ratio_search() -> None:
    """Review finding: quotes allowing a riskless spread made the reward-to-risk search divide by zero (HTTP 500)."""
    cs = [Contract("C90", "CE", 90.0, 7, 1.0, 2.0, 0.2, 1e6), Contract("C110", "CE", 110.0, 7, 3.0, 4.0, 0.2, 1e6)]
    r = sopt(Spec(100, 1, cs, "maxRewardRisk", max_lots=1))  # buy 90 at 2, sell 110 at 3: a credit that cannot lose
    assert r["status"] != "OPTIMAL"
    text = " ".join(r.get("notes", [])) + (r.get("note") or "")
    assert "riskless profit" in text
