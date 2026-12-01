"""Versioned request/response schemas for /v1/indicators."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

Num = float | None


class Series(BaseModel):
    """OHLCV columns of equal length, oldest first. `null` marks a missing value."""

    model_config = ConfigDict(extra="forbid")
    time: list[int] | None = Field(default=None, description="Optional bar times (epoch seconds), strictly increasing")
    open: list[Num] | None = None
    high: list[Num] | None = None
    low: list[Num] | None = None
    close: list[Num] | None = None
    volume: list[Num] | None = None
    benchmark: list[Num] | None = Field(default=None, description="Benchmark closes aligned to the bars (beta, alpha, correlation, covariance)")

    @model_validator(mode="after")
    def _shape(self) -> Series:
        cols = {k: v for k, v in self.model_dump().items() if v is not None}
        if not cols:
            raise ValueError("series has no columns")
        lengths = {len(v) for v in cols.values()}
        if len(lengths) != 1:
            raise ValueError("all series columns must have the same length")
        if self.time is not None and any(b <= a for a, b in zip(self.time, self.time[1:], strict=False)):
            raise ValueError("time must be strictly increasing")
        return self

    def length(self) -> int:
        for v in (self.close, self.high, self.low, self.open, self.volume, self.time, self.benchmark):
            if v is not None:
                return len(v)
        return 0


class CalculateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    indicator: str = Field(min_length=1, max_length=64)
    params: dict[str, float] = Field(default_factory=dict)
    data: Series


class BatchItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=128, description="Caller's id for this item (e.g. 'NSE:TCS|rsi14')")
    indicator: str = Field(min_length=1, max_length=64)
    params: dict[str, float] = Field(default_factory=dict)
    data: Series | None = Field(default=None, description="Per-item data; omit to use the request's shared data")


class BatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[BatchItem] = Field(min_length=1)
    data: Series | None = None


class Provenance(BaseModel):
    engine: str
    engineVersion: str
    library: dict[str, str]
    calculatedAt: str
    inputBars: int
    requestId: str | None


class CalculateResponse(BaseModel):
    indicator: str
    params: dict[str, float]
    warmup: int
    outputs: dict[str, list[Num]]
    provenance: Provenance


class BatchResult(BaseModel):
    key: str
    ok: bool
    result: CalculateResponse | None = None
    error: dict[str, Any] | None = None


class BatchResponse(BaseModel):
    results: list[BatchResult]
    succeeded: int
    failed: int
