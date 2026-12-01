"""Indicator registry: one entry per mathematically distinct indicator.

Parameter variants (RSI 9 vs RSI 14), aliases and extra output series are NOT separate indicators.
Each entry documents its formula, inputs, parameter limits, warm-up, outputs, missing-data treatment,
engines, reference library, numerical tolerance and validation status. 4.1A.1.3 extends the catalogue
and records cross-engine validation results; until then `validation` reflects what has been checked.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np
import talib
from talib import abstract

Category = Literal["trend", "momentum", "volatility", "volume", "market-structure", "statistics"]
Input = Literal["open", "high", "low", "close", "volume"]
Validation = Literal["unvalidated", "reference-library", "cross-validated", "failed"]


@dataclass(frozen=True)
class Param:
    name: str
    default: float
    min: float
    max: float
    integer: bool = True
    description: str = ""


@dataclass(frozen=True)
class IndicatorDef:
    id: str
    name: str
    category: Category
    formula: str
    inputs: tuple[Input, ...]
    params: tuple[Param, ...]
    outputs: tuple[str, ...]
    compute: Callable[[dict[str, np.ndarray], dict[str, float]], dict[str, np.ndarray]]
    methodology: str = ""
    missing_data: str = (
        "A missing (null) input bar is never interpolated. The series is split at gaps and each run of complete bars is "
        "calculated on its own, so outputs are null on the missing bar and through the warm-up after it. Cumulative "
        "indicators (OBV, A/D) restart from the gap."
    )
    timeframes: str = "Any bar interval: the calculation is per bar and timeframe-agnostic."
    incremental: bool = False  # the Python engine recalculates in batch; incremental updates stay in the TypeScript engine
    engines: tuple[str, ...] = ("python-talib",)
    reference: str = "TA-Lib 0.6+ C library (BSD-2-Clause), via the ta-lib Python wrapper"
    tolerance: float = 1e-9  # absolute, against the reference implementation with identical conventions
    validation: Validation = "reference-library"
    limitations: tuple[str, ...] = field(default_factory=tuple)

    def warmup(self, params: dict[str, float]) -> int:
        return lookback(self, params)


def _talib(fn_name: str, inputs: tuple[str, ...], outputs: tuple[str, ...], param_map: dict[str, str] | None = None) -> Callable[[dict[str, np.ndarray], dict[str, float]], dict[str, np.ndarray]]:
    fn = getattr(talib, fn_name)
    pm = param_map or {}

    def run(data: dict[str, np.ndarray], params: dict[str, float]) -> dict[str, np.ndarray]:
        kwargs = {pm.get(k, k): (int(v) if float(v).is_integer() else float(v)) for k, v in params.items()}
        res = fn(*[data[i] for i in inputs], **kwargs)
        arrs = res if isinstance(res, tuple) else (res,)
        return {name: np.asarray(a, dtype=float) for name, a in zip(outputs, arrs, strict=True)}

    run.talib_name = fn_name  # type: ignore[attr-defined]
    run.param_map = pm  # type: ignore[attr-defined]
    return run


def _with_lookback(
    fn: Callable[[dict[str, np.ndarray], dict[str, float]], dict[str, np.ndarray]], talib_name: str, param_map: dict[str, str]
) -> Callable[[dict[str, np.ndarray], dict[str, float]], dict[str, np.ndarray]]:
    """Attaches TA-Lib lookback metadata to a hand-composed compute function."""
    fn.talib_name = talib_name  # type: ignore[attr-defined]
    fn.param_map = param_map  # type: ignore[attr-defined]
    return fn


def lookback(d: IndicatorDef, params: dict[str, float]) -> int:
    """Warm-up bars (first non-null output index) from TA-Lib's own lookback for these parameters."""
    name = getattr(d.compute, "talib_name", None)
    if not name:
        return 0
    f = abstract.Function(name)  # type: ignore[attr-defined]
    pm: dict[str, str] = getattr(d.compute, "param_map", {})
    f.parameters = {pm.get(k, k): (int(v) if float(v).is_integer() else float(v)) for k, v in params.items()}
    return int(f.lookback)


P = Param


SMA_MATYPE = talib.MA_Type.SMA  # type: ignore[attr-defined]


def PERIOD(d: float = 14, lo: float = 2, hi: float = 1000) -> Param:  # noqa: N802
    return P("period", d, lo, hi, True, "Number of bars")


C: tuple[Input, ...] = ("close",)
HLC: tuple[Input, ...] = ("high", "low", "close")
HLCV: tuple[Input, ...] = ("high", "low", "close", "volume")
CV: tuple[Input, ...] = ("close", "volume")

