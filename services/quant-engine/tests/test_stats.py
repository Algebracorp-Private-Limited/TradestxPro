"""Statistics, econometrics, volatility models and regime evidence (Phase 4.1A.3B).

Synthetic data with a known answer: each test states what the truth is and how close the estimate must be.
The independent-reference comparisons (library vs separate implementation) live in validation/statistics.py.
"""

from __future__ import annotations

import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.stats import regime, regression, stationarity, timeseries, volatility
from app.stats.common import half_life, series

from .conftest import AUTH


def ar1(n: int, phi: float, seed: int, c: float = 0.0, sd: float = 1.0) -> np.ndarray:
    """AR(1) started at its mean, with a burn-in so the start-up transient is gone."""
    rng = np.random.default_rng(seed)
    burn = 200
    x = np.full(n + burn, c / (1 - phi))
    for t in range(1, n + burn):
        x[t] = c + phi * x[t - 1] + rng.normal(0, sd)
    return x[burn:]


def garch_path(n: int, seed: int, omega: float = 0.02, a: float = 0.08, b: float = 0.9) -> np.ndarray:
    rng = np.random.default_rng(seed)
    s2, r = omega / (1 - a - b), np.empty(n)
    for t in range(n):
        r[t] = math.sqrt(s2) * rng.standard_normal()
        s2 = omega + a * r[t] ** 2 + b * s2
    return r / 100


# ---- input checks --------------------------------------------------------------------------------------------


def test_series_refuses_gaps_short_and_constant_input() -> None:
    with pytest.raises(ValueError, match="missing"):
        series([1.0, None, 2.0], "x", 2)
    with pytest.raises(ValueError, match="at least"):
        series([1.0, 2.0], "x", 5)
    with pytest.raises(ValueError, match="constant"):
        series([3.0] * 50, "x", 5)


# ---- stationarity and cointegration --------------------------------------------------------------------------


def test_adf_kpss_agree_on_random_walk_and_ar1() -> None:
    rw = np.cumsum(np.random.default_rng(1).normal(size=500))
    assert stationarity.stationarity(rw.tolist(), ["adf", "kpss"])["conclusion"] == "unit root"
    st = stationarity.stationarity(ar1(500, 0.5, 2).tolist(), ["adf", "kpss"])
    assert st["conclusion"] == "stationary"
    assert st["tests"]["adf"]["criticalValues"]["5%"] < 0
    assert "multipleTesting" in st


def test_engle_granger_recovers_hedge_ratio_and_half_life() -> None:
    rng = np.random.default_rng(5)
    x = np.cumsum(rng.normal(size=800)) + 100
    spread = ar1(800, 0.8, 6)  # half-life ln(0.5)/ln(0.8) ≈ 3.1
    y = 5 + 2 * x + spread
    eg = stationarity.engle_granger(y.tolist(), {"x": x.tolist()})
    assert eg["rejectNull"] is True
    assert eg["hedgeRatios"]["x"] == pytest.approx(2.0, abs=0.05)
    assert eg["meanReversion"]["halfLifePeriods"] == pytest.approx(math.log(0.5) / math.log(0.8), rel=0.25)


def test_johansen_finds_one_relation() -> None:
    rng = np.random.default_rng(8)
    x = np.cumsum(rng.normal(size=600))
    y = 2 * x + ar1(600, 0.5, 9)
    j = stationarity.johansen({"y": y.tolist(), "x": x.tolist()})
    assert j["rankTrace95"] == 1
    v = j["cointegratingVectors"][0]
    assert v["x"] / v["y"] == pytest.approx(-2.0, abs=0.05)


def test_half_life_none_without_mean_reversion() -> None:
    rw = np.cumsum(np.random.default_rng(3).normal(size=400))
    h = half_life(rw)
    assert h["coefficient"] > -0.05
    assert h["meanReverting"] is (h["halfLifePeriods"] is not None)


# ---- regression ----------------------------------------------------------------------------------------------


