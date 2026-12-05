"""Independent NumPy implementations of the indicator formulas (Phase 4.1A.1.3).

Written from the documented formulas and conventions (docs/project/TECHNICAL_INDICATOR_INVENTORY.md),
not from the TypeScript code, so that cross-engine validation compares two independent
implementations. Conventions that differ between common references (EMA seeding, σ with n or n−1,
Wilder vs EMA smoothing) are stated per indicator and chosen to match the documented specification.

All functions take float64 arrays (NaN = missing) and return arrays of the same length (NaN = no value).
"""

from __future__ import annotations

import math
from collections.abc import Callable
from typing import Any

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

A = np.ndarray
NAN = math.nan
FLAT_TOL = 1e-9  # a spread below this fraction of its scale is floating-point residue, not data


def negligible(spread: A | float, scale: A | float) -> A:
    """True where `spread` is too small, relative to `scale`, to be anything but rounding residue."""
    with np.errstate(invalid="ignore"):
        return np.asarray(np.abs(spread) <= FLAT_TOL * np.abs(scale))


# ----------------------------------------------------------------------------- helpers
def nan_like(x: A) -> A:
    return np.full(len(x), NAN)


def first_valid(x: A) -> int:
    idx = np.flatnonzero(~np.isnan(x))
    return int(idx[0]) if len(idx) else len(x)


# Rolling-window work is done in chunks of at most this many window elements (~16 MB of float64 per
# temporary), so memory stays bounded for long series with long windows (100,000 bars × 5,000 would
# otherwise materialise several 3.8 GB arrays). Each row is computed the same way; matrix products may differ
# in the last bit with the BLAS block size (well inside the 1e-6 validation tolerance).
ROLLING_CHUNK_ELEMENTS = 2_000_000


