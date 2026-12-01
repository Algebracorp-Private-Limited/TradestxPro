# Milestone 4.1A: master audit and production readiness

Date: 2026-12-01. Branch: `feature/phase-4-1a-master-audit`, based on `main@902db0d`. A related production fix is in draft PR #19 (`fix/ai-limits-eod-freshness`).

## 1. Summary

The audit compared the original Phase 1, 2, 2.1, 3, 3.1 and 4 briefs, recovered word for word from the project session transcript, against:
- the source code;
- read-only production database queries;
- the Vercel project configuration (environment variable names only);
- public endpoint probes.

It did not rely on earlier completion reports.

**Result: 124 requirements registered. Only 1 meets the Definition of Done.**

| Final status | Count | Meaning |
|---|---|---|
| COMPLETED | 1 | Production migrations 001–007 applied and consistent with the code. |
| IN_PROGRESS | 97 | Implemented, and mostly unit- or browser-tested. Missing at least one of: three-engine app-level browser tests, independent financial validation, live-market acceptance or production verification. |
| BLOCKED | 17 | Needs external data, a licence, infrastructure, an owner decision or regulatory review. |
| FAILED | 5 | Defects confirmed in production; see section 2. |
| NOT_STARTED | 4 | The intraday candle engine, the scanner chart gallery, the dependency scan, and the end-to-end journey suite. |

The register is `docs/project/MASTER_COMPLETION_REGISTER.md`. Its machine-readable source is `docs/project/master-completion-register.json`.

## 2. Defects found

| ID | Finding | Evidence | Fix |
|---|---|---|---|
| 4B-001 | 9 of 10 Claude calls were rejected after being billed. The structured-output schema had its length limits stripped, so the model never saw them. | `ai_usage`, 2026-11-30: 9 `invalid-output`, $0.43 | PR #19 |
| 4B-003 / 4D-002 | Every scan between the 15:30 close and the ~21:00 IST EOD load marks all symbols stale, giving INSUFFICIENT DATA. | `scan_jobs` 3, 4 and 6 (50/50, 50/50, 38/38 missing) | PR #19 |
| SEC-006 | `/api/cron/intelligence` was unauthenticated because `CRON_SECRET` is unset, so anyone could trigger AI spend. | Vercel env names; route code | PR #19, which fails closed in production |
| 4E-003 | The "260 strategies" are about 45 distinct structures; the other ~215 are strike-anchor and width presets. Both the Phase 4 and 4.1 briefs prohibit this kind of inflation. | Structure audit of `allStrategies()` | Milestone 4.1H |
| — | NIFTY 100 and other index scans failed: "No constituent data". | `scan_jobs` 5 | PR #17 (merged before 4.1 started) |

Other material gaps, as recorded in the register:
- **`/charts` terminal:** it offers 5 chart styles, while the SDK has 16 (XB/CT rows). Drawings are stored in the browser only, with undo but no redo.
- **Market data:** no streaming, no intraday bars, no option, IV or futures history, no margin data, no fundamentals dataset, no holiday calendar and no corporate actions.
- **Production usage:** monitoring, alerts, notifications and paper trading have never been exercised in production; there are 0 plans, 0 alerts and 0 fills.
- **Rate limits:** per-instance only.
- **CI:** no dependency-vulnerability scan.
- **Transaction costs:** the cost schedule was last reviewed on 2024-10-01.
- **Open PR #18** (external author) adds a parallel options-agent stack. It should be reconciled before merging.

## 3. Deliverables

**Files created:**
- `docs/project/MASTER_COMPLETION_REGISTER.md`
- `docs/project/master-completion-register.json`
- `docs/project/PRODUCTION_READINESS.md`
- `docs/project/MILESTONE_4_1A_REPORT.md`
- `scripts/register-md.mjs`: renders the register's Markdown from the JSON.
- `lib/readiness.ts`: 35 live checks, dependency-injected and testable.
- `app/api/admin/readiness/route.ts`: admin only; 404 for other users, 401 when logged out.
- `app/(terminal)/admin/readiness/page.tsx`: admin only; other users see the not-found page with no title.
- `tests/readiness.test.ts`: cron list versus `vercel.json`, the expected-EOD-session rule, and live checks against a scratch database. Also confirms that no environment values are returned.

**Files modified:**
- `tests/intelligence-alerts.test.ts`: removes the last ESLint warning (the same change is in PR #19).

**Other changes:**
- Database changes: none. No migrations; the readiness checks only read.
- API changes: adds `GET /api/admin/readiness`.
- UI changes: adds `/admin/readiness`. It isn't in the navigation; it's reached by URL, like `/admin/waitlist`.

## 4. Test results

Run in this environment against a local Postgres 16:

| Check | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `eslint .` | 0 errors, 0 warnings |
| `npm test` | 328 tests: 326 pass, 0 fail, 2 skipped (benchmarks) |
| `next build` | succeeds; `/admin/readiness` and `/api/admin/readiness` are dynamic |
| Local browser, Chromium | Readiness page at 1440 px and 390 px: no page errors, no horizontal page overflow |
| Access control (local production build) | Admin: page and API 200. Logged-in non-admin: API 404, page shows not-found with no title. Logged out: API 401, page redirects to login. |
| Firefox and WebKit | Not run locally for app pages; CI runs the SDK browser suite in all three engines. |

## 5. Not done in this milestone

- **The readiness dashboard has not been run against production.** The container cannot open a direct Postgres connection to Neon. The underlying queries were run through Neon's read-only SQL endpoint instead, and the dashboard will be verified after an authorized deploy.
- **No live-market acceptance.** This needs a broker session during market hours.
- **Nothing merged or deployed.** The Phase 4.1 governance rules require explicit authorization.

## 6. Owner actions

These are listed in full, with costs, in `PRODUCTION_READINESS.md` §3. The first five:
1. Authorise merging PR #19, then this PR.
2. Set `CRON_SECRET`.
3. Decide on a minute-level scheduler.
4. Decide on PR #18.
5. Choose a market-data source.

## 7. Recommended next milestone

**4.1B: XChart functional completion.** It has the most requirements (48) and the fewest external blockers. It covers:
- offering the SDK chart types in `/charts`;
- server-side layout persistence with undo and redo;
- the NSE holiday dataset;
- app-level three-engine browser tests;
- independent validation of the indicators.

**4.1E (historical F&O storage)** should start as soon as the owner approves item 6 in `PRODUCTION_READINESS.md`, because IV-rank history only builds up from the day collection starts.
