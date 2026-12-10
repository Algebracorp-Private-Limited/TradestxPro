"""Harmonic pattern recognition on confirmed swings (B.18).

Every pattern is a sequence of alternating swing points whose leg ratios fall inside published Fibonacci windows.
The windows below are the commonly published ratio definitions (public numbers, not anyone's code); each exact
ratio is widened by ±`tol` (relative), and each range is widened by the same relative amount at both ends.

Causality: the patterns are tested on every state the swing list goes through (`chart.swing_history`), and each
state only contains swings confirmed by its bar. A pattern is reported at the bar where its last point (D) was
confirmed, never at D's own bar.

Lifecycle levels are TradestXPro conventions, stated with every detection:
* confirmation: price retraces 38.2% of the C→D leg (a reaction away from D has started);
* invalidation: a close beyond D by `tol` (the completion point failed);
* target: the 61.8% retracement of A→D.
"""

from __future__ import annotations

from typing import Any

from .chart import Swing

Window = tuple[float, float] | float

# name: (points, ratio windows). Leg names: XA, AB, BC, CD; derived: AD_XA = |A→D| / |X→A| retracement of XA,
# XC_XA = |X→C| / |X→A|, CD_XC = |C→D| / |X→C|, CD_AB = |C→D| / |A→B|.
HARMONICS: dict[str, dict[str, Window]] = {
    "gartley": {"AB_XA": 0.618, "BC_AB": (0.382, 0.886), "CD_BC": (1.272, 1.618), "AD_XA": 0.786},
    "bat": {"AB_XA": (0.382, 0.5), "BC_AB": (0.382, 0.886), "CD_BC": (1.618, 2.618), "AD_XA": 0.886},
    "butterfly": {"AB_XA": 0.786, "BC_AB": (0.382, 0.886), "CD_BC": (1.618, 2.24), "AD_XA": (1.272, 1.618)},
    "crab": {"AB_XA": (0.382, 0.618), "BC_AB": (0.382, 0.886), "CD_BC": (2.24, 3.618), "AD_XA": 1.618},
    "deep crab": {"AB_XA": 0.886, "BC_AB": (0.382, 0.886), "CD_BC": (2.0, 3.618), "AD_XA": 1.618},
    "shark": {"BC_AB": (1.13, 1.618), "CD_XC": (0.886, 1.13)},
    "cypher": {"AB_XA": (0.382, 0.618), "XC_XA": (1.13, 1.414), "CD_XC": 0.786},
    "5-0": {"AB_XA": (1.13, 1.618), "BC_AB": (1.618, 2.24), "CD_BC": 0.5},
}
# Patterns whose D must not pass X (retracement patterns); extension patterns (AD_XA > 1) must pass it.
NAMES: list[str] = [f"{n} (harmonic)" for n in HARMONICS] + ["AB=CD (harmonic)", "three drives (harmonic)"]


def _fits(x: float, w: Window, tol: float) -> bool:
    lo, hi = (w, w) if isinstance(w, float) else w
    return lo * (1 - tol) <= x <= hi * (1 + tol)


def _ratios(x: Swing, a: Swing, b: Swing, c: Swing, d: Swing) -> dict[str, float]:
    xa, ab, bc, cd, xc = abs(a.price - x.price), abs(b.price - a.price), abs(c.price - b.price), abs(d.price - c.price), abs(c.price - x.price)
    if min(xa, ab, bc, cd) <= 0:
        return {}
    return {
        "AB_XA": ab / xa,
        "BC_AB": bc / ab,
        "CD_BC": cd / bc,
        "AD_XA": abs(d.price - a.price) / xa,
        "XC_XA": xc / xa,
        "CD_XC": cd / xc if xc > 0 else float("inf"),
        "CD_AB": cd / ab,
    }


def _shape_ok(name: str, x: Swing, a: Swing, b: Swing, c: Swing, d: Swing) -> bool:
    """Geometric constraints beyond the ratios: which side of X and A the points lie on."""
    up = d.kind == "L"  # bullish: D is a low
    s = 1 if up else -1  # for a bullish pattern X is a low, A a high, B a low, C a high, D a low
    if name == "cypher":
        return s * (c.price - a.price) > 0  # C extends beyond A
    if name == "5-0":
        return s * (x.price - b.price) > 0  # B extends beyond X
    if name == "shark":
        return s * (c.price - a.price) > 0  # C beyond A
    if name in ("butterfly", "crab", "deep crab"):
        return s * (x.price - d.price) > 0  # D beyond X
    return s * (d.price - x.price) > 0  # retracement patterns: D stays inside X


