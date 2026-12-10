"""TradestXPro candlestick detectors that TA-Lib does not provide (B.17).

Each detector is an original, rule-based implementation with its thresholds stated in code and in
docs/project/XCHART_CANDLESTICK_METHODOLOGY.md. Each returns an int array like TA-Lib: +100 (bullish),
−100 (bearish), 100 for a neutral/indecision pattern, 0 elsewhere.

Causality: the value at bar i uses bars ≤ i only. "Average body" and "average range" are means over the
PERIOD bars *before* bar i (bar i itself excluded), so a bar never measures itself against its own size.
Bars before PERIOD + span are never flagged.
"""

from __future__ import annotations

from collections.abc import Callable

import numpy as np

PERIOD = 10  # bars in the trailing average of bodies and ranges
LONG_BODY = 1.0  # a "long" body is at least the trailing average body
SMALL_BODY = 0.5  # a "small" body is at most half the trailing average body
TWEEZER_TOL = 0.05  # matching extremes: within 5% of the trailing average range
NEW_LINES = 8  # consecutive new highs (lows) for "new price lines"
NR_BARS = 7  # narrowest range of this many bars
TOWER_SMALL = 3  # small-bodied bars between the two long bars of a tower
PAN_BARS = 8  # small-bodied bars in a fry-pan bottom / dumpling top
LOCAL = 5  # "local high/low": the extreme of this many bars ending at the pattern


def _trailing_mean(x: np.ndarray, n: int) -> np.ndarray:
    """out[i] = mean(x[i-n : i]) (bars strictly before i); NaN where fewer than n bars exist."""
    out = np.full(len(x), np.nan)
    if len(x) > n:
        cs = np.concatenate([[0.0], np.cumsum(x)])
        out[n:] = (cs[n:-1] - cs[: -n - 1]) / n
    return out


class _Bars:
    def __init__(self, o: np.ndarray, h: np.ndarray, lo: np.ndarray, c: np.ndarray) -> None:
        self.o, self.h, self.lo, self.c = o, h, lo, c
        self.n = len(c)
        self.body = np.abs(c - o)
        self.rng = h - lo
        self.avg_body = _trailing_mean(self.body, PERIOD)
        self.avg_rng = _trailing_mean(self.rng, PERIOD)
        self.top = np.maximum(o, c)
        self.bot = np.minimum(o, c)

    def ok(self, i: int, span: int) -> bool:
        """Enough history for the averages before the pattern's first bar."""
        first = i - span + 1
        return first >= PERIOD and np.isfinite(self.avg_body[first]) and self.avg_body[first] > 0 and self.avg_rng[first] > 0

    def bull(self, i: int) -> bool:
        return bool(self.c[i] > self.o[i])

    def bear(self, i: int) -> bool:
        return bool(self.c[i] < self.o[i])

    def long(self, i: int, ref: int) -> bool:
        return bool(self.body[i] >= LONG_BODY * self.avg_body[ref])

    def small(self, i: int, ref: int) -> bool:
        return bool(self.body[i] <= SMALL_BODY * self.avg_body[ref])


def _scan(b: _Bars, span: int, rule: Callable[[_Bars, int], int]) -> np.ndarray:
    out = np.zeros(b.n, dtype=int)
    for i in range(span - 1, b.n):
        if b.ok(i, span):
            out[i] = rule(b, i)
    return out


# ------------------------------------------------------------------ detectors (bar i is the last bar)


def tweezers(b: _Bars, i: int) -> int:
    """Two bars with matching highs at a local high (top, −100) or matching lows at a local low (bottom, +100).
    The first bar moves with the prior trend and the second against it."""
    tol = TWEEZER_TOL * b.avg_rng[i - 1]
    w = slice(max(0, i - LOCAL + 1), i + 1)
    if abs(b.h[i] - b.h[i - 1]) <= tol and b.bull(i - 1) and b.bear(i) and max(b.h[i], b.h[i - 1]) >= b.h[w].max():
        return -100
    if abs(b.lo[i] - b.lo[i - 1]) <= tol and b.bear(i - 1) and b.bull(i) and min(b.lo[i], b.lo[i - 1]) <= b.lo[w].min():
        return 100
    return 0


