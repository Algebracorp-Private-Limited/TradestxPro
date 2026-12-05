"""European option pricing: Black-Scholes-Merton and Black-76, Greeks, implied volatility.

NSE index and stock options are European-style, so closed-form models apply.

Conventions (identical to the TypeScript engine in lib/options/bs.ts and lib/intelligence/options/pricing.ts):
- T in years (calendar days / 365), r and q continuously compounded, sigma as a decimal (0.2 = 20%).
- BSM prices off the spot S with continuous dividend yield q. Black-76 prices off the futures/forward F of
  the same expiry, discounted at r; it needs no dividend estimate.
- theta per calendar day; vega and rho per 1 percentage point (0.01) of volatility / rate.
- Second-order Greeks use the same scaling: vanna = ∂delta/∂σ per vol point; volga = ∂vega/∂σ per vol point
  (vega itself per vol point); zomma = ∂gamma/∂σ per vol point; charm, color and veta are the change per
  calendar day that passes (−∂/∂T ÷ 365); speed = ∂gamma/∂S.
- Third order: ultima = ∂volga/∂σ per vol point (∂³V/∂σ³ ÷ 10⁶).
- epsilon (dividend rho) = ∂V/∂q per percentage point of dividend yield (BSM); 0 for Black-76, which prices
  off the forward and does not depend on q.
- Black-76 delta and gamma are with respect to F; rho holds F fixed (= −T·price).
- At expiry (T ≤ 0) or zero volatility the price is the discounted intrinsic value; delta, and before
  expiry theta and rho, are the derivatives of that value (non-zero when in the money); the others are 0.
All outputs are theoretical model values, not executable quotes.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

from scipy.optimize import brentq

Right = Literal["CE", "PE"]
Model = Literal["bsm", "black76"]
SQRT2 = math.sqrt(2.0)
INV_SQRT2PI = 1.0 / math.sqrt(2.0 * math.pi)


def ncdf(x: float) -> float:
    """Standard normal CDF to double precision (via erfc, no polynomial approximation)."""
    return 0.5 * math.erfc(-x / SQRT2)


def npdf(x: float) -> float:
    return INV_SQRT2PI * math.exp(-0.5 * x * x)


@dataclass(frozen=True)
class OptionInput:
    model: Model
    underlying: float  # spot (bsm) or forward (black76)
    strike: float
    t: float
    r: float
    sigma: float
    right: Right
    q: float = 0.0  # dividend yield (bsm only)

    def validate(self) -> None:
        if not (self.underlying > 0 and math.isfinite(self.underlying)):
            raise ValueError("underlying must be a positive number")
        if not (self.strike > 0 and math.isfinite(self.strike)):
            raise ValueError("strike must be a positive number")
        if not (math.isfinite(self.t) and self.t >= 0):
            raise ValueError("t must be zero or positive (years)")
        if not (math.isfinite(self.sigma) and self.sigma >= 0):
            raise ValueError("sigma must be zero or positive")
        if not (math.isfinite(self.r) and math.isfinite(self.q)):
            raise ValueError("r and q must be finite")


def _carry_q(i: OptionInput) -> float:
    # Black-76 is BSM on the forward with q = r (the forward has no drift under the T-forward measure).
    return i.r if i.model == "black76" else i.q


def price(i: OptionInput) -> float:
    i.validate()
    s, k, t, r, v = i.underlying, i.strike, i.t, i.r, i.sigma
    q = _carry_q(i)
    eq, er = math.exp(-q * t), math.exp(-r * t)
    if t <= 0 or v <= 0:
        fwd_intrinsic = s * eq - k * er
        return max(0.0, fwd_intrinsic if i.right == "CE" else -fwd_intrinsic)
    st = v * math.sqrt(t)
    d1 = (math.log(s / k) + (r - q + 0.5 * v * v) * t) / st
    d2 = d1 - st
    if i.right == "CE":
        return s * eq * ncdf(d1) - k * er * ncdf(d2)
    return k * er * ncdf(-d2) - s * eq * ncdf(-d1)


@dataclass(frozen=True)
class Greeks:
    delta: float
    gamma: float
    theta: float
    vega: float
    rho: float
    vanna: float
    volga: float
    charm: float
    speed: float
    zomma: float
    color: float
    veta: float
    ultima: float = 0.0
    epsilon: float = 0.0

    def as_dict(self) -> dict[str, float]:
        return {k: float(getattr(self, k)) for k in self.__dataclass_fields__}


def greeks(i: OptionInput) -> Greeks:
    i.validate()
    s, k, t, r, v = i.underlying, i.strike, i.t, i.r, i.sigma
    q = _carry_q(i)
    call = i.right == "CE"
    if t <= 0 or v <= 0:
        # Expiry, or zero volatility with time left: the price is the discounted intrinsic value
        # max(0, ±(S·e^(−qT) − K·e^(−rT))). Its delta, theta and rho are those of that expression (they
        # stay non-zero before expiry when the option is in the money); gamma, vega and the second-order
        # Greeks are zero away from the kink.
        eq, er = math.exp(-q * t), math.exp(-r * t)
        fwd = s * eq - k * er
        itm = fwd > 0 if call else fwd < 0
        if not itm:
            return Greeks(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
        sign = 1.0 if call else -1.0
        delta = sign * eq
        if t <= 0:
            return Greeks(delta, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
        dp_dt = sign * (-q * s * eq + r * k * er)
        rho = -t * sign * fwd if i.model == "black76" else sign * k * t * er
        eps = 0.0 if i.model == "black76" else -sign * t * s * eq / 100.0
        return Greeks(delta, 0.0, -dp_dt / 365.0, 0.0, rho / 100.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, eps)
    sq = math.sqrt(t)
    st = v * sq
    b = r - q
    d1 = (math.log(s / k) + (b + 0.5 * v * v) * t) / st
    d2 = d1 - st
    eq, er = math.exp(-q * t), math.exp(-r * t)
    phi = npdf(d1)
    n1 = ncdf(d1) if call else ncdf(d1) - 1.0  # delta / e^(-qT)
    p = price(i)

    delta = eq * n1
    gamma = eq * phi / (s * st)
    vega = s * eq * phi * sq
    # Analytic time derivatives with respect to T (time to expiry), holding S (or F), K, r, q, σ fixed.
    dd1_dt = (b + 0.5 * v * v) / st - d1 / (2.0 * t)
    if call:
        dp_dt = -q * s * eq * ncdf(d1) + r * k * er * ncdf(d2) + s * eq * phi * v / (2.0 * sq)
    else:
        dp_dt = q * s * eq * ncdf(-d1) - r * k * er * ncdf(-d2) + s * eq * phi * v / (2.0 * sq)
    ddelta_dt = -q * eq * n1 + eq * phi * dd1_dt
    dgamma_dt = gamma * (-q - d1 * dd1_dt - 1.0 / (2.0 * t))
    dvega_dt = vega * (-q - d1 * dd1_dt + 1.0 / (2.0 * t))

    if i.model == "black76":
        rho = -t * p  # F held fixed
    else:
        rho = (k * t * er * ncdf(d2)) if call else (-k * t * er * ncdf(-d2))

    return Greeks(
        delta=delta,
        gamma=gamma,
        theta=-dp_dt / 365.0,
        vega=vega / 100.0,
        rho=rho / 100.0,
        vanna=(-eq * phi * d2 / v) / 100.0,
        volga=(vega * d1 * d2 / v) / 10_000.0,
        charm=-ddelta_dt / 365.0,
        speed=-gamma / s * (1.0 + d1 / st),
        zomma=(gamma * (d1 * d2 - 1.0) / v) / 100.0,
        color=-dgamma_dt / 365.0,
        veta=-(dvega_dt / 100.0) / 365.0,
        ultima=(-vega / (v * v) * (d1 * d2 * (1.0 - d1 * d2) + d1 * d1 + d2 * d2)) / 1_000_000.0,
        epsilon=0.0 if i.model == "black76" else (-t * s * eq * n1) / 100.0,
    )


def bounds(i: OptionInput) -> tuple[float, float]:
    """No-arbitrage price bounds (lower, upper) for a European option."""
    q = _carry_q(i)
    eq, er = math.exp(-q * i.t), math.exp(-i.r * i.t)
    fwd = i.underlying * eq - i.strike * er
    if i.right == "CE":
        return max(0.0, fwd), i.underlying * eq
    return max(0.0, -fwd), i.strike * er


IV_LOW, IV_HIGH = 1e-6, 10.0


def implied_vol(premium: float, i: OptionInput) -> float | None:
    """Implied volatility by Brent's method on [1e-6, 10]. None when the premium is outside the
    no-arbitrage bounds or no volatility in that range reproduces it (deep ITM/OTM with no time value)."""
    if not (math.isfinite(premium) and premium > 0) or i.t <= 0:
        return None
    lo, hi = bounds(i)
    if premium <= lo or premium >= hi:
        return None

    def f(sig: float) -> float:
        return price(OptionInput(i.model, i.underlying, i.strike, i.t, i.r, sig, i.right, i.q)) - premium

    flo, fhi = f(IV_LOW), f(IV_HIGH)
    if flo > 0 or fhi < 0:
        return None
    return float(brentq(f, IV_LOW, IV_HIGH, xtol=1e-14, rtol=1e-12, maxiter=200))


def parity_gap(call: float, put: float, i: OptionInput) -> float:
    """Put-call parity residual C − P − (S·e^(−qT) − K·e^(−rT)); zero for consistent prices."""
    q = _carry_q(i)
    return call - put - (i.underlying * math.exp(-q * i.t) - i.strike * math.exp(-i.r * i.t))
