"""Deterministic chart-pattern recognition without look-ahead.

Method:
1. Swing points: a bar is a swing high (low) when its high (low) is strictly above (below) the `k` bars on
   each side. A swing at bar i is only *known* at bar i + k (its confirmation bar), so every pattern built
   from swings is reported at the bar where its last swing was confirmed (`detectedAt`), never earlier.
2. Patterns are tested on the most recent swings known at each bar, so the result at bar t uses bars ≤ t.
3. Status is then followed forward from `detectedAt`: forming → confirmed (close beyond the confirmation
   level) or invalidated (close beyond the invalidation level); targets use the measured-move rule.

Thresholds (`tolerance_pct`, `min_depth_pct`) are parameters and are reported with every result.
These are rule-based approximations of patterns that traders draw by eye: expect disagreement on
borderline cases. They are analytical aids, not trade signals.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(frozen=True)
class Swing:
    bar: int
    price: float
    kind: str  # "H" or "L"
    confirmed_at: int


def _raw_swings(h: np.ndarray, lo: np.ndarray, k: int) -> list[Swing]:
    out: list[Swing] = []
    for i in range(k, len(h) - k):
        win_h = np.concatenate([h[i - k : i], h[i + 1 : i + k + 1]])
        win_l = np.concatenate([lo[i - k : i], lo[i + 1 : i + k + 1]])
        if h[i] > win_h.max():
            out.append(Swing(i, float(h[i]), "H", i + k))
        if lo[i] < win_l.min():
            out.append(Swing(i, float(lo[i]), "L", i + k))
    out.sort(key=lambda s: (s.confirmed_at, s.bar))
    return out


def swing_history(h: np.ndarray, lo: np.ndarray, k: int, min_swing: float = 0.0, keep: int = 5) -> tuple[list[Swing], list[list[Swing]], list[Swing]]:
    """Alternating swings, built bar by bar as each swing is confirmed.

    Of consecutive same-kind swings the more extreme one is kept, and swings smaller than `min_swing`
    (fraction) from the previous opposite swing are ignored (noise filter). Because a later, more extreme
    swing can replace an earlier one, patterns must be tested on every intermediate state, not only on the
    final list; otherwise a pattern that existed at bar t could disappear because of bars after t.

    Returns (final swings, the last `keep` swings after every change, every swing that was ever accepted).
    """
    alt: list[Swing] = []
    states: list[list[Swing]] = []
    ever: list[Swing] = []
    for s in _raw_swings(h, lo, k):
        if alt and alt[-1].kind == s.kind:
            better = s.price > alt[-1].price if s.kind == "H" else s.price < alt[-1].price
            if not better:
                continue
            alt[-1] = s
        elif alt and abs(s.price / alt[-1].price - 1) < min_swing:
            continue
        else:
            alt.append(s)
        ever.append(s)
        states.append(alt[-keep:])
    return alt, states, ever


def swings(h: np.ndarray, lo: np.ndarray, k: int, min_swing: float = 0.0) -> list[Swing]:
    return swing_history(h, lo, k, min_swing)[0]


def _near(a: float, b: float, tol: float) -> bool:
    return abs(a - b) / max(abs(a), abs(b), 1e-12) <= tol


def _line(p1: Swing, p2: Swing) -> tuple[float, float]:
    slope = (p2.price - p1.price) / max(1, p2.bar - p1.bar)
    return slope, p1.price - slope * p1.bar


# Curvature test for rounded bases (cup, saucer). Closes between the two rims must fit a parabola that opens
# the right way (R² ≥ ROUND_R2), with its turning point in the middle half of the base, and spend at least
# ROUND_BASE_SHARE of the bars in the third of the range nearest the extreme. A parabola spends ~58% of its
# bars there, a V ~33%: this is what separates a rounded base from a V-shaped reversal.
ROUND_MIN_BARS = 15
ROUND_R2 = 0.6
ROUND_BASE_SHARE = 0.4
# A cup deeper than this fraction of the rim is a collapse and recovery, not a cup (O'Neil: 12-33% typical).
CUP_MAX_DEPTH = 0.5


def _rounded(c: np.ndarray, start: int, end: int, bottom: bool) -> dict[str, Any] | None:
    seg = c[start : end + 1]
    m = len(seg)
    if m < ROUND_MIN_BARS or not np.isfinite(seg).all():
        return None
    x = np.linspace(-1.0, 1.0, m)
    coef = np.polyfit(x, seg, 2)
    if (bottom and coef[0] <= 0) or (not bottom and coef[0] >= 0):
        return None
    vertex = float(-coef[1] / (2 * coef[0]))
    sst = float(((seg - seg.mean()) ** 2).sum())
    r2 = 1 - float(((seg - np.polyval(coef, x)) ** 2).sum()) / sst if sst > 0 else 0.0
    third = (seg.max() - seg.min()) / 3
    share = float(np.mean(seg <= seg.min() + third)) if bottom else float(np.mean(seg >= seg.max() - third))
    if abs(vertex) > 0.5 or r2 < ROUND_R2 or share < ROUND_BASE_SHARE:
        return None
    return {"bars": m, "parabolaR2": r2, "turningPoint": vertex, "baseShare": share}


# Status is followed for at most this many bars after detection. A formation that neither breaks out nor
# fails within it is "expired" (stale). This also bounds the work per formation, so a long range-bound
# series with many unresolved formations stays linear instead of rescanning the rest of the history.
FOLLOW_BARS = 250


def _unresolved(c: np.ndarray, start: int) -> str:
    return "expired" if start + FOLLOW_BARS <= len(c) else "forming"


def _follow(c: np.ndarray, start: int, confirm: Any, invalid: Any, bullish: bool) -> tuple[str, int | None]:
    """Status after detection. confirm/invalid are callables bar → level (lines) or constants."""
    for j in range(start, min(len(c), start + FOLLOW_BARS)):
        cl = confirm(j) if callable(confirm) else confirm
        il = invalid(j) if callable(invalid) else invalid
        if (bullish and c[j] > cl) or (not bullish and c[j] < cl):
            return "confirmed", j
        if (bullish and c[j] < il) or (not bullish and c[j] > il):
            return "invalidated", j
    return _unresolved(c, start), None


def _follow_both(c: np.ndarray, start: int, upper: Any, lower: Any) -> tuple[str, int | None, str]:
    """Neutral formations (rectangle, symmetrical triangle, broadening formation): the first close beyond either boundary confirms
    a breakout in that direction. Returns (status, bar, direction)."""
    for j in range(start, min(len(c), start + FOLLOW_BARS)):
        if c[j] > upper(j):
            return "confirmed", j, "bullish"
        if c[j] < lower(j):
            return "confirmed", j, "bearish"
    return _unresolved(c, start), None, "neutral"


def _vol(v: np.ndarray | None, a: int, b: int) -> dict[str, Any] | None:
    if v is None or b <= a:
        return None
    inside = float(np.mean(v[a : b + 1]))
    before = float(np.mean(v[max(0, a - (b - a)) : a])) if a > 0 else float("nan")
    return {"avgVolumeInPattern": inside, "avgVolumeBefore": before, "volumeContracted": bool(inside < before) if np.isfinite(before) else None}


def detect(h: np.ndarray, lo: np.ndarray, c: np.ndarray, v: np.ndarray | None, k: int = 3, tolerance_pct: float = 3.0, min_depth_pct: float = 5.0, min_swing_pct: float = 2.0) -> dict[str, Any]:
    tol, depth = tolerance_pct / 100, min_depth_pct / 100
    sw, states, ever = swing_history(h, lo, k, min_swing_pct / 100)
    found: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()

    def add(kind: str, pts: list[Swing], bullish: bool, confirm: Any, invalid: Any, target: float, extra: dict[str, Any] | None = None) -> None:
        key = (kind, pts[0].bar)
        if key in seen:
            return
        seen.add(key)
        det = max(p.confirmed_at for p in pts)
        status, at = _follow(c, det, confirm, invalid, bullish)
        lvl = lambda f: float(f(det) if callable(f) else f)  # noqa: E731
        found.append(
            {
                "pattern": kind,
                "direction": "bullish" if bullish else "bearish",
                "detectedAt": det,
                "points": [{"bar": p.bar, "price": p.price, "type": "swing high" if p.kind == "H" else "swing low"} for p in pts],
                "formation": {"startBar": pts[0].bar, "endBar": pts[-1].bar, "bars": pts[-1].bar - pts[0].bar},
                "confirmationLevel": lvl(confirm),
                "invalidationLevel": lvl(invalid),
                "target": float(target),
                "targetMethod": "measured move: pattern height projected from the confirmation level",
                "status": status,
                "statusBar": at,
                "volume": _vol(v, pts[0].bar, pts[-1].bar),
                "family": "chart",
                **(extra or {}),
            }
        )

    def add_raw(kind: str, key_bar: int, det: int, bullish: bool, confirm: float, invalid: float, target: float | None, pts: list[tuple[int, float, str]]) -> None:
        """Patterns not built from a swing state (gaps, structure breaks). `det` is the bar on which the pattern is
        complete; for a structure break the breaking close is itself the confirmation."""
        key = (kind, key_bar)
        if key in seen:
            return
        seen.add(key)
        structural = kind in ("break of structure", "change of character")
        at: int | None
        if structural:
            status, at = "confirmed", det
        else:
            status, at = _follow(c, det + 1, confirm, invalid, bullish)
        found.append(
            {
                "pattern": kind,
                "direction": "bullish" if bullish else "bearish",
                "detectedAt": det,
                "points": [{"bar": b, "price": pr, "type": t} for b, pr, t in pts],
                "formation": {"startBar": pts[0][0], "endBar": det, "bars": det - pts[0][0]},
                "confirmationLevel": confirm,
                "invalidationLevel": invalid,
                "target": target,
                "targetMethod": "none: a structure break is a context event, not a measured pattern" if structural else "measured move: island height projected from the second gap",
                "status": status,
                "statusBar": at,
                "volume": _vol(v, pts[0][0], det),
                "family": "structure" if structural else "chart",
            }
        )

    # Test every state the swing list went through (each uses only bars up to its confirmation bar).
    for last in states:
        # ---- double / triple tops and bottoms; head and shoulders
        if len(last) >= 3:
            a, b, x = last[-3], last[-2], last[-1]
            if a.kind == x.kind == "H" and b.kind == "L" and _near(a.price, x.price, tol) and b.price <= min(a.price, x.price) * (1 - depth):
                top = max(a.price, x.price)
                add("double top", [a, b, x], False, b.price, top * (1 + tol), b.price - (top - b.price))
            if a.kind == x.kind == "L" and b.kind == "H" and _near(a.price, x.price, tol) and b.price >= max(a.price, x.price) * (1 + depth):
                bot = min(a.price, x.price)
                add("double bottom", [a, b, x], True, b.price, bot * (1 - tol), b.price + (b.price - bot))
        if len(last) >= 5:
            p = last[-5:]
            if [s.kind for s in p] == ["H", "L", "H", "L", "H"]:
                l1, l2 = p[1], p[3]
                tops = [p[0].price, p[2].price, p[4].price]
                if max(tops) / min(tops) - 1 <= tol and min(l1.price, l2.price) <= min(tops) * (1 - depth):
                    neck = min(l1.price, l2.price)
                    add("triple top", p, False, neck, max(tops) * (1 + tol), neck - (max(tops) - neck))
                elif p[2].price > max(p[0].price, p[4].price) * (1 + tol) and _near(p[0].price, p[4].price, 2 * tol):
                    s_, b_ = _line(l1, l2)
                    neck_at = lambda j, s_=s_, b_=b_: s_ * j + b_  # noqa: E731
                    head = p[2].price
                    add("head and shoulders", p, False, neck_at, head, neck_at(p[4].confirmed_at) - (head - neck_at(p[2].bar)), {"neckline": {"slope": s_, "intercept": b_}})
            if [s.kind for s in p] == ["L", "H", "L", "H", "L"]:
                h1, h2 = p[1], p[3]
                bots = [p[0].price, p[2].price, p[4].price]
                if max(bots) / min(bots) - 1 <= tol and max(h1.price, h2.price) >= max(bots) * (1 + depth):
                    neck = max(h1.price, h2.price)
                    add("triple bottom", p, True, neck, min(bots) * (1 - tol), neck + (neck - min(bots)))
                elif p[2].price < min(p[0].price, p[4].price) * (1 - tol) and _near(p[0].price, p[4].price, 2 * tol):
                    s_, b_ = _line(h1, h2)
                    neck_at = lambda j, s_=s_, b_=b_: s_ * j + b_  # noqa: E731
                    head = p[2].price
                    add("inverse head and shoulders", p, True, neck_at, head, neck_at(p[4].confirmed_at) + (neck_at(p[2].bar) - head), {"neckline": {"slope": s_, "intercept": b_}})
        # ---- rounding bottom / top (rounded base between two rims) and cup and handle (rounded base + handle)
        if len(last) >= 3:
            a, b, x = last[-3], last[-2], last[-1]
            bottom = a.kind == x.kind == "H" and b.kind == "L"
            if (bottom or (a.kind == x.kind == "L" and b.kind == "H")) and _near(a.price, x.price, 2 * tol):
                rim = max(a.price, x.price) if bottom else min(a.price, x.price)
                deep = b.price <= min(a.price, x.price) * (1 - depth) if bottom else b.price >= max(a.price, x.price) * (1 + depth)
                shape = _rounded(c, a.bar, x.bar, bottom) if deep else None
                if shape:
                    height = abs(rim - b.price)
                    add("rounding bottom" if bottom else "rounding top", [a, b, x], bottom, rim, b.price, rim + height if bottom else rim - height, {"curvature": shape})
        if len(last) >= 4:
            a, b, x, hd = last[-4:]
            kinds = "".join(s.kind for s in (a, b, x, hd))
            if kinds in ("HLHL", "LHLH") and _near(a.price, x.price, 2 * tol):
                bull = kinds == "HLHL"
                height = abs(min(a.price, x.price) - b.price) if bull else abs(b.price - max(a.price, x.price))
                deep = b.price <= min(a.price, x.price) * (1 - depth) if bull else b.price >= max(a.price, x.price) * (1 + depth)
                within = b.price >= max(a.price, x.price) * (1 - CUP_MAX_DEPTH) if bull else b.price <= min(a.price, x.price) * (1 + CUP_MAX_DEPTH)
                # The handle retraces at most half the cup and takes at most half as long as the cup.
                shallow = hd.price >= x.price - 0.5 * height if bull else hd.price <= x.price + 0.5 * height
                short = hd.bar - x.bar <= (x.bar - a.bar) / 2
                shape = _rounded(c, a.bar, x.bar, bull) if deep and within and shallow and short else None
                if shape:
                    name = "cup and handle" if bull else "inverted cup and handle"
                    cup_target = x.price + height if bull else x.price - height
                    add(name, [a, b, x, hd], bull, x.price, hd.price, cup_target, {"curvature": shape, "handle": {"bar": hd.bar, "price": hd.price, "retracePct": 100 * abs(x.price - hd.price) / height}})
        # ---- triangles, wedges, rectangles, channels (two highs + two lows)
        if len(last) >= 4:
            p = last[-4:]
            highs, lows = [s for s in p if s.kind == "H"], [s for s in p if s.kind == "L"]
            if len(highs) == 2 and len(lows) == 2:
                su, bu = _line(*highs)
                sl, bl = _line(*lows)
                start, end = p[0].bar, p[-1].bar
                mid = (start + end) / 2
                ref = (su * mid + bu + sl * mid + bl) / 2
                flat = lambda s, end=end, start=start, ref=ref: abs(s) * (end - start) / ref <= tol  # noqa: E731
                height = (su * start + bu) - (sl * start + bl)
                if height <= 0:
                    continue
                up_at = lambda j, su=su, bu=bu: su * j + bu  # noqa: E731
                lo_at = lambda j, sl=sl, bl=bl: sl * j + bl  # noqa: E731
                converging = (su * end + bu) - (sl * end + bl) < height * 0.8
                kind: str | None = None
                bull = True
                if flat(su) and flat(sl):
                    kind = "rectangle"
                elif flat(su) and sl > 0:
                    kind = "ascending triangle"
                elif su < 0 and flat(sl):
                    kind, bull = "descending triangle", False
                elif su < 0 < sl and converging:
                    kind = "symmetrical triangle"
                elif su > 0 and sl > 0 and converging:
                    kind, bull = "rising wedge", False
                elif su < 0 and sl < 0 and converging:
                    kind = "falling wedge"
                elif su > 0 and sl > 0 and _near(su, sl, 0.25):
                    kind = "ascending channel"
                elif su < 0 and sl < 0 and _near(su, sl, 0.25):
                    kind, bull = "descending channel", False
                elif su > 0 > sl and (su * end + bu) - (sl * end + bl) > height * 1.2:
                    kind = "broadening formation"  # higher highs and lower lows: an expanding range
                if kind:
                    conf, inv = (up_at, lo_at) if bull else (lo_at, up_at)
                    det = p[-1].confirmed_at
                    tgt = up_at(det) + height if bull else lo_at(det) - height
                    both = kind in ("rectangle", "symmetrical triangle", "broadening formation")
                    before = len(found)
                    add(kind, p, bull, conf, inv, tgt, {"upperLine": {"slope": su, "intercept": bu}, "lowerLine": {"slope": sl, "intercept": bl}, "bidirectional": both})
                    if both and len(found) > before:
                        # Neutral formation: direction, levels and target come from the boundary that breaks first.
                        status, at, direction = _follow_both(c, det, up_at, lo_at)
                        brk = at if at is not None else det
                        f = found[-1]
                        bull_dir = direction == "bullish"
                        edge, other = (up_at, lo_at) if bull_dir else (lo_at, up_at)
                        if direction == "neutral":
                            conf_lvl: Any = {"bullish": float(up_at(det)), "bearish": float(lo_at(det))}
                            inv_lvl: Any = None
                            target: Any = {"bullish": float(up_at(det) + height), "bearish": float(lo_at(det) - height)}
                        else:
                            conf_lvl, inv_lvl = float(edge(brk)), float(other(brk))
                            target = float(edge(brk) + height if bull_dir else edge(brk) - height)
                        f.update(direction=direction, status=status, statusBar=at, confirmationLevel=conf_lvl, invalidationLevel=inv_lvl, target=target)
    # ---- B.18: harmonic patterns, diamond and Wolfe wave (need up to 6 swings), islands, market structure
    states7 = swing_history(h, lo, k, min_swing_pct / 100, keep=7)[1]
    harmonic.detect(states7, tol, add)
    chart_ext.swing_patterns(states7, c, tol, add)
    chart_ext.islands(h, lo, add_raw)
    chart_ext.structure(c, ever, add_raw)
    # ---- flags and pennants: a strong pole followed by a small counter-trend consolidation
    n = len(c)
    rng_ = h - lo
    csum = np.cumsum(np.insert(rng_, 0, 0.0))
    atr = np.full(len(rng_), np.nan)
    atr[13:] = (csum[14:] - csum[:-14]) / 14  # trailing 14-bar mean range: uses bars ≤ t only
    for e in range(20, n - 5):
        if not np.isfinite(atr[e]):
            continue
        pole_up = c[e] - c[e - 10] > 4 * atr[e]
        pole_dn = c[e - 10] - c[e] > 4 * atr[e]
        if not (pole_up or pole_dn):
            continue
        # Consolidation of 5 to 10 bars after the pole. Each length is tested in order and the first that
        # qualifies is reported at its last bar, so the result at bar t never depends on bars after t
        # (a fixed rule: later bars cannot remove or reshape a flag that was already reported).
        pole = abs(c[e] - c[e - 10])
        kind = None
        det, fconf, finv, tgt = e, 0.0, 0.0, 0.0
        for length in range(5, 11):
            if e + length >= n:
                break
            ch, cl = h[e + 1 : e + 1 + length], lo[e + 1 : e + 1 + length]
            if ch.max() - cl.min() > 0.5 * pole:
                continue
            xs = np.arange(length)
            sh, sl = np.polyfit(xs, ch, 1)[0], np.polyfit(xs, cl, 1)[0]
            if pole_up:
                kind = "bull flag" if sh < 0 and sl < 0 else "pennant (bullish)" if sh < 0 < sl else None
                fconf, finv, tgt = float(ch.max()), float(cl.min()), float(ch.max() + pole)
            else:
                kind = "bear flag" if sh > 0 and sl > 0 else "pennant (bearish)" if sl > 0 > sh else None
                fconf, finv, tgt = float(cl.min()), float(ch.max()), float(cl.min() - pole)
            if kind:
                det = e + length
                break
        if kind and (kind, e) not in seen:
            seen.add((kind, e))
            status, at = _follow(c, det + 1, fconf, finv, pole_up)
            found.append(
                {
                    "pattern": kind,
                    "direction": "bullish" if pole_up else "bearish",
                    "detectedAt": det,
                    "points": [{"bar": e - 10, "price": float(c[e - 10]), "type": "pole start"}, {"bar": e, "price": float(c[e]), "type": "pole end"}],
                    "formation": {"startBar": e - 10, "endBar": det, "bars": det - e + 10},
                    "confirmationLevel": fconf,
                    "invalidationLevel": finv,
                    "target": tgt,
                    "targetMethod": "measured move: pole length projected from the breakout",
                    "status": status,
                    "statusBar": at,
                    "volume": _vol(v, e + 1, det),
                    "family": "chart",
                }
            )
    # ---- breakout and retest of a prior swing high (resistance → support) or low
    for s in ever:
        lvl, bull = s.price, s.kind == "H"
        retest_fail = lvl * (1 - tol) if bull else lvl * (1 + tol)
        end = min(n, s.confirmed_at + 1 + FOLLOW_BARS)
        j = s.confirmed_at + 1
        # Keyed by bar AND kind: a bar can be both a swing high and a swing low, and one must not hide the other
        # (that made a retest found at bar t disappear once later bars produced a retest of the other swing).
        rkey = ("breakout and retest " + s.kind, s.bar)
        while j < end and rkey not in seen:
            if not ((bull and c[j] > lvl) or (not bull and c[j] < lvl)):
                j += 1
                continue
            # Breakout at j: look for a retest that holds. A close beyond the invalidation level first means
            # the breakout failed; a later breakout is then a new attempt, not a retest of this one.
            nxt = j + 1
            for r in range(j + 1, min(n, j + 20)):
                if (bull and c[r] < retest_fail) or (not bull and c[r] > retest_fail):
                    nxt = r + 1
                    break
                touched = lo[r] <= lvl * (1 + tol) if bull else h[r] >= lvl * (1 - tol)
                held = c[r] > lvl if bull else c[r] < lvl
                if touched and held:
                    seen.add(rkey)
                    found.append(
                        {
                            "pattern": "breakout and retest",
                            "direction": "bullish" if bull else "bearish",
                            "detectedAt": r,
                            "points": [
                                {"bar": s.bar, "price": lvl, "type": "level"},
                                {"bar": j, "price": float(c[j]), "type": "breakout close"},
                                {"bar": r, "price": float(lo[r] if bull else h[r]), "type": "retest"},
                            ],
                            "formation": {"startBar": s.bar, "endBar": r, "bars": r - s.bar},
                            "confirmationLevel": lvl,
                            "invalidationLevel": retest_fail,
                            "target": None,
                            "targetMethod": "none: the retest is an entry location, not a measured pattern",
                            "status": "confirmed",
                            "statusBar": r,
                            "volume": _vol(v, j, r),
                            "family": "chart",
                        }
                    )
                    break
            else:
                break  # no retest within 20 bars and no failure: the breakout simply ran away
            j = nxt
    found.sort(key=lambda x: (x["detectedAt"], x["pattern"]))
    counts: dict[str, int] = {}
    for f in found:
        counts[f["pattern"]] = counts.get(f["pattern"], 0) + 1
    return {
        "method": {
            "swingBars": k,
            "tolerancePct": tolerance_pct,
            "minDepthPct": min_depth_pct,
            "minSwingPct": min_swing_pct,
            "lookAhead": "none: patterns are reported at the bar their last swing was confirmed",
            "followBars": FOLLOW_BARS,
            "roundedBase": {"minBars": ROUND_MIN_BARS, "minParabolaR2": ROUND_R2, "minBaseShare": ROUND_BASE_SHARE, "maxCupDepth": CUP_MAX_DEPTH},
        },
        "swings": [{"bar": s.bar, "price": s.price, "type": s.kind, "confirmedAt": s.confirmed_at} for s in sw],
        "detections": found,
        "counts": counts,
        "notImplemented": [],
        "disclaimer": "Rule-based approximations of discretionary chart patterns; borderline cases are judgment calls. Not a trade signal on their own.",
    }


# Imported after the helpers above: both modules import Swing and helpers from this module.
from . import chart_ext, harmonic  # noqa: E402

SUPPORTED = [
    "double top",
    "double bottom",
    "triple top",
    "triple bottom",
    "head and shoulders",
    "inverse head and shoulders",
    "ascending triangle",
    "descending triangle",
    "symmetrical triangle",
    "rising wedge",
    "falling wedge",
    "rectangle",
    "ascending channel",
    "descending channel",
    "bull flag",
    "bear flag",
    "pennant (bullish)",
    "pennant (bearish)",
    "breakout and retest",
    "cup and handle",
    "inverted cup and handle",
    "rounding bottom",
    "rounding top",
    "broadening formation",
    # B.18
    *chart_ext.NAMES,
    *harmonic.NAMES,
]
