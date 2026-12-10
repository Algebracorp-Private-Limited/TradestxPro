"""Schemas for /v1/patterns/*."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from .indicators import Series


class CandlestickRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data: Series
    patterns: list[str] | None = Field(default=None, max_length=72, description="Pattern codes: TA-Lib (e.g. CDLENGULFING) or TradestXPro (TXP…, e.g. TXPTWEEZERS); omit for all 72")
    confirmBars: int = Field(default=3, ge=1, le=20)
    horizonBars: int = Field(default=5, ge=1, le=60, description="Forward window for the in-sample evaluation")


class ChartPatternRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data: Series
    swingBars: int = Field(default=3, ge=2, le=20)
    tolerancePct: float = Field(default=3.0, gt=0, le=20)
    minDepthPct: float = Field(default=5.0, gt=0, le=50)
    minSwingPct: float = Field(default=2.0, ge=0, le=50, description="Ignore swings smaller than this move from the previous opposite swing")


class PatternResponse(BaseModel):
    model_config = ConfigDict(extra="allow")
    result: dict[str, Any]
    provenance: dict[str, Any]
