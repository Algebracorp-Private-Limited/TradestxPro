"""B.18: harmonic patterns, diamond, Wolfe wave, islands and market structure on constructed shapes."""

from __future__ import annotations

import numpy as np
import pytest

from app.patterns import chart, harmonic
from app.patterns.chart import Swing


def path(pivots: list[float], step: int = 12, tail: float | None = None, noise: float = 0.03, seed: int = 4) -> dict[str, np.ndarray]:
    """Bars through the given pivot prices, `step` bars apart, plus a tail so the last pivot gets confirmed."""
    # a lead-in point: the first pivot needs bars on its left to become a swing
    pts = [pivots[0] + 0.4 * (pivots[1] - pivots[0])] + list(pivots) + ([tail] if tail is not None else [])
    xs = [i * step for i in range(len(pts))]
    n = xs[-1] + 1
    c = np.interp(np.arange(n), xs, pts) + np.random.default_rng(seed).normal(0, noise, n)
    o = np.concatenate([[c[0]], c[:-1]])
    r = np.random.default_rng(seed + 1)
    return {"high": np.maximum(o, c) + 0.05 * r.uniform(0.5, 1.5, n), "low": np.minimum(o, c) - 0.05 * r.uniform(0.5, 1.5, n), "close": c, "open": o}


def found(d: dict[str, np.ndarray], name: str, **kw: float) -> list[dict]:
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=kw.get("tol", 3.0), min_depth_pct=2, min_swing_pct=1)
    return [x for x in r["detections"] if x["pattern"] == name]


def xabcd(ab: float, bc: float, ad: float, bull: bool = True, x: float = 100.0, xa: float = 20.0) -> list[float]:
    """X, A, B, C, D from AB/XA, BC/AB and AD/XA (D's retracement of XA); CD/BC follows from these."""
    s = 1 if bull else -1
    a = x + s * xa
    b = a - s * ab * xa
    c = b + s * bc * abs(a - b)
    d = a - s * ad * xa
    return [x, a, b, c, d]


def test_supported_counts_and_names() -> None:
    assert len(chart.SUPPORTED) == len(set(chart.SUPPORTED)) == 42
    assert sum(1 for n in chart.SUPPORTED if n.endswith("(harmonic)")) == 10


@pytest.mark.parametrize(
    ("name", "ab", "bc", "ad"),
    [
        ("gartley (harmonic)", 0.618, 0.618, 0.786),  # CD/BC = 1.44
        ("bat (harmonic)", 0.45, 0.7, 0.886),  # CD/BC = 2.38
        ("butterfly (harmonic)", 0.786, 0.7, 1.27),  # CD/BC = 1.88
        ("crab (harmonic)", 0.5, 0.886, 1.618),  # CD/BC = 3.52
        ("deep crab (harmonic)", 0.886, 0.7, 1.618),  # CD/BC = 2.18
    ],
)
def test_xabcd_harmonics_bullish_and_bearish(name: str, ab: float, bc: float, ad: float) -> None:
    pv = xabcd(ab, bc, ad)
    # check the construction itself against the published window for D before testing detection
    r = harmonic._ratios(*(Swing(i, p, "LHLHL"[i], i) for i, p in enumerate(pv)))
    win = harmonic.HARMONICS[name.split(" (")[0]]
    assert all(harmonic._fits(r[k], w, 0.03) for k, w in win.items()), (name, r)
    bull = found(path(pv, tail=pv[-1] + 6), name)
    assert bull and bull[0]["direction"] == "bullish" and bull[0]["family"] == "harmonic", name
    det = bull[0]
    assert det["detectedAt"] >= det["points"][-1]["bar"] + 3, "reported only after D is confirmed"
    assert det["target"] > det["points"][-1]["price"] and det["invalidationLevel"] < det["points"][-1]["price"]
    bear_pv = xabcd(ab, bc, ad, bull=False, x=140)
    assert found(path(bear_pv, tail=bear_pv[-1] - 6), name)[0]["direction"] == "bearish"


def test_gartley_is_not_reported_when_d_overshoots() -> None:
    pv = xabcd(0.618, 0.618, 0.786)
    pv[-1] = 101.0  # AD/XA = 0.95: outside 0.786 ± 3%
    assert not found(path(pv, tail=108), "gartley (harmonic)")


