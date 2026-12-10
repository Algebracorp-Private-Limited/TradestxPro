"""Candlestick pattern recognition with context, confirmation, invalidation and in-sample evaluation:
TA-Lib's 61 rule-based detectors plus 11 original TradestXPro detectors (B.17, app/patterns/candle_ext.py)
for patterns TA-Lib does not provide. A pattern alone is not a trade signal: every result says so.

Detection uses only the bars up to and including the pattern's last bar (TA-Lib is causal). Confirmation
and evaluation use later bars and are reported separately, so they are never mixed into detection.
"""

from __future__ import annotations

from typing import Any, Literal

import numpy as np
import talib

from . import candle_ext as ext

Bias = Literal["bullish", "bearish", "either", "indecision"]

# (name, usual bias). TA-Lib returns +100/−100 (or ±200 for a confirmed Hikkake) with the actual direction.
PATTERNS: dict[str, tuple[str, Bias]] = {
    "CDL2CROWS": ("Two Crows", "bearish"),
    "CDL3BLACKCROWS": ("Three Black Crows", "bearish"),
    "CDL3INSIDE": ("Three Inside Up/Down", "either"),
    "CDL3LINESTRIKE": ("Three-Line Strike", "either"),
    "CDL3OUTSIDE": ("Three Outside Up/Down", "either"),
    "CDL3STARSINSOUTH": ("Three Stars in the South", "bullish"),
    "CDL3WHITESOLDIERS": ("Three White Soldiers", "bullish"),
    "CDLABANDONEDBABY": ("Abandoned Baby", "either"),
    "CDLADVANCEBLOCK": ("Advance Block", "bearish"),
    "CDLBELTHOLD": ("Belt-hold", "either"),
    "CDLBREAKAWAY": ("Breakaway", "either"),
    "CDLCLOSINGMARUBOZU": ("Closing Marubozu", "either"),
    "CDLCONCEALBABYSWALL": ("Concealing Baby Swallow", "bullish"),
    "CDLCOUNTERATTACK": ("Counterattack", "either"),
    "CDLDARKCLOUDCOVER": ("Dark Cloud Cover", "bearish"),
    "CDLDOJI": ("Doji", "indecision"),
    "CDLDOJISTAR": ("Doji Star", "either"),
    "CDLDRAGONFLYDOJI": ("Dragonfly Doji", "bullish"),
    "CDLENGULFING": ("Engulfing", "either"),
    "CDLEVENINGDOJISTAR": ("Evening Doji Star", "bearish"),
    "CDLEVENINGSTAR": ("Evening Star", "bearish"),
    "CDLGAPSIDESIDEWHITE": ("Up/Down-gap Side-by-side White Lines", "either"),
    "CDLGRAVESTONEDOJI": ("Gravestone Doji", "bearish"),
    "CDLHAMMER": ("Hammer", "bullish"),
    "CDLHANGINGMAN": ("Hanging Man", "bearish"),
    "CDLHARAMI": ("Harami", "either"),
    "CDLHARAMICROSS": ("Harami Cross", "either"),
    "CDLHIGHWAVE": ("High-Wave Candle", "indecision"),
    "CDLHIKKAKE": ("Hikkake", "either"),
    "CDLHIKKAKEMOD": ("Modified Hikkake", "either"),
    "CDLHOMINGPIGEON": ("Homing Pigeon", "bullish"),
    "CDLIDENTICAL3CROWS": ("Identical Three Crows", "bearish"),
    "CDLINNECK": ("In-Neck", "bearish"),
    "CDLINVERTEDHAMMER": ("Inverted Hammer", "bullish"),
    "CDLKICKING": ("Kicking", "either"),
    "CDLKICKINGBYLENGTH": ("Kicking by Length", "either"),
    "CDLLADDERBOTTOM": ("Ladder Bottom", "bullish"),
    "CDLLONGLEGGEDDOJI": ("Long-Legged Doji", "indecision"),
    "CDLLONGLINE": ("Long Line Candle", "either"),
    "CDLMARUBOZU": ("Marubozu", "either"),
    "CDLMATCHINGLOW": ("Matching Low", "bullish"),
    "CDLMATHOLD": ("Mat Hold", "either"),
    "CDLMORNINGDOJISTAR": ("Morning Doji Star", "bullish"),
    "CDLMORNINGSTAR": ("Morning Star", "bullish"),
    "CDLONNECK": ("On-Neck", "bearish"),
    "CDLPIERCING": ("Piercing", "bullish"),
    "CDLRICKSHAWMAN": ("Rickshaw Man", "indecision"),
    "CDLRISEFALL3METHODS": ("Rising/Falling Three Methods", "either"),
    "CDLSEPARATINGLINES": ("Separating Lines", "either"),
    "CDLSHOOTINGSTAR": ("Shooting Star", "bearish"),
    "CDLSHORTLINE": ("Short Line Candle", "either"),
    "CDLSPINNINGTOP": ("Spinning Top", "indecision"),
    "CDLSTALLEDPATTERN": ("Stalled Pattern", "bearish"),
    "CDLSTICKSANDWICH": ("Stick Sandwich", "bullish"),
    "CDLTAKURI": ("Takuri (Dragonfly Doji with very long lower shadow)", "bullish"),
    "CDLTASUKIGAP": ("Tasuki Gap", "either"),
    "CDLTHRUSTING": ("Thrusting", "bearish"),
    "CDLTRISTAR": ("Tristar", "either"),
    "CDLUNIQUE3RIVER": ("Unique 3 River", "bullish"),
    "CDLUPSIDEGAP2CROWS": ("Upside Gap Two Crows", "bearish"),
    "CDLXSIDEGAP3METHODS": ("Upside/Downside Gap Three Methods", "either"),
}
TALIB_CODES: frozenset[str] = frozenset(PATTERNS)
assert len(TALIB_CODES) == 61
PATTERNS.update({code: (d[0], d[1]) for code, d in ext.DETECTORS.items()})  # type: ignore[misc]
assert len(PATTERNS) == 72

