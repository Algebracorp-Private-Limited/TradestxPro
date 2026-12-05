"""Shared input checks and result helpers for the statistics modules."""

from __future__ import annotations

import math
import warnings
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from typing import Any

import numpy as np

SIGNIFICANCE = 0.05


def series(values: Sequence[float | None], name: str, min_len: int) -> np.ndarray:
    """A complete, finite series: time-series models need contiguous observations, so gaps are refused rather
    than silently bridged (drop incomplete bars before calling, and say so in the result)."""
    a = np.array([math.nan if v is None else v for v in values], dtype=float)
    if not np.isfinite(a).all():
        i = int(np.argmax(~np.isfinite(a)))
        raise ValueError(f"'{name}' has a missing or non-finite value at index {i}: time-series tests need contiguous observations")
    if len(a) < min_len:
        raise ValueError(f"'{name}' has {len(a)} observations; at least {min_len} are needed")
    if np.ptp(a) == 0:
        raise ValueError(f"'{name}' is constant: the test is undefined")
    return a


def fnum(v: Any, digits: int | None = None) -> float | None:
    """JSON-safe float: NaN and infinity become null."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f):
        return None
    return round(f, digits) if digits is not None else f


def flist(a: Any) -> list[float | None]:
    return [fnum(v) for v in np.asarray(a, dtype=float).ravel()]


@contextmanager
def captured_warnings() -> Iterator[list[str]]:
    """Library warnings (convergence, p-value outside the table) become part of the result instead of the log."""
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        out: list[str] = []
        yield out
        seen: set[str] = set()
        for x in w:
            msg = str(x.message).strip().splitlines()[0]
            if msg not in seen:
                seen.add(msg)
                out.append(msg)


def run_with_warnings[T](fn: Callable[[], T]) -> tuple[T, list[str]]:
    with captured_warnings() as w:
        r = fn()
    return r, w


def half_life(spread: np.ndarray) -> dict[str, Any]:
    """Ornstein-Uhlenbeck half-life from Δs_t = a + b·s_{t−1} + e_t: half-life = −ln 2 / ln(1 + b) for −1 < b < 0.
    No mean reversion (b ≥ 0) or an explosive/oscillating fit (b ≤ −1) has no half-life."""
    s = np.asarray(spread, dtype=float)
    lag, ds = s[:-1], np.diff(s)
    if len(ds) < 3 or float(np.ptp(lag)) == 0.0:
        raise ValueError("the lagged series is constant (or too short), so the mean-reversion coefficient is not identified")
    x = np.column_stack([np.ones_like(lag), lag])
    coef, *_ = np.linalg.lstsq(x, ds, rcond=None)
    b = float(coef[1])
    resid = ds - x @ coef
    se = math.sqrt(float(resid @ resid) / (len(ds) - 2) / float(((lag - lag.mean()) ** 2).sum()))
    hl = -math.log(2) / math.log1p(b) if -1 < b < 0 else None
    return {"coefficient": b, "standardError": se, "halfLifePeriods": hl, "meanReverting": hl is not None}


def ljung_box(resid: np.ndarray, lags: list[int], dof: int = 0) -> list[dict[str, Any]]:
    from statsmodels.stats.diagnostic import acorr_ljungbox

    lags = [lag for lag in lags if dof < lag < len(resid)]
    if not lags:
        return []
    lb = acorr_ljungbox(resid, lags=lags, model_df=dof)
    return [{"lag": int(lag), "statistic": fnum(s), "pValue": fnum(p), "autocorrelated": bool(p < SIGNIFICANCE)} for lag, s, p in zip(lags, lb["lb_stat"], lb["lb_pvalue"], strict=True)]
