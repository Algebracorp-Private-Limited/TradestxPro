# Production readiness (Phase 4.1A)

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