def window(b: _Bars, i: int) -> int:
    """A gap between the shadows of two bars: rising window (low above the prior high, +100) or falling window
    (high below the prior low, −100). Continuation in the gap's direction."""
    if b.lo[i] > b.h[i - 1]:
        return 100
    if b.h[i] < b.lo[i - 1]:
        return -100
    return 0


def inside_bar(b: _Bars, i: int) -> int:
    """The whole range (shadows included) strictly inside the prior bar's range. Neutral (compression)."""
    return 100 if b.h[i] < b.h[i - 1] and b.lo[i] > b.lo[i - 1] else 0


def outside_bar(b: _Bars, i: int) -> int:
    """The whole range strictly outside the prior bar's range, closing beyond the prior close in its own
    direction (bullish: white and above the prior close; bearish: black and below it). Ranges, not bodies:
    this differs from engulfing, which compares real bodies."""
    if not (b.h[i] > b.h[i - 1] and b.lo[i] < b.lo[i - 1]):
        return 0
    if b.bull(i) and b.c[i] > b.c[i - 1]:
        return 100
    if b.bear(i) and b.c[i] < b.c[i - 1]:
        return -100
    return 0


def stomach(b: _Bars, i: int) -> int:
    """Above the stomach (+100): after a decline, a long black bar then a white bar that opens and closes at or
    above the black body's midpoint. Below the stomach (−100) mirrors it after an advance."""
    if i < LOCAL:
        return 0
    mid = (b.o[i - 1] + b.c[i - 1]) / 2
    if b.bear(i - 1) and b.long(i - 1, i - 1) and b.c[i - 1] < b.c[i - LOCAL] and b.bull(i) and b.o[i] >= mid and b.c[i] >= mid:
        return 100
    if b.bull(i - 1) and b.long(i - 1, i - 1) and b.c[i - 1] > b.c[i - LOCAL] and b.bear(i) and b.o[i] <= mid and b.c[i] <= mid:
        return -100
    return 0


def tower(b: _Bars, i: int) -> int:
    """Tower bottom (+100): a long black bar, TOWER_SMALL small-bodied bars that stay below its open, then a long
    white bar closing above all of them. Tower top (−100) mirrors it."""
    s = TOWER_SMALL
    first, ref = i - s - 1, i - s - 1
    mids = range(first + 1, i)
    if not all(b.small(j, ref) for j in mids):
        return 0
    hi_mid, lo_mid = max(b.h[j] for j in mids), min(b.lo[j] for j in mids)
    if b.bear(first) and b.long(first, ref) and b.bull(i) and b.long(i, ref) and hi_mid < b.o[first] and b.c[i] > hi_mid:
        return 100
    if b.bull(first) and b.long(first, ref) and b.bear(i) and b.long(i, ref) and lo_mid > b.o[first] and b.c[i] < lo_mid:
        return -100
    return 0


def pan(b: _Bars, i: int) -> int:
    """Fry-pan bottom (+100): PAN_BARS small-bodied bars whose lowest body sits in the middle half of the run
    with both ends at least one average body higher (a rounded base), then a bar that opens with a gap above
    the prior bar's body. Dumpling top (−100) mirrors it with a gap down."""
    m = PAN_BARS
    first, ref = i - m, i - m
    run = range(first, i)
    if not all(b.small(j, ref) for j in run):
        return 0
    bots, tops = b.bot[first:i], b.top[first:i]
    lo_at, hi_at = int(np.argmin(bots)), int(np.argmax(tops))
    unit = b.avg_body[ref]
    quarter = m // 4
    if quarter <= lo_at < m - quarter and min(b.bot[first], b.bot[i - 1]) - bots[lo_at] >= unit and b.o[i] > b.top[i - 1] and b.bull(i):
        return 100
    if quarter <= hi_at < m - quarter and tops[hi_at] - max(b.top[first], b.top[i - 1]) >= unit and b.o[i] < b.bot[i - 1] and b.bear(i):
        return -100
    return 0