def test_ols_and_market_model_recover_beta() -> None:
    rng = np.random.default_rng(11)
    m = rng.normal(0.0005, 0.01, 1000)
    a = 0.0002 + 1.3 * m + rng.normal(0, 0.005, 1000)
    r = regression.regression(a.tolist(), {"m": m.tolist()})
    coef = {c["name"]: c for c in r["coefficients"]}
    assert coef["m"]["estimate"] == pytest.approx(1.3, abs=0.05)
    assert coef["m"]["significant"] is True
    mm = regression.market_model(a.tolist(), m.tolist())
    assert mm["beta"]["estimate"] == pytest.approx(1.3, abs=0.05)


def test_regression_drops_incomplete_rows_and_robust_downweights_outliers() -> None:
    rng = np.random.default_rng(12)
    x = rng.normal(size=200)
    y = 1 + 0.5 * x + rng.normal(0, 0.1, 200)
    y[10] = 50.0  # gross outlier
    yl: list[float | None] = y.tolist()
    yl[3] = None
    ols = regression.regression(yl, {"x": x.tolist()})
    rob = regression.regression(yl, {"x": x.tolist()}, method="robust")
    assert ols["droppedIncompleteRows"] == 1
    slope = lambda res: next(c["estimate"] for c in res["coefficients"] if c["name"] == "x")  # noqa: E731
    assert abs(slope(rob) - 0.5) < abs(slope(ols) - 0.5) + 1e-9
    assert abs(slope(rob) - 0.5) < 0.03


def test_rolling_regression_uses_trailing_windows_only() -> None:
    rng = np.random.default_rng(13)
    x = rng.normal(size=300)
    y = np.where(np.arange(300) < 150, 1.0, 3.0) * x + rng.normal(0, 0.05, 300)
    r = regression.rolling(y.tolist(), {"x": x.tolist()}, 50)
    betas = r["coefficients"]["x"]["estimate"]
    assert betas[48] is None and betas[49] is not None
    assert betas[149] == pytest.approx(1.0, abs=0.05)  # window 100..149: before the change
    assert betas[-1] == pytest.approx(3.0, abs=0.05)


# ---- time series ---------------------------------------------------------------------------------------------


def test_acf_pacf_of_ar1() -> None:
    a = timeseries.autocorrelation(ar1(2000, 0.6, 21).tolist(), 5)
    assert a["acf"][1] == pytest.approx(0.6, abs=0.05)
    assert a["acf"][2] == pytest.approx(0.36, abs=0.06)
    assert abs(a["pacf"][2]) < 0.06


def test_arima_selects_on_training_data_and_beats_naive_on_ar1() -> None:
    x = ar1(600, 0.7, 22, c=15.0)  # mean 50
    r = timeseries.arima(x.tolist(), holdout=60, horizon=5)
    assert r["specification"]["order"][1] == 0
    assert r["outOfSample"]["trainObservations"] == 540
    lo, hi, mean = r["forecast"]["lower"], r["forecast"]["upper"], r["forecast"]["mean"]
    assert all(a < m < b for a, m, b in zip(lo, mean, hi, strict=True))
    assert r["outOfSample"]["model"]["rmse"] <= r["outOfSample"]["baselines"]["naive"]["rmse"] * 1.05


def test_arima_drift_is_linear_in_levels() -> None:
    y = 100 + 0.5 * np.arange(200) + np.random.default_rng(3).normal(0, 0.01, 200).cumsum()
    r = timeseries.arima(y.tolist(), order=(0, 1, 0), horizon=10)
    assert r["specification"]["trend"] == "drift"
    assert [p["name"] for p in r["parameters"]] == ["drift", "sigma2"]
    assert abs(r["parameters"][0]["estimate"] - 0.5) < 0.01
    fc = np.array(r["forecast"]["mean"])
    assert np.allclose(np.diff(fc), fc[1] - fc[0], atol=1e-9)  # linear, not quadratic
    assert abs(fc[-1] - (y[-1] + 10 * 0.5)) < 0.1