def rolling(x: A, n: int, fn: Callable[[A], A]) -> A:
    """Applies fn over trailing windows of n values; windows containing NaN give NaN."""
    out = nan_like(x)
    if n <= 0 or len(x) < n:
        return out
    w = sliding_window_view(x, n)
    rows = max(1, ROLLING_CHUNK_ELEMENTS // n)
    for a in range(0, len(w), rows):
        part = w[a : a + rows]
        vals = fn(part)
        out[n - 1 + a : n - 1 + a + len(part)] = np.where(np.isnan(part).any(axis=1), NAN, vals)
    return out


def sma(x: A, n: int) -> A:
    return rolling(x, n, lambda w: w.mean(axis=1))


def rsum(x: A, n: int) -> A:
    return rolling(x, n, lambda w: w.sum(axis=1))


def rmax(x: A, n: int) -> A:
    return rolling(x, n, lambda w: w.max(axis=1))


def rmin(x: A, n: int) -> A:
    return rolling(x, n, lambda w: w.min(axis=1))


def rstd(x: A, n: int, ddof: int = 0) -> A:
    return rolling(x, n, lambda w: w.std(axis=1, ddof=ddof))


def wma(x: A, n: int) -> A:
    w = np.arange(1, n + 1, dtype=float)
    return rolling(x, n, lambda win: win @ w / w.sum())


def ema(x: A, n: int, alpha: float | None = None) -> A:
    """EMA seeded with the SMA of the first n valid values (TA-Lib / common convention)."""
    a = 2.0 / (n + 1) if alpha is None else alpha
    out = nan_like(x)
    s = first_valid(x)
    if s + n > len(x):
        return out
    seed = x[s : s + n]
    if np.isnan(seed).any():
        return out
    prev = float(seed.mean())
    out[s + n - 1] = prev
    for i in range(s + n, len(x)):
        v = x[i]
        if math.isnan(v):
            continue  # missing bar: the state carries across the gap; no output on the missing bar
        prev = a * v + (1 - a) * prev
        out[i] = prev
    return out


def wilder(x: A, n: int) -> A:
    """Wilder's smoothing (α = 1/n), seeded with the SMA of the first n values."""
    return ema(x, n, 1.0 / n)


def shift(x: A, k: int) -> A:
    out = nan_like(x)
    if abs(k) >= len(x):
        return out
    if k >= 0:
        out[k:] = x[: len(x) - k] if k else x
    else:
        out[:k] = x[-k:]
    return out


def true_range(h: A, lo: A, c: A) -> A:
    pc = shift(c, 1)
    tr = np.fmax(h - lo, np.fmax(np.abs(h - pc), np.abs(lo - pc)))
    tr[0] = h[0] - lo[0]
    return tr


def atr(h: A, lo: A, c: A, n: int) -> A:
    """Wilder ATR seeded with the mean of the first n true ranges (TR of bar 0 = H − L)."""
    return wilder(true_range(h, lo, c), n)


def rsi_(x: A, n: int) -> A:
    d = np.diff(x, prepend=NAN)
    up, dn = np.where(d > 0, d, 0.0), np.where(d < 0, -d, 0.0)
    up[0] = dn[0] = NAN
    au, ad = wilder(up, n), wilder(dn, n)
    with np.errstate(divide="ignore", invalid="ignore"):
        r = 100 - 100 / (1 + au / ad)
    r = np.where((ad == 0) & (au > 0), 100.0, r)
    return np.where((ad == 0) & (au == 0), 50.0, r)


def hl2(d: dict[str, A]) -> A:
    return (d["high"] + d["low"]) / 2


def hlc3(d: dict[str, A]) -> A:
    return (d["high"] + d["low"] + d["close"]) / 3


def safe_div(a: A, b: A, fill: float = NAN) -> A:
    with np.errstate(divide="ignore", invalid="ignore"):
        r = a / b
    return np.where(b == 0, fill, r)


def stoch_k(c: A, h: A, lo: A, n: int) -> A:
    hh, ll = rmax(h, n), rmin(lo, n)
    return np.where(hh == ll, 50.0, 100 * safe_div(c - ll, hh - ll))  # flat range → 50


def linfit(x: A, n: int) -> tuple[A, A, A]:
    """Rolling least squares y = a + b·t, t = 0 (oldest) … n−1; returns (a, b, residual SS)."""
    t = np.arange(n, dtype=float)
    st, stt = t.sum(), (t * t).sum()
    den = n * stt - st * st
    a, b, ss = nan_like(x), nan_like(x), nan_like(x)
    if len(x) < n:
        return a, b, ss
    w = sliding_window_view(x, n)
    rows = max(1, ROLLING_CHUNK_ELEMENTS // n)  # bounded temporaries (the residuals are window-sized)
    for s0 in range(0, len(w), rows):
        part = w[s0 : s0 + rows]
        sy, sty = part.sum(axis=1), part @ t
        bb = (n * sty - st * sy) / den
        aa = (sy - bb * st) / n
        res = part - (aa[:, None] + bb[:, None] * t[None, :])
        bad = np.isnan(part).any(axis=1)
        o = slice(n - 1 + s0, n - 1 + s0 + len(part))
        a[o] = np.where(bad, NAN, aa)
        b[o] = np.where(bad, NAN, bb)
        ss[o] = np.where(bad, NAN, (res * res).sum(axis=1))
    return a, b, ss


def returns(x: A) -> A:
    return x / shift(x, 1) - 1


Data = dict[str, Any]
Fn = Callable[[Data, dict[str, float]], dict[str, A]]
FORMULAS: dict[str, tuple[Fn, dict[str, float]]] = {}


def formula(id_: str, **defaults: float) -> Callable[[Fn], Fn]:
    def deco(fn: Fn) -> Fn:
        assert id_ not in FORMULAS, id_
        FORMULAS[id_] = (fn, defaults)
        return fn

    return deco


def _n(p: dict[str, float], k: str) -> int:
    return int(p[k])


# ----------------------------------------------------------------------------- trend
@formula("sma", length=20)
def f_sma(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"sma": sma(d["close"], _n(p, "length"))}


@formula("ema", length=20)
def f_ema(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"ema": ema(d["close"], _n(p, "length"))}


@formula("wma", length=20)
def f_wma(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"wma": wma(d["close"], _n(p, "length"))}


@formula("hma", length=21)
def f_hma(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    raw = 2 * wma(d["close"], max(1, n // 2)) - wma(d["close"], n)
    return {"hma": wma(raw, max(1, int(math.floor(math.sqrt(n)))))}


@formula("dema", length=20)
def f_dema(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    e1 = ema(d["close"], n)
    return {"dema": 2 * e1 - ema(e1, n)}


@formula("tema", length=20)
def f_tema(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    e1 = ema(d["close"], n)
    e2 = ema(e1, n)
    return {"tema": 3 * e1 - 3 * e2 + ema(e2, n)}


@formula("kama", length=10, fast=2, slow=30)
def f_kama(d: Data, p: dict[str, float]) -> dict[str, A]:
    x, n = d["close"], _n(p, "length")
    fa, sa = 2 / (p["fast"] + 1), 2 / (p["slow"] + 1)
    out = nan_like(x)
    vol = rsum(np.abs(np.diff(x, prepend=NAN)), n)
    change = np.abs(x - shift(x, n))
    er = np.where(vol == 0, 0.0, safe_div(change, vol))
    if len(x) <= n:
        return {"kama": out}
    prev = x[n - 1]  # seed (not output): the first KAMA value is at bar n
    for i in range(n, len(x)):
        if math.isnan(er[i]) or math.isnan(x[i]):
            break
        sc = (er[i] * (fa - sa) + sa) ** 2
        prev = prev + sc * (x[i] - prev)
        out[i] = prev
    return {"kama": out}


@formula("alma", length=9, offset=0.85, sigma=6)
def f_alma(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    m, s = p["offset"] * (n - 1), n / p["sigma"]
    k = np.arange(n, dtype=float)
    w = np.exp(-((k - m) ** 2) / (2 * s * s))
    return {"alma": rolling(d["close"], n, lambda win: win @ w / w.sum())}


@formula("t3", length=5, vfactor=0.7)
def f_t3(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, v = _n(p, "length"), p["vfactor"]
    e = [ema(d["close"], n)]
    for _ in range(5):
        e.append(ema(e[-1], n))
    c1, c2, c3, c4 = -(v**3), 3 * v * v + 3 * v**3, -6 * v * v - 3 * v - 3 * v**3, 1 + 3 * v + v**3 + 3 * v * v
    return {"t3": c1 * e[5] + c2 * e[4] + c3 * e[3] + c4 * e[2]}


@formula("trima", length=20)
def f_trima(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"trima": sma(sma(d["close"], math.ceil(n / 2)), n // 2 + 1)}


@formula("zlema", length=20)
def f_zlema(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    lag = (n - 1) // 2
    x = d["close"]
    return {"zlema": ema(x + (x - shift(x, lag)), n)}


def cmo_(x: A, n: int) -> A:
    dlt = np.diff(x, prepend=NAN)
    up, dn = rsum(np.where(dlt > 0, dlt, 0.0) + 0 * dlt, n), rsum(np.where(dlt < 0, -dlt, 0.0) + 0 * dlt, n)
    tot = up + dn
    return np.where(tot == 0, 0.0, 100 * safe_div(up - dn, tot))


@formula("vidya", length=14, cmo=9)
def f_vidya(d: Data, p: dict[str, float]) -> dict[str, A]:
    x, a = d["close"], 2 / (p["length"] + 1)
    k = np.abs(cmo_(x, _n(p, "cmo"))) / 100
    out = nan_like(x)
    s = first_valid(k)
    if s >= len(x):
        return {"vidya": out}
    prev = x[s]
    out[s] = prev
    for i in range(s + 1, len(x)):
        if math.isnan(k[i]) or math.isnan(x[i]):
            break
        prev = a * k[i] * x[i] + (1 - a * k[i]) * prev
        out[i] = prev
    return {"vidya": out}


@formula("mcginley", length=14)
def f_mcginley(d: Data, p: dict[str, float]) -> dict[str, A]:
    x, n = d["close"], p["length"]
    e = ema(x, int(n))
    out = nan_like(x)
    s = first_valid(e)
    if s >= len(x):
        return {"md": out}
    prev = e[s]
    out[s] = prev
    for i in range(s + 1, len(x)):
        if math.isnan(x[i]):
            break
        prev = prev + (x[i] - prev) / (n * (x[i] / prev) ** 4)
        out[i] = prev
    return {"md": out}


def _bars_since_extreme(x: A, n: int, highest: bool) -> A:
    """Bars since the extreme of the last n+1 values; ties → the most recent extreme."""

    def f(w: A) -> A:
        rev = w[:, ::-1]
        idx = np.argmax(rev, axis=1) if highest else np.argmin(rev, axis=1)
        return idx.astype(float)

    return rolling(x, n + 1, f)


@formula("aroon", length=14)
def f_aroon(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"up": 100 * (n - _bars_since_extreme(d["high"], n, True)) / n, "down": 100 * (n - _bars_since_extreme(d["low"], n, False)) / n}


@formula("aroonosc", length=14)
def f_aroonosc(d: Data, p: dict[str, float]) -> dict[str, A]:
    a = f_aroon(d, p)
    return {"osc": a["up"] - a["down"]}


@formula("vortex", length=14)
def f_vortex(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, h, lo, c = _n(p, "length"), d["high"], d["low"], d["close"]
    vp, vm = np.abs(h - shift(lo, 1)), np.abs(lo - shift(h, 1))
    tr = true_range(h, lo, c)
    tr[0] = NAN  # the first bar has no previous bar for VM±
    s = rsum(tr, n)
    return {"plus": safe_div(rsum(vp, n), s), "minus": safe_div(rsum(vm, n), s)}


@formula("ckstop", p=10, x=1, q=9)
def f_ckstop(d: Data, prm: dict[str, float]) -> dict[str, A]:
    pp, q = _n(prm, "p"), _n(prm, "q")
    a = atr(d["high"], d["low"], d["close"], pp)
    fh, fl = rmax(d["high"], pp) - prm["x"] * a, rmin(d["low"], pp) + prm["x"] * a
    return {"long": rmin(fl, q), "short": rmax(fh, q)}


@formula("chandelier", length=22, mult=3)
def f_chandelier(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    a = atr(d["high"], d["low"], d["close"], n)
    return {"long": rmax(d["high"], n) - p["mult"] * a, "short": rmin(d["low"], n) + p["mult"] * a}


@formula("trix", length=15)
def f_trix(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    e3 = ema(ema(ema(d["close"], n), n), n)
    return {"trix": 100 * safe_div(e3 - shift(e3, 1), shift(e3, 1))}


@formula("envelopes", length=20, percent=2.5)
def f_env(d: Data, p: dict[str, float]) -> dict[str, A]:
    m = sma(d["close"], _n(p, "length"))
    return {"upper": m * (1 + p["percent"] / 100), "mid": m, "lower": m * (1 - p["percent"] / 100)}


@formula("smma", length=14)
def f_smma(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"smma": wilder(d["close"], _n(p, "length"))}


@formula("bb", length=20, mult=2)
def f_bb(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    m, s = sma(d["close"], n), rstd(d["close"], n)
    return {"upper": m + p["mult"] * s, "mid": m, "lower": m - p["mult"] * s}


@formula("keltner", length=20, mult=2, atr=10)
def f_keltner(d: Data, p: dict[str, float]) -> dict[str, A]:
    m = ema(d["close"], _n(p, "length"))
    a = atr(d["high"], d["low"], d["close"], _n(p, "atr"))
    return {"upper": m + p["mult"] * a, "mid": m, "lower": m - p["mult"] * a}


@formula("donchian", length=20)
def f_donchian(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    u, lo = rmax(d["high"], n), rmin(d["low"], n)
    return {"upper": u, "mid": (u + lo) / 2, "lower": lo}


@formula("ichimoku", conv=9, base=26, spanB=52, disp=26)
def f_ichimoku(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo = d["high"], d["low"]
    mid = lambda n: (rmax(h, n) + rmin(lo, n)) / 2  # noqa: E731
    conv, base = mid(_n(p, "conv")), mid(_n(p, "base"))
    disp = _n(p, "disp")
    return {"tenkan": conv, "kijun": base, "spanA": shift((conv + base) / 2, disp - 1), "spanB": shift(mid(_n(p, "spanB")), disp - 1)}


@formula("adx", length=14)
def f_adx(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, h, lo, c = _n(p, "length"), d["high"], d["low"], d["close"]
    up, dn = h - shift(h, 1), shift(lo, 1) - lo
    pdm = np.where((up > dn) & (up > 0), up, 0.0)
    mdm = np.where((dn > up) & (dn > 0), dn, 0.0)
    tr = true_range(h, lo, c)
    pdm[0] = mdm[0] = tr[0] = NAN
    str_, sp, sm = wilder(tr, n), wilder(pdm, n), wilder(mdm, n)
    pdi, mdi = 100 * safe_div(sp, str_), 100 * safe_div(sm, str_)
    dx = 100 * safe_div(np.abs(pdi - mdi), pdi + mdi, 0.0)
    return {"adx": wilder(dx, n), "pdi": pdi, "mdi": mdi}


@formula("supertrend", length=10, mult=3)
def f_supertrend(d: Data, p: dict[str, float]) -> dict[str, A]:
    """Bands = hl2 ± m·ATR, ratcheted; direction flips when the close crosses the current opposite band.
    The first direction is up when the close is at or above hl2 (documented convention)."""
    h, lo, c = d["high"], d["low"], d["close"]
    a = atr(h, lo, c, _n(p, "length"))
    up, dn = nan_like(c), nan_like(c)
    upper = lower = NAN
    dirn = 1
    started = False
    for i in range(len(c)):
        if math.isnan(a[i]):
            continue
        mid = (h[i] + lo[i]) / 2
        bu, bl = mid + p["mult"] * a[i], mid - p["mult"] * a[i]
        pc = c[i - 1] if i > 0 else NAN
        upper = bu if (math.isnan(upper) or bu < upper or pc > upper) else upper
        lower = bl if (math.isnan(lower) or bl > lower or pc < lower) else lower
        if not started:
            dirn = 1 if c[i] >= mid else -1
            started = True
        elif dirn == 1 and c[i] < lower:
            dirn = -1
        elif dirn == -1 and c[i] > upper:
            dirn = 1
        if dirn == 1:
            up[i] = lower
        else:
            dn[i] = upper
    return {"up": up, "down": dn}


@formula("psar", step=0.02, max=0.2)
def f_psar(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo = d["high"], d["low"]
    out = nan_like(h)
    if len(h) < 2:
        return {"sar": out}
    up = h[1] >= h[0]
    sar, ep, af = (lo[0], h[1], p["step"]) if up else (h[0], lo[1], p["step"])
    out[1] = sar
    for i in range(2, len(h)):
        sar = sar + af * (ep - sar)
        if up:
            sar = min(sar, lo[i - 1], lo[i - 2])
            if lo[i] < sar:
                up, sar, ep, af = False, ep, lo[i], p["step"]
            elif h[i] > ep:
                ep, af = h[i], min(af + p["step"], p["max"])
        else:
            sar = max(sar, h[i - 1], h[i - 2])
            if h[i] > sar:
                up, sar, ep, af = True, ep, h[i], p["step"]
            elif lo[i] < ep:
                ep, af = lo[i], min(af + p["step"], p["max"])
        out[i] = sar
    return {"sar": out}


# ----------------------------------------------------------------------------- momentum
@formula("rsi", length=14)
def f_rsi(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"rsi": rsi_(d["close"], _n(p, "length"))}


@formula("macd", fast=12, slow=26, signal=9)
def f_macd(d: Data, p: dict[str, float]) -> dict[str, A]:
    m = ema(d["close"], _n(p, "fast")) - ema(d["close"], _n(p, "slow"))
    s = ema(m, _n(p, "signal"))
    return {"macd": m, "signal": s, "hist": m - s}


@formula("stoch", k=14, smooth=3, d=3)
def f_stoch(d: Data, p: dict[str, float]) -> dict[str, A]:
    k = sma(stoch_k(d["close"], d["high"], d["low"], _n(p, "k")), _n(p, "smooth"))
    return {"k": k, "d": sma(k, _n(p, "d"))}


@formula("cci", length=20)
def f_cci(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, tp = _n(p, "length"), hlc3(d)
    m = sma(tp, n)
    md = rolling(tp, n, lambda w: np.abs(w - w.mean(axis=1, keepdims=True)).mean(axis=1))
    return {"cci": np.where(negligible(md, m), 0.0, safe_div(tp - m, 0.015 * md))}  # no deviation → 0 (documented convention)


@formula("mfi", length=14)
def f_mfi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, tp = _n(p, "length"), hlc3(d)
    mf = tp * d["volume"]
    dlt = np.diff(tp, prepend=NAN)
    pos, neg = np.where(dlt > 0, mf, 0.0), np.where(dlt < 0, mf, 0.0)
    pos[0] = neg[0] = NAN
    sp, sn = rsum(pos, n), rsum(neg, n)
    r = 100 - 100 / (1 + safe_div(sp, sn))
    return {"mfi": np.where(sn == 0, np.where(sp == 0, 50.0, 100.0), r)}


@formula("willr", length=14)
def f_willr(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    hh, ll = rmax(d["high"], n), rmin(d["low"], n)
    return {"wr": np.where(hh == ll, -50.0, -100 * safe_div(hh - d["close"], hh - ll))}  # flat range → −50


@formula("roc", length=12)
def f_roc(d: Data, p: dict[str, float]) -> dict[str, A]:
    x = d["close"]
    pv = shift(x, _n(p, "length"))
    return {"roc": 100 * safe_div(x - pv, pv)}


@formula("stochrsi", rsi=14, stoch=14, k=3, d=3)
def f_stochrsi(d: Data, p: dict[str, float]) -> dict[str, A]:
    r = rsi_(d["close"], _n(p, "rsi"))
    m = _n(p, "stoch")
    hh, ll = rmax(r, m), rmin(r, m)
    s = np.where(hh - ll == 0, 50.0, 100 * safe_div(r - ll, hh - ll))
    s = np.where(np.isnan(hh), NAN, s)
    k = sma(s, _n(p, "k"))
    return {"k": k, "d": sma(k, _n(p, "d"))}


@formula("mom", length=10)
def f_mom(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"mom": d["close"] - shift(d["close"], _n(p, "length"))}


@formula("uo", fast=7, mid=14, slow=28)
def f_uo(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo, c = d["high"], d["low"], d["close"]
    pc = shift(c, 1)
    bp, tr = c - np.fmin(lo, pc), np.fmax(h, pc) - np.fmin(lo, pc)
    bp[0] = tr[0] = NAN
    av = lambda n: safe_div(rsum(bp, n), rsum(tr, n))  # noqa: E731
    return {"uo": 100 * (4 * av(_n(p, "fast")) + 2 * av(_n(p, "mid")) + av(_n(p, "slow"))) / 7}


@formula("ao", fast=5, slow=34)
def f_ao(d: Data, p: dict[str, float]) -> dict[str, A]:
    m = hl2(d)
    return {"ao": sma(m, _n(p, "fast")) - sma(m, _n(p, "slow"))}


@formula("ac", fast=5, slow=34, signal=5)
def f_ac(d: Data, p: dict[str, float]) -> dict[str, A]:
    ao = f_ao(d, p)["ao"]
    return {"ac": ao - sma(ao, _n(p, "signal"))}


@formula("tsi", long=25, short=13, signal=13)
def f_tsi(d: Data, p: dict[str, float]) -> dict[str, A]:
    m = np.diff(d["close"], prepend=NAN)
    r, s = _n(p, "long"), _n(p, "short")
    t = 100 * safe_div(ema(ema(m, r), s), ema(ema(np.abs(m), r), s))
    return {"tsi": t, "signal": ema(t, _n(p, "signal"))}


@formula("rvgi", length=10)
def f_rvgi(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    sw = lambda x: (x + 2 * shift(x, 1) + 2 * shift(x, 2) + shift(x, 3)) / 6  # noqa: E731
    num, den = sw(d["close"] - d["open"]), sw(d["high"] - d["low"])
    rvi = safe_div(rsum(num, n), rsum(den, n))
    return {"rvi": rvi, "signal": sw(rvi)}


@formula("cmo", length=9)
def f_cmo(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"cmo": cmo_(d["close"], _n(p, "length"))}


@formula("dpo", length=20)
def f_dpo(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"dpo": shift(d["close"], n // 2 + 1) - sma(d["close"], n)}


@formula("ppo", fast=12, slow=26, signal=9)
def f_ppo(d: Data, p: dict[str, float]) -> dict[str, A]:
    s = ema(d["close"], _n(p, "slow"))
    v = 100 * safe_div(ema(d["close"], _n(p, "fast")) - s, s)
    sig = ema(v, _n(p, "signal"))
    return {"ppo": v, "signal": sig, "hist": v - sig}


@formula("coppock", wma=10, long=14, short=11)
def f_coppock(d: Data, p: dict[str, float]) -> dict[str, A]:
    x = d["close"]
    roc = lambda n: 100 * safe_div(x - shift(x, n), shift(x, n))  # noqa: E731
    return {"cc": wma(roc(_n(p, "long")) + roc(_n(p, "short")), _n(p, "wma"))}


@formula("fisher", length=9)
def f_fisher(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, m = _n(p, "length"), hl2(d)
    hh, ll = rmax(m, n), rmin(m, n)
    out, trig = nan_like(m), nan_like(m)
    v, f = 0.0, 0.0
    start = first_valid(hh)  # computed once: calling it per bar would make the loop quadratic
    for i in range(len(m)):
        if math.isnan(hh[i]):
            continue
        rng = hh[i] - ll[i]
        norm = 0.5 if rng == 0 else (m[i] - ll[i]) / rng
        v = 0.66 * (norm - 0.5) + 0.67 * v
        v = max(-0.999, min(0.999, v))
        prev = f
        f = 0.5 * math.log((1 + v) / (1 - v)) + 0.5 * f
        out[i] = f
        trig[i] = prev if i > start else NAN
    return {"fisher": out, "trigger": trig}


@formula("kst", signal=9)
def f_kst(d: Data, p: dict[str, float]) -> dict[str, A]:
    x = d["close"]
    roc = lambda n: 100 * safe_div(x - shift(x, n), shift(x, n))  # noqa: E731
    k = sma(roc(10), 10) + 2 * sma(roc(15), 10) + 3 * sma(roc(20), 10) + 4 * sma(roc(30), 15)
    return {"kst": k, "signal": sma(k, _n(p, "signal"))}


@formula("stc", fast=23, slow=50, cycle=10, factor=0.5)
def f_stc(d: Data, p: dict[str, float]) -> dict[str, A]:
    c, f = _n(p, "cycle"), p["factor"]
    macd = ema(d["close"], _n(p, "fast")) - ema(d["close"], _n(p, "slow"))

    def stoch(v: A) -> A:
        hh, ll = rmax(v, c), rmin(v, c)
        out = nan_like(v)
        prev = NAN
        for i in range(len(v)):
            if math.isnan(hh[i]):
                continue
            rng = hh[i] - ll[i]
            cur = prev if rng == 0 else 100 * (v[i] - ll[i]) / rng
            out[i] = cur
            prev = cur
        return out

    def smooth(v: A) -> A:
        out = nan_like(v)
        prev = NAN
        for i in range(len(v)):
            if math.isnan(v[i]):
                continue
            prev = v[i] if math.isnan(prev) else prev + f * (v[i] - prev)
            out[i] = prev
        return out

    return {"stc": smooth(stoch(smooth(stoch(macd))))}


@formula("bop", smooth=14)
def f_bop(d: Data, p: dict[str, float]) -> dict[str, A]:
    rng = d["high"] - d["low"]
    raw = np.where(rng == 0, 0.0, safe_div(d["close"] - d["open"], rng))
    return {"bop": sma(raw, _n(p, "smooth"))}


@formula("elderray", length=13)
def f_elder(d: Data, p: dict[str, float]) -> dict[str, A]:
    e = ema(d["close"], _n(p, "length"))
    return {"bull": d["high"] - e, "bear": d["low"] - e}


@formula("crsi", rsi=3, streak=2, rank=100)
def f_crsi(d: Data, p: dict[str, float]) -> dict[str, A]:
    c = d["close"]
    streak = np.zeros(len(c))
    for i in range(1, len(c)):
        if c[i] > c[i - 1]:
            streak[i] = streak[i - 1] + 1 if streak[i - 1] > 0 else 1
        elif c[i] < c[i - 1]:
            streak[i] = streak[i - 1] - 1 if streak[i - 1] < 0 else -1
    roc1 = returns(c) * 100
    k = _n(p, "rank")

    def prank(w: A) -> A:
        return 100 * (w[:, :-1] < w[:, -1:]).sum(axis=1) / k

    pr = rolling(roc1, k + 1, prank)
    return {"crsi": (rsi_(c, _n(p, "rsi")) + rsi_(streak, _n(p, "streak")) + pr) / 3}


@formula("demarker", length=14)
def f_demarker(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, h, lo = _n(p, "length"), d["high"], d["low"]
    mx, mn = np.fmax(h - shift(h, 1), 0), np.fmax(shift(lo, 1) - lo, 0)
    mx[0] = mn[0] = NAN
    a, b = sma(mx, n), sma(mn, n)
    return {"dem": np.where(a + b == 0, 0.5, safe_div(a, a + b))}


# ----------------------------------------------------------------------------- volatility
@formula("atr", length=14)
def f_atr(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"atr": atr(d["high"], d["low"], d["close"], _n(p, "length"))}


@formula("natr", length=14)
def f_natr(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"natr": 100 * safe_div(atr(d["high"], d["low"], d["close"], _n(p, "length")), d["close"])}


@formula("bbw", length=20, mult=2)
def f_bbw(d: Data, p: dict[str, float]) -> dict[str, A]:
    b = f_bb(d, p)
    return {"bbw": safe_div(b["upper"] - b["lower"], b["mid"])}


@formula("bbpb", length=20, mult=2)
def f_bbpb(d: Data, p: dict[str, float]) -> dict[str, A]:
    b = f_bb(d, p)
    up, lo = b["upper"], b["lower"]
    return {"pb": np.where(negligible(up - lo, (up + lo) / 2), NAN, safe_div(d["close"] - lo, up - lo))}


def _annual(var: A, periods: float) -> A:
    return np.sqrt(var) * math.sqrt(periods) * 100


@formula("hv", length=20, periods=252)
def f_hv(d: Data, p: dict[str, float]) -> dict[str, A]:
    r = np.log(d["close"] / shift(d["close"], 1))
    return {"hv": rstd(r, _n(p, "length"), ddof=1) * math.sqrt(p["periods"]) * 100}


@formula("parkinson", length=20, periods=252)
def f_parkinson(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    x = np.log(d["high"] / d["low"]) ** 2
    return {"vol": _annual(rsum(x, n) / (4 * n * math.log(2)), p["periods"])}


@formula("garmanklass", length=20, periods=252)
def f_gk(d: Data, p: dict[str, float]) -> dict[str, A]:
    x = 0.5 * np.log(d["high"] / d["low"]) ** 2 - (2 * math.log(2) - 1) * np.log(d["close"] / d["open"]) ** 2
    return {"vol": _annual(sma(x, _n(p, "length")), p["periods"])}


def _rs_term(d: Data) -> A:
    h, lo, c, o = d["high"], d["low"], d["close"], d["open"]
    return np.log(h / c) * np.log(h / o) + np.log(lo / c) * np.log(lo / o)


@formula("rogerssatchell", length=20, periods=252)
def f_rs(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"vol": _annual(sma(_rs_term(d), _n(p, "length")), p["periods"])}


@formula("yangzhang", length=20, periods=252)
def f_yz(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    k = 0.34 / (1.34 + (n + 1) / (n - 1))
    so = rstd(np.log(d["open"] / shift(d["close"], 1)), n, ddof=1) ** 2
    sc = rstd(np.log(d["close"] / d["open"]), n, ddof=1) ** 2
    srs = sma(_rs_term(d), n)
    return {"vol": _annual(so + k * sc + (1 - k) * srs, p["periods"])}


@formula("stddev", length=20)
def f_stddev(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"sd": rstd(d["close"], _n(p, "length"))}


@formula("chop", length=14)
def f_chop(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    tr = true_range(d["high"], d["low"], d["close"])
    rng = rmax(d["high"], n) - rmin(d["low"], n)
    return {"chop": 100 * np.log10(safe_div(rsum(tr, n), rng)) / math.log10(n)}


@formula("massindex", ema=9, length=25)
def f_mass(d: Data, p: dict[str, float]) -> dict[str, A]:
    e = _n(p, "ema")
    e1 = ema(d["high"] - d["low"], e)
    return {"mi": rsum(safe_div(e1, ema(e1, e)), _n(p, "length"))}


@formula("ulcer", length=14)
def f_ulcer(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, x = _n(p, "length"), d["close"]
    hh = rmax(x, n)
    dd = 100 * (x - hh) / hh
    return {"ui": np.sqrt(sma(dd * dd, n))}


@formula("chaikinvol", ema=10, roc=10)
def f_chaikinvol(d: Data, p: dict[str, float]) -> dict[str, A]:
    e = ema(d["high"] - d["low"], _n(p, "ema"))
    pe = shift(e, _n(p, "roc"))
    return {"cv": 100 * safe_div(e - pe, pe)}


@formula("rvol", std=10, length=14)
def f_rvol(d: Data, p: dict[str, float]) -> dict[str, A]:
    x = d["close"]
    s = rstd(x, _n(p, "std"))
    dx = x - shift(x, 1)
    u = np.where(np.isnan(s) | np.isnan(dx), NAN, np.where(dx > 0, s, 0.0))
    dn = np.where(np.isnan(s) | np.isnan(dx), NAN, np.where(dx < 0, s, 0.0))
    n = _n(p, "length")
    eu, ed = ema(u, n), ema(dn, n)
    return {"rvi": np.where(eu + ed == 0, 50.0, 100 * safe_div(eu, eu + ed))}


# ----------------------------------------------------------------------------- volume
@formula("obv")
def f_obv(d: Data, p: dict[str, float]) -> dict[str, A]:
    c, v = d["close"], d["volume"]
    step = np.sign(np.diff(c, prepend=c[0])) * v
    step[0] = 0.0
    return {"obv": np.cumsum(step)}


def _mfm(d: Data) -> A:
    h, lo, c = d["high"], d["low"], d["close"]
    rng = h - lo
    return np.where(rng == 0, 0.0, safe_div((c - lo) - (h - c), rng))


@formula("cmf", length=20)
def f_cmf(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, v = _n(p, "length"), d["volume"]
    return {"cmf": safe_div(rsum(_mfm(d) * v, n), rsum(v, n))}


@formula("adl")
def f_adl(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"adl": np.cumsum(_mfm(d) * d["volume"])}


@formula("chaikinosc", fast=3, slow=10)
def f_chaikinosc(d: Data, p: dict[str, float]) -> dict[str, A]:
    a = f_adl(d, p)["adl"]
    return {"co": ema(a, _n(p, "fast")) - ema(a, _n(p, "slow"))}


@formula("fi", length=13)
def f_fi(d: Data, p: dict[str, float]) -> dict[str, A]:
    raw = (d["close"] - shift(d["close"], 1)) * d["volume"]
    return {"fi": ema(raw, _n(p, "length"))}


@formula("eom", length=14, divisor=10000)
def f_eom(d: Data, p: dict[str, float]) -> dict[str, A]:
    m, v, rng = hl2(d), d["volume"], d["high"] - d["low"]
    box = (v / p["divisor"]) / rng
    raw = np.where((v == 0) | (rng == 0), 0.0, safe_div(m - shift(m, 1), box))
    if not (v[0] == 0 or rng[0] == 0):
        raw[0] = NAN  # first bar has no previous midpoint
    return {"eom": sma(raw, _n(p, "length"))}


@formula("volosc", fast=5, slow=10)
def f_volosc(d: Data, p: dict[str, float]) -> dict[str, A]:
    s = ema(d["volume"], _n(p, "slow"))
    return {"vo": 100 * safe_div(ema(d["volume"], _n(p, "fast")) - s, s)}


@formula("pvo", fast=12, slow=26, signal=9)
def f_pvo(d: Data, p: dict[str, float]) -> dict[str, A]:
    s = ema(d["volume"], _n(p, "slow"))
    v = 100 * safe_div(ema(d["volume"], _n(p, "fast")) - s, s)
    sig = ema(v, _n(p, "signal"))
    return {"pvo": v, "signal": sig, "hist": v - sig}


@formula("pvt")
def f_pvt(d: Data, p: dict[str, float]) -> dict[str, A]:
    c = d["close"]
    step = d["volume"] * (c - shift(c, 1)) / shift(c, 1)
    step[0] = 0.0
    return {"pvt": np.cumsum(step)}


def _vol_index(d: Data, start: float, neg: bool) -> A:
    c, v = d["close"], d["volume"]
    out = np.empty(len(c))
    out[0] = start
    for i in range(1, len(c)):
        cond = v[i] < v[i - 1] if neg else v[i] > v[i - 1]
        out[i] = out[i - 1] * (1 + (c[i] - c[i - 1]) / c[i - 1]) if cond else out[i - 1]
    return out


@formula("nvi", start=1000)
def f_nvi(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"nvi": _vol_index(d, p["start"], True)}


@formula("pvi", start=1000)
def f_pvi(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"pvi": _vol_index(d, p["start"], False)}


@formula("kvo", fast=34, slow=55, signal=13)
def f_kvo(d: Data, p: dict[str, float]) -> dict[str, A]:
    h, lo, v = d["high"], d["low"], d["volume"]
    tp = hlc3(d)
    dm = h - lo
    vf = np.full(len(h), NAN)  # bar 0: no previous hlc3, so no trend and no volume force
    trend_prev, cm = 0, dm[0]
    for i in range(1, len(h)):
        trend = 1 if tp[i] > tp[i - 1] else -1
        cm = cm + dm[i] if trend == trend_prev else dm[i - 1] + dm[i]
        vf[i] = 0.0 if cm == 0 else v[i] * abs(2 * dm[i] / cm - 1) * trend * 100
        trend_prev = trend
    k = ema(vf, _n(p, "fast")) - ema(vf, _n(p, "slow"))
    return {"kvo": k, "signal": ema(k, _n(p, "signal"))}


@formula("vroc", length=14)
def f_vroc(d: Data, p: dict[str, float]) -> dict[str, A]:
    pv = shift(d["volume"], _n(p, "length"))
    return {"vroc": 100 * safe_div(d["volume"] - pv, pv)}


@formula("vwma", length=20)
def f_vwma(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"vwma": safe_div(rsum(d["close"] * d["volume"], n), rsum(d["volume"], n))}


# ----------------------------------------------------------------------------- statistics
@formula("linreg", length=20)
def f_linreg(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    a, b, _ = linfit(d["close"], n)
    return {"lr": a + b * (n - 1)}


@formula("lrslope", length=20)
def f_lrslope(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"slope": linfit(d["close"], _n(p, "length"))[1]}


@formula("lrintercept", length=20)
def f_lrintercept(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"icpt": linfit(d["close"], _n(p, "length"))[0]}


@formula("lrchannel", length=50, mult=2)
def f_lrchannel(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    a, b, ss = linfit(d["close"], n)
    mid, s = a + b * (n - 1), np.sqrt(ss / n)
    return {"upper": mid + p["mult"] * s, "mid": mid, "lower": mid - p["mult"] * s}


@formula("r2", length=20)
def f_r2(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    _, _, ss = linfit(d["close"], n)
    tot = rolling(d["close"], n, lambda w: ((w - w.mean(axis=1, keepdims=True)) ** 2).sum(axis=1))
    return {"r2": np.where(negligible(np.sqrt(tot / n), sma(d["close"], n)), NAN, 1 - safe_div(ss, tot))}


@formula("stderr", length=20)
def f_stderr(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"se": np.sqrt(linfit(d["close"], n)[2] / (n - 2))}


@formula("variance", length=20)
def f_variance(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"var": rstd(d["close"], _n(p, "length")) ** 2}


@formula("zscore", length=20)
def f_zscore(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    m, sd = sma(d["close"], n), rstd(d["close"], n)
    return {"z": np.where(negligible(sd, m), NAN, safe_div(d["close"] - m, sd))}


@formula("median", length=20)
def f_median(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"median": rolling(d["close"], _n(p, "length"), lambda w: np.median(w, axis=1))}


@formula("percentile", length=20, q=90)
def f_percentile(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"pct": rolling(d["close"], _n(p, "length"), lambda w: np.percentile(w, p["q"], axis=1, method="linear"))}


def _moments(w: A) -> tuple[A, A, A]:
    dev = w - w.mean(axis=1, keepdims=True)
    return (dev**2).mean(axis=1), (dev**3).mean(axis=1), (dev**4).mean(axis=1)


@formula("skew", length=30)
def f_skew(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> A:
        m2, m3, _ = _moments(w)
        return np.where(negligible(np.sqrt(m2), w.mean(axis=1)), NAN, safe_div(m3, m2**1.5))

    return {"skew": rolling(d["close"], _n(p, "length"), f)}


@formula("kurtosis", length=30)
def f_kurt(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> A:
        m2, _, m4 = _moments(w)
        return np.where(negligible(np.sqrt(m2), w.mean(axis=1)), NAN, safe_div(m4, m2**2) - 3)

    return {"kurt": rolling(d["close"], _n(p, "length"), f)}


def _pair_roll(a: A, b: A, n: int, fn: Callable[[A, A], A]) -> A:
    out = nan_like(a)
    if len(a) < n:
        return out
    wa, wb = sliding_window_view(a, n), sliding_window_view(b, n)
    rows = max(1, ROLLING_CHUNK_ELEMENTS // n)  # bounded temporaries, as in rolling()
    for s0 in range(0, len(wa), rows):
        pa, pb = wa[s0 : s0 + rows], wb[s0 : s0 + rows]
        bad = np.isnan(pa).any(axis=1) | np.isnan(pb).any(axis=1)
        out[n - 1 + s0 : n - 1 + s0 + len(pa)] = np.where(bad, NAN, fn(pa, pb))
    return out


def _cov(wa: A, wb: A, ddof: int = 1) -> A:
    da, db = wa - wa.mean(axis=1, keepdims=True), wb - wb.mean(axis=1, keepdims=True)
    return (da * db).sum(axis=1) / (wa.shape[1] - ddof)


@formula("correl", length=20)
def f_correl(d: Data, p: dict[str, float]) -> dict[str, A]:
    a, b = returns(d["close"]), returns(d["benchmark"])
    return {"corr": _pair_roll(a, b, _n(p, "length"), lambda x, y: safe_div(_cov(x, y), np.sqrt(_cov(x, x) * _cov(y, y))))}


@formula("covar", length=20)
def f_covar(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"cov": _pair_roll(returns(d["close"]), returns(d["benchmark"]), _n(p, "length"), _cov)}


@formula("beta", length=60)
def f_beta(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"beta": _pair_roll(returns(d["close"]), returns(d["benchmark"]), _n(p, "length"), lambda x, y: safe_div(_cov(x, y), _cov(y, y)))}


@formula("alpha", length=60, rf=0, periods=252)
def f_alpha(d: Data, p: dict[str, float]) -> dict[str, A]:
    periods, rf = p["periods"], p["rf"] / 100 / p["periods"]

    def f(x: A, y: A) -> A:
        beta = safe_div(_cov(x, y), _cov(y, y))
        return ((x - rf).mean(axis=1) - beta * (y - rf).mean(axis=1)) * periods * 100

    return {"alpha": _pair_roll(returns(d["close"]), returns(d["benchmark"]), _n(p, "length"), f)}


@formula("maxdd", length=252)
def f_maxdd(d: Data, p: dict[str, float]) -> dict[str, A]:
    def f(w: A) -> A:
        peak = np.maximum.accumulate(w, axis=1)
        return (100 * (w / peak - 1)).min(axis=1)

    return {"mdd": rolling(d["close"], _n(p, "length"), f)}


@formula("sharpe", length=252, rf=0, periods=252)
def f_sharpe(d: Data, p: dict[str, float]) -> dict[str, A]:
    rf = p["rf"] / 100 / p["periods"]
    r = returns(d["close"]) - rf
    return {"sharpe": safe_div(sma(r, _n(p, "length")), rstd(r + rf, _n(p, "length"), ddof=1)) * math.sqrt(p["periods"])}


@formula("sortino", length=252, rf=0, periods=252)
def f_sortino(d: Data, p: dict[str, float]) -> dict[str, A]:
    rf = p["rf"] / 100 / p["periods"]
    r = returns(d["close"]) - rf
    n = _n(p, "length")
    dd = np.sqrt(sma(np.minimum(r, 0) ** 2, n))
    return {"sortino": safe_div(sma(r, n), dd) * math.sqrt(p["periods"])}


@formula("hurst", length=128)
def f_hurst(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    lr = np.log(d["close"] / shift(d["close"], 1))
    sizes = [s for s in (8, 16, 32, 64, 128, 256, 512) if s <= n // 2]

    def h(w: A) -> A:
        out = np.empty(w.shape[0])
        for i, row in enumerate(w):
            xs, ys = [], []
            for s in sizes:
                chunks = row[: (len(row) // s) * s].reshape(-1, s)
                dev = np.cumsum(chunks - chunks.mean(axis=1, keepdims=True), axis=1)
                r = dev.max(axis=1) - dev.min(axis=1)
                sd = chunks.std(axis=1)
                ok = sd > 0
                if ok.any():
                    xs.append(math.log(s))
                    ys.append(math.log((r[ok] / sd[ok]).mean()))
            out[i] = np.polyfit(xs, ys, 1)[0] if len(xs) >= 2 else NAN
        return out

    return {"h": rolling(lr, n, h)}


@formula("autocorr", length=30, lag=1)
def f_autocorr(d: Data, p: dict[str, float]) -> dict[str, A]:
    r = returns(d["close"])
    lag = _n(p, "lag")
    return {"ac": _pair_roll(r, shift(r, lag), _n(p, "length"), lambda x, y: safe_div(_cov(x, y), np.sqrt(_cov(x, x) * _cov(y, y))))}


@formula("er", length=10)
def f_er(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, x = _n(p, "length"), d["close"]
    vol = rsum(np.abs(np.diff(x, prepend=NAN)), n)
    return {"er": np.where(vol == 0, 0.0, safe_div(np.abs(x - shift(x, n)), vol))}


@formula("meandev", length=20)
def f_meandev(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"mad": rolling(d["close"], _n(p, "length"), lambda w: np.abs(w - w.mean(axis=1, keepdims=True)).mean(axis=1))}


# ----------------------------------------------------------------------------- structure
@formula("highesthigh", length=20)
def f_hh(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"hh": rmax(d["high"], _n(p, "length"))}


@formula("lowestlow", length=20)
def f_ll(d: Data, p: dict[str, float]) -> dict[str, A]:
    return {"ll": rmin(d["low"], _n(p, "length"))}


@formula("pricechannel", length=20)
def f_pricechannel(d: Data, p: dict[str, float]) -> dict[str, A]:
    n = _n(p, "length")
    return {"upper": shift(rmax(d["high"], n), 1), "lower": shift(rmin(d["low"], n), 1)}


@formula("fractals", bars=2)
def f_fractals(d: Data, p: dict[str, float]) -> dict[str, A]:
    n, h, lo = _n(p, "bars"), d["high"], d["low"]
    up, dn = nan_like(h), nan_like(h)
    for i in range(2 * n, len(h)):
        c = i - n
        if all(h[c] > h[c - k] and h[c] > h[c + k] for k in range(1, n + 1)):
            up[i] = h[c]
        if all(lo[c] < lo[c - k] and lo[c] < lo[c + k] for k in range(1, n + 1)):
            dn[i] = lo[c]
    return {"up": up, "down": dn}


# ----------------------------------------------------------------------------- sessions (IST) and structure
IST = 19_800  # +05:30


def day_keys(t: A) -> A:
    """IST calendar day number for each bar (session key)."""
    return np.floor((t + IST) / 86_400).astype(np.int64)


def _prev_period(d: Data) -> dict[str, A]:
    """Open/high/low/close of the previous completed IST day, aligned to every bar of the current day."""
    keys = day_keys(d["time"])
    o, h, lo, c = d["open"], d["high"], d["low"], d["close"]
    res = {k: nan_like(c) for k in ("o", "h", "l", "c")}
    prev: tuple[float, float, float, float] | None = None
    start = 0
    for i in range(1, len(c) + 1):
        if i == len(c) or keys[i] != keys[start]:
            if prev is not None:
                for k, v in zip(("o", "h", "l", "c"), prev, strict=True):
                    res[k][start:i] = v
            seg = slice(start, i)
            prev = (o[start], float(np.max(h[seg])), float(np.min(lo[seg])), c[i - 1])
            start = i
    return res


def _pivots(levels: Callable[[A, A, A, A], list[A]], names: list[str]) -> Fn:
    def fn(d: Data, p: dict[str, float]) -> dict[str, A]:
        pp = _prev_period(d)
        return dict(zip(names, levels(pp["o"], pp["h"], pp["l"], pp["c"]), strict=True))

    return fn


def _std(o: A, h: A, lo: A, c: A) -> list[A]:
    pv = (h + lo + c) / 3
    return [pv, 2 * pv - lo, 2 * pv - h, pv + (h - lo), pv - (h - lo), h + 2 * (pv - lo), lo - 2 * (h - pv)]


def _fib(o: A, h: A, lo: A, c: A) -> list[A]:
    pv, r = (h + lo + c) / 3, h - lo
    return [pv, pv + 0.382 * r, pv - 0.382 * r, pv + 0.618 * r, pv - 0.618 * r, pv + r, pv - r]


def _cam(o: A, h: A, lo: A, c: A) -> list[A]:
    r = 1.1 * (h - lo)
    return [(h + lo + c) / 3, c + r / 12, c - r / 12, c + r / 6, c - r / 6, c + r / 4, c - r / 4, c + r / 2, c - r / 2]


def _woodie(o: A, h: A, lo: A, c: A) -> list[A]:
    pv = (h + lo + 2 * c) / 4
    return [pv, 2 * pv - lo, 2 * pv - h, pv + (h - lo), pv - (h - lo)]


def _demark(o: A, h: A, lo: A, c: A) -> list[A]:
    x = np.where(c > o, 2 * h + lo + c, np.where(c < o, h + 2 * lo + c, h + lo + 2 * c))
    return [x / 4, x / 2 - lo, x / 2 - h]


def _cpr(o: A, h: A, lo: A, c: A) -> list[A]:
    pv, bc = (h + lo + c) / 3, (h + lo) / 2
    return [pv, bc, 2 * pv - bc]


for _id, _fn, _names in [
    ("pivots", _std, ["p", "r1", "s1", "r2", "s2", "r3", "s3"]),
    ("fibpivots", _fib, ["p", "r1", "s1", "r2", "s2", "r3", "s3"]),
    ("camarilla", _cam, ["p", "r1", "s1", "r2", "s2", "r3", "s3", "r4", "s4"]),
    ("woodie", _woodie, ["p", "r1", "s1", "r2", "s2"]),
    ("demark", _demark, ["p", "r1", "s1"]),
    ("cpr", _cpr, ["pivot", "bc", "tc"]),
]:
    formula(_id)(_pivots(_fn, _names))


@formula("prevhl")
def f_prevhl(d: Data, p: dict[str, float]) -> dict[str, A]:
    pp = _prev_period(d)
    return {"high": pp["h"], "low": pp["l"], "close": pp["c"]}


@formula("openingrange", minutes=15)
def f_openingrange(d: Data, p: dict[str, float]) -> dict[str, A]:
    span = p["minutes"] * 60
    keys, t, h, lo = day_keys(d["time"]), d["time"], d["high"], d["low"]
    oh, ol = nan_like(h), nan_like(h)
    key, start, hi, lw = None, 0.0, NAN, NAN
    for i in range(len(h)):
        if keys[i] != key:
            key, start, hi, lw = keys[i], t[i], h[i], lo[i]
        elif t[i] < start + span:
            hi, lw = max(hi, h[i]), min(lw, lo[i])
        oh[i], ol[i] = hi, lw
    return {"high": oh, "low": ol}


def _anchored_vwap(x: A, v: A, keys: A) -> tuple[A, A]:
    """Volume-weighted mean and standard deviation of x since the start of each key; the plain price while ΣV = 0."""
    mean, sd = nan_like(x), nan_like(x)
    key, pv, pv2, vol = None, 0.0, 0.0, 0.0
    for i in range(len(x)):
        if keys[i] != key:
            key, pv, pv2, vol = keys[i], 0.0, 0.0, 0.0
        w = v[i] if v[i] > 0 else 0.0
        pv += x[i] * w
        pv2 += x[i] * x[i] * w
        vol += w
        m = pv / vol if vol > 0 else x[i]
        mean[i] = m
        sd[i] = math.sqrt(max(0.0, pv2 / vol - m * m)) if vol > 0 else 0.0
    return mean, sd


@formula("vwap", offset=0, mult1=1, mult2=2, mult3=3)
def f_vwap(d: Data, p: dict[str, float]) -> dict[str, A]:
    m, s = _anchored_vwap(hlc3(d), d["volume"], day_keys(d["time"]))
    out = {"vwap": m}
    for k in (1, 2, 3):
        out[f"up{k}"], out[f"lo{k}"] = m + p[f"mult{k}"] * s, m - p[f"mult{k}"] * s
    sh = int(round(p["offset"]))  # plotting offset, applied to every output as in the XChart engine
    return {k: shift(v, sh) for k, v in out.items()}


@formula("avwap", anchor=0)
def f_avwap(d: Data, p: dict[str, float]) -> dict[str, A]:
    t = d["time"]
    started = t >= p["anchor"]
    m, _ = _anchored_vwap(hlc3(d), d["volume"], np.zeros(len(t), dtype=np.int64))
    if not started.all():
        first = int(np.argmax(started)) if started.any() else len(t)
        m = nan_like(t)
        if first < len(t):
            mm, _ = _anchored_vwap(hlc3(d)[first:], d["volume"][first:], np.zeros(len(t) - first, dtype=np.int64))
            m[first:] = mm
    return {"avwap": m}


@formula("swings", left=5, right=5)
def f_swings(d: Data, p: dict[str, float]) -> dict[str, A]:
    left, right, h, lo = _n(p, "left"), _n(p, "right"), d["high"], d["low"]
    hi_out, lo_out = nan_like(h), nan_like(h)
    hv = lv = NAN
    for i in range(left + right, len(h)):
        c = i - right
        win = slice(c - left, i + 1)
        if all(h[k] < h[c] for k in range(win.start, win.stop) if k != c):
            hv = h[c]
        if all(lo[k] > lo[c] for k in range(win.start, win.stop) if k != c):
            lv = lo[c]
        hi_out[i], lo_out[i] = hv, lv
    return {"high": hi_out, "low": lo_out}


@formula("zigzag", deviation=5)
def f_zigzag(d: Data, p: dict[str, float]) -> dict[str, A]:
    dev, h, lo, c = p["deviation"] / 100, d["high"], d["low"], d["close"]
    conf_out, ext_out = nan_like(c), nan_like(c)
    direction, ext, base, conf = 0, NAN, NAN, NAN
    for i in range(len(c)):
        if math.isnan(base):
            base = c[i]
        elif direction == 0:
            if h[i] >= base * (1 + dev):
                direction, ext, conf = 1, h[i], base
            elif lo[i] <= base * (1 - dev):
                direction, ext, conf = -1, lo[i], base
        elif direction == 1:
            if h[i] > ext:
                ext = h[i]
            elif lo[i] <= ext * (1 - dev):
                conf, direction, ext = ext, -1, lo[i]
        elif lo[i] < ext:
            ext = lo[i]
        elif h[i] >= ext * (1 + dev):
            conf, direction, ext = ext, 1, h[i]
        conf_out[i], ext_out[i] = conf, ext
    return {"confirmed": conf_out, "provisional": ext_out}


# Phase 4.1A.3A expansion (registers its formulas in FORMULAS on import).
from . import formulas_ext  # noqa: E402,F401
