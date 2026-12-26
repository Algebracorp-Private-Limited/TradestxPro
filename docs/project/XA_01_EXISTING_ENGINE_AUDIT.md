# XA.01 — XChart Suite: existing engine audit

Package XA.01 of the XChart Suite Part 1 programme (XA.01–XA.06). Baseline: `main` at `367a6ae` (2026-12-26, after PR 174).
Machine-readable companion: [`XA_IMPLEMENTATION_REGISTER.json`](XA_IMPLEMENTATION_REGISTER.json), checked by
`tests/xa-register.test.ts`. That test re-counts every registry, checks that every path cited here exists, and rejects
production claims that lack a verification record.

This package changes no runtime code. It only corrects three stale counts in `XCHART_IMPLEMENTATION_REGISTER.json`.

## 1. Scope, method and evidence rule

Reviewed: `app/(terminal)/charts/`, `components/chart/`, `components/chart/pro/`, `components/terminal-nav.tsx`,
`lib/xchart-pro/`, `lib/xchart-sdk/`, `lib/xscript/`, `lib/ta/`, `lib/quant/`, `lib/intelligence/`, `packages/xchart/`,
`services/quant-engine/`, `app/developers/`, `docs/project/`, `docs/developers/`, `tests/`. Also reviewed:
`lib/options/`, `lib/feed/`, `lib/compliance/` and `lib/migrations/`.

Counts come from importing the registries themselves, not from documents.

Each capability carries five separate lifecycle fields: implemented, tested, merged, deployed and production verified.
It also gets one of the nine classes the programme defines.

**Evidence rule.** A component, route, test fixture or document is not proof of production operation.

- "Deployed" means the code is in the Vercel production build from `main`.
- "Production verified" requires a production verification record. Only the master register's `OPERATIONAL` items have one.
- Earlier browser audits ran against a local server, so they count as tested, not production verified.

## 2. Principal findings

1. **The calculation core is substantial and reusable.** It has:
   - 203 indicators and 110 signal rules;
   - 100 manual drawing types and 50 automatic tools;
   - 72 technical strategies on one causal backtesting engine;
   - an engine contract that already enforces verified data, `asOf` truncation and drawing validation.

   No module in Part 1 needs a new calculation engine for what already exists.
2. **The automatic pattern detectors all depend on the Python quant engine, which has never been deployed.** There are
   114 of them: candlestick, chart, break of structure, change of character, Elliott impulse candidate and harmonics.
   `pattern-markers.ts` states "Nothing here detects patterns". In production they are *Existing but deployment
   pending*. This matters most for XWave.
3. **The quant engine is written and tested but not deployed.** Its 41 endpoints include ARIMA/ETS/STL, GARCH, regimes,
   Monte Carlo, portfolio optimisation and VaR. Deploying it is paid infrastructure (Cloud Run) and needs owner approval.
   XQuant, the statistical parts of XForecast and XCycle, and the matrix covariance endpoint wait on it.
4. **The engine contract is barely used.** `contracts/engines.ts` declares 8 modules, but only `XFORECAST_ENGINE`
   implements `AnalyticalEngine`. The other analytics return the same `Result`/overlay types without going through
   `runEngine`. XA.05 should extend this contract rather than add a second one.
5. **Order flow is built, but no trade-level data is hosted.** Footprint, delta, CVD, absorption, tape, DOM and heatmap
   are implemented. They work on imported trade files, on the user's broker depth and, once activated, on the PR 174
   recorder. They are *data dependent*. The recorder is *deployment pending*: it needs migration 023, RECORDER_TOKEN,
   the MilesWeb cron and Dhan live-feed access.
6. **Subscription entitlements exist but are not enforced on any chart feature.** `entitlementsFor(plan)` in
   `lib/compliance/register.ts` defines per-plan limits: indicators, layouts, XScript tier and strategy lab. Only the
   owner compliance panel reads it. Enforcing it now would restrict current users, which is a change to existing
   subscriptions, so it needs an owner decision (DEC-1).