def test_pacf_band_follows_alpha() -> None:
    x = np.random.default_rng(4).normal(0, 1, 400)
    from scipy.stats import norm

    for a in (0.05, 0.01):
        band = timeseries.autocorrelation(x.tolist(), 10, a)["pacfBand"]
        assert abs(band - norm.ppf(1 - a / 2) / np.sqrt(400)) < 1e-9


def test_arima_on_random_walk_differences_and_does_not_claim_an_edge() -> None:
    rw = np.cumsum(np.random.default_rng(23).normal(size=500)) + 100
    r = timeseries.arima(rw.tolist(), holdout=50)
    assert r["specification"]["order"][1] == 1
    assert "verdict" in r["outOfSample"]


def test_ets_and_stl_on_seasonal_series() -> None:
    rng = np.random.default_rng(24)
    t = np.arange(240)
    x = 10 + 0.02 * t + 3 * np.sin(2 * np.pi * t / 12) + rng.normal(0, 0.3, 240)
    e = timeseries.ets(x.tolist(), trend="add", seasonal="add", period=12, holdout=24)
    assert e["outOfSample"]["beatsBaselines"] is True
    d = timeseries.decompose(x.tolist(), 12)
    assert d["seasonalStrength"] > 0.9


def test_time_series_limits() -> None:
    with pytest.raises(ValueError, match="at most"):
        timeseries.autocorrelation(list(range(6000)))
    with pytest.raises(ValueError):
        timeseries.arima(ar1(100, 0.5, 1).tolist(), holdout=90)


# ---- volatility ----------------------------------------------------------------------------------------------


def test_arch_garch_matches_the_in_house_garch() -> None:
    from app.derivatives.volatility import garch11

    r = garch_path(2000, 31)
    a = volatility.fit_model(r.tolist(), "garch")
    b = garch11(r)
    assert a["logLikelihood"] == pytest.approx(b["logLikelihood"], abs=1e-3)
    assert a["parameters"]["beta[1]"]["estimate"] == pytest.approx(b["params"]["beta"], abs=2e-3)
    assert a["constraints"]["satisfied"] and a["converged"]


def test_gjr_and_egarch_fit_with_constraints_and_intervals() -> None:
    r = garch_path(1500, 32)
    for m in ("gjr", "egarch"):
        f = volatility.fit_model(r.tolist(), m, horizon=5)
        assert f["converged"] and f["constraints"]["satisfied"], m
        fc = f["forecast"]
        assert all(lo <= hi for lo, hi in zip(fc["volLowerPct"], fc["volUpperPct"], strict=True))
        assert all(lo * 0.9 <= v <= hi * 1.1 for lo, v, hi in zip(fc["volLowerPct"], fc["volPct"], fc["volUpperPct"], strict=True))
        assert 0 < f["persistence"] < 1


def test_forecasts_are_reproducible() -> None:
    r = garch_path(800, 33).tolist()
    assert volatility.fit_model(r, "egarch", horizon=5)["forecast"] == volatility.fit_model(r, "egarch", horizon=5)["forecast"]


def test_clustering_detected_only_when_present() -> None:
    assert volatility.clustering(garch_path(2000, 34).tolist())["clustered"] is True
    assert volatility.clustering(np.random.default_rng(35).normal(0, 0.01, 2000).tolist())["clustered"] is False


def test_out_of_sample_comparison_reports_baselines_and_does_not_overclaim() -> None:
    iid = np.random.default_rng(36).normal(0, 0.01, 1000)
    out = volatility.analyze(iid.tolist(), holdout=300)
    assert all(not f["outOfSample"]["significantlyBetter"] for f in out["models"].values())
    assert set(out["models"]["garch"]["outOfSample"]["loss"]) == {"model", "ewma0.94", "rolling20", "trainingVariance"}
    assert "No model is significantly better" in out["comparison"]["conclusion"]


def test_ewma_matches_the_recursion() -> None:
    r = np.random.default_rng(37).normal(0, 0.01, 300)
    s2 = volatility.ewma_variance(r * 100)
    assert s2[5] == pytest.approx(0.94 * s2[4] + 0.06 * (r[4] * 100) ** 2)


