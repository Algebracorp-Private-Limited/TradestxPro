"""Turns a validated request into indicator outputs with provenance."""

from __future__ import annotations

import datetime as dt
import math
import platform
from collections.abc import Callable

import numpy as np
import scipy
import talib

from ..core.errors import BadRequest, InsufficientData, NotFound, TooLarge
from ..schemas.indicators import CalculateResponse, Provenance, Series
from .registry import REGISTRY, resolve_params

ENGINE = "python-talib"
ENGINE_VERSION = "0.1.0"
LIBRARIES = {"python": platform.python_version(), "numpy": np.__version__, "scipy": scipy.__version__, "ta-lib": str(talib.__version__)}


def _column(series: Series, name: str) -> np.ndarray:
    col = getattr(series, name)
    if col is None:
        raise BadRequest(f"this indicator needs the '{name}' column")
    arr = np.array([math.nan if v is None else v for v in col], dtype=float)
    if np.isinf(arr).any():
        raise BadRequest(f"'{name}' contains an infinite value")
    return arr


def _compute_with_gaps(compute: Callable[[dict[str, np.ndarray], dict[str, float]], dict[str, np.ndarray]], data: dict[str, np.ndarray], p: dict[str, float], n: int, warm: int) -> dict[str, np.ndarray]:
    """TA-Lib lets one NaN poison every later value of running-sum indicators, so gaps are handled explicitly:
    each contiguous run of complete bars is calculated on its own (too-short runs stay null)."""
    valid = np.ones(n, dtype=bool)
    for a in data.values():
        valid &= ~np.isnan(a)
    if valid.all():
        return compute(data, p)
    out: dict[str, np.ndarray] = {}
    edges = np.flatnonzero(np.diff(np.concatenate([[0], valid.astype(int), [0]])))
    for start, stop in zip(edges[::2], edges[1::2], strict=True):
        if stop - start <= warm:
            continue
        part = compute({k: v[start:stop] for k, v in data.items()}, p)
        for k, v in part.items():
            if k not in out:  # allocate each full-length output once, not per gap
                out[k] = np.full(n, np.nan)
            out[k][start:stop] = v
    if not out:
        raise InsufficientData(f"no run of complete bars is longer than the {warm}-bar warm-up")
    return out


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
    data: dict[str, np.ndarray] = {str(name): _column(series, name) for name in d.inputs}
    if d.id in ("adx", "atr", "natr", "cci", "willr", "stoch", "mfi", "ad"):
        h, lo = data["high"], data["low"]
        bad = ~np.isnan(h) & ~np.isnan(lo) & (h < lo)
        if bad.any():
            raise BadRequest(f"high < low at bar {int(np.argmax(bad))}")
    warm = d.warmup(p)
    if n <= warm:
        raise InsufficientData(f"{d.id} with these parameters needs more than {warm} bars; got {n}")
    raw = _compute_with_gaps(d.compute, data, p, n, warm)
    outputs = {k: [None if not math.isfinite(x) else float(x) for x in v.tolist()] for k, v in raw.items()}
    return CalculateResponse(
        indicator=d.id,
        params=p,
        warmup=warm,
        outputs=outputs,
        provenance=Provenance(engine=ENGINE, engineVersion=ENGINE_VERSION, library=LIBRARIES, calculatedAt=dt.datetime.now(dt.UTC).isoformat(timespec="seconds"), inputBars=n, requestId=request_id),
    )
