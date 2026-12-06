"""Schemas for /v1/options/*, /v1/futures/*, /v1/volatility/* and /v1/risk/*.

Units: T is given as calendar days to expiry (converted to years as days/365, the app's convention); rates,
dividend yields and volatilities as decimals (0.065 = 6.5%).
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Dividend(BaseModel):
    model_config = ConfigDict(extra="forbid")
    days: float = Field(ge=0, le=3650, description="Calendar days to the ex-date")
    amount: float = Field(gt=0, description="Rupees per share")


class OptionContract(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: Literal["bsm", "black76"] = "bsm"
    underlying: float = Field(gt=0, description="Spot (bsm) or the futures price of the same expiry (black76)")
    strike: float = Field(gt=0)
    days: float = Field(ge=0, le=3650, description="Calendar days to expiry")
    r: float = Field(default=0.065, ge=-0.5, le=1.0)
    q: float = Field(default=0.0, ge=-0.5, le=1.0, description="Continuous dividend yield (bsm only)")
    right: Literal["CE", "PE"]
    sigma: float | None = Field(default=None, ge=0, le=10, description="Volatility; give this or premium")
    premium: float | None = Field(default=None, gt=0, description="Market premium; implied volatility is solved from it")
    dividends: list[Dividend] = Field(default_factory=list, max_length=24, description="Discrete dividends before expiry (bsm only; escrowed-dividend model)")


class OptionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    contracts: list[OptionContract] = Field(min_length=1, max_length=5000)


class PayoffLeg(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["CE", "PE", "FUT"]
    qty: float = Field(description="+ long / − short, in units of the underlying (lots × lot size)")
    entry: float = Field(ge=0, description="Premium per unit, or the futures entry price")
    strike: float = Field(default=0.0, ge=0)
    sigma: float | None = Field(default=None, ge=0, le=10)


class PayoffRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    legs: list[PayoffLeg] = Field(min_length=1, max_length=20)
    spot: float = Field(gt=0)
    days: float = Field(ge=0, le=3650)
    r: float = Field(default=0.065, ge=-0.5, le=1.0)
    q: float = Field(default=0.0, ge=-0.5, le=1.0)
    points: int = Field(default=401, ge=21, le=2001)


class ChainRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    strike: float = Field(gt=0)
    call: float | None = Field(default=None, ge=0)
    put: float | None = Field(default=None, ge=0)


class Expiry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    days: float = Field(gt=0, le=3650)
    rows: list[ChainRow] = Field(min_length=2, max_length=500)
    futures: float | None = Field(default=None, gt=0)

    @field_validator("rows")
    @classmethod
    def _distinct_strikes(cls, v: list[ChainRow]) -> list[ChainRow]:
        if len({r.strike for r in v}) != len(v):
            raise ValueError("each strike may appear only once per expiry")
        return v


class SurfaceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    spot: float = Field(gt=0)
    r: float = Field(default=0.065, ge=-0.5, le=1.0)
    expiries: list[Expiry] = Field(min_length=1, max_length=12)

    @field_validator("expiries")
    @classmethod
    def _distinct_expiries(cls, v: list[Expiry]) -> list[Expiry]:
        if len({e.days for e in v}) != len(v):
            raise ValueError("each expiry must have a different 'days'")
        return v


class FuturesLeg(BaseModel):
    model_config = ConfigDict(extra="forbid")
    price: float = Field(gt=0)
    days: float = Field(gt=0, le=3650)
    oi: float | None = Field(default=None, ge=0)


class FuturesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    spot: float = Field(gt=0)
    near: FuturesLeg
    next: FuturesLeg | None = None
    far: FuturesLeg | None = None
    r: float | None = Field(default=None, ge=-0.5, le=1.0, description="Give r for fair value and mispricing")
    q: float = Field(default=0.0, ge=-0.5, le=1.0)


class GarchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    returns: list[float] = Field(min_length=100, max_length=20000, description="Periodic returns as decimals, oldest first")
    horizon: int = Field(default=10, ge=1, le=250)
    periodsPerYear: float = Field(default=252, gt=0, le=100000)


class VarRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    returns: list[float] = Field(min_length=30, max_length=100000)
    confidence: float = Field(default=0.99, gt=0.5, lt=1)
    horizon: int = Field(default=1, ge=1, le=250)
