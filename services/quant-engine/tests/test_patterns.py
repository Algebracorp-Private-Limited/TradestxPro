"""Candlestick and chart patterns: detection on constructed shapes, no look-ahead, API."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.patterns import candlestick as candle
from app.patterns import chart

from .conftest import AUTH, ohlcv

DS = Path(__file__).resolve().parents[1] / "validation" / "datasets"


def _bars(closes: list[float], wick: float = 0.3, seed: int = 3) -> dict[str, np.ndarray]:
    """OHLC from closes, with varying wicks (equal neighbouring highs would make swing detection ambiguous)."""
    c = np.array(closes, dtype=float)
    o = np.concatenate([[c[0]], c[:-1]])
    r = np.random.default_rng(seed)
    return {"open": o, "high": np.maximum(o, c) + wick * r.uniform(0.5, 1.5, len(c)), "low": np.minimum(o, c) - wick * r.uniform(0.5, 1.5, len(c)), "close": c}


def test_sixty_one_candlestick_patterns_and_engulfing() -> None:
    assert len(candle.TALIB_CODES) == 61 and len(candle.PATTERNS) == 72
    # downtrend, then a small red candle and a large green candle that engulfs it
    o = np.array([110, 108, 106, 104, 102, 100, 99.0, 97.5])
    c = np.array([108, 106, 104, 102, 100, 99, 98.0, 100.5])
    h, lo = np.maximum(o, c) + 0.2, np.minimum(o, c) - 0.2
    r = candle.detect(o, h, lo, c, None, ["CDLENGULFING"], 3, 5)
    eng = [x for x in r["detections"] if x["bar"] == 7]
    assert eng and eng[0]["direction"] == "bullish" and eng[0]["status"] == "pending"
    assert "not a reliable trade signal" in r["disclaimer"]


def test_candlestick_confirmation_and_invalidation() -> None:
    d = _bars([100, 99, 98, 97, 96, 95, 96, 99, 100, 101], 0.2)
    d["open"][6], d["close"][6] = 94.6, 96.0  # make bar 6 a bullish engulfing of bar 5
    r = candle.detect(d["open"], d["high"], d["low"], d["close"], None, ["CDLENGULFING"], 3, 2)
    hit = [x for x in r["detections"] if x["bar"] == 6]
    assert hit and hit[0]["status"] == "confirmed" and hit[0]["statusBar"] == 7


def test_candlestick_detection_has_no_look_ahead() -> None:
    data = json.loads((DS / "volatile.json").read_text())
    o, h, lo, c = (np.array(data[k], dtype=float) for k in ("open", "high", "low", "close"))
    full = candle.detect(o, h, lo, c, None, None, 3, 5)["detections"]
    for det in full[:: max(1, len(full) // 25)]:
        i = det["bar"]
        cut = candle.detect(o[: i + 1], h[: i + 1], lo[: i + 1], c[: i + 1], None, [det["pattern"]], 3, 5)["detections"]
        assert any(x["bar"] == i and x["direction"] == det["direction"] for x in cut), det


def _path(points: list[tuple[int, float]], n: int, noise: float = 0.08, seed: int = 1) -> dict[str, np.ndarray]:
    xs, ys = zip(*points, strict=True)
    c = np.interp(np.arange(n), xs, ys) + np.random.default_rng(seed).normal(0, noise, n)
    return _bars(c.tolist(), 0.15)


def test_double_top_is_detected_and_confirmed() -> None:
    d = _path([(0, 100), (20, 120), (32, 108), (44, 120.5), (60, 95), (70, 94)], 71)
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=2, min_depth_pct=5)
    tops = [x for x in r["detections"] if x["pattern"] == "double top"]
    assert tops, r["counts"]
    t = tops[0]
    assert t["status"] == "confirmed" and t["confirmationLevel"] < 112 and t["target"] < t["confirmationLevel"]
    assert t["detectedAt"] >= max(p["bar"] for p in t["points"]) + 3, "reported only after the last swing is confirmed"


def test_head_and_shoulders_and_triangle() -> None:
    d = _path([(0, 100), (10, 112), (18, 104), (30, 122), (42, 104.5), (52, 112.5), (62, 98), (70, 96)], 71)
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=3, min_depth_pct=5)
    assert any(x["pattern"] == "head and shoulders" for x in r["detections"]), r["counts"]
    # ascending triangle: flat highs, rising lows, then a breakout
    d = _path([(0, 100), (8, 110), (16, 102), (24, 110.2), (32, 105), (40, 110.1), (48, 107.5), (55, 116)], 56)
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=2, min_depth_pct=2)
    assert any(x["pattern"] in ("ascending triangle", "rectangle") for x in r["detections"]), r["counts"]


@pytest.mark.parametrize("name", ["trend_up", "sideways", "volatile"])
def test_chart_patterns_have_no_look_ahead(name: str) -> None:
    data = json.loads((DS / f"{name}.json").read_text())
    h, lo, c = (np.array(data[k], dtype=float) for k in ("high", "low", "close"))
    full = chart.detect(h, lo, c, None)
    checked = 0
    for det in full["detections"]:
        if det["pattern"] in ("breakout and retest",):
            continue
        t = det["detectedAt"]
        cut = chart.detect(h[: t + 1], lo[: t + 1], c[: t + 1], None)
        same = [x for x in cut["detections"] if x["pattern"] == det["pattern"] and x["detectedAt"] == t]
        assert same, f"{det['pattern']} at {t} needs data after {t}"
        checked += 1
    assert checked >= 1


def test_pattern_api(client: TestClient) -> None:
    d = ohlcv(300)
    r = client.post("/v1/patterns/candlestick", headers=AUTH, json={"data": d})
    assert r.status_code == 200 and r.json()["result"]["patternsChecked"] == 72
    r = client.post("/v1/patterns/candlestick", headers=AUTH, json={"data": d, "patterns": ["NOPE"]})
    assert r.status_code == 400
    r = client.post("/v1/patterns/chart", headers=AUTH, json={"data": d, "swingBars": 3})
    assert r.status_code == 200 and "lookAhead" in r.json()["result"]["method"]
    lst = client.get("/v1/patterns", headers=AUTH).json()
    assert lst["candlestick"]["count"] == 72 and lst["candlestick"]["bySource"] == {"talib": 61, "tradestxpro": 11} and lst["chart"]["count"] == len(chart.SUPPORTED)
    bad = dict(d)
    bad["close"] = [None] + d["close"][1:]
    assert client.post("/v1/patterns/chart", headers=AUTH, json={"data": bad}).status_code == 400
    assert client.post("/v1/patterns/chart", json={"data": d}).status_code == 401


def test_replaced_swing_keeps_earlier_pattern() -> None:
    """Codex review: H=120, L=100, H=120 forms a double top even if a later H=130 replaces the second top."""
    from app.patterns.chart import detect

    # Zig-zag path with a small, filtered dip between the second top and the higher top.
    path = [100, 110, 120, 110, 100, 110, 120, 119, 118, 125, 130, 120, 110]
    closes: list[float] = []
    for a, b in zip(path, path[1:], strict=False):
        closes += list(np.linspace(a, b, 5, endpoint=False))
    closes.append(path[-1])
    c = np.array(closes)
    h, lo = c + 0.2, c - 0.2
    full = detect(h, lo, c, None, k=2, tolerance_pct=1, min_depth_pct=5, min_swing_pct=3)
    assert any(p["pattern"] == "double top" for p in full["detections"])
    # Same answer whether or not the later bars exist (no look-ahead), for the bars it covers.
    cut = int(np.argmax(c >= 129.9))
    part = detect(h[:cut], lo[:cut], c[:cut], None, k=2, tolerance_pct=1, min_depth_pct=5, min_swing_pct=3)
    early = {(p["pattern"], p["detectedAt"]) for p in part["detections"]}
    assert early <= {(p["pattern"], p["detectedAt"]) for p in full["detections"]}


def test_flag_not_removed_by_later_bars() -> None:
    """Codex review: a bull flag reported at bar 25 must survive appending bars after it."""
    from app.patterns.chart import detect

    base = list(np.linspace(100, 120, 21)) + [119.8, 119.6, 119.4, 119.2, 119.0]
    for extra in ([], [130.0] * 5, [119.0] * 8):
        c = np.array(base + extra)
        res = detect(c + 0.1, c - 0.1, c, None)
        flags = {(p["pattern"], p["detectedAt"]) for p in res["detections"] if "flag" in p["pattern"] or "pennant" in p["pattern"]}
        assert ("bull flag", 25) in flags, (extra, flags)


def test_rectangle_breaks_either_way() -> None:
    """Codex review: a rectangle (100-110) that breaks down is a confirmed bearish breakout, not an invalidated bullish one."""
    from app.patterns.chart import detect

    path = [105, 110, 100, 110, 100, 110, 100, 105]
    closes: list[float] = []
    for a, b in zip(path, path[1:], strict=False):
        closes += list(np.linspace(a, b, 6, endpoint=False))
    for tail, want in (([95.0] * 4, "bearish"), ([116.0] * 4, "bullish")):
        c = np.array(closes + [105.0, 105.0] + tail)
        res = detect(c + 0.2, c - 0.2, c, None, k=2, tolerance_pct=2, min_depth_pct=3, min_swing_pct=2)
        rects = [p for p in res["detections"] if p["pattern"] == "rectangle"]
        assert rects, res["counts"]
        last = rects[-1]
        assert last["status"] == "confirmed" and last["direction"] == want, last
        assert (last["target"] < 100) if want == "bearish" else (last["target"] > 110)


def test_status_follow_up_is_bounded() -> None:
    """Codex review: unresolved formations are followed for at most FOLLOW_BARS bars, then reported as expired."""
    from app.patterns.chart import FOLLOW_BARS, detect

    x = np.arange(3000)
    c = 105 + 4.5 * np.sin(x * 2 * np.pi / 20)  # range-bound: tops near 110, bottoms near 100, never breaks out
    res = detect(c + 0.4, c - 0.4, c, None, k=3, tolerance_pct=3, min_depth_pct=5, min_swing_pct=2)
    assert res["method"]["followBars"] == FOLLOW_BARS
    st = {p["status"] for p in res["detections"] if p["pattern"] in ("double top", "double bottom")}
    assert "expired" in st and "forming" in st


def test_failed_breakout_is_not_a_retest() -> None:
    """Codex review: swing high 110, breakout close 112, then a close of 100 (below the 106.7 invalidation),
    then a bar touching 109 and closing 112. The failed breakout must not be reported as a confirmed retest."""
    from app.patterns.chart import detect

    up = list(np.linspace(100, 110, 8)) + list(np.linspace(108, 100, 8)) + [101.0, 102.0, 103.0]
    c = np.array([*up, 112.0, 100.0, 112.0])
    h, lo = c + 0.3, c - 0.3
    lo[-1] = 109.0
    res = detect(h, lo, c, None, k=2, tolerance_pct=3, min_depth_pct=5, min_swing_pct=2)
    br = [p for p in res["detections"] if p["pattern"] == "breakout and retest" and p["points"][0]["price"] == pytest.approx(110.3)]
    assert br == [] or all(p["points"][1]["bar"] == len(c) - 1 for p in br), br
    # Without the failure bar, the same retest is confirmed.
    c2 = np.array([*up, 112.0, 111.0, 112.0])
    h2, lo2 = c2 + 0.3, c2 - 0.3
    lo2[-1] = 109.0
    res2 = detect(h2, lo2, c2, None, k=2, tolerance_pct=3, min_depth_pct=5, min_swing_pct=2)
    assert any(p["pattern"] == "breakout and retest" for p in res2["detections"]), res2["swings"]


def _cup(bottom: bool = True, v_shape: bool = False, seed: int = 1) -> dict[str, np.ndarray]:
    """Rise to a rim, a 50-bar base (parabolic, or V-shaped), the right rim, a shallow handle, a breakout."""
    x = np.linspace(-1, 1, 51)
    base = 120 - 18 * (1 - (np.abs(x) if v_shape else x * x))
    handle = np.concatenate([np.linspace(119.6, 114.5, 6), np.linspace(114.5, 119, 6)[1:]])
    c = np.concatenate([np.linspace(100, 120, 15), base[1:], handle, np.linspace(119.5, 128, 12)])
    if not bottom:
        c = 240 - c
    return _bars((c + np.random.default_rng(seed).normal(0, 0.08, len(c))).tolist(), 0.15)


def test_cup_and_handle_requires_a_rounded_base() -> None:
    d = _cup()
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=2, min_depth_pct=5)
    cups = [x for x in r["detections"] if x["pattern"] == "cup and handle"]
    assert len(cups) == 1, r["counts"]
    cup = cups[0]
    assert cup["direction"] == "bullish" and cup["status"] == "confirmed"
    assert cup["curvature"]["parabolaR2"] > 0.9 and cup["curvature"]["baseShare"] >= chart.ROUND_BASE_SHARE
    assert cup["handle"]["retracePct"] <= 50
    assert cup["target"] > cup["confirmationLevel"] > cup["invalidationLevel"]
    assert cup["detectedAt"] >= cup["points"][-1]["bar"] + 3, "reported only once the handle low is confirmed"
    assert any(x["pattern"] == "rounding bottom" for x in r["detections"])
    assert "cup and handle" in chart.SUPPORTED and r["notImplemented"] == []
    # the same depth and rims with a V-shaped base is a reversal, not a cup
    v = _cup(v_shape=True)
    r = chart.detect(v["high"], v["low"], v["close"], None, k=3, tolerance_pct=2, min_depth_pct=5)
    assert not [x for x in r["detections"] if x["pattern"] in ("cup and handle", "rounding bottom")], r["counts"]


def test_inverted_cup_and_handle() -> None:
    d = _cup(bottom=False)
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=2, min_depth_pct=5)
    inv = [x for x in r["detections"] if x["pattern"] == "inverted cup and handle"]
    assert len(inv) == 1 and inv[0]["direction"] == "bearish" and inv[0]["status"] == "confirmed", r["counts"]
    assert inv[0]["target"] < inv[0]["confirmationLevel"] < inv[0]["invalidationLevel"]
    assert any(x["pattern"] == "rounding top" for x in r["detections"])


def test_cup_and_handle_has_no_look_ahead() -> None:
    d = _cup()
    full = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=2, min_depth_pct=5)
    for det in [x for x in full["detections"] if x["pattern"] in ("cup and handle", "rounding bottom")]:
        t = det["detectedAt"]
        cut = chart.detect(d["high"][: t + 1], d["low"][: t + 1], d["close"][: t + 1], None, k=3, tolerance_pct=2, min_depth_pct=5)
        assert [x for x in cut["detections"] if x["pattern"] == det["pattern"] and x["detectedAt"] == t], det["pattern"]
        early = chart.detect(d["high"][:t], d["low"][:t], d["close"][:t], None, k=3, tolerance_pct=2, min_depth_pct=5)
        assert not [x for x in early["detections"] if x["pattern"] == det["pattern"]], "not known before its last swing is confirmed"


def test_broadening_formation_is_bidirectional() -> None:
    d = _path([(0, 100), (8, 104), (14, 98), (22, 107), (30, 95), (38, 110), (46, 92), (54, 91)], 55)
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=2, min_depth_pct=2)
    br = [x for x in r["detections"] if x["pattern"] == "broadening formation"]
    assert br, r["counts"]
    assert all(x["bidirectional"] for x in br)
    assert br[-1]["status"] == "confirmed" and br[-1]["direction"] == "bearish", "the lower boundary broke first"
