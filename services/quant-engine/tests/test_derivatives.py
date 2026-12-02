"""Derivatives and risk analytics: textbook values, identities, edge cases and the API."""

from __future__ import annotations

import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.derivatives import futures as fu
from app.derivatives import payoff as po
from app.derivatives import surface as sf
from app.derivatives.options import OptionInput, greeks, implied_vol, ncdf, parity_gap, price
from app.derivatives.risk import portfolio_greeks, var_es
from app.derivatives.volatility import garch11

from .conftest import AUTH


def opt(**kw: object) -> OptionInput:
    base: dict[str, object] = {"model": "bsm", "underlying": 42.0, "strike": 40.0, "t": 0.5, "r": 0.10, "sigma": 0.20, "right": "CE", "q": 0.0}
    base.update(kw)
    return OptionInput(**base)  # type: ignore[arg-type]


# ----------------------------------------------------------------------------- options
def test_hull_textbook_values() -> None:
    """Hull, Options, Futures and Other Derivatives, example 15.6: S=42, K=40, r=10%, σ=20%, T=0.5."""
    assert price(opt()) == pytest.approx(4.7594, abs=5e-5)
    assert price(opt(right="PE")) == pytest.approx(0.8086, abs=5e-5)


def test_put_call_parity_and_black76_identity() -> None:
    for q in (0.0, 0.03):
        c, p = price(opt(q=q)), price(opt(q=q, right="PE"))
        assert parity_gap(c, p, opt(q=q)) == pytest.approx(0.0, abs=1e-12)
    # Black-76 on F equals BSM on S with F = S·e^((r−q)T).
    s, t, r, q = 24000.0, 30 / 365, 0.065, 0.012
    f = s * math.exp((r - q) * t)
    for right in ("CE", "PE"):
        b = OptionInput("black76", f, 24500.0, t, r, 0.15, right)
        m = OptionInput("bsm", s, 24500.0, t, r, 0.15, right, q)
        assert price(b) == pytest.approx(price(m), rel=1e-12)
        assert greeks(b).vega == pytest.approx(greeks(m).vega, rel=1e-12)


def test_greeks_signs_and_scaling() -> None:
    gc, gp = greeks(opt()), greeks(opt(right="PE"))
    assert 0 < gc.delta < 1 and -1 < gp.delta < 0
    assert gc.delta - gp.delta == pytest.approx(1.0, abs=1e-12)  # q = 0
    assert gc.gamma == pytest.approx(gp.gamma) and gc.vega == pytest.approx(gp.vega)
    assert gc.theta < 0 and gc.vega > 0 and gc.rho > 0 > gp.rho
    # Vega per vol point: a 1-point move changes the price by about vega.
    up = price(opt(sigma=0.21)) - price(opt())
    assert up == pytest.approx(gc.vega, rel=2e-2)
    # Theta per calendar day.
    day = price(opt(t=0.5 - 1 / 365)) - price(opt())
    assert day == pytest.approx(gc.theta, rel=2e-2)


def test_expiry_and_zero_vol_limits() -> None:
    assert price(opt(t=0.0)) == pytest.approx(2.0)
    assert price(opt(t=0.0, right="PE")) == 0.0
    g = greeks(opt(t=0.0))
    assert g.delta == 1.0 and g.gamma == 0.0 and g.vega == 0.0
    assert price(opt(sigma=0.0)) == pytest.approx(42 - 40 * math.exp(-0.05))


def test_implied_vol_round_trip_and_bounds() -> None:
    for sig in (0.05, 0.2, 0.8, 2.5):
        for right in ("CE", "PE"):
            p = price(opt(sigma=sig, right=right))
            iv = implied_vol(p, opt(right=right))
            assert iv is not None and iv == pytest.approx(sig, abs=1e-9)
    assert implied_vol(1.5, opt()) is None  # below the discounted intrinsic value (≈ 3.95)
    assert implied_vol(50.0, opt()) is None  # above the spot
    assert implied_vol(1.0, opt(t=0.0)) is None
    with pytest.raises(ValueError):
        price(opt(underlying=-1.0))


def test_normal_cdf_is_double_precision() -> None:
    assert ncdf(0.0) == 0.5
    assert ncdf(-8.0) == pytest.approx(6.220960574271819e-16, rel=1e-12)
    assert ncdf(1.959963984540054) == pytest.approx(0.975, abs=1e-15)


