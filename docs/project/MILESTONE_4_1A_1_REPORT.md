# Milestone 4.1A.1: technical infrastructure (in progress)

The milestone is split into six packages, each delivered as its own PR. **This report is updated as each package lands. The milestone is not complete.**

| Package | Scope | Status | PR |
|---|---|---|---|
| 4.1A.1.1 | Audit reconciliation and defect verification | Merged | #27 |
| 4.1A.1.2 | Python quant engine foundation and library evaluation | Merged | #28 |
| 4.1A.1.3 | Indicator registry, patterns, dual-engine validation | Merged | #29 |
| 4.1A.1.4 | Options, futures, volatility and risk analytics | Merged | #30 |
| 4.1A.1.5 | Gateway, router, scanners, Options Agent reconciliation, provider evaluation | Ready for review | #32 |
| 4.1A.1.6 | Readiness dashboard, benchmarks, cost model, security, acceptance | Ready for review | this PR (after #32) |

## 4.1A.1.1: audit reconciliation

### 1. Baseline
- `main@7e26ac8`, after PRs #17–#26, all merged.
- Branch: `feature/phase-4-1a-1-technical-infrastructure`.

### 2. Requirements audited
- The original register had 124 requirements:
  - 1 completed
  - 97 in progress
  - 17 blocked
  - 5 failed
  - 4 not started
- That is now historical.
- The register now has **141** requirements: 17 were added that the original missed, from PRs #21–#26 and this milestone's brief.

| Final status | Before | Now |
|---|---|---|
| COMPLETED | 1 | 1 |
| IN_PROGRESS | 97 | 108 |
| BLOCKED | 17 | 16 |
| FAILED | 5 | 0 |
| NOT_STARTED | 4 | 16 |

**Why FAILED went to zero:**
- Every previously failed item now has a code fix with tests.
- None is COMPLETED, because production evidence is still missing; each stays IN_PROGRESS with the owner action needed to close it.
- NOT_STARTED rose because the twelve new 4.1A.1 requirements start there.

### 3. Defects verified
- The twelve requested defects are in `PRODUCTION_READINESS.md`, "Update 2026-12-01", with a verdict and evidence for each.
- Code fixes made in this package:
  - **AI length repair.** Over-long text and extra list items in an AI answer are trimmed and the answer accepted. Before, the answer was discarded and paid for again. (`lib/intelligence/core/schema.ts`, `lib/intelligence/ai-providers/client.ts`)
  - **Cron authentication.** `/api/cron/eod` now requires the token, and all scheduler routes share a constant-time check. (`lib/cron-auth.ts`)
  - **Agent feature flags.** The Options and Equity Agents now honour `ACTIONABLE_RECOMMENDATIONS`. (`lib/agent/http.ts`, agent pages, agent cron, Telegram)
  - **Honest strategy count.** The registry reports distinct structures (45) instead of presets (260). (`lib/intelligence/strategy/registry.ts`, API, Strategy AI)
  - **2026 cost schedule.** STT follows the Finance Act, 2026 from 1 Apr 2026. (`lib/intelligence/risk/costs.ts`, schedule `IN-2026-04`)

### 4. Tests
- See the PR for `npm test`, typecheck, lint, build and CI results.
- New or changed tests:
  - `tests/intelligence-core.test.ts`: AI repair
  - `tests/intelligence-safety.test.ts`: cron authentication
  - `tests/intelligence-strategy.test.ts`: structure count
  - `tests/intelligence-equity.test.ts`: 2026 STT. This test had asserted the outdated rate for a November 2026 trade.

### 5. Limitations
- No production access from the audit environment: production behaviour is not re-verified.
- No production migration.
- Nothing merged or deployed without approval.

## 4.1A.1.3: technical analysis and validation

**Unified registry**
- 121 distinct indicators, using the same ids as the XChart engine.
- Metadata comes from one shared specification exported from the XChart SDK. The calculations are independent NumPy implementations; the validation status is measured.
- 79 indicators short of the 200 target. Candidates are listed in `TECHNICAL_INDICATOR_INVENTORY.md`; none of them is a parameter variant.

**Validation**
- TypeScript vs Python on 11 reference datasets: 121 of 121 indicators match on complete data.
- TA-Lib agrees exactly on 25 of the 37 indicators it implements. The rest are documented TA-Lib conventions.
- CI now fails on any mismatch.

**Defects found in the TypeScript engine and fixed, with tests:**
- **HMA:** the final smoothing length was `round(√n)`; Hull's definition is `⌊√n⌋`. Values differed on every bar.
- **MFI:** returned 100 with no money flow; now a neutral 50.

**Open finding:** null rows inside a series are unspecified in XChart. Charts are not affected, because XChart's validation rejects non-finite values.

**Patterns**
- 61 candlestick patterns, each with context, confirmation, invalidation, status and in-sample evaluation.
- 19 chart patterns, reported at the confirmation bar; a truncation test proves there's no look-ahead.
- Cup and handle is not implemented.
- Pattern counts are kept separate from indicator counts.

**Not in this package:**
- Statistical tests (ADF, KPSS, cointegration), which need statsmodels: next tranche.
- App integration: 4.1A.1.5.

## 4.1A.1.4: derivatives, volatility and risk

**Options**
- Black-Scholes-Merton (on the spot, with dividend yield) and Black-76 (on the futures price).
- First-order Greeks, and second-order Greeks: vanna, volga, charm, speed, zomma, color, veta.
- Implied volatility, solved with Brent's method.
- Put-call parity and no-arbitrage bounds.

**Volatility surface** (built from an option chain)
- Implied forward and smile.
- ATM volatility, 25-delta risk reversal and butterfly, skew slope.
- Term structure, with checks for butterfly and calendar arbitrage.

**Futures**
- Fair value, basis, carry (simple and continuous) and implied dividend yield.
- Roll spread and carry, rollover %.

**Strategy payoff**
- Exact breakevens.
- Maximum profit and loss, with unlimited cases flagged.
- Net Greeks and probability of profit.

**Risk and volatility models**
- GARCH(1,1) with forecasts.
- VaR and expected shortfall: historical, normal and Cornish-Fisher.

**Validation**, in CI on every change (FINANCIAL_VALIDATION_REPORT.md §7). All checks pass:
- **Options against QuantLib 1.44**, 1,920 cases: first-order values within 1e-9 scaled, second-order Greeks within 1e-5 relative.
- **The app's TypeScript pricing** on the same grid.
- **GARCH against `arch`** on simulated series.
- **Smile recovery** from a synthetic chain.

**Defect found in the app and fixed:** the normal CDF in `lib/options/bs.ts` was a 1.5e-7-accuracy approximation, and implied volatility stopped at 1e-6.
- Before the fix, the app's prices, implied volatilities and Greeks differed by up to about 3e-7, enough to fail the validation. The money effect was small: about ₹0.004 per unit at Nifty 24,000.
- The function now has double precision, and the app agrees with QuantLib to about 1e-15.

QuantLib and `arch` are test-only dependencies and are not in the runtime image. Their licences are BSD-3 and NCSA.

**Not in this package:**
- App integration (calculation router, Options and Equity Agent reconciliation): 4.1A.1.5.
- IV rank and percentile, which need historical option-chain data (DATA-005, blocked).
- American options, which NSE doesn't list.

## 4.1A.1.5: application integration

**Typed client and calculation router** (`lib/quant`):
- **Types** are generated from the engine's OpenAPI contract, and CI fails if they are stale.
- **Client:** token auth, timeouts, correlation ids, and the engine's error envelope.
- **Router modes:**
  - **off** (default): TypeScript only.
  - **shadow:** TypeScript answers; the engine is compared and disagreements are logged.
  - **primary:** the engine answers, with fallback to TypeScript and a circuit breaker.
- **Engine-only analytics** report unavailable instead of inventing values.
- **CI contract test** runs the real client against the running engine: 636 option values within 1.4e-10, and 11,898 indicator values within 1.7e-13. `QUANT_ENGINE_INTEGRATION.md`.

**Market scan:** when the engine is enabled, the top 10 equity candidates get recent chart patterns (no look-ahead) as supporting evidence. When it is off, nothing changes.

**Agent reconciliation:** both agents now use the shared, validated `lib/ta` indicators and the double-precision normal CDF (`AGENT_RECONCILIATION.md`).
- The Options Agent's private EMA, RSI and ATR are replaced. Its ATR moves from a simple mean to Wilder smoothing: stops shift by a median of 3%.
- The Equity Agent's RSI and CDF are replaced.
- RSI on a series with no price movement is now 50, not 100.

**Input hygiene:** incomplete or inconsistent bars are dropped where bars enter the app (`getBars`, the scan loader), with a notice. This settles the 4.1A.1.3 missing-data finding.

**Documents:**
- `TRADEVISION_CHART_SPECIFICATION.md`: quant-engine elements on TradeVision charts. Specification only; rendering is planned.
- `MARKET_DATA_PROVIDER_EVALUATION.md`: licensed multi-user data needs a vendor. That's an owner decision with recurring cost; nothing activated.
- `TECHNICAL_ANALYSIS_API_EVALUATION.md`: no external TA API is needed.

**Options Agent ideas** (separate PR #31): calls and puts to buy, and bullish or bearish defined-risk strategies, at conviction 80 or above, with Greeks in rupees and Claude's analysis.

**Not in this package:**
- Hosting the engine, which needs owner approval; the costs are in 4.1A.1.6.
- Moving the app's call sites onto the router, which waits for deployment and a shadow period.
- Result caching.
- Rendering of the TradeVision quant elements.

## 4.1A.1.6: readiness, performance, cost, security and acceptance

**Readiness dashboard** (`/admin/readiness`) has a new **Analytics engines** group, measured rather than static (`lib/readiness-quant.ts`):
- **Indicator validation and derivatives validation:** read from the CI-generated summaries that ship with the deployment. Any failure turns them degraded.
- **Live probe of the quant engine**, when it is configured: version, readiness, round-trip latency and router mode.
- **Live check that the engine refuses an unauthenticated request.**
- **When the engine is not configured,** the dashboard says so and names the owner decision.

**Benchmarks** (`QUANT_ENGINE_BENCHMARKS.md`), measured on the development container:
- Single NumPy indicators take 6–175 ms on 100,000 bars.
- A 500-instrument scan takes about 5.4 s through the engine's batch API, against about 35 ms in-process in TypeScript. **Scan indicators therefore stay in TypeScript**, and the engine serves engine-only analytics.
- 5,000 option contracts with implied volatility: about 0.2 s. *Corrected 2026-12-06 (Package 7 review): about 0.5 s; the original inputs left about half the contracts unsolved.*
- About 91 MB of memory per worker.

**Cost model** (`INFRASTRUCTURE_COST_MODEL.md`):
- Prices for Cloud Run, Fly.io and Render, from their pricing pages on 2026-12-02.
- Recommendation: Cloud Run, scaling to zero, in Singapore next to Vercel's sin1. **Expected cost at the planning load: $0 a month.** About $5–6 a month on Fly.io if cold starts matter.
- **Nothing provisioned; owner decision.**

**Security** (`SECURITY_ASSESSMENT.md`):
- The app's dependencies had **a critical Next.js advisory, and high advisories in postcss and sharp**. The lockfile upgrade (Next 16.4.6) clears them; `npm audit` reports 0.
- CI now runs `npm audit --audit-level=high`, alongside the engine's existing `pip-audit`.
- Engine controls are documented with evidence. Two low findings are accepted with mitigations: calculation threads can't be killed, and rate limits are per process.

**Browser tests:** the first app-level suite runs in CI in Chromium, Firefox and WebKit against the production build (`tests/app-browser.test.ts`). It checks:
- public pages render with no script errors;
- the XChart demo paints;
- protected pages, including the admin-only Options Agent and the readiness dashboard, redirect signed-out visitors to `/login`.

### Acceptance status: the milestone is **not complete**

| Criterion | Status |
|---|---|
| Python engine built, tested, contract-tested in CI | Done (not deployed) |
| Indicators validated across engines (121/121) and against TA-Lib | Done in CI |
| Derivatives validated against QuantLib, the app's TypeScript and arch | Done in CI |
| App integration behind a router that defaults to off | Done (#32), not deployed |
| Readiness dashboard measures the engines | Done on this branch, not deployed |
| Benchmarks and cost model | Done; host decision pending |
| Security assessment, dependency fixes, audit in CI | Done on this branch; fixes reach production only on deploy |
| App browser tests in three engines | Started (public and signed-out); signed-in journeys against a seeded database still missing (ACC-001) |
| **Engine hosted and observed in production** | **Not done: owner decision** |
| **Shadow period with no disagreements** | **Not started: needs the hosted engine** |
| **Production verification of the merged work** | **Not done: needs merge and deploy, with owner approval** |
| 200-indicator target | 121 distinct; 79 short, candidates listed |

**Owner actions to close the milestone:**
1. Review and merge #31, #32 and this PR.
2. Deploy, then check the readiness dashboard.
3. Choose a host and approve any cost.
4. Run shadow mode for two weeks.
5. Accept PY-002 and DATA-010.