def test_cypher_shark_and_ab_cd() -> None:
    # cypher: X 100, A 120, B 110 (0.5), C 125 (XC/XA 1.25), D = C − 0.786·25 = 105.35
    assert found(path([100, 120, 110, 125, 105.35], tail=112), "cypher (harmonic)")
    # AB=CD: A 120, B 110, C 116 (0.6), D 106 (CD = AB, CD/BC 1.67)
    abcd = found(path([120, 110, 116, 106], tail=112), "AB=CD (harmonic)")
    assert abcd and abcd[0]["ratios"]["CD_AB"] == pytest.approx(1.0, abs=0.03)
    # shark: BC/AB 1.3, CD 1.0 of XC: X 100, A 115, B 105, C 118, D 100
    assert found(path([100, 115, 105, 118, 100.0], tail=106), "shark (harmonic)")


def test_three_drives() -> None:
    # start 130; drive 1 to 120; retrace 0.7 → 127; extension 1.4 of that → 117.2; retrace 0.7 → 124.04; ext 1.4 → 114.1
    d1, c1 = 120.0, 127.0
    d2 = c1 - 1.4 * (c1 - d1)
    c2 = d2 + 0.7 * (c1 - d2)
    d3 = c2 - 1.4 * (c2 - d2)
    td = found(path([130, d1, c1, d2, c2, d3], tail=d3 + 6), "three drives (harmonic)")
    assert td and td[0]["direction"] == "bullish" and len(td[0]["points"]) == 6


def test_diamond_top_and_wolfe_wave() -> None:
    # advance, then H 120 / L 112 / H 124 / L 108 / H 121 / L 113: broadening then contracting
    dia = found(path([95, 120, 112, 124, 108, 121, 113, 116.5], tail=100), "diamond top")  # a bounce confirms the last low
    assert dia and dia[0]["direction"] == "bearish" and dia[0]["status"] == "confirmed"
    # bullish Wolfe: 1 L 110, 2 H 120, 3 L 106, 4 H 116 (inside 1–2), 5 L 101 (beyond the 1–3 line at bar 48: 102)
    w = found(path([110, 120, 106, 116, 101], tail=110), "wolfe wave")
    assert w and w[0]["direction"] == "bullish"


def test_island_top_and_bottom() -> None:
    n = 40
    c = np.linspace(100, 110, n)
    o = c.copy()
    h, lo = c + 0.3, c - 0.3
    # gap up at bar 20, island bars 20–24 above bar 19's high, gap down at bar 25 below the island's low
    h[20:25] += 5
    lo[20:25] += 5
    c[20:25] += 5
    h[25:] -= 3
    lo[25:] -= 3
    c[25:] -= 3
    r = chart.detect(h, lo, c, None, k=3)
    top = [x for x in r["detections"] if x["pattern"] == "island top"]
    assert top and top[0]["detectedAt"] == 25 and top[0]["direction"] == "bearish"
    # same shape mirrored → island bottom
    r = chart.detect(-lo + 300, -h + 300, -c + 300, None, k=3)
    assert any(x["pattern"] == "island bottom" and x["detectedAt"] == 25 for x in r["detections"])
    assert o is not None


def test_break_of_structure_and_change_of_character() -> None:
    # uptrend with higher highs/lows, then a decline breaking the last higher low (CHoCH), then a lower high and a
    # break of the next low (BOS in the new downtrend)
    d = path([100, 110, 104, 116, 110, 122, 101, 112, 94], step=10, tail=90, noise=0.02)
    r = chart.detect(d["high"], d["low"], d["close"], None, k=3, tolerance_pct=3, min_depth_pct=2, min_swing_pct=1)
    ev = [x for x in r["detections"] if x["family"] == "structure"]
    kinds = [(x["pattern"], x["direction"]) for x in ev]
    assert ("break of structure", "bullish") in kinds
    assert ("change of character", "bearish") in kinds
    for x in ev:
        broken = x["points"][1]
        assert x["detectedAt"] > broken["bar"] + 3, "only a confirmed swing can be broken"
        assert x["status"] == "confirmed" and x["target"] is None


def test_every_detection_has_a_family() -> None:
    d = path([95, 120, 112, 124, 108, 121, 113], tail=104)
    r = chart.detect(d["high"], d["low"], d["close"], None)
    assert all(x["family"] in ("chart", "harmonic", "structure", "elliott") for x in r["detections"])


def test_elliott_impulse_candidate_and_rule_violation() -> None:
    # start 100, 1: 110, 2: 104, 3: 125, 4: 115, 5: 132 (all three hard rules hold)
    ok = found(path([100, 110, 104, 125, 115, 132], tail=124), "elliott impulse candidate")
    assert ok and ok[0]["family"] == "elliott" and all(ok[0]["rules"].values())
    assert ok[0]["direction"] == "bearish", "after a completed impulse the expected move is a correction"
    # wave 4 at 108 enters wave 1's territory (above 110 required): not a candidate
    assert not found(path([100, 110, 104, 125, 108, 132], tail=124), "elliott impulse candidate")