# ----------------------------------------------------------------------------- futures
def test_futures_basis_carry_and_rollover() -> None:
    res = fu.analyze(24000.0, fu.Contract(24150.0, 30, 1_000_000), r=0.065, q=0.012, nxt=fu.Contract(24300.0, 58, 3_000_000))
    assert res["basis"] == pytest.approx(150.0)
    assert res["basisPct"] == pytest.approx(0.625)
    assert res["annualisedCarryPctSimple"] == pytest.approx(0.625 * 365 / 30)  # the app's figure
    assert res["impliedCarryPctContinuous"] == pytest.approx(math.log(24150 / 24000) / (30 / 365) * 100)
    assert res["fairValue"] == pytest.approx(24000 * math.exp(0.053 * 30 / 365))
    assert res["state"] == "contango"
    assert res["rolloverPct"] == pytest.approx(75.0)
    assert res["rollSpread"] == pytest.approx(150.0)
    with pytest.raises(ValueError):
        fu.analyze(24000.0, fu.Contract(24150.0, 30), nxt=fu.Contract(24300.0, 20))


def test_fair_value_with_discrete_dividends() -> None:
    fv = fu.fair_value(1000.0, 60, 0.07, dividends=[(20.0, 30)])
    assert fv == pytest.approx((1000 - 20 * math.exp(-0.07 * 30 / 365)) * math.exp(0.07 * 60 / 365))


# ----------------------------------------------------------------------------- payoff
def test_long_call_payoff() -> None:
    res = po.analyze([po.Leg("CE", 1, 100.0, 24000.0, 0.15)], 24000.0, 30 / 365, 0.065)
    assert res["breakevens"] == [pytest.approx(24100.0)]
    assert res["maxLoss"] == pytest.approx(-100.0) and res["unlimitedProfit"]
    # Probability of profit = P(S_T > breakeven) under the risk-neutral lognormal.
    t, sig = 30 / 365, 0.15
    d2 = (math.log(24000 / 24100) + (0.065 - 0.5 * sig * sig) * t) / (sig * math.sqrt(t))
    assert res["probabilityOfProfit"] == pytest.approx(ncdf(d2), abs=1e-12)
    assert res["greeks"]["delta"] == pytest.approx(greeks(OptionInput("bsm", 24000.0, 24000.0, t, 0.065, sig, "CE")).delta)


def test_spreads_and_short_straddle() -> None:
    bull = po.analyze([po.Leg("CE", 1, 300.0, 24000.0), po.Leg("CE", -1, 120.0, 24500.0)], 24000.0, 0.0, 0.065)
    assert bull["maxProfit"] == pytest.approx(500 - 180) and bull["maxLoss"] == pytest.approx(-180)
    assert bull["breakevens"] == [pytest.approx(24180.0)]
    straddle = po.analyze([po.Leg("CE", -1, 250.0, 24000.0), po.Leg("PE", -1, 240.0, 24000.0)], 24000.0, 0.0, 0.065)
    assert straddle["unlimitedLoss"] and straddle["maxProfit"] == pytest.approx(490.0)
    assert straddle["breakevens"] == [pytest.approx(23510.0), pytest.approx(24490.0)]
    put = po.analyze([po.Leg("PE", 1, 100.0, 1000.0)], 1000.0, 0.0, 0.065)
    assert put["maxProfit"] == pytest.approx(900.0) and not put["unlimitedProfit"]  # price floor at zero


# ----------------------------------------------------------------------------- surface
def _chain(f: float, t: float, r: float, sig: object) -> list[dict[str, float]]:
    rows = []
    for k in np.arange(f * 0.85, f * 1.15, f * 0.01):
        v = sig(math.log(k / f))  # type: ignore[operator]
        rows.append({"strike": float(k), "call": price(OptionInput("black76", f, float(k), t, r, v, "CE")), "put": price(OptionInput("black76", f, float(k), t, r, v, "PE"))})
    return rows


def test_smile_recovers_a_known_surface() -> None:
    f, t, r = 24150.0, 30 / 365, 0.065
    sm = sf.smile(_chain(f, t, r, lambda k: 0.18 - 0.10 * k + 0.40 * k * k), t, r, f * math.exp(-r * t))
    assert sm["forward"] == pytest.approx(f, rel=1e-12)
    assert sm["atmIv"] == pytest.approx(0.18, abs=1e-4)  # linear interpolation between strikes
    assert sm["rr25"] < 0 < sm["bf25"]  # downside skew, positive convexity
    assert sm["skewSlope"] == pytest.approx(-0.10, abs=0.02)
    assert sm["arbitrage"] == []