_DEFS: list[IndicatorDef] = [
    IndicatorDef("sma", "Simple Moving Average", "trend", "SMA_t = (1/n) Σ_{i=0}^{n-1} C_{t-i}", C, (PERIOD(20),), ("value",), _talib("SMA", C, ("value",), {"period": "timeperiod"})),
    IndicatorDef(
        "ema",
        "Exponential Moving Average",
        "trend",
        "EMA_t = α C_t + (1-α) EMA_{t-1}, α = 2/(n+1); seeded with the SMA of the first n closes",
        C,
        (PERIOD(20),),
        ("value",),
        _talib("EMA", C, ("value",), {"period": "timeperiod"}),
        limitations=("Seed convention: TA-Lib seeds with an SMA; implementations seeded with the first close differ during the first ~3n bars",),
    ),
    IndicatorDef("wma", "Weighted Moving Average", "trend", "WMA_t = Σ (n-i) C_{t-i} / (n(n+1)/2)", C, (PERIOD(20),), ("value",), _talib("WMA", C, ("value",), {"period": "timeperiod"})),
    IndicatorDef("dema", "Double Exponential Moving Average", "trend", "DEMA = 2·EMA(C) − EMA(EMA(C))", C, (PERIOD(20),), ("value",), _talib("DEMA", C, ("value",), {"period": "timeperiod"})),
    IndicatorDef("tema", "Triple Exponential Moving Average", "trend", "TEMA = 3·EMA − 3·EMA(EMA) + EMA(EMA(EMA))", C, (PERIOD(20),), ("value",), _talib("TEMA", C, ("value",), {"period": "timeperiod"})),
    IndicatorDef(
        "adx",
        "Average Directional Index with ±DI",
        "trend",
        "+DM/−DM and TR smoothed with Wilder's method (α = 1/n); ±DI = 100·smoothed DM / smoothed TR; DX = 100·|+DI − −DI| / (+DI + −DI); ADX = Wilder average of DX",
        HLC,
        (PERIOD(14),),
        ("adx", "plus_di", "minus_di"),
        _with_lookback(
            lambda d, p: {
                "adx": talib.ADX(d["high"], d["low"], d["close"], timeperiod=int(p["period"])),
                "plus_di": talib.PLUS_DI(d["high"], d["low"], d["close"], timeperiod=int(p["period"])),
                "minus_di": talib.MINUS_DI(d["high"], d["low"], d["close"], timeperiod=int(p["period"])),
            },
            "ADX",
            {"period": "timeperiod"},
        ),
        limitations=("±DI start one bar after the first true range (earlier than ADX); `warmup` refers to the ADX output",),
    ),
    IndicatorDef(
        "rsi",
        "Relative Strength Index",
        "momentum",
        "RSI = 100 − 100/(1 + RS), RS = Wilder-smoothed gains / Wilder-smoothed losses (α = 1/n)",
        C,
        (PERIOD(14),),
        ("value",),
        _talib("RSI", C, ("value",), {"period": "timeperiod"}),
    ),
    IndicatorDef(
        "macd",
        "Moving Average Convergence Divergence",
        "momentum",
        "MACD = EMA_fast(C) − EMA_slow(C); signal = EMA_signal(MACD); histogram = MACD − signal",
        C,
        (P("fast", 12, 2, 500), P("slow", 26, 3, 1000), P("signal", 9, 1, 500)),
        ("macd", "signal", "histogram"),
        _talib("MACD", C, ("macd", "signal", "histogram"), {"fast": "fastperiod", "slow": "slowperiod", "signal": "signalperiod"}),
        limitations=("TA-Lib starts the fast EMA aligned to the slow EMA's first value; other implementations start both EMAs at bar 0",),
    ),
    IndicatorDef(
        "stoch",
        "Stochastic Oscillator",
        "momentum",
        "%K_raw = 100·(C − LL_k)/(HH_k − LL_k); %K = SMA_smoothK(%K_raw); %D = SMA_d(%K)",
        HLC,
        (P("k", 14, 1, 500), P("smooth_k", 3, 1, 100), P("d", 3, 1, 100)),
        ("k", "d"),
        _talib("STOCH", HLC, ("k", "d"), {"k": "fastk_period", "smooth_k": "slowk_period", "d": "slowd_period"}),
    ),
    IndicatorDef(
        "cci", "Commodity Channel Index", "momentum", "CCI = (TP − SMA_n(TP)) / (0.015 · MeanDev_n(TP)), TP = (H+L+C)/3", HLC, (PERIOD(20),), ("value",), _talib("CCI", HLC, ("value",), {"period": "timeperiod"})
    ),
    IndicatorDef("willr", "Williams %R", "momentum", "%R = −100·(HH_n − C)/(HH_n − LL_n)", HLC, (PERIOD(14),), ("value",), _talib("WILLR", HLC, ("value",), {"period": "timeperiod"})),
    IndicatorDef("roc", "Rate of Change", "momentum", "ROC = 100·(C_t / C_{t−n} − 1)", C, (PERIOD(10, 1),), ("value",), _talib("ROC", C, ("value",), {"period": "timeperiod"})),
    IndicatorDef("mom", "Momentum", "momentum", "MOM = C_t − C_{t−n}", C, (PERIOD(10, 1),), ("value",), _talib("MOM", C, ("value",), {"period": "timeperiod"})),
    IndicatorDef(
        "atr",
        "Average True Range",
        "volatility",
        "TR = max(H−L, |H−C_{t−1}|, |L−C_{t−1}|); ATR = Wilder average of TR (seeded with the SMA of the first n TRs)",
        HLC,
        (PERIOD(14, 1),),
        ("value",),
        _talib("ATR", HLC, ("value",), {"period": "timeperiod"}),
    ),
    IndicatorDef("natr", "Normalized Average True Range", "volatility", "NATR = 100·ATR / C", HLC, (PERIOD(14, 1),), ("value",), _talib("NATR", HLC, ("value",), {"period": "timeperiod"})),
    IndicatorDef(
        "bbands",
        "Bollinger Bands",
        "volatility",
        "middle = SMA_n(C); upper/lower = middle ± k·σ_n(C), σ = population standard deviation (divide by n)",
        C,
        (PERIOD(20), P("stddev", 2, 0.1, 10, False, "Band width in standard deviations")),
        ("upper", "middle", "lower"),
        _with_lookback(
            lambda d, p: dict(zip(("upper", "middle", "lower"), talib.BBANDS(d["close"], timeperiod=int(p["period"]), nbdevup=float(p["stddev"]), nbdevdn=float(p["stddev"]), matype=SMA_MATYPE), strict=True)),
            "BBANDS",
            {"period": "timeperiod", "stddev": "nbdevup"},
        ),
        limitations=("Uses the population standard deviation (÷n), as Bollinger specified; sample (÷n−1) versions are wider by √(n/(n−1))",),
    ),
    IndicatorDef(
        "obv",
        "On-Balance Volume",
        "volume",
        "OBV_t = OBV_{t−1} + sign(C_t − C_{t−1})·V_t",
        CV,
        (),
        ("value",),
        _talib("OBV", CV, ("value",)),
        limitations=("Cumulative: the level depends on where the series starts; only changes are comparable across sources",),
    ),
    IndicatorDef(
        "mfi",
        "Money Flow Index",
        "volume",
        "TP = (H+L+C)/3; MF = TP·V; MFI = 100 − 100/(1 + Σ positive MF / Σ negative MF) over n bars",
        HLCV,
        (PERIOD(14),),
        ("value",),
        _talib("MFI", HLCV, ("value",), {"period": "timeperiod"}),
    ),
    IndicatorDef(
        "ad",
        "Accumulation/Distribution Line",
        "volume",
        "AD_t = AD_{t−1} + ((C−L) − (H−C))/(H−L) · V",
        HLCV,
        (),
        ("value",),
        _talib("AD", HLCV, ("value",)),
        limitations=("Cumulative: the level depends on the series start", "Bars with H = L contribute 0"),
    ),
]