def detect(states: list[list[Swing]], tol: float, record: Any) -> None:
    """Calls record(name, points, bullish, confirm, invalid, target, extra) for each harmonic found in any state."""
    for last in states:
        if len(last) >= 5:
            x, a, b, c, d = last[-5:]
            if "".join(s.kind for s in (x, a, b, c, d)) in ("LHLHL", "HLHLH"):
                r = _ratios(x, a, b, c, d)
                bull = d.kind == "L"
                for name, win in HARMONICS.items():
                    if r and all(_fits(r[k], w, tol) for k, w in win.items()) and _shape_ok(name, x, a, b, c, d):
                        cd = d.price - c.price
                        conf = d.price - 0.382 * cd
                        inv = d.price * (1 - tol) if bull else d.price * (1 + tol)
                        tgt = d.price + 0.618 * (a.price - d.price)
                        ratios = {k: round(r[k], 3) for k in win}
                        record(f"{name} (harmonic)", [x, a, b, c, d], bull, conf, inv, tgt, {"family": "harmonic", "ratios": ratios, "ratioWindows": {k: w for k, w in win.items()}, "tolerance": tol})
        if len(last) >= 4:
            a, b, c, d = last[-4:]
            if "".join(s.kind for s in (a, b, c, d)) in ("HLHL", "LHLH"):
                ab, bc, cd = abs(b.price - a.price), abs(c.price - b.price), abs(d.price - c.price)
                if ab > 0 and bc > 0 and _fits(bc / ab, (0.382, 0.886), tol) and _fits(cd / bc, (1.13, 2.618), tol) and _fits(cd / ab, 1.0, tol) and _fits((d.bar - c.bar) / max(1, b.bar - a.bar), (0.5, 2.0), 0):
                    bull = d.kind == "L"
                    conf = d.price - 0.382 * (d.price - c.price)
                    inv = d.price * (1 - tol) if bull else d.price * (1 + tol)
                    record(
                        "AB=CD (harmonic)",
                        [a, b, c, d],
                        bull,
                        conf,
                        inv,
                        d.price + 0.618 * (a.price - d.price),
                        {"family": "harmonic", "ratios": {"BC_AB": round(bc / ab, 3), "CD_BC": round(cd / bc, 3), "CD_AB": round(cd / ab, 3)}, "tolerance": tol},
                    )
        if len(last) >= 6:
            s0, d1, c1, d2, c2, d3 = last[-6:]
            kinds = "".join(s.kind for s in (s0, d1, c1, d2, c2, d3))
            if kinds in ("HLHLHL", "LHLHLH"):
                bull = d3.kind == "L"
                sg = 1 if bull else -1
                drive1 = abs(s0.price - d1.price)
                r1 = abs(c1.price - d1.price) / drive1 if drive1 else 0
                e1 = abs(c1.price - d2.price) / abs(c1.price - d1.price) if c1.price != d1.price else 0
                r2 = abs(c2.price - d2.price) / abs(c1.price - d2.price) if c1.price != d2.price else 0
                e2 = abs(c2.price - d3.price) / abs(c2.price - d2.price) if c2.price != d2.price else 0
                stepping = sg * (d1.price - d2.price) > 0 and sg * (d2.price - d3.price) > 0  # each drive goes further
                if stepping and all(_fits(v, (0.618, 0.786), tol) for v in (r1, r2)) and all(_fits(v, (1.272, 1.618), tol) for v in (e1, e2)):
                    conf = c2.price  # a close beyond the last correction's extreme: the drive sequence is broken
                    inv = d3.price * (1 - tol) if bull else d3.price * (1 + tol)
                    tgt = d3.price + 0.618 * (s0.price - d3.price)
                    record(
                        "three drives (harmonic)",
                        [s0, d1, c1, d2, c2, d3],
                        bull,
                        conf,
                        inv,
                        tgt,
                        {"family": "harmonic", "ratios": {"retrace1": round(r1, 3), "extension1": round(e1, 3), "retrace2": round(r2, 3), "extension2": round(e2, 3)}, "tolerance": tol},
                    )
