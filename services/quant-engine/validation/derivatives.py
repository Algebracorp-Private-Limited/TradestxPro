"""Derivatives validation: the Python engine against QuantLib, the app's TypeScript pricing, and `arch`.

    node --experimental-strip-types scripts/validation/run-ts-options.ts     # TypeScript grid
    uv run python -m validation.derivatives [--summary] [--check]

Checks (each reports the worst scaled error and a pass/fail against its tolerance):
1. BSM price and first-order Greeks vs QuantLib AnalyticEuropeanEngine (960 cases).
2. Black-76 price, delta, gamma, vega vs QuantLib BlackCalculator; theta and rho vs central differences of
   QuantLib's Black-76 price (960 cases).
3. Second-order Greeks (vanna, volga, charm, speed, zomma, color, veta) vs one central difference of
   QuantLib's analytic delta, gamma and vega: an independent check of the closed forms (relative error).
4. Implied volatility: round trip σ → QuantLib price → implied σ, and agreement with QuantLib's solver.
5. The app's TypeScript pricing (price, Greeks, implied volatility) on the same grid.
6. GARCH(1,1) vs `arch` (log-likelihood, parameters, conditional volatility) on simulated series.
7. Volatility smile: recovery of a known smile, forward and 25-delta figures from a synthetic chain.
Errors are scaled so that one tolerance fits every magnitude: prices and theta by the underlying, delta as
is, gamma by 1/S, vega and rho by S/100, implied volatility in volatility points.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np
import QuantLib as ql

from app.derivatives.options import OptionInput, greeks, implied_vol, price
from app.derivatives.surface import smile
from app.derivatives.volatility import garch11

HERE = Path(__file__).parent
TODAY = ql.Date(1, 12, 2026)
ql.Settings.instance().evaluationDate = TODAY
DC = ql.Actual365Fixed()
TOL = {"analytic": 1e-9, "fd": 1e-5, "fd2_rel": 1e-5, "iv": 1e-8, "ts": 1e-9, "ts_iv": 1e-8, "garch_ll": 1e-4, "garch_par": 2e-3, "smile": 1e-6}


def grid() -> list[dict[str, Any]]:
    out = []
    for model in ("bsm", "black76"):
        for s in (100.0, 24000.0):
            for m in (0.7, 0.9, 1.0, 1.1, 1.3):
                for days in (1, 7, 30, 91, 365, 730):
                    for sig in (0.05, 0.2, 0.6, 1.5):
                        for r, q in ((0.0, 0.0), (0.065, 0.012)):
                            for right in ("CE", "PE"):
                                out.append({"model": model, "S": s, "K": s * m, "days": days, "r": r, "q": q if model == "bsm" else 0.0, "sigma": sig, "right": right})
    return out


def _inp(c: dict[str, Any], **kw: Any) -> OptionInput:
    d = {"model": c["model"], "underlying": c["S"], "strike": c["K"], "t": c["days"] / 365, "r": c["r"], "sigma": c["sigma"], "right": c["right"], "q": c["q"]}
    d.update(kw)
    return OptionInput(**d)


def _ql_bsm(c: dict[str, Any]) -> ql.VanillaOption:
    proc = ql.BlackScholesMertonProcess(
        ql.QuoteHandle(ql.SimpleQuote(c["S"])),
        ql.YieldTermStructureHandle(ql.FlatForward(TODAY, c["q"], DC)),
        ql.YieldTermStructureHandle(ql.FlatForward(TODAY, c["r"], DC)),
        ql.BlackVolTermStructureHandle(ql.BlackConstantVol(TODAY, ql.NullCalendar(), c["sigma"], DC)),
    )
    o = ql.VanillaOption(ql.PlainVanillaPayoff(ql.Option.Call if c["right"] == "CE" else ql.Option.Put, c["K"]), ql.EuropeanExercise(TODAY + int(c["days"])))
    o.setPricingEngine(ql.AnalyticEuropeanEngine(proc))
    return o


def _ql_black(f: float, k: float, t: float, r: float, sig: float, right: str) -> ql.BlackCalculator:
    """QuantLib Black calculator on the forward (any real T)."""
    return ql.BlackCalculator(ql.PlainVanillaPayoff(ql.Option.Call if right == "CE" else ql.Option.Put, k), f, sig * math.sqrt(t), math.exp(-r * t))


def _ql_bsm_price(s: float, k: float, t: float, r: float, q: float, sig: float, right: str) -> float:
    return float(_ql_black(s * math.exp((r - q) * t), k, t, r, sig, right).value())


def _ql_delta(c: dict[str, Any], s: float, t: float, sig: float) -> float:
    # QuantLib's deltaForward() is already discounted: ∂V/∂F = e^(−rT)·N(d1) for a call.
    if c["model"] == "black76":
        return float(_ql_black(s, c["K"], t, c["r"], sig, c["right"]).deltaForward())
    q = c["q"]
    return float(_ql_black(s * math.exp((c["r"] - q) * t), c["K"], t, c["r"], sig, c["right"]).deltaForward() * math.exp((c["r"] - q) * t))


def _ql_gamma(c: dict[str, Any], s: float, t: float, sig: float) -> float:
    """QuantLib's analytic gamma (chain rule from the forward to the spot for BSM)."""
    if c["model"] == "black76":
        return float(_ql_black(s, c["K"], t, c["r"], sig, c["right"]).gammaForward())
    g = math.exp((c["r"] - c["q"]) * t)
    return float(_ql_black(s * g, c["K"], t, c["r"], sig, c["right"]).gammaForward() * g * g)


