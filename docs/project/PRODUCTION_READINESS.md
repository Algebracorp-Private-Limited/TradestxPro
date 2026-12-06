# Production readiness (Phase 4.1A, updated in 4.1A.5)

## Update 2026-12-06: Phase 4.1A.5 (Package 7) closure review

This environment still has **no production access** (no Neon or Vercel credentials, the site is not reachable through the sandbox proxy). Everything below was verified locally, against the source, or against a scratch database. Wherever a statement says "production", it describes configuration in the repository or what the owner has reported, not an observation.

### 5.2 Readiness dashboard: measured values only

`/admin/readiness` runs every check live on each view. Package 7 removed the remaining rows that could show green without a measurement:

| Row | Before | Now |
|---|---|---|
| AI provider (one per provider) | Operational when a key was configured | Operational only after an **accepted answer in the last 7 days** (from `ai_usage`); otherwise Degraded, "unverified" |
| AI production acceptance (14 days) | — | New. Attempts, accepted, rejected by reason, provider errors, fallback count, tokens, cost (and cost wasted on rejected answers), worst p95 latency, against the thresholds in `AI_PRODUCTION_ACCEPTANCE.md`. Blocked until there are at least 20 paid attempts |
| Analytics inventory | — | New. Indicator contract (203 renderable entries: 202 distinct indicators in both engines, all cross-validated, plus raw volume in TypeScript only) and the engine's own pattern counts from `/v1/patterns` (61 candlestick, 24 chart); unavailable while the engine is not deployed |
| Rate limiting | Always Degraded with a static note | Operational only when the shared counter table exists (migration 009); otherwise Degraded with the action |
| Outstanding owner actions | — | New final row. Blocked while any other check asks for an action, and lists them |

The signed-in browser test (5.7) loads the page as an administrator and checks that these rows render and that the summary stays **Blocked** on an environment with no engine, no AI usage and no market data.

### 5.3 Scheduled jobs

All four cron routes now use one policy (`lib/cron-auth.ts`, `cronDecision`), tested in `tests/cron-auth.test.ts`.

| Route | Authorised (correct `CRON_SECRET`) | Unauthorised / malformed / rotated-out token | No `CRON_SECRET` set | Repeated or duplicate call | Failure | Schedule in the repository |
|---|---|---|---|---|---|---|
| `/api/cron/agent` | runs | 401 | 503 (fail closed) | the scan advances one batch per call | logged, 502 | none in `vercel.json`; the owner reports a cron-job.org job every minute |
| `/api/cron/intelligence` | runs | 401 | 503 in production (fail closed) | idempotent scan advancement | logged, 502 | none (owner action A of 2026-12-01 still open) |
| `/api/cron/eod` | runs | 401 | runs (idempotent and locked, so a first load can run after deploy); once a secret is configured it is required | 409 while another run holds the lock | logged, 502 | `vercel.json`: 14:45 UTC daily |
| `/api/cron/instruments` | runs | throttled, not rejected: runs only when no successful sync in the last 20 hours, otherwise 429 | same throttle | 429 while a sync started in the last 10 minutes is still running | logged, 502 | `vercel.json`: 03:15 UTC daily |