# Pattern type, used for the Patterns menu categories (reversal / continuation / indecision). A classification
# of the textbook usage, not a claim about how the pattern performs.
CONTINUATION = {
    "CDL3LINESTRIKE",
    "CDLGAPSIDESIDEWHITE",
    "CDLINNECK",
    "CDLMATHOLD",
    "CDLONNECK",
    "CDLRISEFALL3METHODS",
    "CDLSEPARATINGLINES",
    "CDLTASUKIGAP",
    "CDLTHRUSTING",
    "CDLXSIDEGAP3METHODS",
    "CDLLONGLINE",
    "CDLCLOSINGMARUBOZU",
    "CDLMARUBOZU",
}
INDECISION = {"CDLDOJI", "CDLHIGHWAVE", "CDLLONGLEGGEDDOJI", "CDLRICKSHAWMAN", "CDLSHORTLINE", "CDLSPINNINGTOP"}
KIND: dict[str, str] = {code: (ext.DETECTORS[code][2] if code in ext.DETECTORS else "continuation" if code in CONTINUATION else "indecision" if code in INDECISION else "reversal") for code in PATTERNS}

# Bars spanned by multi-candle patterns (for the pattern's high/low range). Default 1.
SPAN = {
    "CDL2CROWS": 3,
    "CDL3BLACKCROWS": 3,
    "CDL3INSIDE": 3,
    "CDL3LINESTRIKE": 4,
    "CDL3OUTSIDE": 3,
    "CDL3STARSINSOUTH": 3,
    "CDL3WHITESOLDIERS": 3,
    "CDLABANDONEDBABY": 3,
    "CDLADVANCEBLOCK": 3,
    "CDLBREAKAWAY": 5,
    "CDLCONCEALBABYSWALL": 4,
    "CDLCOUNTERATTACK": 2,
    "CDLDARKCLOUDCOVER": 2,
    "CDLDOJISTAR": 2,
    "CDLENGULFING": 2,
    "CDLEVENINGDOJISTAR": 3,
    "CDLEVENINGSTAR": 3,
    "CDLGAPSIDESIDEWHITE": 3,
    "CDLHARAMI": 2,
    "CDLHARAMICROSS": 2,
    "CDLHIKKAKE": 3,
    "CDLHIKKAKEMOD": 4,
    "CDLHOMINGPIGEON": 2,
    "CDLIDENTICAL3CROWS": 3,
    "CDLINNECK": 2,
    "CDLKICKING": 2,
    "CDLKICKINGBYLENGTH": 2,
    "CDLLADDERBOTTOM": 5,
    "CDLMATCHINGLOW": 2,
    "CDLMATHOLD": 5,
    "CDLMORNINGDOJISTAR": 3,
    "CDLMORNINGSTAR": 3,
    "CDLONNECK": 2,
    "CDLPIERCING": 2,
    "CDLRISEFALL3METHODS": 5,
    "CDLSEPARATINGLINES": 2,
    "CDLSTALLEDPATTERN": 3,
    "CDLSTICKSANDWICH": 3,
    "CDLTASUKIGAP": 3,
    "CDLTHRUSTING": 2,
    "CDLTRISTAR": 3,
    "CDLUNIQUE3RIVER": 3,
    "CDLUPSIDEGAP2CROWS": 3,
    "CDLXSIDEGAP3METHODS": 3,
    **{code: d[3] for code, d in ext.DETECTORS.items()},
}

DISCLAIMER = "A candlestick pattern on its own is not a reliable trade signal; use it only with trend, level and volume context, and only after confirmation."


