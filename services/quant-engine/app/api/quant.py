"""Higher-order Greeks and positions, scenario repricing, strategy and portfolio optimisation, and Monte Carlo
simulation routes (Phase 4.1A.3C). All require the service token; work runs in the calculation pool with the
engine's timeout; invalid input is a 400."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, Request

from ..core.errors import BadRequest
from ..core.runtime import run_calc
from ..schemas import quant as s
from .deps import authorized

router = APIRouter(prefix="/v1")

ENGINE = "python-quant"
VERSION = "1.0.0"
AUTH = [Depends(authorized)]


def _libraries() -> dict[str, str]:
    from importlib.metadata import version

    return {"scipy": version("scipy"), "numpy": version("numpy")}


async def _run(request: Request, fn: Callable[[], dict[str, Any]], validated: str, timeout: float | None = None) -> dict[str, Any]:
    def guarded() -> dict[str, Any]:
        try:
            return fn()
        except ValueError as e:
            raise BadRequest(str(e)) from e

    limit = request.app.state.settings.calc_timeout_s if timeout is None else timeout
    res = await run_calc(guarded, limit)
    return {"result": res, "provenance": {"engine": ENGINE, "engineVersion": VERSION, "library": _libraries(), "requestId": getattr(request.state, "request_id", None), "validated": validated}}


VALIDATED = "see FINANCIAL_VALIDATION_REPORT.md (Phase 4.1A.3C section)"


def _positions(items: list[s.PositionIn]) -> list[Any]:
    from ..derivatives.positions import Dividend, Position

    return [Position(p.kind, p.underlying, p.spot, p.lots, p.lotSize, p.strike, p.days, p.sigma, p.r, p.q, p.model, tuple(Dividend(d.days, d.amount) for d in p.dividends), p.label) for p in items]


@router.post("/options/positions", tags=["derivatives"], dependencies=AUTH)
async def options_positions(body: s.PositionsRequest, request: Request) -> dict[str, Any]:
    """Greeks per option unit, per lot, per position and per portfolio, with rupee cash measures."""
    from ..derivatives.positions import aggregate

    return await _run(request, lambda: aggregate(_positions(body.positions)), VALIDATED)


@router.post("/options/scenarios", tags=["derivatives"], dependencies=AUTH)
async def options_scenarios(body: s.ScenarioRequest, request: Request) -> dict[str, Any]:
    """Full-revaluation P&L over spot, volatility, time and rate shocks, beside the Taylor (Greeks) estimate."""
    from ..derivatives.positions import scenarios

    return await _run(request, lambda: scenarios(_positions(body.positions), body.spotShocksPct, body.volShocks, body.daysForward, body.rateShocks), VALIDATED)


@router.post("/strategy/optimize", tags=["strategy"], dependencies=AUTH)
async def strategy_optimize(body: s.StrategyOptimizeRequest, request: Request) -> dict[str, Any]:
    """Whole-lot strategy optimisation over the supplied quoted contracts (mixed-integer programme)."""
    from ..strategy.optimize import Contract, Scenario, Spec, optimize

    timeout = request.app.state.settings.calc_timeout_s
    spec = Spec(
        spot=body.spot,
        lot_size=body.lotSize,
        objective=body.objective,
        r=body.r,
        q=body.q,
        contracts=[Contract(c.id, c.right, c.strike, c.days, c.bid, c.ask, c.iv, c.oi, c.marginPerLot) for c in body.contracts],
        max_lots=body.maxLots,
        max_legs=body.maxLegs,
        min_legs=body.minLegs,
        defined_risk=body.definedRisk,
        max_loss=body.maxLoss,
        max_debit=body.maxDebit,
        min_credit=body.minCredit,
        max_capital=body.maxCapital,
        greek_bounds={k: (v.min, v.max) for k, v in body.greekBounds.items()},
        target=body.target,
        max_spread_pct=body.maxSpreadPct,
        min_oi=body.minOi,
        max_oi_participation=body.maxOiParticipation,
        cost_per_lot=body.costPerLot,
        cost_pct_premium=body.costPctPremium,
        targets=[(t.price, t.minPnl) for t in body.targets],
        stress=[Scenario(x.spotPct, x.volShift, x.daysForward, x.weight, x.name) for x in body.stress],
        max_stress_loss=body.maxStressLoss,
        scenarios=[Scenario(x.spotPct, x.volShift, x.daysForward, x.weight, x.name) for x in body.scenarios],
        vol_shift=body.volShift,
        reward_range_pct=body.rewardRangePct,
        time_limit_s=min(body.timeLimitS, max(0.5, timeout - 1.0)),
    )
    return await _run(request, lambda: optimize(spec), VALIDATED)


@router.post("/portfolio/covariance", tags=["portfolio"], dependencies=AUTH)
async def portfolio_covariance(body: s.CovarianceRequest, request: Request) -> dict[str, Any]:
    """Annualised covariance (sample or Ledoit-Wolf shrinkage), correlation and volatility."""
    from ..portfolio.optimize import covariance

    return await _run(request, lambda: covariance(body.returns, body.method, body.periods, body.names), VALIDATED)


@router.post("/portfolio/optimize", tags=["portfolio"], dependencies=AUTH)
async def portfolio_optimize(body: s.PortfolioOptimizeRequest, request: Request) -> dict[str, Any]:
    """Minimum variance, mean-variance, maximum Sharpe, risk parity or minimum expected shortfall under bounds,
    sector, turnover and cost constraints."""
    from ..portfolio.optimize import PortfolioSpec, optimize

    spec = PortfolioSpec(
        returns=body.returns,
        objective=body.objective,
        names=body.names,
        expected_returns=body.expectedReturns,
        return_method=body.returnMethod,
        cov_method=body.covMethod,
        periods=body.periods,
        risk_free=body.riskFree,
        risk_aversion=body.riskAversion,
        budget=body.budget,
        lower=body.lower,
        upper=body.upper,
        sectors=body.sectors,
        sector_bounds={k: (v.min, v.max) for k, v in body.sectorBounds.items()},
        current=body.current,
        max_turnover=body.maxTurnover,
        cost_bps=body.costBps,
        es_confidence=body.esConfidence,
        risk_budget=body.riskBudget,
    )
    return await _run(request, lambda: optimize(spec), VALIDATED)


def _sim(body: s.SimulationBase) -> Any:
    from ..simulation.montecarlo import SimSpec

    return SimSpec(
        body.method,
        body.paths,
        body.steps,
        body.seed,
        body.dt,
        body.mu,
        body.sigma,
        body.corr,
        [[float("nan") if v is None else v for v in row] for row in body.history] if body.history else None,
        body.block,
        body.volMultiplier,
        [(g.gap, g.probability) for g in body.gaps],
    )


@router.post("/simulation/portfolio", tags=["simulation"], dependencies=AUTH)
async def simulation_portfolio(body: s.SimulatePortfolioRequest, request: Request) -> dict[str, Any]:
    """SIMULATED loss distribution, VaR/ES with standard errors and drawdowns of a buy-and-hold portfolio."""
    from ..simulation.montecarlo import portfolio

    return await _run(request, lambda: portfolio(_sim(body), body.weights, body.value, body.confidence), VALIDATED)


@router.post("/simulation/strategy", tags=["simulation"], dependencies=AUTH)
async def simulation_strategy(body: s.SimulateStrategyRequest, request: Request) -> dict[str, Any]:
    """SIMULATED P&L distribution of an option strategy at a horizon, with IV and rate scenarios."""
    from ..simulation.montecarlo import SimLeg, horizon_steps, strategy

    if body.method == "gbm":
        if "dt" in body.model_fields_set and abs(body.dt * body.steps * 365 - body.horizonDays) > 1e-6 * max(1.0, body.horizonDays):
            raise BadRequest("dt × steps must span horizonDays (dt = horizonDays / 365 / steps); omit dt to derive it")
    elif "steps" not in body.model_fields_set:
        body = body.model_copy(update={"steps": horizon_steps(body.horizonDays)})
    legs = [SimLeg(lg.kind, lg.qty, lg.entry, lg.strike, lg.days, lg.sigma) for lg in body.legs]
    for lg in legs:
        if lg.kind != "FUT" and lg.strike <= 0:
            raise BadRequest("option legs need a positive strike")
    return await _run(request, lambda: strategy(_sim(body), body.spot, legs, body.horizonDays, body.r, body.q, body.rateShift, body.ivShift, body.confidence), VALIDATED)
