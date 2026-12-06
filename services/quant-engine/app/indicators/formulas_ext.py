"""Independent NumPy implementations of the Phase 4.1A.3A catalogue expansion (81 indicators).

Written from the documented formulas and conventions (catalog.json / TECHNICAL_INDICATOR_INVENTORY.md),
not translated from the TypeScript graph, so the cross-engine comparison checks two implementations.
Imported at the end of formulas.py, which registers every function here in FORMULAS.

Shared conventions (as documented):
- Recursive filters run over the bars where every input exists ("valid bars"); a bar with a missing input
  has no value and does not advance the recursion. Earlier-bar terms x[1], y[2] refer to earlier valid bars.
- Rolling windows need n consecutive bars with every input present.
- Divisions by zero give no value unless the indicator documents a fill value.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence

import numpy as np
from scipy.stats import rankdata

from .formulas import (
    NAN,
    A,
    Data,
    _n,
    atr,
    ema,
    formula,
    hlc3,
    linfit,
    nan_like,
    negligible,
    returns,
    rmax,
    rmin,
    rolling,
    rstd,
    rsum,
    safe_div,
    shift,
    sma,
    stoch_k,
    true_range,
    wilder,
)

SQ2PI = math.sqrt(2) * math.pi


# ----------------------------------------------------------------------------- helpers
def _valid(*cols: A) -> A:
    m = np.ones(len(cols[0]), dtype=bool)
    for c in cols:
        m &= ~np.isnan(c)
    return m


def _on_valid(fn: Callable[..., A], *cols: A) -> A:
    """Runs a recursion over the valid bars only and scatters the result back (missing bars → NaN)."""
    m = _valid(*cols)
    out = nan_like(cols[0])
    if m.any():
        out[m] = fn(*[c[m] for c in cols])
    return out


def _roll(cols: Sequence[A], n: int, fn: Callable[..., float]) -> A:
    """fn(*windows) per bar once n consecutive bars have every column present; windows are oldest → newest."""
    m = _valid(*cols)
    out = nan_like(cols[0])
    run = 0
    for i in range(len(m)):
        run = run + 1 if m[i] else 0
        if run >= n:
            out[i] = fn(*[c[i - n + 1 : i + 1] for c in cols])
    return out


def _roll_rows(cols: Sequence[A], n: int, fn: Callable[..., A], chunk: int = 2048) -> A:
    """Vectorised _roll: fn(*windows) takes 2-D windows (one row per bar, oldest → newest) and returns one
    value per row. Same bars and the same windows as _roll; rows are processed in chunks to bound memory."""
    m = _valid(*cols)
    out = nan_like(cols[0])
    if len(m) < n:
        return out
    # run length of consecutive valid bars ending at each bar
    idx = np.arange(len(m))
    last_bad = np.maximum.accumulate(np.where(m, -1, idx))
    ends = np.flatnonzero(idx - last_bad >= n)
    if not len(ends):
        return out
    views = [np.lib.stride_tricks.sliding_window_view(np.asarray(c, dtype=float), n) for c in cols]
    for k in range(0, len(ends), chunk):
        e = ends[k : k + chunk]
        out[e] = fn(*[v[e - n + 1] for v in views])
    return out


def _nanmap(fn: Callable[..., A], *cols: A) -> A:
    """Element-wise function that has no value where any input is missing."""
    with np.errstate(all="ignore"):
        r = np.asarray(fn(*cols), dtype=float)
    return np.where(_valid(*cols), r, NAN)


def _ss(x: A, n: float) -> A:
    """Ehlers Super Smoother over valid bars; the first two pass the input through."""
    a1 = math.exp(-SQ2PI / n)
    c2, c3 = 2 * a1 * math.cos(SQ2PI / n), -a1 * a1
    c1 = 1 - c2 - c3

    def run(v: A) -> A:
        y = v.copy()
        for j in range(2, len(v)):
            y[j] = c1 * (v[j] + v[j - 1]) / 2 + c2 * y[j - 1] + c3 * y[j - 2]
        return y

    return _on_valid(run, x)


def _hp2(x: A, n: float) -> A:
    w = SQ2PI / n
    al = (math.cos(w) + math.sin(w) - 1) / math.cos(w)

    def run(v: A) -> A:
        y = np.zeros(len(v))
        for j in range(2, len(v)):
            y[j] = (1 - al / 2) ** 2 * (v[j] - 2 * v[j - 1] + v[j - 2]) + 2 * (1 - al) * y[j - 1] - (1 - al) ** 2 * y[j - 2]
        return y

    return _on_valid(run, x)


def _laguerre(x: A, g: float) -> tuple[A, A]:
    def run(v: A) -> A:
        filt, rsi = np.empty(len(v)), np.empty(len(v))
        l0 = l1 = l2 = l3 = v[0]
        for j in range(len(v)):
            if j:
                p0, p1, p2, p3 = l0, l1, l2, l3
                l0 = (1 - g) * v[j] + g * p0
                l1 = -g * l0 + p0 + g * p1
                l2 = -g * l1 + p1 + g * p2
                l3 = -g * l2 + p2 + g * p3
            filt[j] = (l0 + 2 * l1 + 2 * l2 + l3) / 6
            diffs = (l0 - l1, l1 - l2, l2 - l3)
            cu = sum(e for e in diffs if e > 0)
            cd = -sum(e for e in diffs if e < 0)
            rsi[j] = 50.0 if cu + cd == 0 else 100 * cu / (cu + cd)
        return np.stack([filt, rsi])

    m = _valid(x)
    f, r = nan_like(x), nan_like(x)
    if m.any():
        res = run(x[m])
        f[m], r[m] = res[0], res[1]
    return f, r


def _slope(w: A) -> float:
    """Least-squares slope of w against t = 0 (oldest) … n−1."""
    t = np.arange(len(w), dtype=float)
    tc = t - t.mean()
    return float((tc * (w - w.mean())).sum() / (tc * tc).sum())


# ----------------------------------------------------------------------------- trend
@formula("frama", length=16)
def f_frama(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo, x = d["high"], d["low"], d["close"]
    half = _n(p, "length") // 2

    def alpha(hw: A, lw: A) -> float:
        older, newer = slice(0, half), slice(half, 2 * half)
        n1 = (hw[newer].max() - lw[newer].min()) / half
        n2 = (hw[older].max() - lw[older].min()) / half
        n3 = (hw.max() - lw.min()) / (2 * half)
        dim = (math.log(n1 + n2) - math.log(n3)) / math.log(2) if n1 + n2 > 0 and n3 > 0 else 1.0
        return min(1.0, max(0.01, math.exp(-4.6 * (dim - 1))))

    a = _roll([h, lo], 2 * half, alpha)

    def run(v: A, al: A) -> A:
        y = np.empty(len(v))
        y[0] = v[0]
        for j in range(1, len(v)):
            y[j] = al[j] * v[j] + (1 - al[j]) * y[j - 1]
        return y

    return {"frama": _on_valid(run, x, a)}


@formula("supersmoother", length=10)
def f_supersmoother(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"ss": _ss(d["close"], p["length"])}


@formula("roofing", hp=48, ss=10)
def f_roofing(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"roof": _ss(_hp2(d["close"], p["hp"]), p["ss"])}


@formula("decycler", length=60)
def f_decycler(d: Data, p: dict[str, float]) -> dict[str, A]:
    x = d["close"]
    return {"decycler": x - _hp2(x, p["length"])}


@formula("laguerre", gamma=0.8)
def f_laguerre(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"laguerre": _laguerre(d["close"], p["gamma"])[0]}


@formula("swma", length=21)
def f_swma(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    w = np.sin(np.pi * np.arange(1, n + 1) / (n + 1))  # symmetric, so the window orientation does not matter
    return {"swma": _roll([d["close"]], n, lambda v: float(v @ w / w.sum()))}


@formula("vhf", length=28)
def f_vhf(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")

    def f(w: A) -> float:
        path = np.abs(np.diff(w)).sum()
        return NAN if path == 0 else float((w[1:].max() - w[1:].min()) / path)

    return {"vhf": _roll([d["close"]], n + 1, f)}


@formula("rwi", length=14)
def f_rwi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    h, lo = d["high"], d["low"]
    den = atr(h, lo, d["close"], n) * math.sqrt(n)
    return {"high": safe_div(h - shift(lo, n), den), "low": safe_div(shift(h, n) - lo, den)}


@formula("pfe", length=10, smooth=5)
def f_pfe(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")

    def f(w: A) -> float:
        ch = w[-1] - w[0]
        return float(100 * np.sign(ch) * math.sqrt(ch * ch + n * n) / np.sqrt(np.diff(w) ** 2 + 1).sum())

    return {"pfe": ema(_roll([d["close"]], n + 1, f), _n(p, "smooth"))}


@formula("evwma", length=20)
def f_evwma(d: Data, p: dict[str, float]) -> dict[str, A]:
    x, v = d["close"], d["volume"]

    def run(xs: A, vs: A, tot: A) -> A:
        y = np.empty(len(xs))
        y[0] = xs[0]
        for j in range(1, len(xs)):
            y[j] = y[j - 1] if tot[j] == 0 else ((tot[j] - vs[j]) * y[j - 1] + vs[j] * xs[j]) / tot[j]
        return y

    return {"evwma": _on_valid(run, x, v, rsum(v, _n(p, "length")))}


@formula("itrend", alpha=0.07)
def f_itrend(d: Data, p: dict[str, float]) -> dict[str, A]:
    a = p["alpha"]

    def run(v: A) -> A:
        y = v.copy()
        for j in range(2, len(v)):
            if j < 7:
                y[j] = (v[j] + 2 * v[j - 1] + v[j - 2]) / 4
            else:
                y[j] = (a - a * a / 4) * v[j] + 0.5 * a * a * v[j - 1] - (a - 0.75 * a * a) * v[j - 2] + 2 * (1 - a) * y[j - 1] - (1 - a) ** 2 * y[j - 2]
        return y

    it = _on_valid(run, d["close"])
    return {"it": it, "trigger": 2 * it - shift(it, 2)}


@formula("ultsmoother", length=20)
def f_ultsmoother(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = p["length"]
    a1 = math.exp(-SQ2PI / n)
    c2, c3 = 2 * a1 * math.cos(SQ2PI / n), -a1 * a1
    c1 = (1 + c2 - c3) / 4

    def run(v: A) -> A:
        y = v.copy()
        for j in range(3, len(v)):
            y[j] = (1 - c1) * v[j] + (2 * c1 - c2) * v[j - 1] - (c1 + c3) * v[j - 2] + c2 * y[j - 1] + c3 * y[j - 2]
        return y

    return {"us": _on_valid(run, d["close"])}


@formula("gaussian", length=14)
def f_gaussian(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = p["length"]
    beta = (1 - math.cos(2 * math.pi / n)) / (math.sqrt(2) - 1)
    al = -beta + math.sqrt(beta * beta + 2 * beta)

    def run(v: A) -> A:
        y = v.copy()
        for j in range(2, len(v)):
            y[j] = al * al * v[j] + 2 * (1 - al) * y[j - 1] - (1 - al) ** 2 * y[j - 2]
        return y

    return {"gauss": _on_valid(run, d["close"])}


@formula("butterworth", length=14)
def f_butterworth(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = p["length"]
    a1 = math.exp(-SQ2PI / n)
    b1 = 2 * a1 * math.cos(SQ2PI / n)
    c1 = (1 - b1 + a1 * a1) / 4

    def run(v: A) -> A:
        y = v.copy()
        for j in range(2, len(v)):
            y[j] = c1 * (v[j] + 2 * v[j - 1] + v[j - 2]) + b1 * y[j - 1] - a1 * a1 * y[j - 2]
        return y

    return {"bw": _on_valid(run, d["close"])}


@formula("tdi", length=20)
def f_tdi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    mom = d["close"] - shift(d["close"], n)
    s = rsum(mom, n)
    return {"tdi": np.abs(s) - (rsum(np.abs(mom), 2 * n) - rsum(np.abs(mom), n)), "dir": s}


@formula("ravi", fast=7, slow=65)
def f_ravi(d: Data, p: dict[str, float]) -> dict[str, A]:
    f, s = sma(d["close"], _n(p, "fast")), sma(d["close"], _n(p, "slow"))
    return {"ravi": safe_div(100 * np.abs(f - s), s)}


@formula("tii", length=60)
def f_tii(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    avg = sma(d["close"], n)
    dev = d["close"] - avg
    dev = np.where(negligible(dev, avg), 0.0, dev)  # rounding residue on unchanged closes, not a move

    def f(w: A) -> float:
        up, dn = w[w > 0].sum(), -w[w < 0].sum()
        return 50.0 if up + dn == 0 else float(100 * up / (up + dn))

    return {"tii": _roll([dev], max(1, n // 2), f)}


@formula("hilo", length=3)
def f_hilo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    c = d["close"]
    sh, sl = sma(d["high"], n), sma(d["low"], n)
    ph, pl = shift(sh, 1), shift(sl, 1)
    direction, line = nan_like(c), nan_like(c)
    state = 0
    for i in range(len(c)):
        if math.isnan(c[i]) or math.isnan(ph[i]) or math.isnan(pl[i]):
            continue
        if c[i] > ph[i] and not negligible(c[i] - ph[i], ph[i]):
            state = 1
        elif c[i] < pl[i] and not negligible(pl[i] - c[i], pl[i]):
            state = -1
        if state:
            direction[i] = state
            line[i] = sl[i] if state > 0 else sh[i]
    return {"hilo": line, "dir": direction}


# ----------------------------------------------------------------------------- momentum
@formula("qstick", length=8)
def f_qstick(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"qstick": sma(d["close"] - d["open"], _n(p, "length"))}


def _rsi_window(w: A) -> float:
    up, dn = w[w > 0].sum(), -w[w < 0].sum()
    return 50.0 if up + dn == 0 else float(100 * up / (up + dn))


@formula("imi", length=14)
def f_imi(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"imi": _roll([d["close"] - d["open"]], _n(p, "length"), _rsi_window)}


@formula("laguerrersi", gamma=0.5)
def f_laguerrersi(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"lrsi": _laguerre(d["close"], p["gamma"])[1]}


@formula("smi", length=10, smooth=3, signal=3)
def f_smi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, s = _n(p, "length"), _n(p, "smooth")
    hh, ll = rmax(d["high"], n), rmin(d["low"], n)
    num = ema(ema(d["close"] - (hh + ll) / 2, s), s)
    den = ema(ema(hh - ll, s), s)
    smi = _nanmap(lambda a, b: np.where(b == 0, 0.0, 100 * a / (0.5 * b)), num, den)
    return {"smi": smi, "signal": ema(smi, _n(p, "signal"))}


@formula("cfo", length=14)
def f_cfo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    x = d["close"]
    a, b, _ = linfit(shift(x, 1), n)  # regression over the previous n bars, t = 0 … n−1
    return {"cfo": safe_div(100 * (x - (a + b * n)), x)}


@formula("dymoi", base=14, std=5, avg=10, min=5, max=30)
def f_dymoi(d: Data, p: dict[str, float]) -> dict[str, A]:
    c = d["close"]
    lo_, hi_ = sorted((_n(p, "min"), _n(p, "max")))  # a reversed range is treated as swapped
    base = _n(p, "base")
    sd = rstd(c, _n(p, "std"))
    ratio = _nanmap(lambda s, a, x: np.where(negligible(a, x), 0.0, s / a), sd, sma(sd, _n(p, "avg")), c)
    with np.errstate(all="ignore"):
        length = np.where(ratio <= 0, hi_, np.clip(np.floor(base / ratio), lo_, hi_))
    length = np.where(np.isnan(ratio), NAN, length)

    def f(cw: A, lw: A) -> float:
        k = int(lw[-1])
        return _rsi_window(np.diff(cw[-(k + 1) :]))

    return {"dymoi": _roll([c, length], hi_ + 1, f)}


@formula("psy", length=12)
def f_psy(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"psy": _roll([d["close"]], n + 1, lambda w: float(100 * (np.diff(w) > 0).sum() / n))}


@formula("cog", length=10)
def f_cog(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    pos = np.arange(n, 0, -1, dtype=float)  # oldest gets n, newest 1

    def f(w: A) -> float:
        s = w.sum()
        return NAN if s == 0 else float(-(pos * w).sum() / s)

    cog = _roll([d["close"]], n, f)
    return {"cog": cog, "signal": shift(cog, 1)}


@formula("disparity", length=14)
def f_disparity(d: Data, p: dict[str, float]) -> dict[str, A]:
    m = sma(d["close"], _n(p, "length"))
    return {"disparity": safe_div(100 * (d["close"] - m), m)}


@formula("pgo", length=14)
def f_pgo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"pgo": safe_div(d["close"] - sma(d["close"], n), ema(true_range(d["high"], d["low"], d["close"]), n))}


@formula("gapo", length=5)
def f_gapo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    rng = rmax(d["high"], n) - rmin(d["low"], n)
    with np.errstate(all="ignore"):
        return {"gapo": np.where(rng > 0, np.log(rng) / math.log(n), NAN)}


@formula("cybercycle", alpha=0.07)
def f_cybercycle(d: Data, p: dict[str, float]) -> dict[str, A]:
    a = p["alpha"]

    def run(v: A) -> A:
        y = np.zeros(len(v))
        sm = np.full(len(v), NAN)
        sm[3:] = (v[3:] + 2 * v[2:-1] + 2 * v[1:-2] + v[:-3]) / 6
        for j in range(2, len(v)):
            if j < 7:
                y[j] = (v[j] - 2 * v[j - 1] + v[j - 2]) / 4
            else:
                y[j] = (1 - a / 2) ** 2 * (sm[j] - 2 * sm[j - 1] + sm[j - 2]) + 2 * (1 - a) * y[j - 1] - (1 - a) ** 2 * y[j - 2]
        return y

    cyc = _on_valid(run, d["close"])
    return {"cycle": cyc, "trigger": shift(cyc, 1)}


@formula("bandpass", length=20, bandwidth=0.3)
def f_bandpass(d: Data, p: dict[str, float]) -> dict[str, A]:
    per = p["length"]
    if p["bandwidth"] >= per / 4:  # G ≤ 0: the recursion is unstable (resolve_params rejects this at the API)
        return {"bp": nan_like(d["close"])}
    l1 = math.cos(2 * math.pi / per)
    g1 = math.cos(p["bandwidth"] * 2 * math.pi / per)
    s1 = 1 / g1 - math.sqrt(1 / (g1 * g1) - 1)

    def run(v: A) -> A:
        y = np.zeros(len(v))
        for j in range(2, len(v)):
            y[j] = 0.5 * (1 - s1) * (v[j] - v[j - 2]) + l1 * (1 + s1) * y[j - 1] - s1 * y[j - 2]
        return y

    return {"bp": _on_valid(run, d["close"])}


def _flex(x: A, n: int, reflex: bool) -> A:
    f = _ss(x, n / 2)

    def window(w: A) -> float:  # w oldest → newest, n + 1 values; w[-1] is the current filtered value
        cur, past = w[-1], w[-2::-1]  # past[k − 1] = value k bars ago, k = 1 … n
        k = np.arange(1, n + 1, dtype=float)
        if reflex:
            slope = (w[0] - cur) / n
            v = float((cur + k * slope - past).sum() / n)
        else:
            v = float((cur - past).sum() / n)
        return 0.0 if negligible(v, cur) else v

    s = _roll([f], n + 1, window)

    def norm(v: A) -> A:
        out, ms = np.empty(len(v)), 0.0
        for j in range(len(v)):
            ms = 0.04 * v[j] * v[j] + 0.96 * ms
            out[j] = v[j] / math.sqrt(ms) if ms > 0 else 0.0
        return out

    return _on_valid(norm, s)


@formula("reflex", length=20)
def f_reflex(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"reflex": _flex(d["close"], _n(p, "length"), True)}


@formula("trendflex", length=20)
def f_trendflex(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"trendflex": _flex(d["close"], _n(p, "length"), False)}


@formula("ebsw", hp=40, ss=10)
def f_ebsw(d: Data, p: dict[str, float]) -> dict[str, A]:
    w = 2 * math.pi / p["hp"]
    a1 = (1 - math.sin(w)) / math.cos(w)

    def run(v: A) -> A:
        y = np.zeros(len(v))
        for j in range(1, len(v)):
            y[j] = 0.5 * (1 + a1) * (v[j] - v[j - 1]) + a1 * y[j - 1]
        return y

    filt = _ss(_on_valid(run, d["close"]), p["ss"])

    def wave(win: A) -> float:
        pw = float((win * win).mean())
        return float(win.mean() / math.sqrt(pw)) if pw > 0 else 0.0

    return {"wave": _roll([filt], 3, wave)}


@formula("dss", length=13, smooth=8)
def f_dss(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, s = _n(p, "length"), _n(p, "smooth")
    x1 = ema(stoch_k(d["close"], d["high"], d["low"], n), s)
    return {"dss": ema(stoch_k(x1, x1, x1, n), s)}


@formula("ttf", length=15)
def f_ttf(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")

    def f(hw: A, lw: A) -> float:
        buy = hw[n:].max() - lw[:n].min()
        sell = hw[:n].max() - lw[n:].min()
        return NAN if buy + sell == 0 else float(100 * (buy - sell) / (0.5 * (buy + sell)))

    return {"ttf": _roll([d["high"], d["low"]], 2 * n, f)}


@formula("pmo", first=35, second=20, signal=10)
def f_pmo(d: Data, p: dict[str, float]) -> dict[str, A]:
    a, b = _n(p, "first"), _n(p, "second")
    roc = 100 * (d["close"] / shift(d["close"], 1) - 1)
    pmo = ema(10 * ema(roc, a, 2 / a), b, 2 / b)
    return {"pmo": pmo, "signal": ema(pmo, _n(p, "signal"))}


@formula("dti", r=14, s=10, u=5)
def f_dti(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo = d["high"], d["low"]
    diff = np.fmax(h - shift(h, 1), 0) - np.fmax(shift(lo, 1) - lo, 0)
    diff = np.where(np.isnan(shift(h, 1)), NAN, diff)

    def tri(x: A) -> A:
        return ema(ema(ema(x, _n(p, "r")), _n(p, "s")), _n(p, "u"))

    return {"dti": _nanmap(lambda a, b: np.where(b == 0, 0.0, 100 * a / b), tri(diff), tri(np.abs(diff)))}


@formula("trendscore", start=11, end=20)
def f_trendscore(d: Data, p: dict[str, float]) -> dict[str, A]:
    a, b = sorted((_n(p, "start"), _n(p, "end")))
    x = d["close"]
    total = np.zeros(len(x))
    for k in range(a, b + 1):
        total += np.sign(x - shift(x, k))
    total[:b] = NAN
    return {"ts": np.where(np.isnan(x), NAN, total)}


@formula("williamsad")
def f_williamsad(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo, c = d["high"], d["low"], d["close"]
    pc = shift(c, 1)
    with np.errstate(invalid="ignore"):
        ad = np.where(c > pc, c - np.fmin(lo, pc), np.where(c < pc, c - np.fmax(h, pc), 0.0))
    return {"wad": _on_valid(np.cumsum, np.where(np.isnan(pc), NAN, ad))}


# ----------------------------------------------------------------------------- volatility
@formula("volratio", length=14)
def f_volratio(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo, c = d["high"], d["low"], d["close"]
    return {"vr": safe_div(true_range(h, lo, c), shift(atr(h, lo, c, _n(p, "length")), 1))}


@formula("accbands", length=20, factor=4)
def f_accbands(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, f = _n(p, "length"), p["factor"]
    h, lo = d["high"], d["low"]
    rel = safe_div(h - lo, h + lo)
    return {"upper": sma(h * (1 + f * rel), n), "mid": sma(d["close"], n), "lower": sma(lo * (1 - f * rel), n)}


@formula("projbands", length=14)
def f_projbands(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    ago = np.arange(n - 1, -1, -1, dtype=float)  # bars ago for each window position (oldest first)
    up = _roll([d["high"]], n, lambda w: float((w + _slope(w) * ago).max()))
    dn = _roll([d["low"]], n, lambda w: float((w + _slope(w) * ago).min()))
    return {"upper": up, "lower": dn}


@formula("squeeze", length=20, bbMult=2, kcMult=1.5)
def f_squeeze(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, bm, km = _n(p, "length"), p["bbMult"], p["kcMult"]
    h, lo, c = d["high"], d["low"], d["close"]
    mid, sd, rng = sma(c, n), rstd(c, n), sma(true_range(h, lo, c), n)
    on = _nanmap(lambda m, s, r: ((m - bm * s > m - km * r) & (m + bm * s < m + km * r)).astype(float), mid, sd, rng)
    dev = c - ((rmax(h, n) + rmin(lo, n)) / 2 + mid) / 2
    a, b, _ = linfit(dev, n)
    return {"mom": a + b * (n - 1), "on": on}


@formula("thermometer", length=22)
def f_thermometer(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo = d["high"], d["low"]
    ph, pl = shift(h, 1), shift(lo, 1)
    temp = _nanmap(lambda a, b, c, e: np.where((a < c) & (b > e), 0.0, np.fmax(np.abs(a - c), np.abs(e - b))), h, lo, ph, pl)
    return {"temp": temp, "ema": ema(temp, _n(p, "length"))}


@formula("safezone", length=10, coef=2.5)
def f_safezone(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, k = _n(p, "length"), p["coef"]

    def avg(pen: A) -> float:
        hit = pen[pen > 0]
        return float(hit.mean()) if len(hit) else 0.0

    long_ = _roll([d["low"]], n + 1, lambda w: float(w[-1] - k * avg(-np.diff(w))))
    short = _roll([d["high"]], n + 1, lambda w: float(w[-1] + k * avg(np.diff(w))))
    return {"long": long_, "short": short}


@formula("volstop", length=7, mult=3)
def f_volstop(d: Data, p: dict[str, float]) -> dict[str, A]:
    c, m = d["close"], p["mult"]
    rng = atr(d["high"], d["low"], c, _n(p, "length")) * m
    stop, direction = nan_like(c), nan_like(c)
    side, sic = 0, NAN
    for i in range(len(c)):
        if math.isnan(c[i]) or math.isnan(rng[i]):
            continue
        if side == 0:
            side, sic = 1, c[i]
        if side > 0:
            sic = max(sic, c[i])
            s = sic - rng[i]
            if c[i] < s:
                side, sic = -1, c[i]
                s = sic + rng[i]
        else:
            sic = min(sic, c[i])
            s = sic + rng[i]
            if c[i] > s:
                side, sic = 1, c[i]
                s = sic - rng[i]
        stop[i], direction[i] = s, side
    return {"stop": stop, "dir": direction}


@formula("fdi", length=30)
def f_fdi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")

    def f(w: A) -> float:
        r = w.max() - w.min()
        dy = np.zeros(n - 1) if r == 0 else np.diff(w) / r
        length = np.sqrt(dy * dy + 1 / (n - 1) ** 2).sum()
        return float(1 + (math.log(length) + math.log(2)) / math.log(2 * (n - 1)))

    return {"fdi": _roll([d["close"]], n, f)}


# ----------------------------------------------------------------------------- volume
@formula("bwmfi")
def f_bwmfi(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"mfi": safe_div(d["high"] - d["low"], d["volume"])}


@formula("vpci", short=5, long=20)
def f_vpci(d: Data, p: dict[str, float]) -> dict[str, A]:
    c, v = d["close"], d["volume"]
    s, lg = _n(p, "short"), _n(p, "long")

    def vwma(n: int) -> A:
        return safe_div(rsum(c * v, n), rsum(v, n))

    vpc = vwma(lg) - sma(c, lg)
    vpr = safe_div(vwma(s), sma(c, s))
    vm = safe_div(sma(v, s), sma(v, lg))
    return {"vpci": vpc * vpr * vm}


@formula("twiggs", length=21)
def f_twiggs(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    h, lo, c, v = d["high"], d["low"], d["close"], d["volume"]
    pc = shift(c, 1)
    top, bot = np.fmax(h, pc), np.fmin(lo, pc)
    ad = np.where(top == bot, 0.0, safe_div(v * ((c - bot) - (top - c)), top - bot))
    ad = np.where(np.isnan(pc), NAN, ad)
    vol = np.where(np.isnan(pc), NAN, v)
    return {"tmf": safe_div(wilder(ad, n), wilder(vol, n))}


@formula("asi", limit=20)
def f_asi(d: Data, p: dict[str, float]) -> dict[str, A]:
    o, h, lo, c = d["open"], d["high"], d["low"], d["close"]
    po, pc = shift(o, 1), shift(c, 1)
    up, dn, oc = np.abs(h - pc), np.abs(lo - pc), np.abs(pc - po)
    rng = h - lo
    with np.errstate(all="ignore"):
        r = np.where((up >= dn) & (up >= rng), up - 0.5 * dn + 0.25 * oc, np.where((dn >= up) & (dn >= rng), dn - 0.5 * up + 0.25 * oc, rng + 0.25 * oc))
        lim = p["limit"] / 100 * pc
        si = np.where((r == 0) | (lim == 0), 0.0, 50 * ((c - pc) + 0.5 * (c - o) + 0.25 * (pc - po)) / r * np.fmax(up, dn) / lim)
    si = np.where(np.isnan(pc) | np.isnan(po), NAN, si)
    return {"asi": _on_valid(np.cumsum, si)}


@formula("vzo", length=14)
def f_vzo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, c, v = _n(p, "length"), d["close"], d["volume"]
    r = _nanmap(lambda a, b, e: np.sign(a - b) * e, c, shift(c, 1), v)
    return {"vzo": safe_div(100 * ema(r, n), ema(v, n))}


@formula("pzo", length=14)
def f_pzo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, c = _n(p, "length"), d["close"]
    r = _nanmap(lambda a, b: np.sign(a - b) * a, c, shift(c, 1))
    return {"pzo": safe_div(100 * ema(r, n), ema(c, n))}


@formula("vfi", length=130, coef=0.2, vcoef=2.5, smooth=3)
def f_vfi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    c, v = d["close"], d["volume"]
    tp = hlc3(d)
    ptp = shift(tp, 1)
    cutoff = p["coef"] * rstd(np.log(tp) - np.log(ptp), 30) * c
    vave = shift(sma(v, n), 1)
    capped = np.minimum(v, p["vcoef"] * vave)  # NaN until the average exists
    flow = _nanmap(lambda mf, cut, vc: np.where(mf > cut, vc, np.where(mf < -cut, -vc, 0.0)), tp - ptp, cutoff, capped)
    return {"vfi": ema(safe_div(rsum(flow, n), vave), _n(p, "smooth"))}


@formula("udvr", length=50)
def f_udvr(d: Data, p: dict[str, float]) -> dict[str, A]:
    c, v = d["close"], d["volume"]
    pc = shift(c, 1)

    def f(cw: A, pw: A, vw: A) -> float:
        down = vw[cw < pw].sum()
        return NAN if down == 0 else float(vw[cw > pw].sum() / down)

    return {"udvr": _roll([c, pc, v], _n(p, "length"), f)}


# ----------------------------------------------------------------------------- statistics
@formula("spearman", length=20)
def f_spearman(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    t = np.arange(1, n + 1, dtype=float)
    tc = t - t.mean()

    def f(w: A) -> A:  # all windows at once: average ranks for ties, then Pearson against time
        r = rankdata(w, axis=1)
        rc = r - r.mean(axis=1, keepdims=True)
        den = np.sqrt((rc * rc).sum(axis=1) * (tc * tc).sum())
        return np.where(den == 0, NAN, (rc @ tc) / np.where(den == 0, 1.0, den))

    return {"rho": rolling(d["close"], n, f)}


@formula("entropy", length=50, bins=10)
def f_entropy(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, bins = _n(p, "length"), _n(p, "bins")

    def f(w: A) -> float:
        if not np.isfinite(w).all():  # defensive: the API rejects the non-positive prices that cause this
            return NAN
        lo, hi = w.min(), w.max()
        if hi == lo:
            return 0.0
        idx = np.minimum(np.floor((w - lo) / (hi - lo) * bins), bins - 1).astype(int)
        q = np.bincount(idx, minlength=bins) / n
        q = q[q > 0]
        return float(-(q * np.log(q)).sum() / math.log(bins))

    return {"entropy": _roll([returns(d["close"])], n, f)}


@formula("varratio", length=60, q=2)
def f_varratio(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, q = _n(p, "length"), _n(p, "q")
    lr = np.log(d["close"] / shift(d["close"], 1))
    if q >= n:  # no two q-bar returns in the window (resolve_params rejects this at the API)
        return {"vr": nan_like(lr)}

    def f(w: A) -> float:
        mu = w.mean()
        v1 = ((w - mu) ** 2).sum() / n
        sums = np.convolve(w, np.ones(q), mode="valid")
        vq = ((sums - q * mu) ** 2).sum() / (n - q + 1)
        return NAN if v1 == 0 else float(vq / (q * v1))

    return {"vr": _roll([lr], n, f)}


@formula("inforatio", length=60, periods=252)
def f_inforatio(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(a: A, b: A) -> float:
        act = a - b
        s = act.std(ddof=1)
        return NAN if s == 0 else float(act.mean() / s * math.sqrt(p["periods"]))

    return {"ir": _roll([returns(d["close"]), returns(d["benchmark"])], _n(p, "length"), f)}


def _drawdowns(w: A) -> A:
    return w / np.maximum.accumulate(w) - 1


def _growth(w: A, periods: float) -> float:
    return float((w[-1] / w[0]) ** (periods / (len(w) - 1)) - 1)


@formula("calmar", length=252, periods=252)
def f_calmar(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> float:
        mdd = _drawdowns(w).min()
        return NAN if mdd == 0 else _growth(w, p["periods"]) / abs(mdd)

    return {"calmar": _roll([d["close"]], _n(p, "length"), f)}


@formula("omega", length=252, threshold=0, periods=252)
def f_omega(d: Data, p: dict[str, float]) -> dict[str, A]:
    tau = p["threshold"] / 100 / p["periods"]

    def f(w: A) -> float:
        ex = w - tau
        loss = -ex[ex < 0].sum()
        return NAN if loss == 0 else float(ex[ex > 0].sum() / loss)

    return {"omega": _roll([returns(d["close"])], _n(p, "length"), f)}


@formula("treynor", length=60, rf=0, periods=252)
def f_treynor(d: Data, p: dict[str, float]) -> dict[str, A]:
    per = p["periods"]
    rf = p["rf"] / 100 / per

    def f(a: A, b: A) -> float:
        vb = np.var(b)
        beta = 0.0 if vb == 0 else float(np.mean((a - a.mean()) * (b - b.mean())) / vb)
        return NAN if beta == 0 else float((a.mean() - rf) * per / beta)

    return {"treynor": _roll([returns(d["close"]), returns(d["benchmark"])], _n(p, "length"), f)}


@formula("capture", length=60)
def f_capture(d: Data, p: dict[str, float]) -> dict[str, A]:
    def cap(up: bool) -> Callable[[A, A], float]:
        def f(a: A, b: A) -> float:
            sel = b > 0 if up else b < 0
            return NAN if not sel.any() else float(100 * a[sel].mean() / b[sel].mean())

        return f

    cols = [returns(d["close"]), returns(d["benchmark"])]
    n = _n(p, "length")
    return {"up": _roll(cols, n, cap(True)), "down": _roll(cols, n, cap(False))}


@formula("cv", length=20)
def f_cv(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"cv": safe_div(100 * rstd(d["close"], n, ddof=1), sma(d["close"], n))}


@formula("hvar", length=250, confidence=95)
def f_hvar(d: Data, p: dict[str, float]) -> dict[str, A]:
    q = 100 - p["confidence"]
    return {"var": _roll([returns(d["close"])], _n(p, "length"), lambda w: float(-100 * np.percentile(w, q)))}


@formula("hes", length=250, confidence=95)
def f_hes(d: Data, p: dict[str, float]) -> dict[str, A]:
    q = 100 - p["confidence"]

    def f(w: A) -> float:
        cut = np.percentile(w, q)
        return float(-100 * w[w <= cut].mean())

    return {"es": _roll([returns(d["close"])], _n(p, "length"), f)}


@formula("martin", length=252, rf=0, periods=252)
def f_martin(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> float:
        ui = math.sqrt(float(((100 * _drawdowns(w)) ** 2).mean()))
        return NAN if ui == 0 else (100 * _growth(w, p["periods"]) - p["rf"]) / ui

    return {"upi": _roll([d["close"]], _n(p, "length"), f)}


@formula("relstrength", length=50)
def f_relstrength(d: Data, p: dict[str, float]) -> dict[str, A]:
    rs = safe_div(d["close"], d["benchmark"])
    return {"rs": rs, "rsma": sma(rs, _n(p, "length"))}


@formula("tailratio", length=250)
def f_tailratio(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> A:  # one row per window; both percentiles in one partition
        q = np.percentile(w, [5, 95], axis=1)
        left = np.abs(q[0])
        with np.errstate(all="ignore"):
            return np.where(left == 0, NAN, np.abs(q[1]) / left)

    return {"tail": _roll_rows([returns(d["close"])], _n(p, "length"), f)}


@formula("gainpain", length=252)
def f_gainpain(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> float:
        pain = -w[w < 0].sum()
        return NAN if pain == 0 else float(w.sum() / pain)

    return {"gpr": _roll([returns(d["close"])], _n(p, "length"), f)}


@formula("halflife", length=100)
def f_halflife(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> float:
        lvl, chg = w[:-1], np.diff(w)
        z = lvl - lvl.mean()
        var = (z * z).sum()
        if var == 0:
            return NAN
        lam = (z * (chg - chg.mean())).sum() / var
        return float(-math.log(2) / lam) if lam < 0 else NAN

    return {"hl": _roll([d["close"]], _n(p, "length") + 1, f)}


@formula("painindex", length=252)
def f_painindex(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"pain": _roll([d["close"]], _n(p, "length"), lambda w: float(np.abs(100 * _drawdowns(w)).mean()))}


@formula("mad", length=20)
def f_mad(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"mad": _roll([d["close"]], _n(p, "length"), lambda w: float(np.median(np.abs(w - np.median(w)))))}


@formula("kratio", length=252)
def f_kratio(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    lx = np.log(d["close"])
    _, b, ssr = linfit(lx, n)
    t = np.arange(n, dtype=float)
    se = np.sqrt(ssr / (n - 2) / ((t - t.mean()) ** 2).sum())
    flat = negligible(rstd(lx, n, ddof=1), 1.0)  # unchanged prices: the fit is rounding residue
    return {"k": np.where(flat, NAN, safe_div(b, se * math.sqrt(n)))}


@formula("ddduration")
def f_ddduration(d: Data, p: dict[str, float]) -> dict[str, A]:
    def run(v: A) -> A:
        out, peak, count = np.empty(len(v)), v[0], 0
        for j in range(len(v)):
            if v[j] >= peak:
                peak, count = v[j], 0
            else:
                count += 1
            out[j] = count
        return out

    return {"bars": _on_valid(run, d["close"])}


# ----------------------------------------------------------------------------- structure
@formula("gaps")
def f_gaps(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo = d["high"], d["low"]
    ph, pl = shift(h, 1), shift(lo, 1)
    gap = _nanmap(lambda a, b, e, f: np.where(b > e, b - e, np.where(a < f, a - f, 0.0)), h, lo, ph, pl)
    return {"gap": gap, "pct": safe_div(100 * gap, shift(d["close"], 1))}


@formula("tdsetup", lookback=4)
def f_tdsetup(d: Data, p: dict[str, float]) -> dict[str, A]:
    c = d["close"]
    ref = shift(c, _n(p, "lookback"))

    def count(cond: A) -> A:
        out = nan_like(c)
        run = 0
        for i in range(len(c)):
            if math.isnan(c[i]) or math.isnan(ref[i]):
                continue
            run = run + 1 if cond[i] else 0
            out[i] = run
        return out

    with np.errstate(invalid="ignore"):
        return {"buy": count(c < ref), "sell": count(c > ref)}


@formula("heikinashi")
def f_heikinashi(d: Data, p: dict[str, float]) -> dict[str, A]:
    o, h, lo, c = d["open"], d["high"], d["low"], d["close"]
    ha_c = (o + h + lo + c) / 4

    def run(ov: A, cv: A, hc: A) -> A:
        ho = np.empty(len(ov))
        ho[0] = (ov[0] + cv[0]) / 2
        for j in range(1, len(ov)):
            ho[j] = (ho[j - 1] + hc[j - 1]) / 2
        return ho

    ha_o = _on_valid(run, o, c, ha_c)
    return {"open": ha_o, "high": np.fmax(h, np.fmax(ha_o, ha_c)) + 0 * ha_o, "low": np.fmin(lo, np.fmin(ha_o, ha_c)) + 0 * ha_o, "close": ha_c}


@formula("fibretrace", length=100)
def f_fibretrace(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    ratios = {"l236": 0.236, "l382": 0.382, "l500": 0.5, "l618": 0.618, "l786": 0.786}

    # One pass: the window extremes and where they last occurred are found once for every level.
    state: dict[str, list[A]] = {k: [] for k in ratios}

    def f(hw: A, lw: A) -> A:
        hh, ll = hw.max(axis=1), lw.min(axis=1)
        # positions of the most recent occurrence of each extreme (larger = more recent)
        ih = n - 1 - np.argmax(hw[:, ::-1] == hh[:, None], axis=1)
        il = n - 1 - np.argmax(lw[:, ::-1] == ll[:, None], axis=1)
        up = ih >= il
        rng = hh - ll
        for k, r in ratios.items():
            state[k].append(np.where(up, hh - r * rng, ll + r * rng))
        return np.where(up, 1.0, -1.0)

    cols = [d["high"], d["low"]]
    out = {"dir": _roll_rows(cols, n, f)}
    m = np.isfinite(out["dir"])
    for k in ratios:
        lv = nan_like(cols[0])
        if state[k]:
            lv[m] = np.concatenate(state[k])
        out[k] = lv
    return {**{k: out[k] for k in ratios}, "dir": out["dir"]}


@formula("vprofile", length=50, bins=24, area=70)
def f_vprofile(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, bins, share = _n(p, "length"), _n(p, "bins"), p["area"] / 100
    tp = hlc3(d)

    def profile(which: str) -> Callable[[A, A, A, A], float]:
        def f(hw: A, lw: A, tw: A, vw: A) -> float:
            hh, ll, total = hw.max(), lw.min(), vw.sum()
            if total == 0:
                return NAN
            if hh == ll:
                return float(hh)
            width = (hh - ll) / bins
            idx = np.clip(np.floor((tw - ll) / (hh - ll) * bins), 0, bins - 1).astype(int)  # rounded TP can fall a hair outside
            vol = np.bincount(idx, weights=vw, minlength=bins)
            poc = int(np.argmax(vol))  # first (lowest) bin on a tie
            if which == "poc":
                return float(ll + (poc + 0.5) * width)
            a = z = poc
            acc = vol[poc]
            while acc < share * total and (a > 0 or z < bins - 1):
                above = vol[z + 1] if z < bins - 1 else -1.0
                below = vol[a - 1] if a > 0 else -1.0
                if above >= below:
                    z += 1
                    acc += vol[z]
                else:
                    a -= 1
                    acc += vol[a]
            return float(ll + (z + 1) * width if which == "vah" else ll + a * width)

        return f

    cols = [d["high"], d["low"], tp, d["volume"]]
    return {k: _roll(cols, n, profile(k)) for k in ("poc", "vah", "val")}
