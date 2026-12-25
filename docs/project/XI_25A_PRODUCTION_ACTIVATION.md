# XI.25A Production activation and autonomous recommendation pipeline

Living document for XI.25A. It records what is verified in production, what is not, and every owner action needed.
Nothing here has been applied to production: no migration, flag, scheduler or subscription is changed without the
owner's authorisation.

## Status

| Step | Scope | State |
|---|---|---|
| XI.25A.01 | Production database audit, migration plan, migrations 019 and 020 | Merged (PR 164). Production state to be read by the owner on `/admin/database`. |
| XI.25A.02 | Archive activation and verification | **Built (this PR)**: rolled-back verification on `/admin/database`. Production run waits for the owner to apply 017/019/020. |
| XI.25A.03–04 | Autonomous discovery pipeline for every asset class | **Built (this PR)**: `/agent/xintelligence/discovery`. Inactive in production until the migrations are applied and the scheduler (A.05) runs it. |
| XI.25A.05 | Scheduler: durable jobs, leases, checkpoints, coverage | **Built (this PR)**: `/api/cron/xi-discovery`, worker drives both endpoints, scheduler panel. Production scheduler needs the owner's choice of host and `CRON_SECRET`. |
| XI.25A.06–08 | Market data, AI and quant, owner permission audits | **Built (this PR)**: `/admin/activation` (owner only), Dhan token renewal. The owner-only permission plan awaits approval. |
| XI.25A.09–10 | Agent dashboards, functional acceptance, final report | Later PR |

## XI.25A.01 Production database audit

### Why the audit runs inside the deployment

This development session has no production database credentials and must not have them. The audit therefore runs in
the deployed application, against the database that deployment actually uses, on an admin-only page:
**`https://www.tradestxpro.com/admin/database`** (Admin → Database).

The page:

- Shows **which database this is**: the Vercel environment (`production` / `preview` / local), the commit, the Neon
  endpoint label (for example `ep-…`; never the user, password or full URL), the database name and whether the
  connection is pooled. Compare the endpoint with the production branch's endpoint in the Neon console to confirm it is
  the production database. Preview deployments use their own Neon branches.
- Runs every query in **one READ ONLY transaction**: it cannot change the database. It does not create
  `schema_migrations`.
- For every migration 001–020, compares **the objects its own SQL declares** with the live schema:
  - tables, indexes, named constraints, triggers, functions and added columns, read from `pg_catalog` and
    `information_schema`;
  - whether `schema_migrations` records the migration;
  - whether the recorded **SHA-256 checksum** equals the code's.
- Classifies each migration as follows.

  | State | Meaning |
  |---|---|
  | Applied | Recorded, checksum matches, all objects present. |
  | Pending | Not recorded, objects absent. |
  | Applied, objects missing | Recorded, but objects are absent. Investigate before applying anything. |
  | Checksum mismatch | An applied migration was edited in code. The runner refuses to apply anything until the original is restored. |
  | Objects exist, not recorded | Applied by hand, outside the tool. Reconcile before applying. |

- Reports the application role's **permissions**: superuser, CREATE on the database and on schema `public`, read-only
  replica, and tables owned by another role (an ALTER on those would fail).
- Reports connectivity (round-trip time) and the Postgres version.

### Observed cause of the production warning

Production shows "The recommendation archive (migration 017) is not set up on this database". That message is shown
when `agent_recommendations` does not exist, so migration 017 is not applied in production. The audit page lists
every other pending migration, among them 004 and 008–018 as named in the XI.25A prompt.

Other causes found while auditing the code (to be fixed in XI.25A.03–05, not by migrations):

1. **`vercel.json` schedules only `/api/cron/instruments` and `/api/cron/eod`.** `/api/cron/agent` and
   `/api/cron/xi-monitor` run only if an external scheduler (cron-job.org, as `docs/options-agent.md` describes) or
   `scripts/xi-monitor-worker.mjs` calls them with `CRON_SECRET`. Whether one is configured is not visible from here.
   The readiness page shows the last cron run.