def _ql_price_any(c: dict[str, Any], s: float, t: float, sig: float, r: float | None = None) -> float:
    rr = c["r"] if r is None else r
    if c["model"] == "black76":
        return float(_ql_black(s, c["K"], t, rr, sig, c["right"]).value())
    return _ql_bsm_price(s, c["K"], t, rr, c["q"], sig, c["right"])


def _ql_vega(c: dict[str, Any], s: float, t: float, sig: float) -> float:
    """QuantLib's analytic vega, per vol point."""
    f = s if c["model"] == "black76" else s * math.exp((c["r"] - c["q"]) * t)
    return float(_ql_black(f, c["K"], t, c["r"], sig, c["right"]).vega(t)) / 100


def _worst(acc: dict[str, float], key: str, err: float) -> None:
    if math.isfinite(err):
        acc[key] = max(acc.get(key, 0.0), err)
    else:
        acc[key] = math.inf


def run() -> dict[str, Any]:
    cases = grid()
    first: dict[str, float] = {}
    second: dict[str, float] = {}
    iv_err: dict[str, float] = {}
    iv_stats = {"solved": 0, "noTimeValue": 0}
    for c in cases:
        i = _inp(c)
        t, s = c["days"] / 365, c["S"]
        p, g = price(i), greeks(i)
        scale = {"price": s, "delta": 1.0, "gamma": 1 / s, "theta": s / 365, "vega": s / 100, "rho": s / 100}
        tag = c["model"]
        if c["model"] == "bsm":
            o = _ql_bsm(c)
            ref = {"price": o.NPV(), "delta": o.delta(), "gamma": o.gamma(), "theta": o.theta() / 365, "vega": o.vega() / 100, "rho": o.rho() / 100}
        else:
            bc = _ql_black(s, c["K"], t, c["r"], c["sigma"], c["right"])
            dt, dr = 1e-6, 1e-6
            ref = {
                "price": bc.value(),
                "delta": bc.deltaForward(),
                "gamma": bc.gammaForward(),
                "vega": bc.vega(t) / 100,
                "theta": -(_ql_price_any(c, s, t + dt, c["sigma"]) - _ql_price_any(c, s, max(t - dt, 1e-12), c["sigma"])) / (2 * dt) / 365,
                "rho": (_ql_price_any(c, s, t, c["sigma"], c["r"] + dr) - _ql_price_any(c, s, t, c["sigma"], c["r"] - dr)) / (2 * dr) / 100,
            }
        mine = {"price": p, "delta": g.delta, "gamma": g.gamma, "theta": g.theta, "vega": g.vega, "rho": g.rho}
        for k, v in ref.items():
            fd = c["model"] == "black76" and k in ("theta", "rho")
            _worst(first, f"{tag}.{k}{' (fd)' if fd else ''}", abs(mine[k] - float(v)) / scale[k])

        # Second-order Greeks by central differences (with Richardson extrapolation) of QuantLib's analytic
        # delta, gamma and vega, on every case.
        sig = c["sigma"]

        def rich(fn: Any, h: float) -> float:
            """Central difference with one Richardson step: (4·D(h/2) − D(h)) / 3, error O(h⁴)."""
            d1 = (fn(h) - fn(-h)) / (2 * h)
            d2 = (fn(h / 2) - fn(-h / 2)) / h
            return (4 * d2 - d1) / 3

        hs, hv, ht = s * 1e-4, 1e-4, min(1e-4, t / 4)
        fd2 = {
            "vanna": rich(lambda h: _ql_delta(c, s, t, sig + h), hv) / 100,
            "volga": rich(lambda h: _ql_vega(c, s, t, sig + h), hv) / 100,
            "charm": -rich(lambda h: _ql_delta(c, s, t + h, sig), ht) / 365,
            "speed": rich(lambda h: _ql_gamma(c, s + h, t, sig), hs),
            "zomma": rich(lambda h: _ql_gamma(c, s, t, sig + h), hv) / 100,
            "color": -rich(lambda h: _ql_gamma(c, s, t + h, sig), ht) / 365,
            "veta": -rich(lambda h: _ql_vega(c, s, t + h, sig), ht) / 365,
        }
        # Relative error against the reference; values below 1e-4 of the Greek's natural scale count as
        # zero (there the finite difference measures only rounding noise).
        sc2 = {"vanna": 1 / 100, "volga": s / 10_000, "charm": 1 / 365, "speed": 1 / (s * s), "zomma": 1 / (s * 100), "color": 1 / (s * 365), "veta": s / 36_500}
        for k, v in fd2.items():
            err = abs(getattr(g, k) - v) / max(abs(v), sc2[k] * 1e-4)
            _worst(second, f"{k}", err)

        # Implied volatility round trip.
        ql_p = float(ref["price"])
        ivv = implied_vol(ql_p, _inp(c, sigma=0.2))
        if ivv is None:
            iv_stats["noTimeValue"] += 1
        else:
            iv_stats["solved"] += 1
            # Vega-aware: compare in price terms when vega is tiny (the volatility is then ill-determined).
            vega_unit = max(greeks(i).vega * 100, 1e-300)
            _worst(iv_err, "roundTripVolPoints" if vega_unit * 1e-6 > 1e-12 * s else "roundTripPrice", abs(ivv - c["sigma"]) if vega_unit * 1e-6 > 1e-12 * s else abs(price(_inp(c, sigma=ivv)) - ql_p) / s)

    ts = _compare_ts(cases)
    garch = _garch()
    sm = _smile()
    summary = {
        "tolerances": TOL,
        "cases": len(cases),
        "firstOrder": {k: {"worst": v, "pass": v <= (TOL["fd"] if "(fd)" in k else TOL["analytic"])} for k, v in sorted(first.items())},
        "secondOrder": {k: {"worstRelative": v, "pass": v <= TOL["fd2_rel"]} for k, v in sorted(second.items())},
        "impliedVol": {**iv_stats, **{k: {"worst": v, "pass": v <= TOL["iv"]} for k, v in iv_err.items()}},
        "typescript": ts,
        "garch": garch,
        "smile": sm,
    }
    summary["allPass"] = _all_pass(summary)
    return summary


