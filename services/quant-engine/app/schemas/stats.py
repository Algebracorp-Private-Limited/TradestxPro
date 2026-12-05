"""Schemas for /v1/stats/*, /v1/volatility/{models,model,ewma,clustering,realized,regime} and /v1/regime/*.

Series are oldest first. Missing values (null) are refused by the time-series tests (they need contiguous
observations) and dropped listwise by the regressions, which report how many rows they dropped. Returns are
periodic decimals (0.01 = 1%).
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_POINTS = 20000
MAX_REGRESSORS = 10

Values = list[float | None]


def _named(v: dict[str, Values], lo: int, hi: int, what: str) -> dict[str, Values]:
    if not lo <= len(v) <= hi:
        raise ValueError(f"{what} needs between {lo} and {hi} named series")
    for k, s in v.items():
        if not k or len(k) > 40:
            raise ValueError("series names must be 1–40 characters")
        if k == "const":
            raise ValueError("'const' is reserved for the intercept; rename that series")
        if len(s) > MAX_POINTS:
            raise ValueError(f"series '{k}' exceeds {MAX_POINTS} points")
    return v


class _Base(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StationarityRequest(_Base):
    values: Values = Field(min_length=1, max_length=MAX_POINTS)
    tests: list[Literal["adf", "kpss"]] = Field(default=["adf", "kpss"], min_length=1, max_length=2)
    regression: Literal["c", "ct"] = Field(default="c", description="c: level stationarity / constant; ct: trend stationarity")
    maxLag: int | None = Field(default=None, ge=0, le=100, description="Largest lag; the ADF lag is then chosen by AIC up to it")
    name: str = Field(default="series", max_length=40)


class EngleGrangerRequest(_Base):
    y: Values = Field(min_length=1, max_length=MAX_POINTS, description="Dependent series (e.g. log price of the first leg)")
    x: dict[str, Values] = Field(description="One or more other series, same length and alignment as y")
    trend: Literal["c", "ct"] = "c"

    @field_validator("x")
    @classmethod
    def _x(cls, v: dict[str, Values]) -> dict[str, Values]:
        return _named(v, 1, 5, "x")


class JohansenRequest(_Base):
    series: dict[str, Values] = Field(description="2–6 aligned series (typically log prices)")
    detOrder: Literal[-1, 0, 1] = Field(default=0, description="-1 no deterministic terms, 0 constant, 1 linear trend")
    kArDiff: int = Field(default=1, ge=0, le=12, description="Lagged differences in the VECM")

    @field_validator("series")
    @classmethod
    def _s(cls, v: dict[str, Values]) -> dict[str, Values]:
        return _named(v, 2, 6, "series")


class HalfLifeRequest(_Base):
    values: Values = Field(min_length=1, max_length=MAX_POINTS, description="A spread or other mean-reverting series")


class RegressionRequest(_Base):
    y: Values = Field(min_length=1, max_length=MAX_POINTS)
    x: dict[str, Values]
    method: Literal["ols", "wls", "robust"] = "ols"
    weights: Values | None = Field(default=None, max_length=MAX_POINTS, description="WLS weights (positive), aligned with y")
    covariance: Literal["nonrobust", "HC3", "HAC"] = "nonrobust"
    hacLags: int | None = Field(default=None, ge=0, le=100)
    constant: bool = True

    @field_validator("x")
    @classmethod
    def _x(cls, v: dict[str, Values]) -> dict[str, Values]:
        return _named(v, 1, MAX_REGRESSORS, "x")


class RollingRegressionRequest(_Base):
    y: Values = Field(min_length=1, max_length=MAX_POINTS)
    x: dict[str, Values]
    window: int = Field(ge=10, le=2000)
    constant: bool = True

    @field_validator("x")
    @classmethod
    def _x(cls, v: dict[str, Values]) -> dict[str, Values]:
        return _named(v, 1, MAX_REGRESSORS, "x")


class MarketModelRequest(_Base):
    asset: Values = Field(min_length=1, max_length=MAX_POINTS, description="Asset returns (decimals)")
    benchmark: Values = Field(min_length=1, max_length=MAX_POINTS, description="Benchmark returns, aligned with asset")
    riskFree: float = Field(default=0.0, ge=-0.01, le=0.01, description="Risk-free rate per period (decimal)")
    periodsPerYear: float = Field(default=252, gt=0, le=100000)
    covariance: Literal["nonrobust", "HC3", "HAC"] = "HAC"


class FactorModelRequest(_Base):
    asset: Values = Field(min_length=1, max_length=MAX_POINTS, description="Asset excess returns (decimals)")
    factors: dict[str, Values] = Field(description="Factor returns, aligned with asset")
    covariance: Literal["nonrobust", "HC3", "HAC"] = "HAC"
    periodsPerYear: float = Field(default=252, gt=0, le=100000)

    @field_validator("factors")
    @classmethod
    def _f(cls, v: dict[str, Values]) -> dict[str, Values]:
        return _named(v, 1, MAX_REGRESSORS, "factors")


class AutocorrelationRequest(_Base):
    values: Values = Field(min_length=1, max_length=MAX_POINTS)
    nlags: int = Field(default=20, ge=1, le=200)
    alpha: float = Field(default=0.05, gt=0, lt=0.5)


class ArimaRequest(_Base):
    values: Values = Field(min_length=1, max_length=MAX_POINTS)
    order: tuple[int, int, int] | None = Field(default=None, description="(p, d, q); omitted = chosen on the training window (d by ADF/KPSS, p and q by AIC)")
    seasonal: tuple[int, int, int, int] | None = Field(default=None, description="(P, D, Q, s), only with an explicit order")
    horizon: int = Field(default=10, ge=1, le=250)
    holdout: int = Field(default=0, ge=0, le=1500, description="Final observations held out for out-of-sample evaluation against naive baselines")
    alpha: float = Field(default=0.05, gt=0, lt=0.5)
    maxOrder: int = Field(default=2, ge=0, le=3)
    drift: bool = True


class EtsRequest(_Base):
    values: Values = Field(min_length=1, max_length=MAX_POINTS)
    trend: Literal["add", "mul"] | None = None
    damped: bool = False
    seasonal: Literal["add", "mul"] | None = None
    period: int | None = Field(default=None, ge=2, le=366)
    horizon: int = Field(default=10, ge=1, le=250)
    holdout: int = Field(default=0, ge=0, le=1500)
    alpha: float = Field(default=0.05, gt=0, lt=0.5)


class DecomposeRequest(_Base):
    values: Values = Field(min_length=1, max_length=MAX_POINTS)
    period: int = Field(ge=2, le=366)
    robust: bool = True


Model = Literal["garch", "gjr", "egarch"]


class VolatilityModelsRequest(_Base):
    returns: Values = Field(min_length=1, max_length=MAX_POINTS, description="Periodic returns as decimals, oldest first")
    models: list[Model] = Field(default=["garch", "gjr", "egarch"], min_length=1, max_length=3)
    distribution: Literal["normal", "t"] = "normal"
    horizon: int = Field(default=10, ge=1, le=250)
    holdout: int = Field(default=0, ge=0, le=10000, description="Final returns held out: fit on the rest, score one-step forecasts against EWMA, rolling and constant baselines")
    alpha: float = Field(default=0.05, gt=0, lt=0.5)
    periodsPerYear: float = Field(default=252, gt=0, le=100000)
    impliedVol: float | None = Field(default=None, gt=0, lt=5, description="Annualised implied volatility (decimal) for the same horizon; enables the volatility risk premium")


class VolatilityModelRequest(_Base):
    returns: Values = Field(min_length=1, max_length=MAX_POINTS)
    model: Model = "garch"
    distribution: Literal["normal", "t"] = "normal"
    horizon: int = Field(default=10, ge=1, le=250)
    holdout: int = Field(default=0, ge=0, le=10000)
    alpha: float = Field(default=0.05, gt=0, lt=0.5)
    periodsPerYear: float = Field(default=252, gt=0, le=100000)


class EwmaRequest(_Base):
    returns: Values = Field(min_length=1, max_length=MAX_POINTS)
    lam: float = Field(default=0.94, gt=0, lt=1, description="Decay factor λ (RiskMetrics daily: 0.94)")
    periodsPerYear: float = Field(default=252, gt=0, le=100000)


class ReturnsRequest(_Base):
    returns: Values = Field(min_length=1, max_length=MAX_POINTS)
    periodsPerYear: float = Field(default=252, gt=0, le=100000)


class RealizedRequest(ReturnsRequest):
    windows: list[int] = Field(default=[10, 20, 60], min_length=1, max_length=6)

    @field_validator("windows")
    @classmethod
    def _w(cls, v: list[int]) -> list[int]:
        if any(not 2 <= w <= 1000 for w in v):
            raise ValueError("windows must be between 2 and 1000")
        return v


class VolRegimeRequest(ReturnsRequest):
    lookback: int = Field(default=252, ge=60, le=2520)


class StatisticalRegimeRequest(ReturnsRequest):
    kRegimes: Literal[2, 3] = 2
    asOf: str | None = Field(default=None, max_length=40, description="Timestamp of the last return, recorded in the result")
    dataVersion: str | None = Field(default=None, max_length=80, description="Identifier of the input data, recorded in the result")


class ChangePointRequest(ReturnsRequest):
    maxPoints: int = Field(default=5, ge=1, le=10)
    minSegment: int = Field(default=20, ge=10, le=250)