def narrow_range(b: _Bars, i: int) -> int:
    """NR7: the narrowest high–low range of the last NR_BARS bars (strictly narrower than each of the other six).
    Neutral (volatility compression)."""
    w = b.rng[i - NR_BARS + 1 : i]
    return 100 if b.rng[i] < w.min() else 0


def new_price_lines(b: _Bars, i: int) -> int:
    """NEW_LINES consecutive higher highs (−100, an extended advance prone to exhaustion) or lower lows (+100).
    Reported only on the bar that completes the count, not on each later bar of the run."""
    k = NEW_LINES
    if i < k + 1:
        return 0
    up = all(b.h[j] > b.h[j - 1] for j in range(i - k + 1, i + 1))
    dn = all(b.lo[j] < b.lo[j - 1] for j in range(i - k + 1, i + 1))
    prev_up = all(b.h[j] > b.h[j - 1] for j in range(i - k, i))
    prev_dn = all(b.lo[j] < b.lo[j - 1] for j in range(i - k, i))
    if up and not prev_up:
        return -100
    if dn and not prev_dn:
        return 100
    return 0


def key_reversal(b: _Bars, i: int) -> int:
    """Bullish key reversal (+100): the lowest low of the last 10 bars, then a close above the prior close.
    Bearish (−100): the highest high of the last 10 bars, then a close below the prior close. Unlike an outside
    bar it does not require the opposite extreme to be exceeded."""
    w = slice(i - 9, i + 1)
    if b.lo[i] < b.lo[i - 1] and b.lo[i] <= b.lo[w].min() and b.c[i] > b.c[i - 1]:
        return 100
    if b.h[i] > b.h[i - 1] and b.h[i] >= b.h[w].max() and b.c[i] < b.c[i - 1]:
        return -100
    return 0


def gapping_two(b: _Bars, i: int) -> int:
    """Gapping two candles. Bearish (−100): a falling window (high below the prior low) followed by a second
    black bar with a lower high and a lower close, the gap left open. Bullish (+100) mirrors it with a rising
    window and two white bars. Continuation in the gap's direction."""
    a, x = i - 1, i
    if b.h[a] < b.lo[a - 1] and b.bear(a) and b.bear(x) and b.h[x] < b.h[a] and b.c[x] < b.c[a] and b.h[x] < b.lo[a - 1]:
        return -100
    if b.lo[a] > b.h[a - 1] and b.bull(a) and b.bull(x) and b.lo[x] > b.lo[a] and b.c[x] > b.c[a] and b.lo[x] > b.h[a - 1]:
        return 100
    return 0


# code: (name, usual bias, pattern type, span, rule)
DETECTORS: dict[str, tuple[str, str, str, int, Callable[[_Bars, int], int]]] = {
    "TXPTWEEZERS": ("Tweezer Top/Bottom", "either", "reversal", 2, tweezers),
    "TXPWINDOW": ("Rising/Falling Window", "either", "continuation", 2, window),
    "TXPINSIDEBAR": ("Inside Bar", "indecision", "indecision", 2, inside_bar),
    "TXPOUTSIDEBAR": ("Outside Bar", "either", "reversal", 2, outside_bar),
    "TXPSTOMACH": ("Above/Below the Stomach", "either", "reversal", 2, stomach),
    "TXPTOWER": ("Tower Top/Bottom", "either", "reversal", TOWER_SMALL + 2, tower),
    "TXPPAN": ("Fry-pan Bottom / Dumpling Top", "either", "reversal", PAN_BARS + 1, pan),
    "TXPNR7": ("Narrow Range (NR7)", "indecision", "indecision", NR_BARS, narrow_range),
    "TXPNEWLINES": ("Eight New Price Lines", "either", "reversal", NEW_LINES + 1, new_price_lines),
    "TXPKEYREVERSAL": ("Key Reversal", "either", "reversal", 10, key_reversal),
    "TXPGAPPING2": ("Gapping Two Candles", "either", "continuation", 3, gapping_two),
}


def run(code: str, o: np.ndarray, h: np.ndarray, lo: np.ndarray, c: np.ndarray) -> np.ndarray:
    _, _, _, span, rule = DETECTORS[code]
    return _scan(_Bars(o, h, lo, c), span, rule)