7. **Some capabilities exist only behind owner-only AI pages**: multi-timeframe evidence, seasonality and sector
   rotation. They are pure functions and can serve XTrend, XCycle and XRotation without the AI layer.
8. **The existing counts were stale in three places, and one public page understates.** Details are in §4.

## 3. Reconciled counts (from the source registries)

| Count | Value | Source registry |
|---|---:|---|
| Technical indicators (SDK) | 203 | `lib/xchart-sdk/indicators/index.ts` `ALL_BUILTIN_INDICATORS` (202 distinct + raw volume) |
| Indicators in the chart picker | 195 | `lib/ta/chart-catalog.ts` `CHART_INDICATORS` |
| Benchmark statistics, not in the picker | 8 | `NEEDS_BENCHMARK`: correl, covar, beta, alpha, inforatio, treynor, capture, relstrength |
| Signal rules / indicators covered | 110 / 88 | `lib/xchart-pro/signals/registry.ts` (106 distinct methods) |
| Manual drawing types | 100 | `lib/xchart-pro/registry.ts` `TOOL_REGISTRY` (27 SDK built-ins + 73 extensions) |
| Drawing-rail slots | 156 | `workspace.ts` `DRAWING_GROUPS`: 100 manual + 50 automatic + cursor + 5 data-dependent placeholders |
| Automatic analytical tools | 50 | `lib/xchart-pro/auto-tools.ts` `AUTO_TOOLS` (7 families) |
| Auto Draw catalogue items | 17 | `lib/xchart-pro/autodraw/catalog.ts` `AUTO_DRAW_IDS` |
| Technical strategies | 72 | `strategy/registry.ts` `STRATEGIES` (4 ported + 62 library + 6 study) |
| Order-flow strategies (separate) | 6 | `strategy/order-flow.ts` `ORDER_FLOW_STRATEGIES` |
| Pattern catalogue | 122 | `patterns/autodraw.ts`: 72 candlestick + 42 chart/structure/Elliott/harmonic (Python) + 8 TypeScript events |
| Harmonic patterns / ratio sets | 10 / 8 | `ENGINE_CHART` (incl. AB=CD, three drives) / `HARMONIC_WINDOWS` |
| Chart types | 16 | `chart-types.ts` `TERMINAL_CHART_TYPES` |
| Advanced studies (active menu entries) | 11 | `workspace.ts` `ADVANCED_STUDIES` |
| XScript functions | 51 in 6 groups | `lib/xscript/xscript.ts` `XSCRIPT_FUNCTIONS` (4 examples) |
| Engine modules declared / implemented | 8 / 1 | `contracts/engines.ts` `ENGINE_MODULES` / `XFORECAST_ENGINE` |
| SDK runtime exports | 65 | `lib/xchart-sdk/index.ts`; package `@tradestxpro/xchart` 0.4.0 (`.`, `./react`, `./worker`), unpublished |
| Quant engine endpoints | 41 | `services/quant-engine/app/api/{v1,stats,quant}.py` |
| API routes / pages | 147 / 77 | `app/api/**/route.ts` / `app/**/page.tsx` |
| Database tables / migrations | 77 / 23 | `lib/schema.ts` + `lib/migrations/` |

Workspace menus: 27 top menus with 38 sub-items, 30 active and 8 planned. The planned items are the order-flow (5) and
liquidity (3) groups.

## 4. Reconciliation against existing documents