def _context(c: np.ndarray, i: int, lookback: int = 20) -> dict[str, Any]:
    """Trend before the pattern from bars ≤ i only: close vs its SMA and the SMA's slope."""
    if i + 1 < lookback + 5:
        return {"trend": "unknown", "detail": "not enough history for context"}
    sma = c[i + 1 - lookback : i + 1].mean()
    prev = c[i - 4 - lookback : i - 4].mean()
    slope = (sma / prev - 1) * 100
    trend = "uptrend" if c[i] > sma and slope > 0.5 else "downtrend" if c[i] < sma and slope < -0.5 else "sideways"
    return {"trend": trend, "closeVsSma20Pct": round(float((c[i] / sma - 1) * 100), 2), "sma20Slope5Pct": round(float(slope), 2)}


def detect(o: np.ndarray, h: np.ndarray, lo: np.ndarray, c: np.ndarray, t: list[int] | None, patterns: list[str] | None, confirm_bars: int, horizon: int) -> dict[str, Any]:
    names = patterns or list(PATTERNS)
    unknown = [p for p in names if p not in PATTERNS]
    if unknown:
        raise ValueError(f"unknown pattern(s): {', '.join(unknown[:5])}")
    n = len(c)
    found: list[dict[str, Any]] = []
    stats: dict[str, dict[str, Any]] = {}
    for code in names:
        sig = getattr(talib, code)(o, h, lo, c) if code in TALIB_CODES else ext.run(code, o, h, lo, c)
        name, bias = PATTERNS[code]
        span = SPAN.get(code, 1)
        neutral = bias == "indecision"
        fwd: list[float] = []
        for raw_i in np.flatnonzero(sig != 0):
            i = int(raw_i)
            # Indecision patterns carry no direction (TA-Lib returns +100 for them); they resolve to whichever side
            # of the pattern range closes first.
            direction = "neutral" if neutral else "bullish" if sig[i] > 0 else "bearish"
            ph, pl = float(h[max(0, i - span + 1) : i + 1].max()), float(lo[max(0, i - span + 1) : i + 1].min())
            status, at, broke = "pending", None, None
            for j in range(i + 1, min(n, i + 1 + confirm_bars)):
                up, dn = c[j] > ph, c[j] < pl
                if neutral and (up or dn):
                    status, at, broke = "confirmed", j, "bullish" if up else "bearish"
                    break
                if (direction == "bullish" and up) or (direction == "bearish" and dn):
                    status, at = "confirmed", j
                    break
                if (direction == "bullish" and dn) or (direction == "bearish" and up):
                    status, at = "invalidated", j
                    break
            else:
                if i + confirm_bars < n:
                    status = "unconfirmed"
            if i + horizon < n:
                r = (c[i + horizon] / c[i] - 1) * 100
                fwd.append(abs(r) if neutral else r if direction == "bullish" else -r)
            if neutral:
                conf = f"A close above {ph:.4g} or below {pl:.4g} within {confirm_bars} bars (the side that breaks first gives the direction)"
                inval = "None: an indecision pattern has no direction to invalidate"
            else:
                conf = f"A close {'above' if direction == 'bullish' else 'below'} {ph if direction == 'bullish' else pl:.4g} within {confirm_bars} bars"
                inval = f"A close {'below' if direction == 'bullish' else 'above'} {pl if direction == 'bullish' else ph:.4g}"
            found.append(
                {
                    "pattern": code,
                    "name": name,
                    "bias": bias,
                    "type": KIND[code],
                    "source": "talib" if code in TALIB_CODES else "tradestxpro",
                    "direction": direction,
                    "breakout": broke,
                    "strength": int(abs(sig[i])),
                    "bar": i,
                    "startBar": max(0, i - span + 1),
                    "time": t[i] if t else None,
                    "patternHigh": ph,
                    "patternLow": pl,
                    "confirmation": conf,
                    "invalidation": inval,
                    "status": status,
                    "statusBar": at,
                    "context": _context(c, i),
                }
            )
        if fwd:
            a = np.array(fwd)
            if neutral:
                stats[code] = {"occurrences": len(a), "horizonBars": horizon, "avgAbsMovePct": round(float(a.mean()), 3), "note": "indecision pattern: size of the move only, no direction"}
            else:
                stats[code] = {"occurrences": len(a), "horizonBars": horizon, "hitRatePct": round(float((a > 0).mean() * 100), 1), "avgMoveInSignalDirectionPct": round(float(a.mean()), 3)}
    found.sort(key=lambda x: (x["bar"], x["pattern"]))
    return {
        "patternsChecked": len(names),
        "detections": found,
        "inSampleEvaluation": stats,
        "evaluationNote": f"In-sample statistics of this series only ({horizon}-bar forward move in the signalled direction). Small samples are not evidence of an edge.",
        "disclaimer": DISCLAIMER,
    }
