"""TA-Lib as a third, independent reference (C library, BSD-2). Only indicators TA-Lib actually implements.

Keys are the TypeScript ids/outputs; values compute the same quantity with TA-Lib at the same parameters.
Where TA-Lib's convention differs from the documented one, the comparator reports `converges` or `mismatch`
and FINANCIAL_VALIDATION_REPORT.md explains the convention.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np
import talib

A = np.ndarray
P = dict[str, float]


def _i(p: P, k: str) -> int:
    return int(p[k])


REF: dict[str, Callable[[dict[str, Any], P], dict[str, A]]] = {
    "sma": lambda d, p: {"sma": talib.SMA(d["close"], _i(p, "length"))},
    "ema": lambda d, p: {"ema": talib.EMA(d["close"], _i(p, "length"))},
    "wma": lambda d, p: {"wma": talib.WMA(d["close"], _i(p, "length"))},
    "dema": lambda d, p: {"dema": talib.DEMA(d["close"], _i(p, "length"))},
    "tema": lambda d, p: {"tema": talib.TEMA(d["close"], _i(p, "length"))},
    "trima": lambda d, p: {"trima": talib.TRIMA(d["close"], _i(p, "length"))},
    "kama": lambda d, p: {"kama": talib.KAMA(d["close"], _i(p, "length"))},
    "t3": lambda d, p: {"t3": talib.T3(d["close"], _i(p, "length"), p["vfactor"])},
    "rsi": lambda d, p: {"rsi": talib.RSI(d["close"], _i(p, "length"))},
    "macd": lambda d, p: dict(zip(("macd", "signal", "hist"), talib.MACD(d["close"], _i(p, "fast"), _i(p, "slow"), _i(p, "signal")), strict=True)),
    "stoch": lambda d, p: dict(zip(("k", "d"), talib.STOCH(d["high"], d["low"], d["close"], _i(p, "k"), _i(p, "smooth"), 0, _i(p, "d"), 0), strict=True)),
    "cci": lambda d, p: {"cci": talib.CCI(d["high"], d["low"], d["close"], _i(p, "length"))},
    "willr": lambda d, p: {"wr": talib.WILLR(d["high"], d["low"], d["close"], _i(p, "length"))},
    "roc": lambda d, p: {"roc": talib.ROC(d["close"], _i(p, "length"))},
    "mom": lambda d, p: {"mom": talib.MOM(d["close"], _i(p, "length"))},
    "atr": lambda d, p: {"atr": talib.ATR(d["high"], d["low"], d["close"], _i(p, "length"))},
    "natr": lambda d, p: {"natr": talib.NATR(d["high"], d["low"], d["close"], _i(p, "length"))},
    "bb": lambda d, p: dict(zip(("upper", "mid", "lower"), talib.BBANDS(d["close"], _i(p, "length"), p["mult"], p["mult"], 0), strict=True)),
    "adx": lambda d, p: {
        "adx": talib.ADX(d["high"], d["low"], d["close"], _i(p, "length")),
        "pdi": talib.PLUS_DI(d["high"], d["low"], d["close"], _i(p, "length")),
        "mdi": talib.MINUS_DI(d["high"], d["low"], d["close"], _i(p, "length")),
    },
    "obv": lambda d, p: {"obv": talib.OBV(d["close"], d["volume"])},
    "mfi": lambda d, p: {"mfi": talib.MFI(d["high"], d["low"], d["close"], d["volume"], _i(p, "length"))},
    "adl": lambda d, p: {"adl": talib.AD(d["high"], d["low"], d["close"], d["volume"])},
    "chaikinosc": lambda d, p: {"co": talib.ADOSC(d["high"], d["low"], d["close"], d["volume"], _i(p, "fast"), _i(p, "slow"))},
    "cmo": lambda d, p: {"cmo": talib.CMO(d["close"], _i(p, "length"))},
    "trix": lambda d, p: {"trix": talib.TRIX(d["close"], _i(p, "length"))},
    "uo": lambda d, p: {"uo": talib.ULTOSC(d["high"], d["low"], d["close"], _i(p, "fast"), _i(p, "mid"), _i(p, "slow"))},
    "aroon": lambda d, p: dict(zip(("down", "up"), talib.AROON(d["high"], d["low"], _i(p, "length")), strict=True)),
    "aroonosc": lambda d, p: {"osc": talib.AROONOSC(d["high"], d["low"], _i(p, "length"))},
    "stddev": lambda d, p: {"sd": talib.STDDEV(d["close"], _i(p, "length"), 1)},
    "variance": lambda d, p: {"var": talib.VAR(d["close"], _i(p, "length"), 1)},
    "linreg": lambda d, p: {"lr": talib.LINEARREG(d["close"], _i(p, "length"))},
    "lrslope": lambda d, p: {"slope": talib.LINEARREG_SLOPE(d["close"], _i(p, "length"))},
    "lrintercept": lambda d, p: {"icpt": talib.LINEARREG_INTERCEPT(d["close"], _i(p, "length"))},
    "psar": lambda d, p: {"sar": talib.SAR(d["high"], d["low"], p["step"], p["max"])},
    "highesthigh": lambda d, p: {"hh": talib.MAX(d["high"], _i(p, "length"))},
    "lowestlow": lambda d, p: {"ll": talib.MIN(d["low"], _i(p, "length"))},
    "ppo": lambda d, p: {"ppo": talib.PPO(d["close"], _i(p, "fast"), _i(p, "slow"), 1)},
    "mcginley": lambda d, p: {},
}


def _cfo(d: dict[str, Any], p: P) -> dict[str, A]:
    # TA-Lib TSF at bar t is the regression forecast for t + 1 from bars ≤ t, so the forecast for bar t is TSF[t − 1].
    c = d["close"]
    tsf = np.concatenate([[np.nan], talib.TSF(c, _i(p, "length"))[:-1]])
    return {"cfo": 100 * (c - tsf) / c}


REF["cfo"] = _cfo
REF.pop("mcginley")
