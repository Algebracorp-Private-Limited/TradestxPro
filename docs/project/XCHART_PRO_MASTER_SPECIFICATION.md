# XChart PRO — Master Specification (Phase 4.1B, B.01–B.70)

Status of this document: **B.01 deliverable** (audit, competitive assessment, feasibility, master architecture).
Audit baseline: `main` at merge commit `6287b9b` (PR #49 merged, 2026-12-06).
Authorised implementation scope: **B.01–B.07 only**. B.08–B.70 are planned packages; nothing in this
document claims they exist.

Companion documents (all in `docs/project/`):

| Document | Content |
|---|---|
| `XCHART_ARCHITECTURE.md` | Target architecture, module identities, layering, data contracts |
| `XCHART_TRADINGVIEW_COMPARISON.md` | TradingView public-documentation inventory and gap analysis |
| `XCHART_DEEPCHARTS_COMPARISON.md` | The 30 DeepCharts features, each with the 13 required fields |
| `XCHART_DRAWING_INVENTORY.md` | Existing drawing tools and the B.04–B.07 94-capability plan |
| `XCHART_STRATEGY_INVENTORY.md` | Strategy inventory; B.19 engine (`XCHART_STRATEGY_ENGINE_METHODOLOGY.md`); B.20 library (`XCHART_STRATEGY_LIBRARY.md`, 67 distinct); B.21 builder (`XCHART_STRATEGY_BUILDER_METHODOLOGY.md`); B.22 tester and optimiser (`XCHART_STRATEGY_TESTER_METHODOLOGY.md`) |
| `XCHART_XVOLUME_METHODOLOGY.md` | B.23 XVolume Intelligence: periodic profiles (OHLCV approximation), naked POCs, value migration, relative volume, volume events; 3 operational overlays |
| `XCHART_XINTEREST_METHODOLOGY.md` | B.24 XInterest Intelligence: daily futures OI, OI change, put-call OI ratio, unusual OI changes, latest-session strike OI profile; end-of-day NSE F&O data; 4 operational overlays |
| `XCHART_XRISK_METHODOLOGY.md` | B.25 XRisk planner: ATR/swing/percent/manual stops, R-multiple and structure targets, trailing stop, time exit, sizing and estimated costs, confirmations, rule history, linked position drawing |
| `XCHART_CHART_TYPES_METHODOLOGY.md` | B.26 chart types: 11 time-based and 5 price-based (SDK derived series) types, validated settings, logical-axis rules, compare series rebased on exact timestamps |
| `XCHART_XREPLAY_METHODOLOGY.md` | B.27 bar replay (visible series up to the cursor; OI, pattern and drawing cut-offs; alerts paused) and 2–4 strategy comparison on a common window with overlap and selection-bias warnings |
| `XCHART_VISION_METHODOLOGY.md` | B.28 OptionVision (latest-chain strip and levels) and TradeVision (validated spec levels, zones, markers, grounded AI annotation) on the terminal via the existing gated routes; hidden during replay |
| `XCHART_MULTI_AI_METHODOLOGY.md` | B.29 Multi-AI Intelligence: independent readings by each configured provider on one hashed, validated TradeVision snapshot; disagreement counted, never merged; grounded B.03.13 AI drawings added on click; no paid provider activated |
| `XCHART_CORE_VALIDATION_METHODOLOGY.md` | B.30 core acceptance: detector causality and unit invariance, breakout-and-retest repaint fix, strategy trade audit, white plot and sub-pane log/auto, synthetic benchmarks |
| `XCHART_DEEPCHARTS_AUDIT.md` | B.31 competitive feature audit (generated from lib/xchart-pro/competitive-audit.ts): 30 features, evidence, equivalents, blockers |
| `XCHART_MULTI_CHART_LAYOUTS.md` | Multi-chart layouts, both-axis stretching and named saved charts (owner request, with B.31) |
| `XCHART_DATA_CAPABILITY_ASSESSMENT.md` | B.32 Dhan and NSE data capability assessment (generated from lib/xchart-pro/data-capability.ts): 37 fields, feature matrix, owner probe |
| `XCHART_MICROSTRUCTURE_ARCHITECTURE.md` | B.33 trade-level and order-book architecture: Dhan feed codec, normalisation, book metrics, true-vs-inferred classification, feed health, recorder, client (library only, not deployed) |
| `XCHART_XFLOW_FOOTPRINT.md` | B.34 XFlow footprint engine: definitions (rows, bars, delta, POC, diagonal and stacked imbalances), true vs approximate inputs, file import, causality, validation |
| `XCHART_XFLOW_DELTA.md` | B.35 XFlow delta and cumulative volume delta: definitions, session/continuous reset, coverage, descriptive divergences, approximation labelling, causality, validation |
| `XCHART_XFLOW_ABSORPTION.md` | B.36 XFlow absorption, exhaustion, unfinished auctions and imbalance zones: rules and defaults, descriptive context, causality and status fields, approximation labelling, validation |
| `XCHART_XTAPE.md` | B.37 XTape Time and Sales: trade and snapshot-interval inputs (never mixed), rejections, filters and highlighting, causal window statistics, where it is in the app, validation |
| `XCHART_BIG_TRADES.md` | B.38 Big Trades and aggregated transactions: trade-only input, same-side fill aggregation, fixed and causal percentile thresholds, ties, bubble view, where it is in the app, validation |
| `XCHART_XLIQUIDITY_DOM.md` | B.39 XLiquidity Depth of Market: broker five-level and recording sources, ladder and metrics, derived size changes within both visible ranges, freshness, replay causality, read-only wiring, validation |
| `XCHART_LIQUIDITY_HEATMAP.md` | B.40 Historical liquidity heatmaps: session-captured and recorded depth, time-weighted cells, observed range vs unknown, gaps, causality, display scale, server-recording design (not built), validation |
| `XCHART_ORDERBOOK_ANALYSIS.md` | B.41 Order-book analysis, iceberg and stop-run review: available data, touch changes vs trading seen, withdrawn large levels, labelled refill episodes, stop-run sweeps with historical outcomes, what is blocked (queue, true icebergs), validation |
| `XCHART_XGAMMA_EXPOSURE.md` | B.42 XGamma Exposure engine: chain inputs and OI units, Γ·OI·S²·1% per strike, sign scenarios, spot profile, contract checks, where it is in the app, validation, limits |
| `XCHART_GREEK_EXPOSURE.md` | B.43 Delta, vanna, charm and vega exposure: formulas and units, Greek sources (bsVannaCharm), sign scenarios, spot profile, where it is in the app, validation against finite differences and the quant engine, limits |
| `XCHART_GAMMA_LEVELS.md` | B.44 Gamma flip, walls and regimes: definitions, re-priced flip search, IV and sign-scenario uncertainty band, regime wording, chart lines and pinning, validation, limits |
| `XCHART_OPTIONS_FLOW.md` | B.45 Options flow and premium flow: what the chain data is and is not, estimated premium (volume × close or mid), OI-change premium, moneyness split, volume/OI screen, wording rules, validation, limits |
| `XCHART_ADVANCED_PROFILES.md` | B.46 Advanced volume and exposure profiles: composite volume profile with high- and low-volume nodes (smoothing, prominence), spot × IV exposure grid with zero crossings, cumulative exposure by strike, validation, counting, what stays blocked |
| `XCHART_ORDERFLOW_STRATEGIES.md` | B.47 Order-flow strategy library: trade-source-independent data path (TradeEvent → footprint → engine), seven causal order-flow operands, six strategies, approximation gating, results, validation, counting, limits |
| `XCHART_FLOW_BACKTESTING.md` | B.48 Order-flow and liquidity backtesting: B.22 tester on footprint bars, per-session known-side share, cost sensitivity and break-even, walk-forward and PBO; liquidity event study of forward mid moves after B.41 events vs baseline (gap-safe, de-clustered, crossed-spread figures); validation, counting, limits |
| `XCHART_MICROSTRUCTURE_AI.md` | B.49 Multi-AI microstructure analysis: browser-side bar aggregates (no trades), server validation and recomputed facts, identical hashed prompt to every configured provider on the B.29 engine, grounding and participant-identity checks, deterministic rule reading kept separate, governance, limits |
| `XCHART_MICROSTRUCTURE_ACCEPTANCE.md` | B.50 Microstructure integration and acceptance: Milestone 8 matrix (complete, partial, blocked with the reason), order-book multi-AI reading, end-to-end consistency and causality tests, recorder round trip, approximation flags, safe failure, synthetic benchmarks |
| `XCHART_STUDY_READINESS.md` | B.51 Proprietary study competitive assessment: every B.01.4 component of the seven original studies (B.52–B.58) with its engine (existing, extend, new; file and export test-checked) and data (live, loaded file only, approximation, blocked; checked against B.32), refreshed public evidence, build order, validation and risks; readiness line in the Advanced Studies menu |
| `XCHART_XREVERSAL_METHODOLOGY.md` | B.53 XReversal Intelligence (original methodology): evidence components and groups, de-duplicated score (not a probability), forming/confirmed/invalidated/expired lifecycle, prior-swing targets, outcome frequencies against a new-extreme baseline, snapshot-only modelled gamma, file-only trade and depth evidence, validation and limits |
| `XCHART_XRADAR_METHODOLOGY.md` | B.54 XMarket Radar (original methodology): ten per-instrument features at the last completed bar with cross-instrument and own-history percentiles (no blended score), stale exclusion, conflicts and in-panel threshold alerts, end-of-day OI with conventional labels, liquidity and gamma not fetched (rate limits), validation and limits |
| `XCHART_XVTRACKER_METHODOLOGY.md` | B.55 XVolume Tracker (original methodology): session or monthly profile clusters with a concentration filter, persistent zones, monotone forming/confirmed/tested/weakened/invalidated lifecycle known bar by bar, test outcomes against non-volume baseline bands, migration, accumulation pattern, exhaustion, untested POCs, multi-timeframe composites, end-of-day OI and file-only imbalance, validation and limits |
| `XCHART_XFLOWMOM_METHODOLOGY.md` | B.56 XFlow Momentum (original methodology): causal time windows over identified trades or labelled quote-snapshot intervals with arrival rate, aggressive volume, delta velocity and acceleration, persistence, price impact and velocity z; momentum episodes ending on reversal, fade or expiry with outcomes against a baseline; depth spread and withdrawal context; rules backtest through the existing flow engine; validation and limits |
| `XCHART_XSMARTZONES_METHODOLOGY.md` | B.57 XSmart Zones (original methodology): structure, supply/demand, period levels, anchored VWAP, profile, Fibonacci and higher-timeframe factors (OI and modelled gamma as snapshots) merged in a fixed order, correlated groups counted once, documented strength rank, monotone lifecycle with stated invalidation, random-level controls, SmartZone contract, validation and limits |
| `XCHART_XFRAME_METHODOLOGY.md` | B.52 XFrame Intelligence (original methodology): each session (intraday) or week (daily) framed against the previous value area — opening location, acceptance and rejection, migration, composite and higher-timeframe framing, ATR levels — with walk-forward outcome tables by opening location (minimum sample, Wilson intervals), bias hit rate against the base rate, interval coverage, persistence and the developing period's conditional distribution; validation and limits |
| `XCHART_XEFFORT_METHODOLOGY.md` | B.58 XEffort Intelligence (original methodology): close-to-close movement per unit volume, median-scaled efficiency and past-only percentiles with a minimum-volume rule; OI-adjusted movement on daily F&O; delta efficiency, aggression vs movement and liquidity resistance from trade-level and depth files; labelled OHLCV absorption proxies; validation and limits |
| `XCHART_XTRADE_METHODOLOGY.md` | B.59 Advanced XTrade classification (original methodology): identified trades from a loaded file only (snapshot intervals refused) classified by past-only size tier, side, tick, bursts and multi-price aggregation, with the horizon-gated post-trade move by tier and side against a baseline (Wilson intervals), arrival rate and recording gaps; never participant identity; validation and limits |
| `XCHART_XPATTERN_BUILDER_METHODOLOGY.md` | B.60 XPattern Builder (original): the declarative pattern contract (compare with factor and ATR offset, direction, volume against its average, trend, in-window swings, OI), strict validation with no code execution, the causal evaluator, browser storage with JSON import and export, chart markers; validation and limits |
| `XCHART_PATTERN_BACKTEST_METHODOLOGY.md` | B.61 Pattern Backtester (original): next-open entries, de-clustering and pending events, net-of-cost forward returns against an all-bars baseline, ATR target/stop/time exits with the stop-first and gap rules, excursions, in-sample/out-of-sample, walk-forward folds and past-only regimes; labelled historical simulation; validation and limits |
| `XCHART_XGAMMA_CHAIN_METHODOLOGY.md` | B.62 XGamma Chain (original): observed, derived and modelled column groups kept apart, per-contract Greeks from the existing pricer with broker Greeks marked, per-strike exposure from the B.42/B.43 engine, descriptive OI totals, sign scenarios; QuantLib validation and limits |
| `XCHART_XGAMMA_PRIME_METHODOLOGY.md` | B.63 XGamma Prime (original): modelled B.44 levels with an IV × sign uncertainty grid, daily level snapshots (record, import, export), causal out-of-sample touch/hold study against matched control levels with Wilson intervals; limits |
| `XCHART_XGAMMA_INSTITUTIONAL_METHODOLOGY.md` | B.64 XGamma Institutional (original): modelled exposure of every Greek across up to six expiries as unsigned call and put parts, every sign scenario side by side with a sign-dependence flag, roll-off by expiry, strike totals across expiries, and the user's entered positions (known sign) beside the modelled market; QuantLib validation and limits |
| `XCHART_XPORTFOLIO_RISK_METHODOLOGY.md` | B.65 XPortfolio Risk Manager (original, monitoring only): paper and manual positions, exposure and concentration, historical and parametric one-day VaR / ES (the quant engine's definitions, cross-checked), correlations and Euler risk contributions, stress tests, limits shown as breaches, and a paper-fill journal; limits of the method |
| `XCHART_XFREEZE_METHODOLOGY.md` | B.66 XFreeze (original): SHA-256-hashed, immutable chart snapshots (bars, chart type, indicators, drawings), reopen verification by recomputing every indicator output, causal comparison with the live chart that reports data revisions, browser storage and export; module outputs other than indicators recorded by name only |
| `XCHART_XTEMPLATES_METHODOLOGY.md` | B.67 XTemplates (original): versioned workspace templates (chart type and settings, indicators with styles, multi-chart layout, linking, quick toolbar, drawing styles) validated on load, migrated from older indicator templates and saved charts, previewed before apply, imported and exported as JSON; symbol and crosshair linking between charts; built-in linked multi-timeframe preset; browser storage only |
| `XCHART_XREPLAY_PRO_METHODOLOGY.md` | B.68 XReplay PRO (original): simulated market, limit, stop and bracket orders during bar replay, filled on later bars only by the paper engine's rules (extended with stop orders), adverse slippage, NSE charges, conservative same-bar bracket handling, rewind, blotter and statistics, JSON export labelled simulated; browser only, never routed to a broker; tick replay not available |
| `XCHART_STUDY_STRATEGIES_METHODOLOGY.md` | B.69 advanced-study strategies (original): six rule operands over the XFrame, XReversal, XMarket Radar, XEffort, XSmart Zones and XVolume Tracker engines, publishing only what each study knows at the bar (prefix-tested), and six long/short strategies in the main registry for chart signals, tester, optimiser and builder; XFlow Momentum (trades only) and XGamma (snapshots, no history) excluded; scores are ranks, not probabilities |
| `XCHART_ADVANCED_INTELLIGENCE_ACCEPTANCE.md` | B.70 final advanced intelligence acceptance: status of B.51–B.70 (complete, partial with the missing part named, blocked), end-to-end acceptance tests across Milestone 9, synthetic benchmarks and the XReversal performance fix, register reconciliation of B.01–B.69 against merged PRs, CI runs and production deployments, programme counts at close (validated advanced studies: 0) and the owner actions that remain |
| `XCHART_SIGNALS_ADDENDUM_STATUS.md` | Addendum "XPattern AutoDraw, XIndicator Signals and XSignal Consensus": corrective packages S.01–S.07 (B.01–B.70 not renumbered), each requirement with its package, status, evidence and blockers (generated) |
| `XCHART_INDICATOR_SIGNAL_INVENTORY.md` | S.01 indicator signal inventory: every signal rule with template, conditions, filters, data and family; every chart indicator without a rule and why (generated) |
| `XCHART_SIGNAL_VALIDATION_REPORT.md` | Signal validation evidence per corrective package: leakage, confirmation, missing data, duplicates, MACD reference check, synthetic performance, limitations |
| `XCHART_PATTERN_INVENTORY.md` | Candlestick (72, B.17) and chart, harmonic, structure and Elliott-candidate (42, B.18) detectors |
| `XCHART_ADVANCED_STUDIES_SPECIFICATION.md` | Preliminary specifications of the seven original studies |
| `XCHART_MARKET_DATA_CAPABILITY_MATRIX.md` | Feature × data classification |
| `XCHART_DHAN_FEASIBILITY_REPORT.md` | Dhan/NSE per-field feasibility (B.32 assessment brought forward) |
| `XCHART_QUANT_LIBRARY_ASSESSMENT.md` | Python library assessment (15 libraries) |
| `XCHART_IMPLEMENTATION_REGISTER.json` | Machine-readable B.01–B.70 register |

## 1. Objective and non-goals

XChart PRO turns the existing proprietary XChart engine (`components/chart/engine.ts`, the XChart SDK in
`lib/xchart-sdk/`) into an integrated charting, quantitative research, strategy, microstructure, derivatives and
risk platform. It is **not** a copy of TradingView or DeepCharts: every methodology is either an established public
technique (e.g. least-squares regression, Fibonacci ratios, Andrews' median line) or an original TradestXPro
methodology, labelled as such. No competitor code, text or graphics are reused.

Master development targets (from the brief; **targets, not claims**): 200+ indicators (met: 202 distinct), ~230
technical strategies, 70+ candlestick variants, 40+ chart/harmonic patterns, 150+ drawing/analytical capabilities,
order flow, footprint, DOM, heatmaps, Time & Sales, GEX, seven original studies, builders, tester/optimizer,
portfolio risk, replay, paper trading, AI analysis.

## 2. Repository audit (B.01.1)

Classification vocabulary used below: **Completed and validated · Implemented but not validated · Partially
implemented · Not implemented · Blocked · Deferred with approval**.

| Area | Evidence (files) | Classification | Notes |
|---|---|---|---|
| XChart SDK | `lib/xchart-sdk/` (create-chart, series, panes, scales, indicators, plugins, workers) | Completed and validated | 16 chart types (CT-001…016 TESTED), SDK browser tests, benchmarks (XB-003) |
| Charting components (/charts) | `components/chart/chart-terminal.tsx`, `price-chart.tsx`, `engine.ts` | Partially implemented | /charts uses the low-level engine with a **legacy 5-tool drawing system** (`trend, ray, hline, rect, fib`), not the 27-tool SDK `DrawingManager` (XB-001 corrective action). Resolved in B.03 by attaching the SDK manager to the engine (one drawing engine). |
| Chart types | `lib/xchart-sdk/chart-types/*`, /charts styles | Completed and validated (SDK); /charts exposes 5 styles | SDK: 16 types incl. Renko, Kagi, P&F, Line break, range bars |
| Technical indicators | `lib/ta/catalog.ts`, `lib/xchart-sdk/indicators/*`, `services/quant-engine/app/indicators/registry.py` | Completed and validated | **202 distinct** (TECHNICAL_INDICATOR_INVENTORY.md, cross-validated TS↔Python) |
| Python quant engine | `services/quant-engine/` (FastAPI) | Implemented, shadow-validated; production activation **Blocked** on owner actions (Phase 4.1A: 19 satisfied / 9 blocked / 2 pending) | Router `lib/intelligence/quant/*`, shadow migration 008 |
| Drawing registry | `lib/xchart-sdk/drawings/types.ts`, `tools.ts` | Implemented (27 tools), metadata incomplete | No category/icon/version/data-capability metadata → B.03 |
| Drawing rendering | `tools.ts` render/hit per tool, `manager.ts` layer per pane | Completed and validated (SDK) | `tests/xchart-drawings.test.ts` |
| Drawing persistence | SDK `serialize/load` (layout JSON); /charts `localStorage txp.layout.<symbol>` | Partially implemented | No schema version on /charts drawings, no server persistence, no ownership → B.03 (versioning, migration), B.16 (server sync) |
| Chart layouts | SDK `saveLayout/loadLayout`; /charts localStorage | Partially implemented | Single-chart only on /charts |
| Keyboard shortcuts | engine: Delete/Backspace, Escape; SDK manager: Ctrl+Z/Y, Delete | Partially implemented | No tool shortcuts on /charts → B.02 |
| Candlestick detectors | `services/quant-engine/app/patterns/candlestick.py` (61 TA-Lib) + `candle_ext.py` (11 TradestXPro, B.17), chart markers via `/api/charts/patterns` | Implemented and tested (72) | TA-003 |
| Chart pattern detectors | `services/quant-engine/app/patterns/chart.py` `SUPPORTED` | Completed and validated (24) | TA-004; **no harmonic patterns** |
| Strategy registry | `lib/intelligence/strategy/registry.ts` | Completed and validated (options) | **260** leg-based options strategy definitions; technical strategy registry, engine and library in `lib/xchart-pro/strategy/` (B.19–B.20: 66 strategies; 67 distinct with the equity setup engine) |
| Technical strategies | `lib/xchart-pro/strategy/` (registry, engine, library), equity setup engine `lib/intelligence/equity/setup.ts` | Partially implemented (67 of ~230) | 66 executable registry strategies (4 ported examples + 62 B.20) + rule-based equity setup engine; OI, basis, options, order-flow, liquidity, gamma and multi-timeframe categories await data |
| Backtesting engine | `lib/intelligence/backtest/engine.ts`, `stats.ts` | Completed and validated (equity setup, daily bars, walk-forward, no look-ahead) | Limitations recorded in `BACKTEST_LIMITATIONS` |
| Paper trading | `lib/intelligence/paper/engine.ts`, `store.ts`, migration 007 | Implemented, integrated | |
| Risk management | `lib/intelligence/risk/costs.ts`, `sizing.ts` | Completed and validated | NSE cost model, position sizing |
| Broker integrations | `lib/brokers/adapters.ts`, `quotes.ts`, `angel-market.ts` | Implemented; live verification partly **Blocked** (owner broker sessions) | BROKER_VERIFICATION.md |
| Dhan auth & Data API | `lib/brokers/dhan-auth.ts` (consent → login → tokenId), `quotes.ts` (`/v2/marketfeed/ohlc`) | Implemented (quotes only) | No Dhan historical, depth, option-chain or WebSocket client yet → B.32/B.33 |
| Historical market data | `candles` table (NSE bhavcopy, ~420 sessions, daily), `fo_activity` | Implemented | Daily only; no intraday store; no per-contract OI history (capabilities.ts) |
| OptionVision AI | `lib/intelligence/options/*` | Completed and validated | |
| TradeVision AI | `lib/intelligence/tradevision/*` | Completed and validated | |
| Futures Intelligence | `lib/intelligence/futures/analyze.ts` | Completed and validated | |
| Equity AI | `lib/intelligence/equity/*` | Completed and validated | |
| MarketScan AI | `lib/intelligence/market-scan/*` | Completed and validated | |
| AI providers | `lib/intelligence/ai-providers/*` | Implemented; production acceptance partly **Blocked** (provider keys) | Paid providers are not activated |
| DB migrations | `lib/migrations/001…009` | Implemented | No new migration is introduced in B.01–B.07 |
| Regulatory flags | `lib/flags.ts` / `lib/readiness.ts` (`ACTIONABLE_RECOMMENDATIONS`, `PERSONALIZED_RECOMMENDATIONS`) | Completed and validated | Preserved; B.01–B.07 add no actionable recommendations |

### 2.1 Reconciled counts at audit time

| Count | Value | Source |
|---|---|---|
| Distinct technical indicators | 202 | TECHNICAL_INDICATOR_INVENTORY.md |
| Technical strategies (distinct, executable) | 4 algo examples + 1 equity setup engine | `lib/algo-examples.ts`, `lib/intelligence/equity/setup.ts` |
| Options strategy definitions | 260 | `allStrategies().length` |
| Candlestick detectors | 61 | candlestick.py assertion |
| Chart pattern detectors | 24 (0 harmonic) | chart.py `SUPPORTED` |
| SDK drawing tools | 27 | `DRAWING_TYPES` |
| /charts drawing tools | 5 (+cursor) | chart-terminal.tsx `TOOLS` |
| Operational analytical overlays | 0 automatic drawing overlays | — |
| Validated advanced studies | 0 | — |

## 3. Programme structure (B.01–B.70)

The full register with status, dependencies and cross-references is `XCHART_IMPLEMENTATION_REGISTER.json`
and is merged into `master-completion-register.json` (ids `XP-B01` … `XP-B70`). Milestones:

1. Core drawing foundation — B.01–B.07 (**authorised**)
2. Complete drawing ecosystem — B.08–B.16
3. Pattern and strategy intelligence — B.17–B.20
4. Strategy development — B.21–B.22
5. Volume, OI and risk — B.23–B.25
6. Advanced charts and AI — B.26–B.29
7. Core acceptance — B.30
8. Order flow and microstructure — B.31–B.50 (assessment parts of B.31/B.32 done in B.01)
9. Advanced original studies — B.51–B.70 (assessment part of B.51 done in B.01)

Cross-references: Phase 4.1A (quant engine, router, validation), 4.1D/E (TradeVision/OptionVision), 4.1G (AI
consensus incl. 4.1G-O, 4.1G-P library coordination), 4.1H–L (later product phases) — kept as references only.

## 4. Governance constraints (binding for every package)

No merge to `main`, deployment, production migration, paid data/infrastructure, paid AI provider, live trading or
Trade Copier without explicit authorisation. No fabricated candles, volume, OI, IV, Greeks, order-book or trade
events, dealer positioning, backtests, AI confidence or probabilities of profit. Confidence/strength scores are
never presented as probabilities. OI-based exposure is never called dealer positioning; positive gamma is not
"bullish". User- or AI-supplied code is never executed; AI drawings are validated declarative objects. Feature
counts exclude aliases, presets, colour variants and duplicate calculations. Existing tests are never weakened.

## 5. Section 10 — future commercial capabilities (roadmap only, not implemented in B.01–B.07)

XAcademy; Order Flow Mastery, Volume Profile, Open Interest, Gamma Exposure, Options Strategy and Quantitative
Trading courses; TradestXPro Trading Championship; Trader Community; community strategy templates; weekly market
research; AI usage credits; subscription management; Help Centre; support tickets; XTrade Sync (authorised
multi-account execution). Competitions, paid research, trade copying and live execution each require a separate
regulatory (SEBI) and commercial assessment before any work.