2. **Both agent crons return "agents disabled" while `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` is off**, so nothing is
   generated even when they are called.
3. **The XI.18 monitor is positions-only**:
   - its queues come from open positions;
   - the wider scan refreshes the regime only;
   - the archive is never written;
   - `qualifiedSetup` is always false and `events` is always `[]`.

   The Opportunity Centre can therefore only show recommendations the legacy options and equity scans archived.

### Migration plan (needs owner approval)

| Migration | What it adds | Notes |
|---|---|---|
| 004, 008–018 (and any other the page lists as Pending) | As described in each file | Already merged and tested; pending in production |
| **019-archive-multi-asset** (new) | The archive accepts every agent and the autonomous pipeline | Widens 017's CHECK constraints (see below); adds a unique index |
| **020-xi-discovery-jobs** (new) | Durable state for discovery runs (XI.25A.05) | Four new tables (see below) |

Migration 019 changes:

- `agent`: adds futures, commodity, forex, crypto and investment;
- `source`: adds xi_discovery and xi_monitor;
- event kinds: adds the XI.18 actions and ENTRY_TRIGGERED, TARGET_HIT and STOP_HIT;
- a UNIQUE index on (user, research date, dedupe key), so the database itself refuses a duplicate recommendation for
  the same day. Immutability triggers are unchanged.

Migration 020 tables:

- `xi_scan_runs`: coverage counters per run;
- `xi_scan_items`: per-instrument checkpoints, attempts and backoff;
- `xi_job_leases`: distributed locks that work through Neon's pooler;
- `xi_worker_heartbeats`.

No applied migration is modified; 019 and 020 are new files. The XI.18 document's reference to "migration 018" for
monitor event kinds is corrected to 019.

### How the plan is applied (owner only)

1. **Backup.** In the Neon console, create a branch from production named `pre-migration-YYYYMMDD`. It is an instant
   copy-on-write snapshot. It counts towards the branch limit; delete it after the release is verified. Neon
   point-in-time restore is the second line of recovery.
2. **Review.** Open `/admin/database` on www.tradestxpro.com. Check that the deployment reads `production` and the
   endpoint is the production branch's. Then read the plan and its **plan token**: 16 hex characters derived from the
   ids and checksums of everything to apply.
3. **Apply.** As the platform owner (`AGENT_OWNER_EMAIL`, or the first `ADMIN_EMAILS` entry), type `APPLY <token>`,
   enter your password, and press **Apply reviewed plan**.
   - The server re-reads the plan and **refuses if the token no longer matches**, for example after a deploy that
     added a migration.
   - It applies each migration in its own transaction, together with its `schema_migrations` row.
   - It writes `database.migrate.*` entries to the audit log.
   - Other administrators can see the page but cannot apply.
   - From a terminal instead: `npm run db:migrate -- --database-url <url>` shows the plan and token without writing
     anything. `--apply <token>` applies exactly that plan.
4. **Verify.** Reload the page: every migration should read Applied, with all objects present.
5. **Recover.** Migrations are forward-only.
   - A failed migration rolls back its own transaction.
   - Migrations before it stay applied; the error and the audit log list them.
   - Fix forward with a new migration, or restore the Neon branch.

### Changes in this PR

- `lib/migrations/runner.ts`: the shared runner.
  - `migrationPlan` is read-only.
  - `applyPending` applies only the reviewed token.
  - `scripts/migrate.ts` now uses it, so its dry run no longer creates `schema_migrations`.
- `lib/migrations/schema-objects.ts`: parses expected objects from each migration's own SQL and classifies each migration.
- `lib/migrations/audit.ts` and `lib/db-audit.ts`: the read-only audit and the credential-free deployment identity.
- `app/(terminal)/admin/database/page.tsx`, `app/api/admin/database/route.ts` and
  `components/admin/database-actions.tsx`: the page and the owner-only apply.
