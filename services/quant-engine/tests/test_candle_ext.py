"""B.17 TradestXPro candlestick detectors: hand-built bars for each rule, causality, neutral handling, API."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.patterns import candle_ext as ext
from app.patterns import candlestick as candle

from .conftest import AUTH, ohlcv

DS = Path(__file__).resolve().parents[1] / "validation" / "datasets"


def base(n: int = 12, start: float = 100.0, step: float = 0.0) -> list[tuple[float, float, float, float]]:
    """n quiet bars (body 1, range 2) drifting by `step` per bar, alternating colour."""
    out = []
    p = start
    for i in range(n):
        o, c = (p, p + 1) if i % 2 else (p + 1, p)
        out.append((o, max(o, c) + 0.5, min(o, c) - 0.5, c))
        p += step
    return out


def run(code: str, bars: list[tuple[float, float, float, float]]) -> np.ndarray:
    o, h, lo, c = (np.array(x, dtype=float) for x in zip(*bars, strict=True))
    return ext.run(code, o, h, lo, c)


def test_eleven_original_detectors_registered_and_distinct_from_talib() -> None:
    assert len(ext.DETECTORS) == 11
    assert not set(ext.DETECTORS) & candle.TALIB_CODES
    assert all(code.startswith("TXP") for code in ext.DETECTORS)
    assert {candle.KIND[c] for c in candle.PATTERNS} == {"reversal", "continuation", "indecision"}


def test_trailing_average_excludes_the_current_bar() -> None:
    x = np.array([1.0] * 10 + [100.0])
    m = ext._trailing_mean(x, 10)
    assert np.isnan(m[:10]).all() and m[10] == 1.0  # bar 10's own size is not in its average


def test_no_detection_without_history() -> None:
    bars = base(4) + [(100, 101, 95, 96), (96, 101.01, 95.5, 100.5)]
    for code in ext.DETECTORS:
        assert not run(code, bars).any(), code


def test_tweezer_top_and_bottom() -> None:
    up = base(12, 100, 0.5)
    top = up + [(106, 108.0, 105.8, 107.8), (107.6, 108.02, 106, 106.2)]  # white then black, highs 0.02 apart
    assert run("TXPTWEEZERS", top)[-1] == -100
    dn = base(12, 110, -0.5)
    bot = dn + [(104, 104.2, 102.0, 102.2), (102.4, 104, 101.99, 103.8)]
    assert run("TXPTWEEZERS", bot)[-1] == 100
    off = top[:-1] + [(107.6, 108.5, 106, 106.2)]  # highs 0.5 apart: more than 5% of the average range (2.0)
    assert run("TXPTWEEZERS", off)[-1] == 0


def test_windows_inside_outside_and_nr7() -> None:
    b = base(20)
    last_h, last_l = b[-1][1], b[-1][2]
    assert run("TXPWINDOW", b + [(last_h + 1, last_h + 2, last_h + 0.5, last_h + 1.5)])[-1] == 100
    assert run("TXPWINDOW", b + [(last_l - 1, last_l - 0.5, last_l - 2, last_l - 1.5)])[-1] == -100
    assert run("TXPINSIDEBAR", b + [(b[-1][0], last_h - 0.1, last_l + 0.1, b[-1][3])])[-1] == 100
    out = run("TXPOUTSIDEBAR", b + [(last_l, last_h + 0.5, last_l - 0.5, last_h + 0.2)])
    assert out[-1] == 100
    assert run("TXPOUTSIDEBAR", b + [(last_h, last_h + 0.5, last_l - 0.5, last_l - 0.2)])[-1] == -100
    mid = (last_h + last_l) / 2
    assert run("TXPNR7", b + [(mid, mid + 0.4, mid - 0.4, mid + 0.1)])[-1] == 100
    assert run("TXPNR7", b + [(mid, mid + 1.0, mid - 1.0, mid + 0.1)])[-1] == 0  # ties with the others: not narrowest


def test_stomach_tower_and_pan() -> None:
    dn = base(12, 110, -0.5)
    # long black bar (body 2.5 > avg 1), then a white bar opening and closing above its midpoint
    st = dn + [(105, 105.3, 102.2, 102.5), (104.0, 105, 103.8, 104.8)]
    assert run("TXPSTOMACH", st)[-1] == 100
    up = base(12, 100, 0.5)
    bs = up + [(106, 108.8, 105.8, 108.5), (107.0, 107.2, 105.8, 106.0)]
    assert run("TXPSTOMACH", bs)[-1] == -100
    b = base(12)
    tw = b + [(103, 103.2, 99.8, 100), (100.2, 100.6, 99.6, 100.4), (100.4, 100.7, 99.7, 100.3), (100.3, 100.8, 99.9, 100.5), (100.5, 103.6, 100.4, 103.4)]
    assert run("TXPTOWER", tw)[-1] == 100
    # fry pan: 8 small bodies forming a rounded base, then a white bar gapping above the last body
    levels = [101.0, 100.6, 100.2, 99.9, 99.8, 100.1, 100.5, 101.0]
    pan = b + [(v, v + 0.3, v - 0.25, v + 0.2) for v in levels] + [(101.5, 102.6, 101.4, 102.5)]
    assert run("TXPPAN", pan)[-1] == 100
    flat = b + [(100.0, 100.3, 99.75, 100.2)] * 8 + [(101.5, 102.6, 101.4, 102.5)]
    assert run("TXPPAN", flat)[-1] == 0, "no rounded base: the run must dip by at least one average body"


def test_new_price_lines_key_reversal_and_gapping_two() -> None:
    b = base(12)
    p = b[-1][3]
    run_up = [(p + i, p + i + 1.0, p + i - 0.5, p + i + 0.6) for i in range(1, 10)]
    sig = run("TXPNEWLINES", b + run_up)
    first = int(np.flatnonzero(sig)[0])
    assert sig[first] == -100 and (sig[first + 1 :] == 0).all(), "reported once, on the bar that completes eight"
    dn = base(20, 110, -0.5)
    lo_prev = min(x[2] for x in dn[-10:])
    kr = dn + [(dn[-1][3] - 0.2, dn[-1][3] + 0.1, lo_prev - 1, dn[-1][3] + 0.05)]
    assert run("TXPKEYREVERSAL", kr)[-1] == 100
    g = b + [(b[-1][2] - 1, b[-1][2] - 0.6, b[-1][2] - 2.4, b[-1][2] - 2.0), (b[-1][2] - 2.0, b[-1][2] - 1.8, b[-1][2] - 3.5, b[-1][2] - 3.2)]
    assert run("TXPGAPPING2", g)[-1] == -100


@pytest.mark.parametrize("code", sorted(ext.DETECTORS))
def test_original_detectors_have_no_look_ahead(code: str) -> None:
    data = json.loads((DS / "volatile.json").read_text())
    o, h, lo, c = (np.array(data[k], dtype=float) for k in ("open", "high", "low", "close"))
    full = ext.run(code, o, h, lo, c)
    hits = np.flatnonzero(full)
    for i in hits[:: max(1, len(hits) // 15)]:
        cut = ext.run(code, o[: i + 1], h[: i + 1], lo[: i + 1], c[: i + 1])
        assert cut[i] == full[i], f"{code} at {i} changes when later bars are removed"


def test_indecision_patterns_are_neutral_and_resolve_by_breakout() -> None:
    b = base(20)
    mid = (b[-1][1] + b[-1][2]) / 2
    bars = b + [(mid, mid + 0.4, mid - 0.4, mid + 0.05), (mid, mid + 2, mid - 0.2, mid + 1.5)]
    o, h, lo, c = (np.array(x, dtype=float) for x in zip(*bars, strict=True))
    r = candle.detect(o, h, lo, c, None, ["TXPNR7", "CDLDOJI"], 3, 1)
    nr = [x for x in r["detections"] if x["pattern"] == "TXPNR7"]
    assert nr and nr[0]["direction"] == "neutral" and nr[0]["status"] == "confirmed" and nr[0]["breakout"] == "bullish"
    assert nr[0]["type"] == "indecision" and nr[0]["source"] == "tradestxpro"
    assert all(x["direction"] == "neutral" for x in r["detections"] if x["pattern"] == "CDLDOJI"), "TA-Lib's +100 for a doji is not a bullish call"
    assert "avgAbsMovePct" in r["inSampleEvaluation"].get("TXPNR7", {"avgAbsMovePct": 0})


def test_api_accepts_original_codes(client: TestClient) -> None:
    r = client.post("/v1/patterns/candlestick", headers=AUTH, json={"data": ohlcv(300), "patterns": ["TXPTWEEZERS", "TXPNR7", "CDLENGULFING"]})
    assert r.status_code == 200
    res = r.json()["result"]
    assert res["patternsChecked"] == 3
    assert {d["source"] for d in res["detections"]} <= {"talib", "tradestxpro"}
