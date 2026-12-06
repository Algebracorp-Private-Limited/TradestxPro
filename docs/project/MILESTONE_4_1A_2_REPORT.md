# Milestone 4.1A.2: Python production activation (Package 1)

Date: 2026-12-05. Branch `phase-4-1a-2-engine-activation`, based on `main@aaa1c60`.

**Verdict: implemented and locally verified; NOT deployed, NOT operationally verified, NOT complete.** Deployment, the production verification run and the 14-day shadow period depend on owner actions (Google Cloud project and billing, repository variables, Vercel variables, migration 008). Those items are BLOCKED, not complete.

## 1. Baseline audit (4.1A.2.1)

| Item | Finding | How established |
|---|---|---|
| Latest main | `aaa1c60` (PR #40, merged 2026-12-04). After the stated baseline (#39, `876eec0`), one PR: #40 Options Agent contract analyser and Equity AI missing-level reasons. No open PRs | GitHub API |
| Deployment workflow | *Quant engine deploy* exists (PR #36) and has **never run** (0 runs) | GitHub Actions API |
| GitHub variables | Could not be read from this environment (the proxy blocks the Actions variables API). With no workflow run, no deployment has used them | — |
| Service availability, revision, commit | **No deployment exists** through the supported path. No revision or commit to report | Above |
| Python and libraries (as built) | Python 3.12 (container), FastAPI 0.165.0, uvicorn 0.55.0, Pydantic 2.14.4, NumPy 2.5.5, SciPy 1.18.1, TA-Lib 0.8.3.post1 (uv-locked) | `pyproject.toml`, `uv.lock`, local readiness |
| Authentication | Constant-time bearer token; refuses to start in production without one; `/v1/health` is the only public route | Source, tests |
| App connectivity | Not configured in production (inferred: no engine URL exists to configure). The readiness dashboard reports "not configured" in that case | Source; production page not reachable from this sandbox |
| Routing mode | `off` unless `QUANT_ENGINE_MODE` is set together with URL and token | `lib/quant/router.ts` |
| Last successful calculation | None in production | — |
| Deployment errors | None (nothing has run) | — |
| **Gap found** | The router's shadow path was not called by any production code: turning on shadow mode would have recorded no comparisons, so the 14-day validation could never have started | Source search for `optionsPrice(` / `indicator(` callers |
| Gap found | Shadow results went only to logs: no persistent register | Source |
| Gap found | The engine did not report its revision, commit or any operating counters | Source |
| Limitation | `tradestxpro.com` is not reachable from this build environment (agent proxy), so no production page was observed for this report | curl via proxy: 403 |

## 2. Work in this package

| Req. | Change | Files |
|---|---|---|
| 4.1A.2.1 | Audit above; this report | this file |
| 4.1A.2.2 / 2.3 | Configuration reviewed and the checklist written with verified variable names; deploy workflow now records the commit on each revision (`QUANT_ENGINE_COMMIT`) | `.github/workflows/quant-engine-deploy.yml`, QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §2–3 |
| 4.1A.2.4 | End-to-end verification of every endpoint (22 checks: 15 functional with numerical references, 5 refusals, client timeout, fallback + circuit breaker), runnable by an admin from production | `lib/quant/verify.ts`, `app/api/admin/quant/verify/route.ts`, `components/admin/engine-verify.tsx` |
| 4.1A.2.5 | Connectivity requirements mapped and checked; token confirmed server-only | QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §5 |
| 4.1A.2.6 | Shadow comparisons wired into real call sites (Options Agent chain and bar loads, Equity Agent daily bars), after the response, sampled; persistent register (migration 008, owner-applied); acceptance rules evaluated on the readiness dashboard | `lib/quant/shadow.ts`, `lib/quant/shadow-report.ts`, `lib/quant/router.ts` (`shadowCompare`), `lib/migrations/008-quant-shadow.ts`, `lib/agent/service.ts`, `lib/agent/equity/service.ts`, `lib/readiness.ts`, QUANT_ENGINE_SHADOW_VALIDATION.md |
| 4.1A.2.7 | Reviewed: futures analytics, chart patterns and advanced Greeks (PR #39) render only engine values and state "not available, <reason>" when inputs or the engine are missing; the futures panel is hidden entirely while the engine is off. Production observation pending deployment | QUANT_ENGINE_DEPLOYMENT.md |
| 4.1A.2.8 | Per-calculation approval table; none approved | QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §6 |
| 4.1A.2.9 | Engine self-reporting: revision, commit, Python, per-worker calculations, failures, authentication refusals, rate limiting, last successful calculation, p50/p95/p99; `x-quant-revision` header; readiness shows all of it. Monitoring map (Cloud Run built-in metrics, app logs, register); budget alert documented as an alert, not a cap | `services/quant-engine/app/core/stats.py`, `app/main.py`, `app/api/v1.py`, `lib/quant/client.ts`, `lib/readiness-quant.ts` |
| 4.1A.2.10 | This report, QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md, QUANT_ENGINE_SHADOW_VALIDATION.md, deployment guide update, register rows PY-003 and PY-004, tracker | docs/project/ |

No calculation result shown to users changes in this package. TypeScript remains authoritative.

## 3. Status by requirement

| Req. | Status | Blocker / owner action |
|---|---|---|
| 4.1A.2.1 Audit | COMPLETED | — |
| 4.1A.2.2 Cloud Run configuration | IMPLEMENTED (reviewed) | Owner runs gcp-setup.sh (project, billing) |
| 4.1A.2.3 Deployment configuration | IMPLEMENTED (checklist) | Owner sets GitHub and Vercel variables; deploy approval |
| 4.1A.2.4 Production service verification | VALIDATED locally (22/22) | BLOCKED until deployed |
| 4.1A.2.5 Vercel connectivity | VALIDATED locally | BLOCKED until deployed |
| 4.1A.2.6 Shadow mode | INTEGRATED, tested | BLOCKED: deploy, migration 008, then ≥14 days / ≥10 sessions |
| 4.1A.2.7 Website verification | IMPLEMENTED (PR #39) | BLOCKED until deployed and a broker is connected |
| 4.1A.2.8 Primary mode | NOT STARTED (by design) | Needs shadow results and owner approval per calculation |
| 4.1A.2.9 Monitoring and cost controls | IMPLEMENTED | Owner: budget alert (in setup script); optional alert policies |
| 4.1A.2.10 Deliverables | COMPLETED for this package | — |

## 4. Evidence

Local engine run (2026-12-05, this branch, `uvicorn` on localhost, revision label `local-dev`; **not production**):

```
PASS health                 200   status ok
PASS readiness              200   ready; python-numpy 0.2.0; 121 indicators; python 3.12.3, numpy 2.5.5, scipy 1.18.1, ta-lib 0.8.3; revision local-dev, commit aaa1c60
PASS registry               200   121 indicators; validation cross-validated 121
PASS indicator-single       200   RSI vs app TypeScript: 386 values, max scaled difference 0.00e+0
PASS indicator-multi        200   MACD (macd, signal, hist) vs app TypeScript: max scaled difference 0.00e+0
PASS indicator-batch        200   6/6 succeeded; max scaled difference vs app TypeScript 1.11e-15
PASS candlestick            200
PASS chart-patterns         200   112 detections; 60 swings
PASS options-price          200   textbook call |Δ| 0; vs app TypeScript max 1.42e-16; second-order Greeks present
PASS implied-vol            200   recovered σ 0.13700000
PASS payoff                 200   long call: max loss -100, breakeven 22100.00
PASS surface                200
PASS futures                200   basis 100, fair value 22078.4959 (expected 22078.4959), contango, rollover 33.33%
PASS garch                  200   converged true
PASS var-es                 200   normal VaR99 vs z·σ − μ: rel. diff 0; ES ≥ VaR
PASS auth-missing           401
PASS auth-wrong             401
PASS malformed              422
PASS unknown-indicator      404
PASS oversized              413
PASS client-timeout         408   client gave up: timeout
PASS fallback-and-circuit   200   fell back to TypeScript (price 10.450584); circuit opened after 3 failures
passed 22, failed 0
```

Shadow comparison against the same local engine (synthetic inputs): indicators on 300 daily bars, one with a missing high: 5,349 values agreed, max 2.0e-13; options on a 3-day chain, 22 contracts (4 deep ITM, 4 deep OTM): 140 values agreed, max 1.8e-12.

Automated checks on this branch (local, 2026-12-05):

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | pass |
| `npm test` without a database | 421 tests: 402 pass, 0 fail, 19 skipped (14 need `TEST_DATABASE_URL`, 3 need a running app, 2 opt-in benchmarks) |
| `npm test` with a scratch PostgreSQL 16 (`TEST_DATABASE_URL`) | 421 tests: 416 pass, 0 fail, 5 skipped (3 need a running app, 2 opt-in benchmarks); includes migration 008 and the register aggregates on a real database |
| `npm run build` | pass |
| Python: ruff, ruff format, mypy (strict), OpenAPI contract check, generated-types check | pass |
| Python: pytest | 304 pass |
| `scripts/quant/verify-engine.ts` against the local engine | 22/22 (now also run in *Quant engine CI*) |

Browser tests in Chromium, Firefox and WebKit run in CI on the pull request.

## 5. Owner actions (separate from the code)

1. Google Cloud: create or choose a project, link billing, run `bash gcp-setup.sh <project-id> <billing-account-id>` in Cloud Shell (creates a ~US$5/month budget **alert**).
2. GitHub: add the variables `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT` (printed by the script).
3. GitHub Actions: run *Quant engine deploy* on `main` (approval to deploy).
4. Vercel: set `QUANT_ENGINE_URL`, `QUANT_ENGINE_TOKEN` (Sensitive), `QUANT_ENGINE_MODE=shadow`; redeploy.
5. Database: review and apply migration 008 (`npm run db:migrate -- --database-url <url>`, then `--apply`).
6. `/admin/readiness`: press **Run verification**; send the result table (it contains no secrets) for QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §4.
7. Let the Options Agent and Equity Agent run during market hours for at least 14 days / 10 sessions, including an expiry day.

## 6. Next packages

Package 2 (4.1A.3A, indicators to 200+ and remaining chart patterns) does not depend on deployment and can proceed during the shadow period, after review of this package.

## Status at closure (4.1A.5, 2026-12-06)

Unchanged: the engine is still not deployed, migration 008 is not applied and the shadow period has not started. These are criteria 1–5 of `PHASE_4_1A_FINAL_ACCEPTANCE.md`, all BLOCKED on the owner actions listed there.