def test_arbitrage_checks() -> None:
    rows = [{"strike": 100.0, "call": 10.0, "put": 1.0}, {"strike": 110.0, "call": 9.0, "put": 2.0}, {"strike": 120.0, "call": 1.0, "put": 9.0}]
    assert any("convex" in x for x in sf.smile(rows, 0.1, 0.0, 105.0)["arbitrage"])
    ts = sf.term_structure([{"t": 0.1, "atmIv": 0.30}, {"t": 0.2, "atmIv": 0.18}])
    assert ts["arbitrage"] and ts["forwardVols"][0]["forwardVol"] is None
    ok = sf.term_structure([{"t": 0.1, "atmIv": 0.15}, {"t": 0.2, "atmIv": 0.17}])
    assert ok["forwardVols"][0]["forwardVol"] == pytest.approx(math.sqrt((0.17**2 * 0.2 - 0.15**2 * 0.1) / 0.1))
    assert ok["shape"].startswith("upward")


# ----------------------------------------------------------------------------- volatility and risk
def test_garch_recovers_parameters() -> None:
    rng = np.random.default_rng(3)
    n, w, a, b = 5000, 0.02, 0.08, 0.9
    e = np.zeros(n)
    s2 = w / (1 - a - b)
    for t in range(n):
        s2 = w + a * (e[t - 1] ** 2 if t else s2) + b * s2
        e[t] = math.sqrt(s2) * rng.standard_normal()
    res = garch11(e / 100)
    p = res["params"]
    assert p["alpha"] == pytest.approx(a, abs=0.02) and p["beta"] == pytest.approx(b, abs=0.03)
    assert 0 < res["persistence"] < 1 and len(res["forecastVolPct"]) == 10
    with pytest.raises(ValueError):
        garch11(np.zeros(50))


def test_var_and_es() -> None:
    rng = np.random.default_rng(1)
    r = rng.normal(0.0005, 0.01, 50_000)
    res = var_es(r, 0.99)
    assert res["parametricNormal"]["var"] == pytest.approx(-(0.0005 - 2.326348 * 0.01), rel=2e-2)
    assert res["historical"]["var"] == pytest.approx(res["parametricNormal"]["var"], rel=3e-2)
    assert res["historical"]["es"] > res["historical"]["var"]
    assert res["parametricNormal"]["es"] == pytest.approx(-(0.0005 - 0.01 * 2.665214), rel=2e-2)
    h10 = var_es(r, 0.99, horizon=10)
    assert h10["historical"]["var"] == pytest.approx(res["historical"]["var"] * math.sqrt(10))
    with pytest.raises(ValueError):
        var_es(r[:10])
    assert portfolio_greeks([{"qty": 50, "delta": 0.5}, {"qty": -50, "delta": 0.3}])["delta"] == pytest.approx(10.0)


# ----------------------------------------------------------------------------- API
def test_options_api(client: TestClient) -> None:
    body = {
        "contracts": [
            {"underlying": 42, "strike": 40, "days": 182.5, "r": 0.1, "right": "CE", "sigma": 0.2},
            {"underlying": 42, "strike": 40, "days": 182.5, "r": 0.1, "right": "CE", "premium": 4.7594},
            {"underlying": 42, "strike": 40, "days": 182.5, "right": "CE", "premium": 0.5},
        ]
    }
    r = client.post("/v1/options/price", json=body, headers=AUTH)
    assert r.status_code == 200, r.text
    res = r.json()["results"]
    assert res[0]["price"] == pytest.approx(4.7594, abs=5e-5) and "vanna" in res[0]["greeks"]
    assert res[1]["impliedVol"] == pytest.approx(0.2, abs=1e-4)
    assert res[2]["impliedVol"] is None and "error" in res[2]
    assert client.post("/v1/options/price", json={"contracts": []}, headers=AUTH).status_code == 422
    assert client.post("/v1/options/price", json=body).status_code == 401


def test_other_derivative_endpoints(client: TestClient) -> None:
    r = client.post("/v1/options/payoff", json={"legs": [{"kind": "CE", "qty": 1, "entry": 100, "strike": 24000, "sigma": 0.15}], "spot": 24000, "days": 30}, headers=AUTH)
    assert r.status_code == 200 and r.json()["result"]["breakevens"] == [pytest.approx(24100.0)]
    f, t, r_ = 24150.0, 30 / 365, 0.065
    rows = [{"strike": x["strike"], "call": x["call"], "put": x["put"]} for x in _chain(f, t, r_, lambda k: 0.18)]
    s = client.post("/v1/options/surface", json={"spot": f * math.exp(-r_ * t), "r": r_, "expiries": [{"days": 30, "rows": rows}]}, headers=AUTH)
    assert s.status_code == 200 and s.json()["result"]["smiles"][0]["atmIv"] == pytest.approx(0.18, abs=1e-9)
    fx = client.post("/v1/futures/analytics", json={"spot": 24000, "near": {"price": 24150, "days": 30}, "r": 0.065}, headers=AUTH)
    assert fx.status_code == 200 and fx.json()["result"]["basis"] == pytest.approx(150.0)
    rng = np.random.default_rng(2)
    v = client.post("/v1/risk/var", json={"returns": rng.normal(0, 0.01, 500).tolist()}, headers=AUTH)
    assert v.status_code == 200 and v.json()["result"]["historical"]["var"] > 0
    g = client.post("/v1/volatility/garch", json={"returns": rng.normal(0, 0.01, 50).tolist()}, headers=AUTH)
    assert g.status_code == 422  # fewer than 100 returns