| Claim | Where | Live | Verdict and action |
|---|---|---|---|
| technicalIndicators 202 | XCHART_IMPLEMENTATION_REGISTER | 203 (202 distinct + volume), 195 in picker | Consistent once defined; keep |
| technicalStrategies 79 | XCHART_IMPLEMENTATION_REGISTER | 72 + 6 order-flow = 78 | Stale; **corrected to 78** |
| manualDrawingTools 95 | XCHART_IMPLEMENTATION_REGISTER | 100 | Stale; **corrected to 100** |
| automaticAnalyticalTools 41 | XCHART_IMPLEMENTATION_REGISTER | 50 | Stale; **corrected to 50** |
| 72 candlestick, 42 chart detectors | XCHART_IMPLEMENTATION_REGISTER | 72, 42 | Matches; but Python-only (deployment pending) |
| 61 candlestick, 24 chart | PRODUCTION_READINESS.md | 72 / 42 in the catalogue, tested against the Python source | Older engine snapshot; re-check `/v1/patterns` when the engine is hosted |
| 260 strategies | PRODUCTION_READINESS.md, master register | about 45 leg structures plus strike-width presets | Already flagged; never to be used in XChart Suite copy |
| "22 indicators" | `app/algo-trading/page.tsx:127` (public) | 195 | Stale public copy; fix in XA.03 |
| 202 indicators | `lib/xchart-pro/data-capability.ts:341` | 203 / 195 | Consistent with the 202-distinct definition |

`lib/catalog.ts` plan text such as "Charts · 10 indicators" is a plan limit, not an inventory count. Prices are not
touched.

## 5. Engine inventory

Class codes:

| Code | Class |
|---|---|
| S1 | Existing and verified operational |
| S2 | Existing and implemented but not runtime verified |
| S3 | Existing and partially functional |
| S4 | Existing but not visible in the interface |
| S5 | Existing but data dependent |
| S6 | Existing but deployment pending |
| S7 | Duplicate |
| S8 | Missing |
| S9 | Blocked |

"Deployed" means present in the Vercel production build.