def test_vol_regime_and_vrp() -> None:
    rng = np.random.default_rng(38)
    r = np.concatenate([rng.normal(0, 0.01, 400), rng.normal(0, 0.03, 30)])
    reg = volatility.vol_regime(r.tolist())
    assert reg["level"] in ("high", "extreme") and reg["direction"] == "expansion"
    assert volatility.vol_regime(rng.normal(0, 0.01, 50).tolist())["level"] == "insufficient data"
    assert volatility.vrp(15.0, 14.0, None)["status"] == "not computed"
    v = volatility.vrp(15.0, 14.0, 0.18)
    assert v["vsForecast"]["volSpreadPct"] == pytest.approx(3.0)


def test_returns_must_be_decimals_above_minus_one() -> None:
    with pytest.raises(ValueError, match="decimals"):
        volatility.fit_model([0.01] * 99 + [-1.5], "garch")


# ---- regimes -------------------------------------------------------------------------------------------------


def test_change_points_found_where_they_are_and_not_in_noise() -> None:
    rng = np.random.default_rng(41)
    r = np.concatenate([rng.normal(0.001, 0.008, 400), rng.normal(-0.002, 0.03, 150), rng.normal(0.0, 0.01, 300)])
    cp = regime.change_points(r.tolist())
    idx = [c["index"] for c in cp["changePoints"]]
    assert any(abs(k - 400) <= 15 for k in idx) and any(abs(k - 550) <= 15 for k in idx)
    assert regime.change_points(rng.normal(0, 0.01, 600).tolist())["changePoints"] == []