REGISTRY: dict[str, IndicatorDef] = {d.id: d for d in _DEFS}
assert len(REGISTRY) == len(_DEFS), "duplicate indicator id"


def describe(d: IndicatorDef) -> dict[str, Any]:
    return {
        "id": d.id,
        "name": d.name,
        "category": d.category,
        "formula": d.formula,
        "inputs": list(d.inputs),
        "params": [{"name": p.name, "default": p.default, "min": p.min, "max": p.max, "integer": p.integer, "description": p.description} for p in d.params],
        "outputs": list(d.outputs),
        "warmup": f"bars before the first value = lookback(params); default {d.warmup({p.name: p.default for p in d.params})}",
        "methodology": d.methodology or d.formula,
        "missingData": d.missing_data,
        "timeframes": d.timeframes,
        "incremental": d.incremental,
        "engines": list(d.engines),
        "reference": d.reference,
        "tolerance": d.tolerance,
        "validation": d.validation,
        "limitations": list(d.limitations),
    }


def resolve_params(d: IndicatorDef, given: dict[str, float] | None) -> dict[str, float]:
    given = dict(given or {})
    unknown = set(given) - {p.name for p in d.params}
    if unknown:
        raise ValueError(f"unknown parameter(s) for {d.id}: {', '.join(sorted(unknown))}")
    out: dict[str, float] = {}
    for p in d.params:
        v = float(given.get(p.name, p.default))
        if not np.isfinite(v) or v < p.min or v > p.max:
            raise ValueError(f"{d.id}.{p.name} must be between {p.min:g} and {p.max:g}")
        if p.integer and not v.is_integer():
            raise ValueError(f"{d.id}.{p.name} must be a whole number")
        out[p.name] = v
    if d.id == "macd" and out["fast"] >= out["slow"]:
        raise ValueError("macd.fast must be smaller than macd.slow")
    return out