| Id | Engine | Owning path | Class | Deployed | Prod. verified |
|---|---|---|---|---|---|
| ENG-IND | Technical indicators | `lib/xchart-sdk/indicators/index.ts` | S2 | yes | no |
| ENG-SIG | Signal registry and evaluator | `lib/xchart-pro/signals/registry.ts` | S2 | yes | no |
| ENG-CONS | XSignal Consensus | `lib/xchart-pro/consensus/evaluate.ts` | S2 | yes | no |
| ENG-DRAW | Drawing engine and tool registry | `lib/xchart-pro/registry.ts` | S2 | yes | no |
| ENG-AUTO | Automatic analytical tools | `lib/xchart-pro/auto-tools.ts` | S2 | yes | no |
| ENG-AUTODRAW | Auto Draw catalogue | `lib/xchart-pro/autodraw/catalog.ts` | S2 | yes | no |
| ENG-PAT-PY | Candlestick/chart/structure/Elliott/harmonic detectors | `services/quant-engine/app/patterns` | **S6** | no | no |
| ENG-XPAT | XPattern Builder and backtest | `lib/xchart-pro/patterns/xpattern.ts` | S2 | yes | no |
| ENG-STRAT | Strategy registry and execution engine | `lib/xchart-pro/strategy/engine.ts` | S2 | yes | no |
| ENG-STRAT-BUILD | No-code builder | `lib/xchart-pro/strategy/builder.ts` | S2 | yes | no |
| ENG-STRAT-TEST | Tester, optimiser, comparison | `lib/xchart-pro/strategy/tester.ts` | S2 | yes | no |
| ENG-STRAT-FLOW | Order-flow strategies | `lib/xchart-pro/strategy/order-flow.ts` | S5 | yes | no |
| ENG-BT-EQ | Equity-setup walk-forward backtest | `lib/intelligence/backtest/engine.ts` | S7 | yes | no |
| ENG-FCAST | Empirical cone and coverage | `lib/xchart-pro/analytics/forecast.ts` | S2 | yes | no |
| ENG-CYCLE | Periodogram, dominant cycle | `lib/xchart-pro/analytics/cycle.ts` | S2 | yes | no |
| ENG-SEASON | Seasonality (TS) and STL (Python) | `lib/intelligence/xi/asset-core.ts` | S4 | yes | no |
| ENG-VP | Volume and composite profile | `lib/xchart-pro/analytics/volume-profile.ts` | S2 | yes | no |
| ENG-XVOL | XVolume | `lib/xchart-pro/analytics/xvolume.ts` | S2 | yes | no |
| ENG-XOI | XInterest | `lib/xchart-pro/analytics/xinterest.ts` | S5 | yes | no |
| ENG-STUDIES | XFrame, XReversal, XRadar, XVolume Tracker, XFlow Momentum, XSmart Zones, XEffort | `lib/xchart-pro/studies/` | S2 | yes | no |
| ENG-FLOW | Footprint, delta, CVD, absorption, tape, XTrade | `lib/xchart-pro/flow/footprint.ts` | S5 | yes | no |
| ENG-REC | Dhan feed recorder | `scripts/feed-recorder.ts` | **S6** | no | no |
| ENG-MICRO | Microstructure layer | `lib/xchart-pro/microstructure/dhan-codec.ts` | S5 | yes | no |
| ENG-LIQ | DOM, order book, heatmap, sweeps | `lib/xchart-pro/liquidity/dom.ts` | S5 | yes | no |
| ENG-GAMMA | XGamma family | `lib/xchart-pro/gamma/exposure.ts` | S5 | yes | no |
| ENG-OPT | Options pricing, chain, payoff | `lib/options/bs.ts` | S2 | yes | no |
| ENG-QUANT | Python quant engine and router | `services/quant-engine/app/main.py` | **S6** | no | no |
| ENG-MTF | Multi-timeframe evidence | `lib/intelligence/xi/mtf.ts` | S4 | yes | no |
| ENG-ROT | Sector rotation quadrants | `lib/intelligence/xi/market.ts` | S7 | yes | no |
| ENG-RISK | Portfolio risk, XRisk, sizing, costs | `lib/xchart-pro/risk/portfolio.ts` | S2 | yes | no |
| ENG-XSCRIPT | XScript interpreter and lab | `lib/xscript/xscript.ts` | S3 | yes | no |
| ENG-ENGINE-IF | AnalyticalEngine contract | `lib/xchart-pro/contracts/engines.ts` | S3 | yes | no |
| ENG-DATA | Bars, symbols, EOD ingestion, data capability | `app/api/charts/bars/route.ts` | **S1** | yes | yes (DATA-009) |
| ENG-UTIL | Saved charts, XReplay, XTemplates, XFreeze, alerts, watchlists | `lib/xchart-pro/chart-store.ts` | S2 | yes | no |
| ENG-SDK | SDK and npm package | `lib/xchart-sdk/index.ts` | S6 | no (unpublished) | no |
| ENG-ENT | Subscription entitlements | `lib/compliance/register.ts` | S3 | yes | no |

The register lists every path, test file, data requirement and product link for each engine.

## 6. The eleven products against existing engines

