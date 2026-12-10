"""Additional chart and market-structure patterns (B.18): island reversal, diamond, Wolfe wave, break of structure
and change of character. Same rules as chart.py: nothing is reported before the bar on which its last input is
known (a swing at its confirmation bar, a gap or a close at its own bar).
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .chart import Swing, _line

ISLAND_MAX_BARS = 20  # bars between the two gaps of an island
NAMES: list[str] = ["island top", "island bottom", "diamond top", "diamond bottom", "wolfe wave", "break of structure", "change of character", "elliott impulse candidate"]


def islands(h: np.ndarray, lo: np.ndarray, record_raw: Any) -> None:
    """Island top: a gap up (low above the prior high), 1..ISLAND_MAX_BARS bars that all stay above that prior high,
    then a gap down (high below the island's lowest low). Reported on the gap-down bar. Island bottom mirrors it."""
    n = len(h)
    for g1 in range(1, n):
        up, dn = lo[g1] > h[g1 - 1], h[g1] < lo[g1 - 1]
        if not (up or dn):
            continue
        edge = h[g1 - 1] if up else lo[g1 - 1]
        for g2 in range(g1 + 1, min(n, g1 + 1 + ISLAND_MAX_BARS)):
            isl_lo, isl_hi = lo[g1:g2].min(), h[g1:g2].max()
            if up and isl_lo <= edge or dn and isl_hi >= edge:
                break  # the first gap was filled: no island
            if up and h[g2] < isl_lo:
                record_raw(
                    "island top",
                    g1,
                    g2,
                    False,
                    float(h[g2]),
                    float(isl_lo),
                    float(h[g2] - (isl_hi - isl_lo)),
                    [(g1 - 1, float(edge), "gap edge"), (g1, float(lo[g1]), "island start"), (g2 - 1, float(isl_lo), "island low"), (g2, float(h[g2]), "gap down")],
                )
                break
            if dn and lo[g2] > isl_hi:
                record_raw(
                    "island bottom",
                    g1,
                    g2,
                    True,
                    float(lo[g2]),
                    float(isl_hi),
                    float(lo[g2] + (isl_hi - isl_lo)),
                    [(g1 - 1, float(edge), "gap edge"), (g1, float(h[g1]), "island start"), (g2 - 1, float(isl_hi), "island high"), (g2, float(lo[g2]), "gap up")],
                )
                break


def swing_patterns(states: list[list[Swing]], c: np.ndarray, tol: float, record: Any) -> None:
    for last in states:
        # ---- diamond: a broadening half (higher high, lower low) then a contracting half (lower high, higher low)
        if len(last) >= 6:
            p = last[-6:]
            kinds = "".join(s.kind for s in p)
            if kinds in ("HLHLHL", "LHLHLH"):
                hs = [s for s in p if s.kind == "H"]
                ls = [s for s in p if s.kind == "L"]
                broad = hs[1].price > hs[0].price and ls[1].price < ls[0].price
                contract = hs[2].price < hs[1].price and ls[2].price > ls[1].price
                if broad and contract:
                    start = p[0].bar
                    prior = c[max(0, start - 20)]
                    top = c[start] >= prior  # the formation follows an advance → diamond top (bearish)
                    s_lo, b_lo = _line(ls[1], ls[2])
                    s_hi, b_hi = _line(hs[1], hs[2])

                    def lower(j: float, s: float = s_lo, b: float = b_lo) -> float:
                        return s * j + b

                    def upper(j: float, s: float = s_hi, b: float = b_hi) -> float:
                        return s * j + b

                    height = hs[1].price - ls[1].price
                    det = p[-1].confirmed_at
                    if top:
                        record("diamond top", p, False, lower, hs[1].price, lower(det) - height, {"family": "chart"})
                    else:
                        record("diamond bottom", p, True, upper, ls[1].price, upper(det) + height, {"family": "chart"})
        # ---- Elliott impulse candidate: six alternating swings (start + five waves) that satisfy the three hard rules:
        # wave 2 does not retrace beyond the start of wave 1, wave 3 is not the shortest of waves 1, 3 and 5, and wave 4
        # does not enter wave 1's price territory; each impulse wave also makes a new extreme. A candidate, not a unique
        # wave count: other counts of the same swings may also be valid.
        if len(last) >= 6:
            q = last[-6:]
            kinds = "".join(s.kind for s in q)
            if kinds in ("LHLHLH", "HLHLHL"):
                bull = q[0].kind == "L"
                sg = 1 if bull else -1
                e0, e1, e2, e3, e4, e5 = (s.price for s in q)
                w1, w3, w5 = abs(e1 - e0), abs(e3 - e2), abs(e5 - e4)
                rules = {
                    "wave2WithinWave1": sg * (e2 - e0) > 0,
                    "wave3NotShortest": w3 >= min(w1, w5),
                    "wave4NoOverlap": sg * (e4 - e1) > 0,
                    "newExtremes": sg * (e3 - e1) > 0 and sg * (e5 - e3) > 0,
                }
                if all(rules.values()):
                    # After a completed five-wave impulse a correction is expected: the pattern's own direction is the
                    # impulse's; a close back beyond the wave-4 extreme is the usual first sign the impulse has ended.
                    record(
                        "elliott impulse candidate",
                        list(q),
                        not bull,
                        e4,
                        e5,
                        float(e5 - sg * 0.382 * abs(e5 - e0)),
                        {"family": "elliott", "rules": rules, "waveLengths": {"w1": w1, "w3": w3, "w5": w5}, "note": "a rule-valid candidate count, not a unique wave count"},
                    )
        # ---- Wolfe wave: five alternating swings, 3 beyond 1, 5 beyond 3 and at or beyond the 1–3 line, 4 inside 1–2
        if len(last) >= 5:
            p1, p2, p3, p4, p5 = last[-5:]
            kinds = "".join(s.kind for s in (p1, p2, p3, p4, p5))
            if kinds in ("LHLHL", "HLHLH"):
                bull = p5.kind == "L"
                sg = 1 if bull else -1
                s13, b13 = _line(p1, p3)
                s14, b14 = _line(p1, p4)
                ok = (
                    sg * (p1.price - p3.price) > 0
                    and sg * (p3.price - p5.price) > 0
                    and sg * (p2.price - p4.price) > 0  # 4 does not exceed 2
                    and sg * (p4.price - p1.price) > 0  # 4 overlaps the 1–2 range
                    and sg * ((s13 * p5.bar + b13) * (1 + sg * tol) - p5.price) >= 0  # 5 at or beyond the 1–3 line
                )
                if ok:
                    l13 = lambda j, s=s13, b=b13: s * j + b  # noqa: E731
                    det = p5.confirmed_at
                    inv = p5.price * (1 - tol) if bull else p5.price * (1 + tol)
                    record("wolfe wave", [p1, p2, p3, p4, p5], bull, l13, inv, float(s14 * det + b14), {"family": "chart", "targetNote": "the 1–4 line at the detection bar; the line keeps moving with time"})


def structure(c: np.ndarray, ever: list[Swing], record_raw: Any) -> None:
    """Break of structure (BOS) and change of character (CHoCH), reported on the closing bar that breaks the most recent
    confirmed swing high (bullish) or low (bearish). Trend from the two latest confirmed highs and lows: higher highs and
    higher lows = up, lower highs and lower lows = down. A break in the trend's direction is a BOS; the first break
    against it is a CHoCH. Each swing is broken at most once."""
    n = len(c)
    confirmed = sorted(ever, key=lambda s: (s.confirmed_at, s.bar))
    used: set[tuple[int, str]] = set()
    k = 0
    known: list[Swing] = []
    for j in range(n):
        while k < len(confirmed) and confirmed[k].confirmed_at < j:
            known.append(confirmed[k])
            k += 1
        highs = [s for s in known if s.kind == "H"][-2:]
        lows = [s for s in known if s.kind == "L"][-2:]
        if len(highs) < 2 or len(lows) < 2:
            continue
        up = highs[1].price > highs[0].price and lows[1].price > lows[0].price
        down = highs[1].price < highs[0].price and lows[1].price < lows[0].price
        hi, lw = highs[1], lows[1]
        if c[j] > hi.price and (hi.bar, "H") not in used and c[j - 1] <= hi.price:
            used.add((hi.bar, "H"))
            if up or down:
                record_raw(
                    "break of structure" if up else "change of character",
                    hi.bar,
                    j,
                    True,
                    hi.price,
                    lw.price,
                    None,
                    [(lw.bar, lw.price, "last swing low"), (hi.bar, hi.price, "broken swing high"), (j, float(c[j]), "breaking close")],
                )
        if c[j] < lw.price and (lw.bar, "L") not in used and c[j - 1] >= lw.price:
            used.add((lw.bar, "L"))
            if up or down:
                record_raw(
                    "break of structure" if down else "change of character",
                    lw.bar,
                    j,
                    False,
                    lw.price,
                    hi.price,
                    None,
                    [(hi.bar, hi.price, "last swing high"), (lw.bar, lw.price, "broken swing low"), (j, float(c[j]), "breaking close")],
                )
