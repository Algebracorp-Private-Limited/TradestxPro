"""Turns a validated request into indicator outputs with provenance."""

from __future__ import annotations

import datetime as dt
import math
import platform

import numpy as np
import scipy
import talib

from ..core.errors import BadRequest, InsufficientData, NotFound, TooLarge
from ..schemas.indicators import CalculateResponse, Provenance, Series
from .registry import DATA_DEPENDENT_WARMUP, REGISTRY, resolve_params

ENGINE = "python-numpy"
ENGINE_VERSION = "0.2.0"
LIBRARIES = {"python": platform.python_version(), "numpy": np.__version__, "scipy": scipy.__version__, "ta-lib": str(talib.__version__)}


def _column(series: Series, name: str) -> np.ndarray:
    col = getattr(series, name)
    if col is None:
        raise BadRequest(f"this indicator needs the '{name}' column")
    arr = np.array([math.nan if v is None else v for v in col], dtype=float)
    if name == "time":
        return arr
    if np.isinf(arr).any():
        raise BadRequest(f"'{name}' contains an infinite value")
    check_range(name, arr)
    return arr


PRICE_COLUMNS = ("open", "high", "low", "close", "benchmark")


def check_range(name: str, arr: np.ndarray) -> None:
    """Prices must be positive and volume non-negative: returns, logs and percentages are undefined otherwise.

    A zero close made returns infinite and some outputs blank for the rest of the series. Use null for a missing bar.
    """
    with np.errstate(invalid="ignore"):
        bad = arr <= 0 if name in PRICE_COLUMNS else arr < 0 if name == "volume" else np.zeros(len(arr), dtype=bool)
    if bad.any():
        i = int(np.argmax(bad))
        need = "positive" if name in PRICE_COLUMNS else "non-negative"
        raise BadRequest(f"'{name}' must be {need}; bar {i} is {arr[i]:g} (use null for a missing value)")


def calculate(indicator: str, params: dict[str, float], series: Series, max_len: int, request_id: str | None) -> CalculateResponse:
    d = REGISTRY.get(indicator)
    if d is None:
        raise NotFound(f"unknown indicator '{indicator}'")
    n = series.length()
    if n > max_len:
        raise TooLarge(f"series has {n} bars; the maximum is {max_len}")
    try:
        p = resolve_params(d, params)
    except ValueError as e:
        raise BadRequest(str(e)) from e
    data = {name: _column(series, name) for name in d.inputs}
    if "high" in data and "low" in data:
        h, lo = data["high"], data["low"]
        bad = ~np.isnan(h) & ~np.isnan(lo) & (h < lo)
        if bad.any():
            raise BadRequest(f"high < low at bar {int(np.argmax(bad))}")
    # Missing-data policy (same as the XChart engine for absent bars): drop bars with a missing required
    # value, calculate on the rest (recursions continue across the gap), and return null on the dropped bars.
    present = np.ones(n, dtype=bool)
    for k, a in data.items():
        if k != "benchmark":
            present &= ~np.isnan(a)
    sub = {k: v[present] for k, v in data.items()}
    if "close" not in sub and "open" in sub:
        sub["close"] = sub["open"]
    warm = d.warmup(p)
    need = 2 if d.id in DATA_DEPENDENT_WARMUP else warm
    if int(present.sum()) <= need:
        raise InsufficientData(f"{d.id} with these parameters needs more than {warm} complete bars; got {int(present.sum())}")
    with np.errstate(all="ignore"):
        raw = d.compute(sub, p)
    outputs: dict[str, list[float | None]] = {}
    for k, v in raw.items():
        full = np.full(n, np.nan)
        full[present] = v[: int(present.sum())]
        outputs[k] = [None if not math.isfinite(x) else float(x) for x in full.tolist()]
    return CalculateResponse(
        indicator=d.id,
        params=p,
        warmup=warm,
        outputs=outputs,
        provenance=Provenance(engine=ENGINE, engineVersion=ENGINE_VERSION, library=LIBRARIES, calculatedAt=dt.datetime.now(dt.UTC).isoformat(timespec="seconds"), inputBars=n, requestId=request_id),
    )