- Migrations `019-archive-multi-asset` and `020-xi-discovery-jobs`.
- `tests/db-audit.test.ts` covers:
  - the parser over every migration;
  - the states;
  - the token;
  - credential masking;
  - on a scratch database:
    - the plan and audit write nothing;
    - a wrong token applies nothing;
    - after the full apply, all objects are present;
    - 019 accepts a futures/xi_discovery recommendation and refuses a same-day duplicate;
    - immutability still holds;
    - the new event kinds are accepted;
    - an edited migration is refused.

## XI.25A.02 Archive activation and verification

`lib/agent/archive/verify.ts` runs the real archive code against the deployment's own database inside one transaction
that is always rolled back (`/admin/database` → "Verify the archive (rolled back)", owner only, written to the audit
log). Checks: insert with ORIGINAL event, read back, same-day dedupe, appended event, refused UPDATE and DELETE of the
original, refused edit of an event, the Opportunity Centre's view of the record, and after 019: another agent with the
autonomous source, the monitor event kinds and the once-per-day unique index. Nothing is kept, so no fictional
recommendation is ever left in production. The 017 warning text already points to the plan; it disappears by itself
once the archive tables exist.

Fixes made while activating:

- `recordRecommendation` reuses a same-day row before inserting, so the 019 unique index never makes a re-found idea
  fail after it was closed earlier that day.
- The untriggered sweep skips recommendations the monitor saw trigger (ENTRY_TRIGGERED), and uses entry windows that
  fit each horizon (investment 20 sessions, positional 10, swing 5, intraday same session; options unchanged).

## XI.25A.03–04 Autonomous discovery

Pipeline: universe → claim (checkpointed) → existing specialist agent → qualification → archive → Opportunity Centre →
monitor. No new engines: each lane calls the XI specialist it already has.

| Lane | Universe | Specialist | Archive agent |
|---|---|---|---|
| Equity (swing, positional) | NIFTY 500 constituents | XI.08 equity | equity |
| Long- and medium-term investment | NIFTY 500 constituents | XI.08 equity (long/medium horizons, valuation scenarios) | investment |
| Index options / stock options | current NFO OPTIDX / OPTSTK underlyings | XI.10 options (positional and intraday) | options |
| Index futures / stock futures | current NFO FUTIDX / FUTSTK underlyings | XI.09 futures | futures |
| Commodity | XI.11 list | XI.11 commodity | commodity |
| Forex | XI.12 pairs | XI.12 forex | forex |
| Crypto | XI.13 list (Delta Exchange) | XI.13 crypto | crypto |

BSE (BFO) underlyings such as SENSEX and BANKEX are counted and named on the run, not silently dropped: the NSE agents
do not research them.

Qualification (`outcome()` in `lib/intelligence/xi/discovery.ts`): blocking verification → rejected; insufficient data →
rejected; not qualified → rejected; watch → watch; qualified but levels withheld by the agent's gate → *withheld*
(counted with watch, not archived); otherwise qualified and archived with every field: identity, verified price and
time, direction, strategy, horizon, entry trigger and zone, stop or invalidation, targets, partial/trailing/final/time
/expiry exits, reward to risk, sizing and costs, supporting and contradicting evidence, chart link; options add the
contract, premium levels, lot, Greeks, IV, OI, spread, breakeven, max risk and payoff; investment adds accumulation
range, valuation scenarios and thesis.

Job store (migration 020, `discovery-store.ts`): one run per lane and session; items are claimed with
`FOR UPDATE SKIP LOCKED` (materialised so a claim takes exactly n), a crashed worker's claim expires and is retaken,
failures back off (1, 2, 4 … minutes, three attempts), items the batch had no time for go back to the queue without
spending an attempt, a lease stops two workers running the same owner's discovery, and each tick writes a heartbeat.
Coverage is shown per lane out of the whole universe; a lane is complete only when every instrument was analysed.

Monitor gaps fixed (`monitor-server.ts`):

1. Queues now include archived discovery recommendations, not only open positions.
2. The wider scan runs a discovery batch.
3. Crypto has the full pipeline (Delta symbols in the queue, evidence from the swing frame).
4. `openItems` reads the archive as well as the position tables.
5. Changed decisions are appended to the archive as events (entry triggered, target hit, stop hit, exit, wait …).
6. `qualifiedSetup` comes from the recommendation (researched today or re-affirmed).
7. Events are derived from the evidence and expiry instead of always empty.