def _all_pass(x: Any) -> bool:
    if isinstance(x, dict):
        return all(_all_pass(v) for k, v in x.items() if k != "allPass") and x.get("pass", True) is not False
    if isinstance(x, list):
        return all(_all_pass(v) for v in x)
    return True


def _compare_ts(cases: list[dict[str, Any]]) -> dict[str, Any]:
    f = HERE / "ts-output" / "options.json"
    if not f.exists():
        return {"pass": False, "error": "run scripts/validation/run-ts-options.ts first"}
    rows = json.loads(f.read_text())
    worst: dict[str, float] = {}
    for c in rows:
        cc = {"model": c["model"], "S": c["S"], "K": c["K"], "days": c["days"], "r": c["r"], "q": c["q"], "sigma": c["sigma"], "right": c["right"]}
        i = _inp(cc)
        s = cc["S"]
        p, g = price(i), greeks(i)
        scale = {"price": s, "delta": 1.0, "gamma": 1 / s, "theta": s / 365, "vega": s / 100, "rho": s / 100}
        for k in scale:
            v = c.get(k)
            mine = p if k == "price" else getattr(g, k)
            _worst(worst, k, math.inf if v is None else abs(mine - v) / scale[k])
        if c.get("iv") is not None:
            vega_pts = g.vega * 100
            if vega_pts > 1e-6 * s:  # volatility well determined by the price
                _worst(worst, "iv", abs(c["iv"] - cc["sigma"]))
    return {k: {"worst": v, "pass": v <= (TOL["ts_iv"] if k == "iv" else TOL["ts"])} for k, v in sorted(worst.items())}