def test_breakevens_outside_the_display_range() -> None:
    """Codex review: a long call at strike 100 bought for 80 breaks even at 180; a put for 80 at 20."""
    call = po.analyze([po.Leg("CE", 1, 80.0, 100.0, 0.3)], 100.0, 0.5, 0.0)
    assert call["breakevens"] == [pytest.approx(180.0)]
    assert 0 < call["probabilityOfProfit"] < 0.1
    put = po.analyze([po.Leg("PE", 1, 80.0, 100.0, 0.3)], 100.0, 0.5, 0.0)
    assert put["breakevens"] == [pytest.approx(20.0)]
    assert 0 < put["probabilityOfProfit"] < 0.1
    assert max(call["grid"]) >= 180.0 and min(put["grid"]) <= 20.0


def test_degenerate_inputs_are_rejected_not_500(client: TestClient) -> None:
    """Codex review: duplicate expiries (and, found in the same audit, duplicate strikes and flat returns)."""
    rows = [{"strike": 100.0, "call": 6.0, "put": 5.0}, {"strike": 105.0, "call": 3.5, "put": 7.4}]
    dup = client.post("/v1/options/surface", json={"spot": 100, "expiries": [{"days": 30, "rows": rows}, {"days": 30, "rows": rows}]}, headers=AUTH)
    assert dup.status_code == 422
    dk = client.post("/v1/options/surface", json={"spot": 100, "expiries": [{"days": 30, "rows": [rows[0], rows[0]]}]}, headers=AUTH)
    assert dk.status_code == 422
    with pytest.raises(ValueError):
        sf.term_structure([{"t": 0.1, "atmIv": 0.2}, {"t": 0.1, "atmIv": 0.2}])
    flat = client.post("/v1/risk/var", json={"returns": [0.001] * 100}, headers=AUTH)
    assert flat.status_code == 400
    g = client.post("/v1/volatility/garch", json={"returns": [0.0] * 200}, headers=AUTH)
    assert g.status_code == 400


def test_zero_volatility_keeps_carry_sensitivities() -> None:
    """Codex review: a deep-ITM call with σ = 0 and a year left still has theta and rho (equal to the σ → 0 limit)."""
    for model, right, kk in (("bsm", "CE", 100.0), ("bsm", "PE", 140.0), ("black76", "CE", 100.0), ("black76", "PE", 140.0)):
        z = greeks(OptionInput(model, 120.0, kk, 1.0, 0.1, 0.0, right, 0.02 if model == "bsm" else 0.0))  # type: ignore[arg-type]
        e = greeks(OptionInput(model, 120.0, kk, 1.0, 0.1, 1e-6, right, 0.02 if model == "bsm" else 0.0))  # type: ignore[arg-type]
        for k in ("delta", "theta", "rho"):
            assert getattr(z, k) == pytest.approx(getattr(e, k), rel=1e-9, abs=1e-12), (model, right, k)
    g = greeks(OptionInput("bsm", 120.0, 100.0, 1.0, 0.1, 0.0, "CE"))
    assert g.theta == pytest.approx(-0.0247901, abs=1e-7) and g.rho == pytest.approx(0.904837, abs=1e-6)
    assert greeks(OptionInput("bsm", 80.0, 100.0, 1.0, 0.1, 0.0, "CE")).rho == 0.0  # out of the money


def test_futures_leg_theta_and_rho() -> None:
    """Codex review: a long futures leg (S = 100, 1 year, r = 10%) has theta ≈ −0.030279/day and rho ≈ 1.105171."""
    res = po.analyze([po.Leg("FUT", 1, 100.0)], 100.0, 1.0, 0.1)
    assert res["greeks"]["theta"] == pytest.approx(-0.030279, abs=1e-6)
    assert res["greeks"]["rho"] == pytest.approx(1.105171, abs=1e-6)
    assert res["greeks"]["delta"] == pytest.approx(math.exp(0.1))
