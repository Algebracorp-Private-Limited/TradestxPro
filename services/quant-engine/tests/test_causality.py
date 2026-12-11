"""B.30 core validation: pattern detectors use no future bars and do not depend on the price unit.

Candlestick detectors (all 72): the per-bar signal computed on bars[0..k] equals the full-series signal on bars
0..k, and multiplying every price by a constant changes nothing.

Chart-pattern detectors (all families): a detection whose formation is complete at bar k (``detectedAt <= k``) is
found with the same formation when the detector sees only bars[0..k]; once its outcome is also known
(``statusBar <= k``), direction, levels, target and status match too. Neutral formations legitimately report
"neutral" until a boundary breaks. Detections shown on a prefix must still exist on the full series (no repaint).
"""

import json

import numpy as np
import pytest

from app.patterns import candlestick as cs
from app.patterns import chart


def _walk(n: int, seed: int):
    r = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(r.normal(0, 0.015, n)))
    o = np.r_[c[0], c[:-1]] * (1 + r.normal(0, 0.003, n))
    h = np.maximum(o, c) * (1 + abs(r.normal(0, 0.006, n)))
    lo = np.minimum(o, c) * (1 - abs(r.normal(0, 0.006, n)))
    v = r.integers(100_000, 1_000_000, n).astype(float)
    return o, h, lo, c, v


def _signal(code: str, o, h, lo, c):
    if code in cs.TALIB_CODES:
        return getattr(cs.talib, code)(o, h, lo, c)
    return cs.ext.run(code, o, h, lo, c)


@pytest.mark.parametrize("seed", [1, 2])
def test_every_candlestick_detector_is_causal_and_unit_free(seed: int) -> None:
    o, h, lo, c, _ = _walk(600, seed)
    assert len(cs.PATTERNS) == 72
    fired = 0
    for code in cs.PATTERNS:
        full = _signal(code, o, h, lo, c)
        fired += int(np.count_nonzero(full) > 0)
        for k in (120, 333, 451):
            pre = _signal(code, o[: k + 1].copy(), h[: k + 1].copy(), lo[: k + 1].copy(), c[: k + 1].copy())
            assert np.array_equal(pre, full[: k + 1]), f"{code}: bar signals change when later bars are added (k={k})"
        scaled = _signal(code, o * 7.3, h * 7.3, lo * 7.3, c * 7.3)
        assert np.array_equal(scaled, full), f"{code}: depends on the price unit"
    assert fired >= 30, "the random walks must exercise a meaningful share of detectors"


def _rnd(x):
    if isinstance(x, float):
        return round(x, 6)
    if isinstance(x, dict):
        return {k: _rnd(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_rnd(v) for v in x]
    return x


FORMATION = ("pattern", "detectedAt", "points", "formation")
RESOLVED = FORMATION + ("direction", "confirmationLevel", "invalidationLevel", "target", "status", "statusBar")


def _key(d, keys) -> str:
    return json.dumps(_rnd({k: d.get(k) for k in keys}), sort_keys=True, default=str)


@pytest.mark.parametrize("seed", [1, 4])
def test_chart_pattern_detections_are_causal_and_do_not_repaint(seed: int) -> None:
    _, h, lo, c, v = _walk(650, seed)
    full = chart.detect(h, lo, c, v)["detections"]
    full_form = {_key(d, FORMATION) for d in full}
    checked = resolved = 0
    for k in range(150, 650, 50):
        pre = chart.detect(h[: k + 1], lo[: k + 1], c[: k + 1], v[: k + 1])["detections"]
        pre_form = {_key(d, FORMATION) for d in pre}
        pre_all = {_key(d, RESOLVED) for d in pre}
        for d in full:
            if d["detectedAt"] > k:
                continue
            checked += 1
            assert _key(d, FORMATION) in pre_form, f"{d['pattern']} at {d['detectedAt']}: formation needs bars after {k}"
            if d["statusBar"] is not None and d["statusBar"] <= k:
                resolved += 1
                assert _key(d, RESOLVED) in pre_all, f"{d['pattern']} at {d['detectedAt']}: outcome changes after bar {k}"
        for d in pre:
            assert _key(d, FORMATION) in full_form, f"{d['pattern']} at {d['detectedAt']} (seen at bar {k}) disappears later"
    assert checked > 1000 and resolved > 1000


def test_chart_patterns_are_unit_free() -> None:
    _, h, lo, c, v = _walk(650, 3)
    a = chart.detect(h, lo, c, v)["detections"]
    b = chart.detect(h * 7.3, lo * 7.3, c * 7.3, v)["detections"]
    assert [(d["pattern"], d["detectedAt"], d["status"]) for d in a] == [(d["pattern"], d["detectedAt"], d["status"]) for d in b]


def test_breakout_retest_of_a_bar_that_is_both_swing_high_and_low_is_not_hidden_by_hindsight() -> None:
    # Regression for a defect found by the causality test: retests were de-duplicated by swing bar only, so when one
    # bar was both a swing high and a swing low, a later retest of the high hid an earlier retest of the low.
    _, h, lo, c, v = _walk(700, 1)
    full = [d for d in chart.detect(h, lo, c, v)["detections"] if d["pattern"] == "breakout and retest"]
    pre = [d for d in chart.detect(h[:346], lo[:346], c[:346], v[:346])["detections"] if d["pattern"] == "breakout and retest"]
    seen_early = {(d["detectedAt"], d["points"][0]["bar"], d["direction"]) for d in pre}
    later = {(d["detectedAt"], d["points"][0]["bar"], d["direction"]) for d in full}
    assert (343, 333, "bearish") in seen_early
    assert seen_early <= later