| Product | Colour | Class today | Reuses | Missing for Part 1 |
|---|---|---|---|---|
| XPredictor | #2563EB | S3 | ENG-AUTO (Fib/Gann/pitchfork projections), ENG-STUDIES (XReversal, XSmart Zones), ENG-RISK (sizing), ENG-STRAT-TEST (target/stop frequencies with Wilson intervals), ENG-VP | Price/time confluence of these into reversal zones; historical target evaluation per method |
| XWave | #7C3AED | S6 | 5 manual Elliott tools; Python Elliott impulse candidate, BOS/CHoCH and 10 harmonics; TypeScript BOS/CHoCH from pivots (ENG-MTF) | Detectors unavailable until the quant engine is hosted; no alternative counts, corrective counts or forming/confirmed/invalidated lifecycle |
| XTrend | #059669 | S4 | ENG-MTF (completed-bar evidence groups, neutral allowed), ENG-SIG, ENG-CONS | A public MTF dashboard (today owner-only AI page) |
| XForecast | #DB2777 | S3 | ENG-FCAST (cone + out-of-sample coverage), regression channel, Python Monte Carlo/ARIMA/GARCH | ATR-range and regression forecast panels with error tracking; ARIMA/GARCH wait for the quant engine |
| XScript | #4338CA | S3 | ENG-XSCRIPT (sandbox, 51 functions), lab on the chart page | IDE: editor diagnostics, saved scripts, versions, tests, strategy output to ENG-STRAT |
| XStrategy | #16A34A | S2 | ENG-STRAT, builder, tester, optimiser, comparison, ENG-XPAT | A dedicated workspace route |
| XQuant | #0F766E | S6 | ENG-QUANT (41 endpoints), TypeScript statistics indicators, ENG-RISK, ENG-OPT | Hosted quant engine (paid; owner approval) |
| XMatrix | #0891B2 | S8 | Pairwise benchmark statistics, rolling correlation, quant covariance endpoint | Correlation-matrix engine with date alignment and staleness checks |
| XCycle | #9333EA | S3 | ENG-CYCLE (periodogram with red-noise test), cycle drawing tools, ENG-SEASON | Seasonality and expiry-cycle studies on the chart; turning-window evaluation |
| XFlow | #DC2626 | S5 | ENG-XVOL, ENG-XOI, ENG-STUDIES, ENG-FLOW, ENG-LIQ, ENG-GAMMA, ENG-MICRO, ENG-REC | Hosted trade-level data; menus still marked planned |
| XRotation | #D97706 | S7 | Two `sectorRotation` functions (owner-only, table), relstrength indicator | One documented RS/momentum core and an original rotation chart |

Constraints carried into XA.06 for each product (also in the register):

- XPredictor is an original method. It does not reproduce MTPredictor, and hit rates are historical frequencies with
  intervals.
- XWave never repaints and never uses future bars.
- XTrend calls no AI.
- XForecast uses no astrology.
- XScript claims no Pine compatibility and has no system, filesystem or network access.
- XStrategy stays separate from Strategy AI.
- XQuant labels any synthetic result.
- XMatrix computes nothing on unmatched or stale dates.
- XCycle states that turning windows are not guarantees.
- XFlow never fabricates trades, and any paid data needs owner approval.
- XRotation uses original formulas and naming: no proprietary RRG formulas or branding, and its mathematics is
  documented.

## 7. Duplicates

| Id | Duplicate | Decision |
|---|---|---|
| DUP-1 | `sectorRotation()` in `lib/intelligence/xi/market.ts` and `lib/intelligence/xi/cross-asset.ts` | XRotation adds one documented core. Merging the two would change owner-only agent output, so it is deferred and recorded. |
| DUP-2 | Backtesters: ENG-STRAT, ENG-BT-EQ (AI equity setups) and XAlgo's private walk-forward | XChart Suite uses ENG-STRAT only; no new backtester |
| DUP-3 | Indicators in TypeScript and Python | Intentional mirror with cross-validation tests |
| DUP-4 | Quantile helpers in `analytics/forecast.ts` and `risk/portfolio.ts` | Minor; left |

## 8. Naming and colour conflicts

- **NAME-1.** "XStrategy" already labels the owner-only page `/agent/xintelligence/strategy`. Proposal: the XChart
  Suite product keeps the name at `/charts/xstrategy`, and that nav entry becomes "XIntelligence strategy" in XA.03.
- **NAME-2.** `MODULE_COLORS` gives XFlow `#DB2777` (XForecast's colour) and XChart PRO `#7C3AED` (XWave's colour).
  Proposal: XA.02 adds a separate `SUITE_COLORS` map with the 11 specified colours and moves XFlow to `#DC2626`. Products
  are told apart by name and logo as well as colour, never by colour alone.
- **NAME-3.** `/charts/xscript` and `/charts/xstrategy` open the same engines as the XScript lab and the strategy tester
  inside `/charts`. They do not replace them.