| Stage | State |
|---|---|
| Implemented | Yes: all four routes |
| Configured | Two Vercel schedules in `vercel.json`; one external job reported by the owner; `/api/cron/intelligence` unscheduled; whether `CRON_SECRET` is set in Production is **not verified** here |
| Executing in production | **Not verified** (no access to Vercel's cron logs) |
| Validated | Locally (unit tests above). Production validation needs the owner check B of 2026-12-01 |

Continuous monitoring of job runs (alerts on missed or failed runs) belongs to Milestone 4.1K.

### 5.4 Feature gates

Audited across every AI and agent surface (`tests/feature-gates.test.ts`):

| Surface | Gate |
|---|---|
| Equity AI, Options AI, Strategy AI, TradeVision AI, MarketScan, chain intelligence, monitoring, watchlist, workspace APIs (`/api/intelligence/*`) | Signed-in user (`userHandler`) and a feature flag on every route; plan-producing routes pass their output through `gate()`, so actionable fields are removed unless `ACTIONABLE_RECOMMENDATIONS` is on |
| `/api/ai/analysis` | **Gap found and fixed:** it had no flag check; it now requires `MARKET_ANALYTICS` |
| Options Agent and Equity Agent (pages, APIs) | Admin only (404 for everyone else) and `ACTIONABLE_RECOMMENDATIONS` (403 when off) |
| `/api/cron/agent`, Telegram webhook | `ACTIONABLE_RECOMMENDATIONS`; Telegram also verifies its webhook secret token |
| Paper trading | `PAPER_TRADING` |
| Notifications | Follow the alert or plan that produced them (same flags) |
| Live order execution | `LIVE_EXECUTION` cannot be enabled (`lib/flags.ts`), and `lib/brokers` contains no order-placement endpoints |

Defaults with no environment variables: only `EDUCATIONAL_DEMOS` and `MARKET_ANALYTICS`. Production (owner request, private site): RESEARCH, PAPER_TRADING, ACTIONABLE_RECOMMENDATIONS and PERSONALIZED_RECOMMENDATIONS on. Final regulatory acceptance belongs to 4.1M (REG-001).

### 5.5 Cost schedule

Re-audited on 2026-12-06: `FINANCIAL_VALIDATION_REPORT.md` §10. One open item: an NSE exchange-charge revision from 1 Mar 2026 is reported by secondary sources and recorded, but not applied until confirmed against the NSE circular.

### 5.6 Security

`SECURITY_ASSESSMENT.md` §5. Rate limits are now shared across instances once migration 009 is applied (SEC-004).

### 5.7 Signed-in application tests

`tests/app-browser-signed-in.test.ts` runs the production build against a scratch database seeded with synthetic users (no passwords; session tokens stored as SHA-256 exactly as on sign-in). New CI job `app browser signed in` runs it in Chromium, Firefox and WebKit.

| Covered | Result (local, Chromium) |
|---|---|
| Sign-in by session; admin authorisation; readiness dashboard with measured rows, summary blocked | pass |
| Admin-only pages (`/agent`, `/agent/contract`, `/admin/readiness`, `/admin/waitlist`) invisible to a signed-in non-admin: 404 page, no title, `noindex`; agent API 404 | pass (after the fix below) |
| Dashboard, charts (indicators), MarketScan, Equity AI, F&O, watchlists render with no script or console errors | pass |
| Gated and data-less APIs refuse or say what is missing (no invented values) | pass |
| User isolation: one user cannot see or delete another's watchlist | pass |
| Expired, unknown and tampered sessions go to `/login`; APIs answer 401 | pass |

**Found and fixed:** the Options Agent, option-contract and waitlist pages sent their real `<title>` to non-admins, which revealed that admin pages exist. They now use `generateMetadata` like the readiness page. Next.js streams these 404 pages with status 200 because the terminal's `loading.tsx` starts the response first; the body is the 404 page and carries `noindex`.

**Not exercised (blocked by external services), recorded separately:**

| Workflow | Needs |
|---|---|
| Equity AI analysis with real candles, quant-evidence card with engine values | EOD data in the database and the deployed engine |
| MarketScan run end to end; MarketScan patterns from the engine | EOD data, the deployed engine |
| Futures analytics and Options Agent advanced Greeks with live chains | A connected broker, the deployed engine |
| AI explanations (accepted, rejected, fallback) | A paid AI provider within an agreed cap |
| Freshness of real-time quotes | A broker session or licensed feed |
| Email sign-in (OTP) | An e-mail provider; the test signs in by session instead |

### Owner actions at closure (priority order)

| # | Action | Unblocks |
|---|---|---|
| 1 | Review and merge PR #48 (Package 6) and the Package 7 PR | Everything below reaches production |
| 2 | Decide engine hosting (`INFRASTRUCTURE_COST_MODEL.md`), deploy, and set `QUANT_ENGINE_URL` and `QUANT_ENGINE_TOKEN` in Vercel only | PY-003, criteria 1–3 |
| 3 | Apply migrations 008 (shadow register) and 009 (shared rate limits) to production (`scripts/migrate.ts`) | Shadow period, SEC-004 |
| 4 | Run the shadow period: at least 14 days and at least 10 NSE sessions; then review discrepancies and approve primary calculations | Criteria 4–5 |
| 5 | Agree the AI acceptance sample and a hard spending cap (`AI_PRODUCTION_ACCEPTANCE.md` §3); a budget alert is not a cap | AI-002, criterion 17 |
| 6 | Decide F-1 (beta convention) and F-2(b) (standard-deviation estimator) before any displayed value changes | CALC-001 |
| 7 | Verify the brokers with your own accounts (`BROKER_VERIFICATION.md`); never share passwords, PINs or TOTP codes | BRK-001 live |
| 8 | Confirm the March 2026 NSE exchange-charge revision against the NSE circular | FV-002 |
| 9 | Confirm `CRON_SECRET` is set in Production and that anonymous calls to the cron routes return 401 or 429 | SEC-006, criterion 18 |
| 10 | Add the new CI checks (`app browser signed in (…)`) as required checks on `main` | Criterion 28 |

---

## Update 2026-12-01: 4.1A.1.1 defect verification

Re-checked against `main@7e26ac8` (PRs #17–#26 merged) and this branch. This environment has **no production access**: no Neon or Vercel credentials, and the site is not reachable through the sandbox proxy. So "verified" below means verified in source code and tests. Production confirmation is listed as an owner action, and no defect is marked resolved just because its PR was merged.

| # | Defect | Verdict now | Evidence | Still needed |
|---|---|---|---|---|
| 1 | AI structured responses rejected | **Partly fixed.** PR #19 only puts the limits in the schema descriptions, so the model can still ignore them. This branch also trims over-long text and extra list items and accepts the answer. | `client.ts`, `schema.ts`; new test shows 1 call instead of 2 | Measure acceptance in production (`ai_usage`) |
| 2 | AI calls billed despite invalid output | **Reduced.** Length-only failures no longer trigger a second paid call. Other invalid output (wrong numbers, missing fields) is still rejected, and the call is still billed. That is inherent and intended. | same | as #1 |
| 3 | Evening EOD freshness | **Fixed in code** (PR #19 grace window) | freshness tests | One evening production scan |
| 4 | Index constituent downloads | **Fixed in code** (PR #17) | constituents code | Scan NIFTY 100/200 and one sectoral index in production |
| 5 | Unauthenticated background jobs | **Fixed in code.** `/api/cron/intelligence` (PR #19); `/api/cron/eod` was still anonymous and could trigger monitoring and e-mails, so it now requires the token; shared constant-time `lib/cron-auth.ts` | `intelligence-safety` test | Anonymous call returns 401 in production |
| 6 | Missing scheduler | **Partly.** cron-job.org calls `/api/cron/agent` every minute (owner, 2026-12-01). `/api/cron/intelligence` is still unscheduled. | `vercel.json` | Owner action A below |
| 7 | Duplicate Options Agent engines | **Open.** It shares Black-Scholes and Greeks with the platform, but has its own payoff, rules, monitoring and alerts. The Equity Agent (PR #22) adds its own scoring. | `lib/agent/*` | Reconcile in 4.1A.1.5 |
| 8 | Regulatory feature-gate inconsistency | **Fixed in code.** The agents now honour `ACTIONABLE_RECOMMENDATIONS` (APIs 403, pages, cron, Telegram). | `lib/agent/http.ts` | Legal review (REG-001) |
| 9 | Strategy count inflation | **Fixed in code.** 260 presets = 45 distinct structures; the API and UI now report structures. | strategy test | — |
| 10 | Missing historical derivatives data | **Open (blocked).** `fo_contracts` and `fo_futures` keep the latest row per contract only. | `schema.ts` | Owner approval of F&O history storage |
| 11 | Outdated transaction-cost schedule | **Confirmed and fixed for STT.** Under the Finance Act, 2026 (NSE circular NSE/FATAX/73524), from 1 Apr 2026 STT is 0.15% on options premium, 0.15% on exercised options and 0.05% on futures. Schedule `IN-2026-04` was added; the other components are carried over and disclosed as not re-checked. | cost tests | Optional: confirm current exchange charges |
| 12 | Missing application-level browser tests | **Open.** CI runs only the SDK browser suite (three engines). | `.github/workflows` | 4.1A.1.6 / ACC-001 |

**New owner actions from this update:**

- **A.** Add a second cron-job.org job:
  - URL: `GET https://www.tradestxpro.com/api/cron/intelligence`
  - schedule: every 5 minutes, weekdays 09:00–16:00 IST
  - header: `Authorization: Bearer <CRON_SECRET>`
- **B.** After this PR deploys, check that an anonymous call to `/api/cron/eod` and `/api/cron/intelligence` returns 401, and that the daily Vercel crons still succeed (Vercel → Cron Jobs).
- **C.** Run 10 option and 10 equity AI explanations in production, then share the `ai_usage` summary or allow a read-only query, so acceptance can be measured.
- **D.** To let later audits verify production directly, provide read-only access from the audit environment, for example a read-only Neon role, through the environment's credential settings (never in chat).

---


Audit date: 2026-12-01. Baseline: `main@902db0d`. The live view is the admin-only page `/admin/readiness` (API `/api/admin/readiness`). It shows each check as Operational, Degraded, Unavailable, Not configured or Blocked, with the last successful verification, data freshness and a corrective action. Users not listed in `ADMIN_EMAILS` get "not found", and secret values are never returned.

How this was verified:
- read-only SQL against the production Neon database;
- the Vercel API, for project settings and environment variable **names** only;
- HTTP probes of public routes;
- the source code.

Nothing was written to production and no migration was run.

## 1. Current state

| Area | State | Evidence |
|---|---|---|
| Hosting | Vercel, Next.js, region `sin1`, Node 26.x. Production deploys of `main` are READY. | Vercel API |
| Database | Neon Postgres, 187 MB. Migrations 001–007 are all applied and match the code's checksums. | `schema_migrations` |
| Auth | Email-OTP sign-in. Protected APIs return 401 when logged out. | probes |
| Email | Resend configured (`RESEND_API_KEY`, `EMAIL_FROM`). `/api/health` reports email ok. | Vercel env names, `/api/health` |
| EOD data | Equity and index bhavcopies loaded through 2026-11-30: 289 sessions since 2025-09-25, 3,946 series, no load errors in 7 days. F&O stores the latest session only. | `eod_days`, `candles` |
| Instrument master | ICICI security master synced 2026-11-30 01:57 UTC; 88,537 active derivative contracts. | `instrument_syncs` |
| Index constituents | Only NIFTY 50, NIFTY 500 and NIFTY BANK are stored; lists download on first use (PR #17). | `index_constituents` |
| Live data | One user broker session (polling REST). No streaming and no licensed feed. | `broker_connections` |
| AI | Anthropic configured (`claude-opus-5-5`). On 2026-11-30, **9 of 10 calls were rejected after being paid for** ($0.43). Root cause found, fixed in PR #19. | `ai_usage` |
| Scans | 6 jobs, all NIFTY 50 or one NIFTY 100. Evening scans returned INSUFFICIENT DATA for every symbol because of a freshness-rule defect (fixed in PR #19). | `scan_jobs` |
| Monitoring and alerts | Tables exist, but there are no trade plans, alerts or notifications: never exercised end to end in production. | row counts |
| Paper trading | 1 account, 0 orders. | row counts |
| Scheduled jobs | `/api/cron/instruments` 03:15 UTC and `/api/cron/eod` 14:45 UTC (daily). `/api/cron/intelligence` is **not scheduled**. | Vercel crons |
| Feature flags | RESEARCH, PAPER_TRADING, ACTIONABLE_RECOMMENDATIONS and PERSONALIZED_RECOMMENDATIONS are on (owner request; private site). EDUCATIONAL_DEMOS and MARKET_ANALYTICS are on by default. DEVELOPER_ACCOUNTS is off. LIVE_EXECUTION cannot be enabled. | Vercel env names, `lib/flags.ts` |

## 2. Defects found by the audit

| Defect | Impact | Fix |
|---|---|---|
| The AI schema's length limits were removed before sending, so the model never saw them. | Most Claude option explanations are rejected after being billed; users see the fallback text. | PR #19 (draft) |
| An EOD file was treated as due at the 15:30 IST close, although it is loaded around 21:00 IST. | Every scan between 15:30 and about 21:00 IST returns INSUFFICIENT DATA for all symbols. | PR #19 (draft) |
| `/api/cron/intelligence` ran unauthenticated because `CRON_SECRET` is unset. | Anyone could trigger scan advancement and AI spend. | PR #19: fails closed in production |
| Strategy registry count. | "260 strategies" are about 45 distinct structures plus strike-width presets. | Milestone 4.1H |
| Transaction-cost schedule. | `IN-2024-10` was last reviewed 2024-10-01; statutory rates may have changed since. | Milestone 4.1J |
| ESLint warning on `main`. | CI hygiene. | PR #19 |

## 3. Owner actions required

These are listed in priority order. Configuration names are exact, and nothing here needs a secret to be shared in chat.

| # | Action | Where | Why | Recurring cost |
|---|---|---|---|---|
| 1 | Review and authorise merging **PR #19** (draft). | GitHub | Stops wasted AI spend; fixes evening scans; closes the cron hole. | none |
| 2 | Set **`CRON_SECRET`** (a long random string) for Production. | Vercel → Settings → Environment Variables | Required before any minute-level scheduler can call `/api/cron/intelligence`. | none |
| 3 | Decide on a **minute-level scheduler** for scans, monitoring and alerts during market hours. Option A: Vercel Pro (cron jobs can run every minute). Option B: an external scheduler calling `/api/cron/intelligence` with `Authorization: Bearer $CRON_SECRET`. | Vercel plan or external scheduler | Without it, monitoring runs once a day on EOD data and scans advance only while a page is open. | A: Vercel Pro, listed at USD 20 per member per month (verify current pricing). B: free tiers exist; reliability varies. |
| 4 | Decide on **PR #18** (external Options Agent). It duplicates option analysis, payoff, monitoring and alerts, and bypasses the feature flags. | GitHub | Avoids parallel engines that give different numbers. | Telegram free; scheduler as in #3 |
| 5 | Choose a **real-time market-data source**: a licensed vendor, or per-user broker WebSocket APIs. | Commercial | Live quotes, intraday candles (milestone 4.1D) and live-market acceptance. Live exchange data can't be redistributed to other users without an exchange agreement. | Vendor quote required (not estimated here) |
| 6 | Approve **storing daily F&O bhavcopy history** per contract. | Authorise milestone 4.1E (new migration) | IV rank and percentile, option premium history and option backtests. | About 18,000 contract rows per session, roughly 3–5 MB/day with indexes, about 1 GB/year. Within Neon's paid-plan storage; exact cost depends on the plan. |
| 7 | **Licence a fundamentals dataset** (statements, ratios, shareholding, corporate actions). | Commercial | Investment AI currently returns INSUFFICIENT DATA for every company. | Vendor quote required |
| 8 | **Margin data**: enable broker margin APIs for the brokers you use, or licence SPAN files. | Broker developer consoles / NSE | Selling and futures plans can't be validated without it. | Usually included with broker API access; SPAN licence quote required |
| 9 | Provide or approve an **NSE holiday calendar** source (NSE's published list, with reuse terms confirmed). | — | Freshness and scheduling assume every weekday is a session. | none |
| 10 | **Backups**: confirm Neon point-in-time-restore retention on the current plan, and authorise a restore test on a Neon branch. | Neon console | Disaster-recovery readiness can't be claimed without a restore test. | Included in the plan; the branch costs only while it exists |
| 11 | Optional: **error-tracking service**. | Vendor or Vercel log drain | Errors are only in function logs today. | Free tiers exist |
| 12 | **Regulatory**: obtain a qualified legal review (SEBI Research Analyst / Investment Adviser, data redistribution, performance claims) before any public access. Until then keep the site private, as now. | Legal | Actionable and personalised recommendations are on in production. That is acceptable only while the site is private to the owner. | Professional fees |
| 13 | Optional: enable developer accounts (`TXP_FLAG_DEVELOPER_ACCOUNTS=1`) to verify API-key management in production. | Vercel env | Milestone 4.1C acceptance. | none |
| 14 | Optional: add the CI check names `quality`, `browser (chromium)`, `browser (firefox)`, `browser (webkit)` and `package` as required checks on `main`. | GitHub → Settings → Branches | Prevents merging failing work. | none |

### AI cost observed (production, 2026-11-30)

| Call | Calls | Average cost per call | Average latency |
|---|---|---|---|
| Option contract explanation | 9, all rejected before the fix | about USD 0.047 | about 16 s |
| Equity setup explanation | 1, accepted | USD 0.016 | 8 s |

A scan explains at most the top 5 candidates (`explainTop: 5`), so the AI cost of one scan is roughly USD 0.08–0.25 at these rates. Setting `AI_MODEL_ANTHROPIC` to a smaller Claude model would cut this. Per-user and global per-minute limits are configurable (`AI_USER_PER_MINUTE`, `AI_GLOBAL_PER_MINUTE`).

## 4. Environment variable inventory (names only)

**Set in Production:**
- Platform: `ADMIN_EMAILS`, `ANTHROPIC_API_KEY`, `BROKER_ENC_KEY`, `DATABASE_URL`, `EMAIL_FROM`, `RESEND_API_KEY`.
- Neon/Postgres connection variables.
- Feature flags: `TXP_FLAG_RESEARCH`, `TXP_FLAG_PAPER_TRADING`, `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS`, `TXP_FLAG_PERSONALIZED_RECOMMENDATIONS`.

**Read by the code but not set:**

| Variable | Needed for |
|---|---|
| `CRON_SECRET` | Background-job authentication (action 2) |
| `KITE_API_KEY`, `KITE_API_SECRET` | Zerodha broker app |
| `UPSTOX_CLIENT_ID`, `UPSTOX_CLIENT_SECRET` | Upstox broker app |
| `FYERS_APP_ID`, `FYERS_SECRET` | Fyers broker app |
| `ANGEL_API_KEY` | Angel One broker app |
| `OPENAI_API_KEY` + `AI_MODEL_OPENAI`, `GEMINI_API_KEY` + `AI_MODEL_GEMINI` | Optional fallback AI providers |
| `AI_MODEL_ANTHROPIC` | Optional; defaults to `claude-opus-5-5` |
| `AI_USER_PER_MINUTE`, `AI_GLOBAL_PER_MINUTE`, `AI_TIMEOUT_MS`, `AI_PRICING`, `AI_PROVIDERS`, `AI_DISABLED` | Optional AI tuning |
| `TXP_COST_SCHEDULES` | Optional override of the statutory cost schedule |
| `TXP_FLAG_DEVELOPER_ACCOUNTS` | Developer accounts |
| `NEXT_PUBLIC_SITE_URL` | Absolute links in e-mails |

ICICI Breeze, Dhan and Kotak use per-user API keys, entered on `/brokers` and stored encrypted with `BROKER_ENC_KEY`.