Options, futures, commodity and forex recommendations are listed as *unmonitored* by the live monitor: there is no
live contract quote for them yet, and the monitor does not guess one.

Local acceptance (scratch database, market closed, 25 Dec 2026): all nine lanes opened runs; equity, futures and
options were rejected for stale bhavcopy data (last session 18 Dec), commodity for having no MCX data source, crypto
qualified but withheld while the crypto gate is off. Zero recommendations were archived, which is correct: none was
manufactured. The archive verification passed all 11 checks and left no rows.

## XI.25A.05 Scheduler

### What runs the agents in production today

| Endpoint | Purpose | Called by | State in production |
|---|---|---|---|
| `/api/cron/instruments` | Contract master | Vercel cron, daily 03:15 UTC | Scheduled (`vercel.json`) |
| `/api/cron/eod` | NSE end-of-day data | Vercel cron, daily 14:45 UTC | Scheduled (`vercel.json`) |
| `/api/cron/agent` | Legacy Options Agent and Equity Agent: positions, exits, scheduled scans | External scheduler, every minute 09:15–15:30 IST | Not verifiable from here; the scheduler panel shows "never called" until it runs. Returns "agents disabled" while `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` is off. |
| `/api/cron/xi-monitor` | XI.18 monitor: archived recommendations and positions | Worker every minute | Same |
| `/api/cron/xi-discovery` (new) | Autonomous discovery for all nine lanes | Worker every 5 minutes | Same |

The Vercel Hobby plan allows only daily crons, so the minute-level endpoints need the persistent worker
(`scripts/xi-monitor-worker.mjs`) on an always-on host, or an external scheduler such as cron-job.org. Every
minute-level endpoint refuses to run without `Authorization: Bearer $CRON_SECRET` (503 when the secret is not set,
401 when it is wrong). The secret is reported on the scheduler panel only as set or not set.

### Durability, built on migration 020

- **Durable job state and checkpoints:** one `xi_scan_runs` row per lane and session, and one `xi_scan_items` row per
  instrument. A restarted worker resumes where the last one stopped.
- **Distributed lock:** a lease per owner (`xi_job_leases`). Verified locally: while a 240 s tick held it, the second
  worker's calls were refused with "Another discovery worker holds the lease".
- **Retry and backoff:** a failed instrument retries after 1, 2 and 4 minutes, then counts as failed. The worker
  backs off 5 s doubling to 5 min per endpoint.
- **Recovery after restart:** a crashed worker's claims expire after 5 minutes and are retaken.
  - Fixed here: the XI.18 monitor lock added milliseconds to a time in seconds. A tick killed mid-run therefore left
    the monitor locked for about 3 days. It now expires in minutes, and any lock already written that way is
    recovered.