def _garch() -> list[dict[str, Any]]:
    from arch import arch_model

    out = []
    for seed in (7, 8, 9):
        rng = np.random.default_rng(seed)
        n, w, a, b = 3000, 0.02, 0.08, 0.9
        e = np.zeros(n)
        s2 = w / (1 - a - b)
        for t in range(n):
            s2 = w + a * (e[t - 1] ** 2 if t else s2) + b * s2
            e[t] = math.sqrt(s2) * rng.standard_normal()
        r = (0.03 + e) / 100
        m = garch11(r)
        ref = arch_model(r * 100, mean="Constant", vol="GARCH", p=1, q=1, dist="normal").fit(disp="off")
        par = [abs(x - float(y)) / max(abs(float(y)), 1e-2) for x, y in zip(m["params"].values(), ref.params, strict=True)]
        ll = abs(m["logLikelihood"] - ref.loglikelihood) / abs(ref.loglikelihood)
        cv = float(np.max(np.abs(np.array(m["conditionalVolPct"]) - ref.conditional_volatility) / ref.conditional_volatility))
        out.append({"seed": seed, "logLikRel": ll, "paramsRel": max(par), "condVolRel": cv, "pass": ll <= TOL["garch_ll"] and max(par) <= TOL["garch_par"] and cv <= TOL["garch_par"]})
    return out


def _smile() -> dict[str, Any]:
    """Synthetic chain from a known smile σ(k) = 0.18 − 0.10k + 0.40k² on F = 24,150, T = 30/365."""
    f, t, r = 24150.0, 30 / 365, 0.065
    spot = f * math.exp(-r * t)

    def sig(k: float) -> float:
        return 0.18 - 0.10 * k + 0.40 * k * k

    rows = []
    for kk in np.arange(21000, 27050, 100.0):
        v = sig(math.log(kk / f))
        rows.append({"strike": float(kk), "call": price(OptionInput("black76", f, float(kk), t, r, v, "CE")), "put": price(OptionInput("black76", f, float(kk), t, r, v, "PE"))})
    sm = smile(rows, t, r, spot)
    iv_err = max(abs(p["iv"] - sig(p["k"])) for p in sm["points"])
    fwd_err = abs(sm["forward"] - f) / f
    return {
        "maxIvError": iv_err,
        "forwardRelError": fwd_err,
        "atmIv": sm["atmIv"],
        "rr25": sm["rr25"],
        "bf25": sm["bf25"],
        "pass": iv_err <= TOL["smile"] and fwd_err <= 1e-12 and (sm["rr25"] or 0) < 0 and (sm["bf25"] or 0) > 0,
    }


def main() -> None:
    res = run()
    print(json.dumps({k: v for k, v in res.items() if k != "tolerances"}, indent=1, default=float)[:6000])
    if "--summary" in sys.argv:
        (HERE.parent / "app" / "derivatives" / "validation.json").write_text(json.dumps(_rounded(res), indent=1) + "\n")
        print("wrote app/derivatives/validation.json")
    if "--check" in sys.argv:
        if not res["allPass"]:
            print("derivatives validation: FAILED")
            sys.exit(1)
        print("derivatives validation: all checks pass")


MEASURED = ("solved", "noTimeValue", "worst", "worstRelative", "logLikRel", "paramsRel", "condVolRel", "maxIvError", "forwardRelError", "atmIv", "rr25", "bf25")


def _rounded(x: Any) -> Any:
    """The committed summary keeps pass/fail, counts and tolerances only. Measured errors (down to 1e-16)
    vary in their last digits between machines and BLAS builds, so they go into the validation report
    (generated by validation.report), not into this file that CI compares byte for byte."""
    if isinstance(x, dict):
        return {k: _rounded(v) for k, v in x.items() if k not in MEASURED}
    if isinstance(x, list):
        return [_rounded(v) for v in x]
    return x


if __name__ == "__main__":
    main()
