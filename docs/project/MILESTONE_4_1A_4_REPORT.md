# Milestone 4.1A.4 report: application integration, AI grounding and acceptance, broker regression (Package 6)

Date: 2026-12-06. Branch `feature/phase-4-1a-4b-application-integration`, based on `main@06e796f` (PR #47).

**Verdict: INTEGRATED and VALIDATED in CI and against a locally started engine. NOT DEPLOYED and NOT OPERATIONALLY VERIFIED.**

- The engine still waits for the Package 1 hosting decision.
- Paid AI acceptance waits for an agreed sample and spending cap.
- Live broker verification waits for the owner's accounts.

None of these is reported as done.

## 1. What changed

| Req. | Delivered | Detail |
|---|---|---|
| 4.5 | Equity AI shows quant-engine evidence beside the existing setup, archives it and gives it to the explanation | QUANT_ENGINE_INTEGRATION_REPORT.md §1 |
| 4.6 | One conventions module (F-3 resolved); Strategy AI engine risk with 14 Greeks, units and full-revaluation scenarios | §2 |
| 4.7 | TradeVision contract 1.1 (provenance, series, analytics, pattern overlays); one renderer consuming every kind | §3, TRADEVISION_CHART_SPECIFICATION.md |
| 4.8 | XChart indicator contract generated from the registry and checked in CI | §4 |
| 4.9 | Grounding envelope on all four AI prompts; status-upgrade and unsupported-topic rejection | AI_PRODUCTION_ACCEPTANCE.md §4 |
| 4.10 | Acceptance summary from real `ai_usage`, rejection classes, verdict, hard spending cap, paid-sample script | AI_PRODUCTION_ACCEPTANCE.md |
| 4.11 | Angel One regression tests for PRs #35, #37 and #38; checks across all seven brokers; owner verification workflow | BROKER_VERIFICATION.md |
| 4.12 | Failure-mode integration tests; coverage matrix | QUANT_ENGINE_INTEGRATION_REPORT.md §5 |

### Not changed, by design

- **No displayed value changes:**
  - Engine results are additive until the owner approves a calculation for primary.
  - F-1 (beta) and F-2(b) (stdev estimator) need the owner's decision.
- **No new calculation engine.** XChart is not replaced.
- **No indicator or strategy counts inflated.**
- **No gates bypassed:**
  - Strategy risk sits behind `RESEARCH` and a rate limit.
  - Explanations stay behind `ACTIONABLE_RECOMMENDATIONS`.
  - Live order execution is untouched.

## 2. Checks run (this branch)

| Check | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| ESLint (repository) | 0 errors. 2 warnings, both in a local Python virtualenv file that CI does not have |
| `npm test` | 508 tests: 489 pass, 0 fail, 19 skipped (database tests without `TEST_DATABASE_URL`; browser tests run separately) |
| XChart browser tests (Chromium) | 19 pass, 0 fail, 2 skipped. Includes the TradeVision spec rendered through XChart. Firefox and WebKit run in CI |
| Python engine `pytest` | 615 passed |
| Contract test vs local engine | pass, including the Package 6 integrations (equity evidence 4/4; strategy delta difference 0; +2% repricing difference 1e-10) |
| XChart indicator contract `--check` | up to date (203 indicators) |
| `next build` | success |

### New tests in this package

| File | Tests |
|---|---|
| equity-quant-evidence | 9 |
| derivatives-conventions | 3 |
| strategy-engine-risk | 3 |
| tradevision-contract | 5 |
| xchart-indicator-contract | 2 |
| ai-grounding | 5 |
| ai-acceptance | 4 |
| broker-regression | 4 |
| quant-integration-failures | 12 |
| browser TradeVision render | 1 |
| **Total** | **48** |

## 3. Statuses

| Requirement | Status | Blocked by |
|---|---|---|
| 4.5 Equity / Investment AI | INTEGRATED (VALIDATED locally) | Deployed engine |
| 4.6 Options / futures | INTEGRATED (VALIDATED locally) | Deployed engine; owner decision on F-1 and F-2(b) |
| 4.7 TradeVision | VALIDATED (browser) | Deployed engine for engine-sourced elements |
| 4.8 XChart contract | VALIDATED (CI) | — |
| 4.9 AI grounding | IMPLEMENTED (tested) | Production calls to measure rejection rates |
| 4.10 AI acceptance | **BLOCKED** | Agreed sample and spending cap (paid run), or production usage after deployment |
| 4.11 Broker regression | VALIDATED (CI); live **BLOCKED** | Owner's accounts (BROKER_VERIFICATION.md §2) |
| 4.12 Integration tests | VALIDATED (CI) | Signed-in journeys (4.1A.5.7); deployed engine |
| 4.13 Deliverables | IMPLEMENTED | — |

## 4. Decisions needed from the owner

1. **Hosting for the engine** (Package 1): Cloud Run Singapore or the Hostycare VPS. Everything marked "deployed engine" waits on this.
2. **AI acceptance sample and spending cap.** Proposal: 25 NIFTY 50 symbols, one call each. The cap is the owner's figure; each call reserves about USD 0.05 on the configured model, with an input bound from the full request's byte count (corrected 2026-12-06 from an estimate).
3. **F-1 and F-2(b).** Each recommended change alters displayed figures slightly.
4. **Live broker check** with your own accounts, recording outcomes only.

## Status at closure (4.1A.5, 2026-12-06)

PR #48 is open and not merged. Package 7 builds on it: the signed-in browser tests now cover the pages this package integrated, and the readiness dashboard measures AI acceptance with the harness added here. The owner decisions above are still open and are carried into `PHASE_4_1A_FINAL_ACCEPTANCE.md` §3.
