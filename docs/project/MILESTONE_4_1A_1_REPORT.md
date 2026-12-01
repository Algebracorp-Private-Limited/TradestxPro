# Milestone 4.1A.1: technical infrastructure (in progress)

The milestone is split into six packages, each delivered as its own PR. **This report is updated as each package lands. The milestone is not complete.**

| Package | Scope | Status | PR |
|---|---|---|---|
| 4.1A.1.1 | Audit reconciliation and defect verification | Merged | #27 |
| 4.1A.1.2 | Python quant engine foundation and library evaluation | Merged | #28 |
| 4.1A.1.3 | Indicator registry, patterns, dual-engine validation | Ready for review | this PR |
| 4.1A.1.4 | Options, futures, volatility and risk analytics | Not started | — |
| 4.1A.1.5 | Gateway, router, scanners, Options Agent reconciliation, provider evaluation | Not started | — |
| 4.1A.1.6 | Readiness dashboard, benchmarks, cost model, security, acceptance | Not started | — |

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
