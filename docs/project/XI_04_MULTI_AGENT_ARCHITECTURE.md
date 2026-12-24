# XI.04 — Multi-agent XIntelligence architecture

Owner-only, research only. Page: `/agent/xintelligence`. API: `GET/POST /api/agent/xintelligence` (`adminHandler`: 404 for non-owners, 403 when `ACTIONABLE_RECOMMENDATIONS` is off). No order path: the orchestrator never calls a broker order API.

## Audit result: what was reused

The audit found that every analytical capability the agents need already exists as an engine. XI.04 therefore adds an **orchestration layer** and no new pricing, strategy, regime, market-data or backtesting engine.

| Agent | Wraps (existing) | State | Gap / deepened in |
|---|---|---|---|
| Market | `technical/regime.ts`, `market/breadth.ts`, India VIX bars | partial | No licensed sentiment source (XI.05) |
| Sector | `market/breadth.ts` sector breadth, `market/indices.ts` performance | wired | XI.05 |
| Equity | `equity/setup.ts` (`analyzeEquity` + validation), `fundamentals/analysis.ts` | partial | Fundamentals import-only (XI.07, XI.08) |
| Futures | `futures/analyze.ts` | partial | Needs migration 004 (XI.09) |
| Options | `options/chain-analytics.ts`, `options/server.ts` (`chainFor`) | wired | No per-contract IV/OI history (XI.10) |
| Commodity | — | not built | No MCX data entitlement (XI.11) |
| Forex | — | not built | No CDS entitlement / economic calendar (XI.12) |
| Crypto | `delta.ts` (charts only) | not built | Verified source + legal review (XI.13) |
| Technical | `technical/regime.ts`, `ta/indicators.ts` | partial | Python pattern detectors not hosted (XI.06) |
| Quantitative | `options/contract.ts` expected move, regime volatility metrics | partial | GARCH/Markov/Monte Carlo need the Python engine (XI.10, XI.14) |
| Strategy | `strategy/registry.ts`, `strategy/evaluate.ts` (`rankStrategies`) | wired | XI.16 |
| Risk | `risk/sizing.ts`, `risk/costs.ts` | partial | Portfolio holdings, events calendar, margin (XI.17) |
| Monitoring | `agent/archive/store.ts`, position monitor | partial | Migration 017 in production; external per-minute scheduler (XI.18) |
| Verification | `core/freshness.ts`, `validation/plans.ts` | wired | Multi-AI cross-checking (XI.15) |
| Master | consolidation in `xi/master.ts` | wired | Research only (XI.19) |

## Modules (`lib/intelligence/xi/`)

- `types.ts` — agent ids, findings, request, master decision.
- `registry.ts` — the 15 agent definitions with honest wiring and gaps; `runOrder()` (topological, rejects cycles) and `runLevels()`.
- `context.ts` — `ResearchContext`, the **shared** layer: instrument identity, daily bars, regime, ATR, breadth, sector performance, option chain, chain analytics, futures, fundamentals, recommendation ids, the equity setup, futures analysis and strategy ranking. Every item is memoised per run (`once(key)`), so it is loaded or computed exactly once however many agents ask; `stats()` reports requests vs computations and the result shows them.
- `resolve.ts` — common instrument identification (NSE equity, NSE index by key or F&O underlying; commodity/forex/crypto resolve to an identity without a data series).
- `agents.ts` — the 13 specialists, pure functions over the context.
- `master.ts` — Verification and Master.
- `orchestrator.ts` — `runResearch`: runs agents level by level, concurrently within a level, each with a 20 s limit and error isolation (one failing or slow agent never stops the others).
- `sources.ts` — server data sources (existing DB access, owner's broker chain or NSE bhavcopy fallback, archive).

One backward-compatible change outside `xi/`: `EquityInput.regime` (optional) lets the equity engine reuse the shared regime instead of re-classifying it.

## Rules the agents follow

- Stances only from engines' own directional outputs; regime direction beyond ±0.25 is directional. Options positioning, quant figures, strategy rank and risk carry **no stance**.
- Unavailable is never filled in: not-applicable and not-built agents say so with what is missing.
- Verification blocks a view on: contradictions between agents on the instrument (technical, equity, futures, …), stale or synthetic data. It warns on backdrop disagreement (market/sector), unknown freshness, mixed sessions, end-of-day data, agent failures and insufficient data.
- Master: no decision with blockers or fewer than 2 directional agents; mixed when bullish and bearish agents both exist; otherwise the majority with at least 2 agreeing. **Agreement is a count of agents, not a probability of profit.** `researchOnly: true`; no entry, stop or target is exposed, and risk vetoes are listed separately.

## Tests

`tests/xi-orchestrator.test.ts`: registry order and cycle rejection; each shared input loaded/computed once; agreement on rising fixtures; contradiction blocking and backdrop warning; stale/synthetic blocking; failure and timeout isolation; index/underlying resolution and unwired asset classes; source checks that the regime is classified in one place and that no pricing maths or order path exists.

## Limitations

- End-of-day data only for most agents; the master view is next-session research.
- No sentiment, news or events calendar; no commodity, forex or crypto data.
- Multi-timeframe, Python statistical models and multi-AI verification arrive in later XI items.