- **Rate limits:** options lanes wait 3 s between analyses (the broker's option-chain limit) and crypto 1 s. A lane
  whose provider fails 3 times in a row is paused for the rest of the tick. Lanes take turns, one instrument each,
  so every asset class advances in every tick.
- **Market calendar:** NSE, MCX and CDS lanes run on trading days only, one run per session, and name the next
  trading day. Crypto runs every day.

### No overlap between the legacy cron and the XI crons

- The XI monitor's wider scan runs discovery only as a fallback, when the dedicated discovery scheduler has not beaten
  in 20 minutes.
- Discovery does not archive an idea the legacy Options or Equity Agent scan already recorded that day (same agent,
  underlying and direction). It counts it as "already recorded by the legacy scan".
- The legacy Equity Agent does not archive an idea discovery already recorded that day, unless it sent it on Telegram.
  This keeps every alert traceable.
- Positions: the legacy cron manages exits and trailing stops. The XI monitor only records decisions; it places
  nothing.

### Status shown (Autonomous discovery → Scheduler)

The panel shows:
- whether `CRON_SECRET` is set;
- for the discovery worker, the monitor worker and the legacy cron: health from their real heartbeats, the last
  heartbeat, and the current lease or lock holder;
- per lane: coverage (complete, partial, not started, blocked or closed), queued, scanned, qualified, rejected,
  failed, the last complete scan and the next scan;
- per monitor task: the last run, its result and failure reason, and when it is next due.

A full-market scan is claimed only when every open lane reads complete.

### Owner setup (needs your authorisation; nothing is configured from here)

1. Generate a long random `CRON_SECRET` and add it in Vercel → Settings → Environment Variables (Production), then
   redeploy.
2. Choose one way to call the endpoints:
   - **Worker (recommended):** on any always-on host, run
     `XI_MONITOR_URL=https://www.tradestxpro.com CRON_SECRET=… node scripts/xi-monitor-worker.mjs`
     under systemd, pm2 or Docker with restart always. It drives `/api/cron/xi-monitor` every 60 s and
     `/api/cron/xi-discovery` every 300 s.
   - **cron-job.org:** use the same header. Call `/api/cron/agent` and `/api/cron/xi-monitor` every minute and
     `/api/cron/xi-discovery` every 5 minutes. Its roughly 30 s timeout cuts off long ticks, which resume from their
     checkpoint on the next call.
3. The agent endpoints stay idle until `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` is on. Its owner-only plan is in
   XI.25A.08.

Local proof (scratch database, 25 Dec 2026):
- the real worker against `next start` with a secret: no secret and a wrong secret were both refused with 401;
- the monitor and discovery ticks ran, the lease prevented overlap, and the heartbeats were written;
- 8 of 9 lanes reached complete coverage. Stock options were partial because of the 3 s option-chain pacing.

## XI.25A.06 Market data activation

`/admin/activation` (owner only: the configured owner account, not every administrator) reads facts live: row counts,
latest session dates, broker connection status and expiry. It never reads broker secrets, and it reports environment
variables only as set or not set. Each class shows provider, entitlement, connection, instruments, freshness, history,
last retrieval, what is missing and the owner action. A class with no source is never shown as operational.

| Asset class | Provider | Status without a broker session | Becomes live with |
|---|---|---|---|
| Dhan | DhanHQ v2, the owner's own API key | Not configured, or stale after expiry | Owner login; renewal keeps it alive |
| ICICI Breeze | The owner's app key | Security master daily; history needs a session | Daily login (Breeze has no renewal API) |
| NSE equity | NSE bhavcopy (public EOD) | End of day | A broker session |
| NIFTY indices and constituents | NSE index files and constituent lists | End of day | — |
| Futures | Contract master and F&O bhavcopy | End of day | A broker session |
| Option chains | Dhan, Angel One or ICICI chain; F&O bhavcopy EOD | Partial (no bid/ask, broker IV or Greeks) | Dhan or Angel One |
| Exact option premium history | Broker candles for the exact contract; bhavcopy daily close | Partial (daily close only) | Dhan or ICICI |
| Historical OI | F&O bhavcopy per contract per day | End of day (no intraday OI history) | — |
| Historical IV | None stored; recomputed (theoretical) | Partial | A licensed vendor (owner approval) |
| Greeks | Broker chain Greeks; else the model (labelled theoretical) | Partial | Dhan or Angel One |
| Fundamentals | Owner-imported statements | Not configured until imported | A licensed provider (owner decision) |
| Commodity (MCX) | None integrated | **Not supported yet** | The MCX segment on the owner's Dhan account plus an MCX integration package (owner approval) |
| Currency derivatives (CDS) | None integrated | **Not supported yet** | The NSE CDS bhavcopy for history and the broker currency segment for live (owner approval) |
| Crypto | Delta Exchange India public data | Live (public) | — |

No subscription is purchased and no paid provider is activated by this PR.

### Why Dhan needed a login every day

- Dhan access tokens expire 24 hours after they are issued.
- The platform never renewed them, so every expiry needed a new consent login.
- Dhan's official SDK (dhanhq 2.3.0, `DhanLogin.renew_token`) documents `GET https://api.dhan.co/v2/RenewToken`, with
  headers `access-token` and `dhanClientId`. It extends an active token without a new login.
- The platform now calls it from three places:
  - `/api/cron/instruments` (08:45 IST) and `/api/cron/eod` (20:15 IST), when less than 23 hours are left;
  - the minute monitor, when less than 3 hours are left.
- Only authenticated cron calls renew. The update is compare-and-set on the old session, so a login made in the meantime
  is never overwritten. Each renewal is written to the audit log (`broker.session.renewed`).
- A refused renewal keeps the current token until its own expiry and records why.
- A lapsed token still needs the owner's own Dhan login. No PIN, password or TOTP is stored or sent, and MFA is never
  bypassed.
- Not yet verified against the live Dhan API from here. The first production renewal shows in the audit log and on
  Broker connections.

## XI.25A.07 AI and quant

The same page shows:
- each AI provider in `AI_PROVIDERS`, and whether its key and model are set;
- the deterministic fallback (`AI_DISABLED`, and no provider configured);
- the Python quant engine (`QUANT_ENGINE_URL`, `QUANT_ENGINE_TOKEN`, `QUANT_ENGINE_MODE`);
- the TypeScript engines;
- the shadow comparisons recorded in `quant_shadow_observations`.

Activation plan (each step is paid and needs owner approval):
1. Anthropic is the primary provider: set `ANTHROPIC_API_KEY`. The model defaults to `claude-opus-5-5`, or set
   `AI_MODEL_ANTHROPIC`.
2. A second reviewer is optional: OpenAI or Gemini, each needing both its key and its model. Set `XI_REVIEW_CAP_USD`
   first.
3. The Python engine is optional: deploy it, set `QUANT_ENGINE_URL` and `QUANT_ENGINE_TOKEN`, and use
   `QUANT_ENGINE_MODE=shadow` until the observation criteria are met.

Without any of these, research stays deterministic. An LLM never supplies prices, Greeks, targets or probabilities.

## XI.25A.08 Owner research permissions

| Flag | What it blocks for the owner | Effect on everyone else |
|---|---|---|
| RESEARCH | Research scanners and setups | Research output for every user |
| ACTIONABLE_RECOMMENDATIONS | Every private agent, its APIs and crons (403) | Releases entry, stop and targets on public pages too |
| PERSONALIZED_RECOMMENDATIONS | Capital-based sizes in XRisk | The same for every user |
| CRYPTO_RECOMMENDATIONS | Crypto levels | The same for every user |
| PAPER_TRADING | Paper orders | The same for every user |
| LIVE_EXECUTION | Nothing (no order route) | Hard-disabled in code |

The blocker is `ACTIONABLE_RECOMMENDATIONS`. It is platform-wide, so turning it on to unblock the owner would also publish
actionable levels to every user. The agents also accept any administrator, not only the owner.

**Proposal (awaiting approval; not implemented):**
- Add a separate server-only switch, `TXP_OWNER_PRIVATE_RESEARCH=1`. It unlocks the private agents for the configured
  owner account only. Every other user, administrators included, gets 404.
- The public presentation gate is unchanged. Each request is checked against the owner's user ID and audited.
- Crypto levels stay separate.
- `LIVE_EXECUTION` stays hard-disabled, and compliance-panel entries never unlock the switch.

## Owner actions so far

1. Open `/admin/database` on www.tradestxpro.com after this PR is deployed. Confirm the deployment and endpoint, and
   send the summary (pending list and plan token). No credentials are needed in chat.
2. Approve the migration plan, take the Neon backup branch, and apply.
3. XI.25A.05: set `CRON_SECRET` and choose the worker or cron-job.org (see "Owner setup" above).
4. XI.25A.08: approve or reject the owner-only research activation plan.
5. XI.25A.06: confirm on Broker connections after the first cron run that Dhan shows a renewed expiry; decide on MCX and CDS (no purchase without approval).
6. XI.25A.07: decide on `ANTHROPIC_API_KEY` and the optional Python engine (paid).
