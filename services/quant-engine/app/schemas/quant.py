"""Schemas for Phase 4.1A.3C routes: /v1/options/{positions,scenarios}, /v1/strategy/optimize,
/v1/portfolio/{covariance,optimize} and /v1/simulation/{portfolio,strategy}.

Units: days are calendar days; rates, yields and volatilities decimals (0.065 = 6.5%); money in rupees per the
stated quantities. Returns are periodic simple returns (0.01 = 1%), oldest first.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class _Base(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DividendIn(_Base):
    days: float = Field(ge=0, le=3650, description="Calendar days from today to the ex-date")
    amount: float = Field(gt=0, description="Rupees per share")


class PositionIn(_Base):
    kind: Literal["CE", "PE", "FUT"]
    underlying: str = Field(min_length=1, max_length=40, description="Underlying symbol (groups per-₹1 Greeks)")
    spot: float = Field(gt=0, description="Spot (bsm), or the futures price (black76 options and FUT positions)")
    lots: float = Field(description="+ long, − short")
    lotSize: float = Field(gt=0)
    strike: float = Field(default=0.0, ge=0)
    days: float = Field(default=0.0, ge=0, le=3650)
    sigma: float = Field(default=0.0, ge=0, le=10)
    r: float = Field(default=0.065, ge=-0.5, le=1.0)
    q: float = Field(default=0.0, ge=-0.5, le=1.0)
    model: Literal["bsm", "black76"] = "bsm"
    dividends: list[DividendIn] = Field(default_factory=list, max_length=24, description="Discrete dividends (bsm only; escrowed-dividend model)")
    label: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def _option_fields(self) -> PositionIn:
        if self.kind != "FUT" and self.strike <= 0:
            raise ValueError("option positions need a positive strike")
        if self.dividends and self.model != "bsm":
            raise ValueError("discrete dividends apply to bsm (spot) pricing only")
        return self


class PositionsRequest(_Base):
    positions: list[PositionIn] = Field(min_length=1, max_length=500)


class ScenarioRequest(_Base):
    positions: list[PositionIn] = Field(min_length=1, max_length=100)
    spotShocksPct: list[float] = Field(default=[-10, -5, -2, 0, 2, 5, 10], min_length=1, max_length=101)
    volShocks: list[float] = Field(default=[-0.05, 0.0, 0.05], min_length=1, max_length=21, description="Absolute volatility change (0.05 = +5 vol points)")
    daysForward: list[float] = Field(default=[0.0], min_length=1, max_length=31)
    rateShocks: list[float] = Field(default=[0.0], min_length=1, max_length=11, description="Absolute rate change (0.01 = +1 percentage point)")


# --- strategy optimisation -----------------------------------------------------------------------------------


class ContractIn(_Base):
    id: str = Field(min_length=1, max_length=60)
    right: Literal["CE", "PE", "FUT"]
    strike: float = Field(default=0.0, ge=0)
    days: float = Field(ge=0, le=3650)
    bid: float | None = Field(default=None, ge=0)
    ask: float | None = Field(default=None, ge=0)
    iv: float | None = Field(default=None, gt=0, le=10)
    oi: float | None = Field(default=None, ge=0)
    marginPerLot: float | None = Field(default=None, ge=0, description="Caller-supplied margin per short lot (e.g. from the broker); not verified")


class ScenarioIn(_Base):
    spotPct: float = Field(gt=-100, le=1000)
    volShift: float = Field(default=0.0, ge=-5, le=5)
    daysForward: float = Field(default=0.0, ge=0, le=3650)
    weight: float = Field(default=1.0, ge=0)
    name: str | None = Field(default=None, max_length=60)


class GreekBound(_Base):
    min: float | None = None
    max: float | None = None


class TargetIn(_Base):
    price: float = Field(gt=0)
    minPnl: float = Field(default=0.0, description="Minimum P&L (₹) at this price on the evaluation date")


class StrategyOptimizeRequest(_Base):
    spot: float = Field(gt=0)
    lotSize: float = Field(gt=0)
    contracts: list[ContractIn] = Field(min_length=1, max_length=80)
    objective: Literal["minMaxLoss", "minCapital", "maxRewardRisk", "targetDelta", "targetVega", "targetTheta", "minVolExposure", "maxScenario"] = "minMaxLoss"
    r: float = Field(default=0.065, ge=-0.5, le=1.0)
    q: float = Field(default=0.0, ge=-0.5, le=1.0)
    maxLots: int = Field(default=10, ge=1, le=200)
    maxLegs: int = Field(default=4, ge=1, le=8)
    minLegs: int = Field(default=1, ge=0, le=8)
    definedRisk: bool = True
    maxLoss: float | None = Field(default=None, ge=0)
    maxDebit: float | None = None
    minCredit: float | None = Field(default=None, ge=0)
    maxCapital: float | None = Field(default=None, ge=0)
    greekBounds: dict[Literal["delta", "gamma", "theta", "vega"], GreekBound] = Field(default_factory=dict)
    target: float | None = Field(default=None, description="For target* objectives: delta in underlying units, theta ₹/day, vega ₹ per vol point (whole position)")
    maxSpreadPct: float | None = Field(default=None, gt=0)
    minOi: float | None = Field(default=None, ge=0)
    maxOiParticipation: float | None = Field(default=None, gt=0, le=1)
    costPerLot: float = Field(default=0.0, ge=0, description="Flat cost per lot per side (₹)")
    costPctPremium: float = Field(default=0.0, ge=0, le=10, description="Cost as % of the lot's premium per side")
    targets: list[TargetIn] = Field(default_factory=list, max_length=10)
    stress: list[ScenarioIn] = Field(default_factory=list, max_length=20)
    maxStressLoss: float | None = Field(default=None, ge=0)
    scenarios: list[ScenarioIn] = Field(default_factory=list, max_length=20)
    volShift: float = Field(default=0.05, gt=0, le=1)
    rewardRangePct: float = Field(default=20.0, gt=0, le=100)
    timeLimitS: float = Field(default=8.0, gt=0, le=60)

    @model_validator(mode="after")
    def _legs(self) -> StrategyOptimizeRequest:
        if self.minLegs > self.maxLegs:
            raise ValueError("minLegs exceeds maxLegs")
        return self


# --- portfolio -----------------------------------------------------------------------------------------------

Table = list[list[float | None]]


def _table(v: Table) -> Table:
    if not v or len(v) > 20000:
        raise ValueError("returns need 1–20,000 rows")
    w = len(v[0])
    if not 2 <= w <= 100 or any(len(r) != w for r in v):
        raise ValueError("every row needs the same number of assets (2–100)")
    return v


class CovarianceRequest(_Base):
    returns: Table = Field(description="Rows = periods (oldest first), columns = assets")
    names: list[str] | None = None
    method: Literal["sample", "ledoitWolf"] = "ledoitWolf"
    periods: float = Field(default=252, gt=0, le=100000)

    @field_validator("returns")
    @classmethod
    def _rows(cls, v: Table) -> Table:
        return _table(v)


class PortfolioOptimizeRequest(_Base):
    returns: Table
    objective: Literal["minVariance", "meanVariance", "maxSharpe", "riskParity", "minExpectedShortfall"] = "minVariance"
    names: list[str] | None = None
    expectedReturns: list[float] | None = Field(default=None, description="Annualised; required with returnMethod 'supplied'")
    returnMethod: Literal["supplied", "historical", "shrunk"] = "historical"
    covMethod: Literal["sample", "ledoitWolf"] = "ledoitWolf"
    periods: float = Field(default=252, gt=0, le=100000)
    riskFree: float = Field(default=0.0, ge=-0.5, le=1.0)
    riskAversion: float = Field(default=1.0, gt=0, le=1000)
    budget: float = Field(default=1.0, gt=0, le=10)
    lower: list[float] | float = 0.0
    upper: list[float] | float = 1.0
    sectors: list[str] | None = None
    sectorBounds: dict[str, GreekBound] = Field(default_factory=dict)
    current: list[float] | None = None
    maxTurnover: float | None = Field(default=None, ge=0, le=20)
    costBps: list[float] | float = 0.0
    esConfidence: float = Field(default=0.95, gt=0.5, lt=1)
    riskBudget: list[float] | None = None

    @field_validator("returns")
    @classmethod
    def _rows(cls, v: Table) -> Table:
        return _table(v)


# --- simulation ----------------------------------------------------------------------------------------------


class GapIn(_Base):
    gap: float = Field(gt=-1, le=10, description="Price gap as a fraction (−0.1 = a 10% gap down)")
    probability: float = Field(default=1.0, ge=0, le=1)


class SimulationBase(_Base):
    method: Literal["gbm", "bootstrap", "blockBootstrap"] = "gbm"
    paths: int = Field(default=10000, ge=100, le=200000)
    steps: int = Field(default=21, ge=1, le=2520)
    seed: int = Field(default=12345, ge=0, le=2**63 - 1)
    dt: float = Field(default=1 / 252, gt=0, le=1, description="Years per step (gbm)")
    mu: list[float] | None = Field(default=None, max_length=100, description="Annual drift per asset (gbm); a real-world assumption")
    sigma: list[float] | None = Field(default=None, min_length=1, max_length=100, description="Annual volatility per asset (gbm), at most 100 assets")
    corr: list[list[float]] | None = Field(default=None, max_length=100)
    history: Table | None = Field(default=None, description="Historical periodic simple returns (bootstrap methods)")
    block: int = Field(default=5, ge=1, le=250)
    volMultiplier: float = Field(default=1.0, gt=0, le=10)
    gaps: list[GapIn] = Field(default_factory=list, max_length=10)
    confidence: list[float] = Field(default=[0.95, 0.99], min_length=1, max_length=5)

    @field_validator("history")
    @classmethod
    def _hist(cls, v: Table | None) -> Table | None:
        if v is not None and (not v or len(v) > 20000 or not 1 <= len(v[0]) <= 100 or any(len(r) != len(v[0]) for r in v)):
            raise ValueError("history needs 1–20,000 rows with the same number of assets (1–100) in each")
        return v

    @field_validator("confidence")
    @classmethod
    def _conf(cls, v: list[float]) -> list[float]:
        if any(not 0.5 < c < 1 for c in v):
            raise ValueError("confidence levels must be between 0.5 and 1")
        return v


class SimulatePortfolioRequest(SimulationBase):
    weights: list[float] = Field(min_length=1, max_length=100)
    value: float = Field(default=1.0, gt=0)


class SimLegIn(_Base):
    kind: Literal["CE", "PE", "FUT"]
    qty: float = Field(description="Units of the underlying (lots × lot size), + long / − short")
    entry: float = Field(ge=0)
    strike: float = Field(default=0.0, ge=0)
    days: float | None = Field(
        default=None, ge=0, le=3650, description="Calendar days to expiry. Options: omitted = 0 (expires today). Futures: omitted = held to the horizon; earlier than the horizon = settled at expiry"
    )
    sigma: float = Field(default=0.0, ge=0, le=10)


class SimulateStrategyRequest(SimulationBase):
    spot: float = Field(gt=0)
    legs: list[SimLegIn] = Field(min_length=1, max_length=20)
    horizonDays: float = Field(gt=0, le=3650)
    r: float = Field(default=0.065, ge=-0.5, le=1.0)
    q: float = Field(default=0.0, ge=-0.5, le=1.0)
    rateShift: float = Field(default=0.0, ge=-0.5, le=0.5)
    ivShift: float = Field(default=0.0, ge=-5, le=5)