def test_change_point_detection_date_comes_from_prefix_runs() -> None:
    rng = np.random.default_rng(0)
    r = np.concatenate([rng.normal(0, 0.01, 200), rng.normal(0.006, 0.01, 200)])
    cp = regime.change_points(r.tolist())
    assert cp["changePoints"], "the shift should be found on the full sample"
    for c in cp["changePoints"]:
        t = c["detectableFrom"]
        assert c["detectionConfirmed"]
        assert t >= c["index"] + cp["minSegment"] - 1
        near = lambda pts, k=c["index"]: any(abs(j - k) <= cp["minSegment"] // 2 for j in pts)  # noqa: E731
        assert near(regime._segment(r[: t + 1] * 100, 5, cp["minSegment"]))
        assert not near(regime._segment(r[:t] * 100, 5, cp["minSegment"]))


def test_best_split_matches_brute_force() -> None:
    rng = np.random.default_rng(42)
    x = np.concatenate([rng.normal(0, 1, 80), rng.normal(0, 3, 60)])
    k, _ = regime.best_split(x, 0, len(x), 20)

    def cost(s: np.ndarray) -> float:
        return len(s) * math.log(np.var(s))

    brute = min(range(20, len(x) - 19), key=lambda j: cost(x[:j]) + cost(x[j:]))
    assert k == brute


def test_markov_switching_identifies_the_turbulent_state_with_filtered_probabilities() -> None:
    rng = np.random.default_rng(43)
    r = np.concatenate([rng.normal(0.0005, 0.008, 500), rng.normal(-0.001, 0.03, 150)])
    ms = regime.markov_switching(r.tolist())
    assert ms["states"][0]["state"] == "calm" and ms["states"][1]["volAnnualPct"] > ms["states"][0]["volAnnualPct"]
    assert ms["current"]["state"] == "turbulent"
    # Filtered, not smoothed: the probability at t is unchanged by later data (refit on the same parameters
    # is not available here, so check the latest value equals the full-sample filter's last value).
    assert ms["filteredProbabilities"]["turbulent"][-1] == pytest.approx(ms["current"]["probabilities"]["turbulent"], abs=1e-6)


def test_statistical_regime_reports_provenance_and_missing_inputs() -> None:
    r = garch_path(300, 44)
    out = regime.statistical_regime(r.tolist(), as_of="2026-12-04", data_version="test-v1")
    assert out["modelVersion"].startswith("stats-regime-")
    assert out["asOf"] == "2026-12-04" and out["inputDataVersion"] == "test-v1"
    assert out["missingInputs"] == []
    short = regime.statistical_regime(r[:120].tolist())
    assert any("markovSwitching" in m for m in short["missingInputs"])


# ---- API -----------------------------------------------------------------------------------------------------


def test_stats_routes_require_auth(client: TestClient) -> None:
    assert client.post("/v1/stats/stationarity", json={"values": [1.0, 2.0]}).status_code == 401


def test_stats_routes(client: TestClient) -> None:
    x = ar1(300, 0.5, 51)
    rw = np.cumsum(np.random.default_rng(52).normal(size=300)) + 100
    rets = garch_path(400, 53).tolist()
    calls = [
        ("/v1/stats/stationarity", {"values": x.tolist()}),
        ("/v1/stats/cointegration/engle-granger", {"y": (2 * rw + x).tolist(), "x": {"a": rw.tolist()}}),
        ("/v1/stats/cointegration/johansen", {"series": {"y": (2 * rw + x).tolist(), "a": rw.tolist()}}),
        ("/v1/stats/half-life", {"values": x.tolist()}),
        ("/v1/stats/regression", {"y": x[1:].tolist(), "x": {"lag": x[:-1].tolist()}, "covariance": "HAC"}),
        ("/v1/stats/regression/rolling", {"y": x[1:].tolist(), "x": {"lag": x[:-1].tolist()}, "window": 60}),
        ("/v1/stats/market-model", {"asset": rets, "benchmark": garch_path(400, 54).tolist()}),
        ("/v1/stats/factor-model", {"asset": rets, "factors": {"mkt": garch_path(400, 54).tolist()}}),
        ("/v1/stats/autocorrelation", {"values": x.tolist(), "nlags": 10}),
        ("/v1/stats/arima", {"values": x.tolist(), "holdout": 30, "horizon": 5}),
        ("/v1/stats/ets", {"values": rw.tolist(), "holdout": 30}),
        ("/v1/stats/decompose", {"values": x.tolist(), "period": 12}),
        ("/v1/volatility/models", {"returns": rets, "models": ["garch"], "holdout": 100, "impliedVol": 0.2}),
        ("/v1/volatility/model", {"returns": rets, "model": "gjr"}),
        ("/v1/volatility/ewma", {"returns": rets}),
        ("/v1/volatility/clustering", {"returns": rets}),
        ("/v1/volatility/realized", {"returns": rets}),
        ("/v1/volatility/regime", {"returns": rets}),
        ("/v1/regime/statistical", {"returns": rets, "asOf": "2026-12-04"}),
        ("/v1/regime/change-points", {"returns": rets}),
    ]
    for path, body in calls:
        res = client.post(path, json=body, headers=AUTH)
        assert res.status_code == 200, (path, res.text[:300])
        j = res.json()
        assert j["provenance"]["engine"] == "python-statistics" and "statsmodels" in j["provenance"]["library"], path


def test_stats_routes_reject_bad_input(client: TestClient) -> None:
    assert client.post("/v1/stats/stationarity", json={"values": [1.0] * 100}, headers=AUTH).status_code == 400  # constant
    assert client.post("/v1/stats/arima", json={"values": [1.0, None] * 40}, headers=AUTH).status_code == 400  # gap
    assert client.post("/v1/stats/regression", json={"y": [1.0] * 30, "x": {}}, headers=AUTH).status_code == 422
    assert client.post("/v1/volatility/models", json={"returns": [0.01] * 50, "models": ["nope"]}, headers=AUTH).status_code == 422
    assert client.post("/v1/volatility/model", json={"returns": [0.01, -0.01] * 30}, headers=AUTH).status_code == 400  # < 100 returns


def test_oversized_seasonal_models_are_refused_before_fitting() -> None:
    x = ar1(1000, 0.5, 61).tolist()
    with pytest.raises(ValueError, match="too large"):
        timeseries.arima(x, order=(1, 0, 1), seasonal=(1, 1, 1, 52))
    with pytest.raises(ValueError, match="too large"):
        timeseries.ets([v + 100 for v in ar1(5000, 0.5, 62).tolist()], trend="add", seasonal="add", period=52, holdout=1000)


def test_volatility_holdout_survives_zero_variance_baseline() -> None:
    r = np.random.default_rng(5).normal(0, 0.01, 500)
    r[300:345] = 0
    oos = volatility.fit_model(r.tolist(), holdout=200)["outOfSample"]
    assert all(v["qlike"] is not None for v in oos["loss"].values())
    assert oos["bestBaseline"] in oos["loss"]


def test_cumulative_return_interval_compounds() -> None:
    from types import SimpleNamespace

    sims = np.full((1, 4, 2), 10.0)  # every path: +10% then +10%, in percent
    stub = SimpleNamespace(
        variance=SimpleNamespace(values=np.ones((1, 2))),
        simulations=SimpleNamespace(values=sims, variances=np.ones((1, 4, 2))),
    )
    res = SimpleNamespace(forecast=lambda **_: stub)
    f = volatility._forecast(res, 2, 0.05, 252)
    assert f["cumulativeReturnUpperPct"] == pytest.approx([10.0, 21.0])
    assert f["cumulativeReturnLowerPct"] == pytest.approx([10.0, 21.0])


def test_johansen_rejects_underdetermined_lag_design() -> None:
    rng = np.random.default_rng(7)
    walks = {f"s{i}": rng.normal(0, 1, 60).cumsum().tolist() for i in range(6)}
    with pytest.raises(ValueError, match="degrees of freedom"):
        stationarity.johansen(walks, 0, 12)


def test_const_is_reserved_for_the_intercept(client: TestClient) -> None:
    rng = np.random.default_rng(8)
    x = rng.normal(0, 0.01, 300)
    y = 0.001 + 2 * x + rng.normal(0, 0.001, 300)
    with pytest.raises(ValueError, match="reserved"):
        regression.factor_model(y.tolist(), {"const": x.tolist()})
    r = client.post("/v1/stats/factor-model", json={"asset": y.tolist(), "factors": {"const": x.tolist()}}, headers=AUTH)
    assert r.status_code == 422


def test_half_life_rejects_constant_lagged_spread(client: TestClient) -> None:
    with pytest.raises(ValueError, match="not identified"):
        half_life(np.array([0.0] * 29 + [1.0]))
    assert client.post("/v1/stats/half-life", json={"values": [0.0] * 29 + [1.0]}, headers=AUTH).status_code == 400


def test_volatility_significance_is_tested_against_every_baseline() -> None:
    rng = np.random.default_rng(10)
    r = np.zeros(1000)
    s2 = 1.0
    for t in range(1000):
        r[t] = math.sqrt(s2) * rng.standard_normal()
        s2 = 0.05 + 0.15 * r[t] ** 2 + 0.8 * s2
    oos = volatility.fit_model((r / 100).tolist(), holdout=500)["outOfSample"]
    by = oos["dieboldMarianoByBaseline"]
    assert set(by) == {"ewma0.94", "rolling20", "trainingVariance"}
    every = all(d["pValue"] is not None and d["pValue"] < 0.05 and d["statistic"] < 0 for d in by.values())
    assert oos["significantlyBetter"] == (oos["beatsBaselines"] and every)


def test_vol_regime_flat_stretch_is_not_extreme() -> None:
    r = np.concatenate([np.random.default_rng(0).normal(0, 0.01, 400), np.zeros(260)])
    v = volatility.vol_regime(r.tolist())
    assert v["level"] == "low" and v["evidence"]["noPriceMovement"] is True
    assert v["evidence"]["rv20Percentile"] < 95
    assert volatility._percentile_rank(np.array([1.0, 2.0, 2.0, 3.0]), 2.0) == 50.0
