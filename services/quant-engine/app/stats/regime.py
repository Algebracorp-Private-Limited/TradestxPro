"""Statistical regime evidence (4.1A.3.7): a two- or three-state Markov-switching model of returns and
change-point detection in the mean and variance of returns, plus the deterministic volatility regime and the
GARCH conditional volatility.

This is evidence for the deterministic regime engine (`lib/intelligence/technical/regime.ts`), which stays the
classifier of record and works without it. No future observations are used for the latest classification:
regime probabilities are the Hamilton *filtered* probabilities P(state_t | data up to t), never the smoothed
ones, and change points are reported with the date they became detectable, not back-dated.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from .common import fnum, run_with_warnings
from .volatility import fit_model, returns_series, vol_regime

MODEL_VERSION = "stats-regime-1.0.0"
MS_MIN = 250
SEED = 20261205
MS_MAX = 2000  # the most recent returns used by Markov switching (3 states on 2000 returns: ~5 s)
CP_MIN_SEGMENT = 20
CP_MAX = 5
CP_PREFIX_BUDGET = 25_000_000  # observations re-scanned (summed over prefix runs) to find when each change became detectable; about 1.5 s


# ---------------------------------------------------------------------------------------------------------------
# Markov switching
# ---------------------------------------------------------------------------------------------------------------


def markov_switching(values: list[float | None], k_regimes: int = 2, periods_per_year: float = 252.0) -> dict[str, Any]:
    """Hamilton (1989) Markov-switching mean and variance, fitted to returns in percent. States are ordered by
    volatility (state 0 = calmest). Only filtered probabilities are returned."""
    from statsmodels.tsa.regime_switching.markov_regression import MarkovRegression

    if k_regimes not in (2, 3):
        raise ValueError("k_regimes must be 2 or 3")
    r = returns_series(values, MS_MIN)
    truncated = len(r) > MS_MAX
    r = r[-MS_MAX:] * 100

    def fit() -> Any:
        mod = MarkovRegression(r, k_regimes=k_regimes, trend="c", switching_variance=True)
        best = None
        # The likelihood is multimodal: keep the better of the default start and a seeded random search.
        for search in (0, 20):
            np.random.seed(SEED)  # statsmodels draws the search starts from the global generator
            try:
                res = mod.fit(disp=False, search_reps=search)
            except (ValueError, RuntimeError, np.linalg.LinAlgError):
                continue
            if np.isfinite(res.llf) and (best is None or res.llf > best.llf):
                best = res
        if best is None:
            raise ValueError("the Markov-switching model could not be estimated on this series")
        return best

    res, warns = run_with_warnings(fit)
    names = list(res.model.param_names)
    p = dict(zip(names, np.asarray(res.params, dtype=float), strict=True))
    means = np.array([p[f"const[{i}]"] for i in range(k_regimes)])
    variances = np.array([p[f"sigma2[{i}]"] for i in range(k_regimes)])
    order = np.argsort(variances)
    filtered = np.asarray(res.filtered_marginal_probabilities, dtype=float)[:, order]
    trans = np.asarray(res.regime_transition, dtype=float)[:, :, 0]  # trans[i, j] = P(s_t = i | s_{t-1} = j)
    trans = trans[np.ix_(order, order)]
    stay = np.diag(trans)
    labels = ["calm", "turbulent"] if k_regimes == 2 else ["calm", "normal", "turbulent"]
    ann = math.sqrt(periods_per_year)
    states = [
        {
            "state": labels[i],
            "meanReturnPct": fnum(means[order[i]]),
            "volAnnualPct": fnum(math.sqrt(variances[order[i]]) * ann),
            "persistence": fnum(stay[i]),
            "expectedDurationPeriods": fnum(1 / (1 - stay[i])) if stay[i] < 1 else None,
        }
        for i in range(k_regimes)
    ]
    current = int(np.argmax(filtered[-1]))
    # Stability: how many of the last 10 filtered classifications agree with the current one.
    recent = np.argmax(filtered[-10:], axis=1)
    return {
        "model": f"Markov-switching mean and variance, {k_regimes} states",
        "observations": len(r),
        "truncatedToLatest": MS_MAX if truncated else None,
        "states": states,
        "transitionMatrix": {"from": labels, "to": labels, "probabilities": [[fnum(trans[j, i]) for j in range(k_regimes)] for i in range(k_regimes)]},
        "current": {
            "state": labels[current],
            "probability": fnum(filtered[-1, current]),
            "probabilities": {labels[i]: fnum(filtered[-1, i]) for i in range(k_regimes)},
            "agreementLast10": int((recent == current).sum()),
        },
        "filteredProbabilities": {labels[i]: [fnum(v, 6) for v in filtered[:, i]] for i in range(k_regimes)},
        "logLikelihood": fnum(res.llf),
        "aic": fnum(res.aic),
        "bic": fnum(res.bic),
        "warnings": warns,
        "lookAhead": (
            "Probabilities are filtered (each uses data up to its own date). Parameters are estimated on the whole sample, "
            "so earlier probabilities are not what a real-time user would have seen; the latest value has no look-ahead."
        ),
        "limitations": ("States are statistical (defined by mean and volatility), not economic. The likelihood has several local maxima; labels can swap between fits, which is why states are ordered by volatility."),
    }


# ---------------------------------------------------------------------------------------------------------------
# Change points
# ---------------------------------------------------------------------------------------------------------------


def _segment_cost(cs: np.ndarray, cs2: np.ndarray, a: int, b: int) -> float:
    """−2·max log-likelihood (up to constants) of a Gaussian segment x[a:b] with its own mean and variance:
    n·ln(σ̂²), σ̂² the maximum-likelihood variance. Computed from cumulative sums in O(1)."""
    n = b - a
    s, s2 = cs[b] - cs[a], cs2[b] - cs2[a]
    var = max(s2 / n - (s / n) ** 2, 1e-12)
    return n * math.log(var)


def best_split(x: np.ndarray, a: int, b: int, min_seg: int = CP_MIN_SEGMENT) -> tuple[int | None, float]:
    """The single split of x[a:b] that most reduces the Gaussian mean-and-variance cost."""
    if b - a < 2 * min_seg:
        return None, 0.0
    cs = np.concatenate([[0.0], np.cumsum(x[a:b])])
    cs2 = np.concatenate([[0.0], np.cumsum(x[a:b] * x[a:b])])
    m = b - a
    whole = _segment_cost(cs, cs2, 0, m)
    k = np.arange(min_seg, m - min_seg + 1)
    left_var = np.maximum(cs2[k] / k - (cs[k] / k) ** 2, 1e-12)
    rn = m - k
    right_var = np.maximum((cs2[m] - cs2[k]) / rn - ((cs[m] - cs[k]) / rn) ** 2, 1e-12)
    gain = whole - k * np.log(left_var) - rn * np.log(right_var)
    i = int(np.argmax(gain))  # first maximum, as a left-to-right scan with a strict comparison would give
    if not gain[i] > 0:
        return None, 0.0
    return a + int(k[i]), float(gain[i])


def _segment(x: np.ndarray, max_points: int, min_segment: int) -> list[int]:
    """Binary segmentation of x with penalty 3·ln(len(x)); the change points in the order they were found."""
    n = len(x)
    penalty = 3 * math.log(n)
    segments = [(0, n)]
    points: list[int] = []
    while len(points) < max_points:
        cands = [(best_split(x, a, b, min_segment), (a, b)) for a, b in segments if b - a >= 2 * min_segment]
        cands = [c for c in cands if c[0][0] is not None and c[0][1] > penalty]
        if not cands:
            break
        (k, _), (a, b) = max(cands, key=lambda c: c[0][1])
        assert k is not None
        points.append(k)
        segments.remove((a, b))
        segments += [(a, k), (k, b)]
    return points


def _first_detection(x: np.ndarray, k: int, max_points: int, min_segment: int, budget: list[int]) -> int | None:
    """The first observation t at which the detector, run on x[0..t] only, reports a change within
    minSegment/2 of k. None when the search budget runs out first."""
    tol = max(1, min_segment // 2)
    for t in range(k + min_segment - 1, len(x)):
        if budget[0] < t + 1:
            return None
        budget[0] -= t + 1
        if any(abs(j - k) <= tol for j in _segment(x[: t + 1], max_points, min_segment)):
            return t
    return None


def change_points(values: list[float | None], max_points: int = CP_MAX, min_segment: int = CP_MIN_SEGMENT, periods_per_year: float = 252.0) -> dict[str, Any]:
    """Binary segmentation for changes in the mean and variance of returns, with a BIC-style penalty of
    3·ln(n) per change (location plus two parameters). Each change is reported with the observation index where
    the new segment starts and the first observation at which the same detector, run on the data up to that
    observation only, finds it."""
    r = returns_series(values, 2 * min_segment)
    if not 1 <= max_points <= 10 or not 10 <= min_segment <= 250:
        raise ValueError("maxPoints must be 1–10 and minSegment 10–250")
    x = r * 100
    n = len(x)
    penalty = 3 * math.log(n)
    found = _segment(x, max_points, min_segment)
    budget = [CP_PREFIX_BUDGET]
    detection: dict[int, int | None] = {k: _first_detection(x, k, max_points, min_segment, budget) for k in sorted(found)}
    points = list(found)
    points.sort()
    bounds = [0, *points, n]
    ann = math.sqrt(periods_per_year)
    segs = [
        {
            "start": s,
            "end": e - 1,
            "length": e - s,
            "meanReturnPct": fnum(x[s:e].mean()),
            "volAnnualPct": fnum(x[s:e].std() * ann),
        }
        for s, e in zip(bounds[:-1], bounds[1:], strict=True)
    ]
    last = points[-1] if points else None
    return {
        "method": "binary segmentation, Gaussian mean and variance, penalty 3·ln(n)",
        "observations": n,
        "penalty": fnum(penalty),
        "minSegment": min_segment,
        "changePoints": [
            {
                "index": k,
                "detectableFrom": detection[k] if detection[k] is not None else n - 1,
                "detectionConfirmed": detection[k] is not None,
            }
            for k in points
        ],
        "segments": segs,
        "periodsSinceLastChange": (n - last) if last is not None else None,
        "currentSegment": segs[-1],
        "lookAhead": (
            "detectableFrom is the first observation at which the same detector, run on the data up to and including that observation only, reports a change within minSegment/2 of the index. "
            "When that search exceeds its budget the last observation is reported instead (detectionConfirmed false), which is conservative. "
            "Segment boundaries use the whole sample and are not real-time signals."
        ),
        "limitations": "Assumes independent Gaussian segments; volatility clustering inside a segment can produce spurious changes.",
    }


# ---------------------------------------------------------------------------------------------------------------
# Combined evidence
# ---------------------------------------------------------------------------------------------------------------


def statistical_regime(
    values: list[float | None],
    k_regimes: int = 2,
    periods_per_year: float = 252.0,
    as_of: str | None = None,
    data_version: str | None = None,
) -> dict[str, Any]:
    """All statistical regime evidence for one return series, with provenance and the inputs that were missing."""
    r = returns_series(values, 30)
    missing: list[str] = []
    out: dict[str, Any] = {
        "modelVersion": MODEL_VERSION,
        "asOf": as_of,
        "inputDataVersion": data_version,
        "observations": len(r),
        "volatilityRegime": vol_regime(values, periods_per_year),
    }
    if len(r) >= MS_MIN:
        try:
            out["markovSwitching"] = markov_switching(values, k_regimes, periods_per_year)
        except ValueError as e:
            missing.append(f"markovSwitching: {e}")
    else:
        missing.append(f"markovSwitching: needs {MS_MIN} returns")
    if len(r) >= 100:
        g = fit_model(values, "garch", horizon=1, periods_per_year=periods_per_year)
        cur = g["forecast"]["volAnnualPct"][0]
        lr = g["longRunVolAnnualPct"]
        out["garch"] = {
            "nextVolAnnualPct": cur,
            "longRunVolAnnualPct": lr,
            "ratioToLongRun": fnum(cur / lr) if cur and lr else None,
            "persistence": g["persistence"],
            "converged": g["converged"],
            "constraintsSatisfied": g["constraints"]["satisfied"],
        }
        out["changePoints"] = change_points(values, periods_per_year=periods_per_year)
    else:
        missing += ["garch: needs 100 returns", "changePoints: needs 100 returns"]
    out["missingInputs"] = missing
    out["limitations"] = [
        "Statistical evidence only; the deterministic regime engine combines it with trend, breadth and event inputs.",
        "Regimes are identified after the fact more reliably than in real time.",
    ]
    return out