## 9. Data, access and security boundaries found

- **Data.**
  - Production daily bars come from NSE EOD archives; this is the one OPERATIONAL record, DATA-009.
  - Intraday bars come from the user's own broker session.
  - Depth requires the user's broker session.
  - Trade-level data requires the recorder or an imported file.
  - The verified capabilities live in `lib/xchart-pro/contracts/market-data.ts` (`VERIFIED_CAPABILITIES`). `runEngine`
    refuses an engine whose data is not verified.
- **Restricted functions are enforced separately and stay untouched.** These are actionable recommendations, XAlgo and
  live execution (`lib/compliance/register.ts` `RESTRICTED`, `LIVE_EXECUTION` hard-disabled, owner-only `userHandler` +
  `isAdmin` + `ownerUserId` routes). Nothing in XChart Suite may read `lib/brokers` stores, broker sessions or `lib/xalgo`.
  The existing guard in `tests/xalgo.test.ts` already covers `lib/xscript`, and XA.06 extends it to the new suite engines.
- **XScript** is an interpreter with no access to JavaScript, the network or the filesystem, and no loops.
- **Entitlements** are defined but not enforced on chart features (finding 6, DEC-1).

## 10. SDK-ready separation (current state)

- `lib/xchart-sdk` (45 files), `lib/ta` (5), `lib/xscript` (1) and all `lib/xchart-pro` calculation modules import no
  Next.js, React, database, `process.env` or broker module.
- Only 5 persistence adapters in `lib/xchart-pro` touch the database. All are `*-store.ts`: `chart-store`,
  `drawing-store`, `strategy/user-store`, `handoff/store` and `oi-store`.
- The reusable XI functions (`xi/mtf.ts`, `xi/market.ts`, `xi/asset-core.ts`) are also pure.
- XA.06 keeps new suite engines in `lib/xchart-suite/engines/` with the same rule, enforced by a static test. They have
  no Next.js, UI state, broker credentials, AI responses, database or hard-coded tokens.

## 11. Owner decisions requested (defaults apply until answered)

| Id | Question | Default until decided |
|---|---|---|
| DEC-1 | Enforce plan entitlements on chart features? Today nothing is enforced, so enforcing would restrict existing users. | XA.03–XA.05 show each product's plan requirement and record its entitlement id, but do not newly block anything a user has today. |
| DEC-2 | XWave's detectors live in the undeployed Python engine. | XWave builds its candidate counts in TypeScript on the existing pivots and ENG-MTF structure, cross-validated against the Python Elliott candidate in tests. The Python detectors appear when the engine is hosted. |
| DEC-3 | Deploy the quant engine (paid Cloud Run)? | Not in Part 1. Dependent items show "quant engine not hosted". |
| NAME-1 | Relabel the owner-only "XStrategy" nav entry? | As proposed in §8. |

## 12. Package plan (XA.02–XA.06)

- **XA.02:** product registry `lib/xchart-suite/products.ts`. Each product has id, name, description, logo, icon,
  colour, light/dark surfaces, route, data capabilities, entitlement id, engine dependencies and readiness (from this
  register). Also `SUITE_COLORS` in `tokens.ts`, 11 original SVG logos, and contrast tests.
- **XA.03:** `/charts/suite` landing page and an expandable XChart Suite nav group. The page shows utilities, readiness
  and data limitations from this register. Also the homepage chart section, and the fix for the stale "22 indicators"
  copy.
- **XA.04:** one workspace shell on the existing chart renderer, with 11 routes. Instrument and timeframe context is
  carried in the URL, and missing data is stated honestly.
- **XA.05:** Analysis Engines toolbar on the existing engine contract. It gives independent visibility for manual
  drawings, automatic drawings, indicators, patterns, signals, engine overlays and AI overlays.
- **XA.06:** the module engines, one sub-package per product, then `XA_PART_1_ACCEPTANCE_REPORT.md`.
