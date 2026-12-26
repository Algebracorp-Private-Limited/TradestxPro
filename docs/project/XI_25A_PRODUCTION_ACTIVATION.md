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
| XI.25A.09–10 | Agent dashboards, functional acceptance, final report | **Built (this PR)**: an autonomous panel on every agent page, exact-instrument charts, labelled historical replay, monitor fix, final report. Production acceptance waits for the owner actions below. |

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
2. **Both agent crons return "agents disabled" while both `TXP_OWNER_PRIVATE_RESEARCH` and `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` are off**, so nothing is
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
| `/api/cron/agent` | Legacy Options Agent and Equity Agent: positions, exits, scheduled scans | External scheduler, every minute 09:15–15:30 IST | Not verifiable from here; the scheduler panel shows "never called" until it runs. Returns "agents disabled" while `TXP_OWNER_PRIVATE_RESEARCH` and `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` are both off. |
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
3. The agent endpoints stay idle until `TXP_OWNER_PRIVATE_RESEARCH=1` (owner-only, recommended) or
   `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` is on. See XI.25A.08.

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

**Built (owner-only switch, `lib/agent/owner-gate.ts`):**
- `TXP_OWNER_PRIVATE_RESEARCH=1` (only `1` or `true`) unlocks the private agents for the configured owner account
  (`AGENT_OWNER_EMAIL`, else the first `ADMIN_EMAILS` entry). Every other user, administrators included, gets 404 on
  every agent page and agent API, and no agent links or titles appear in their menu. A refused administrator is
  written to the audit log as `agent.owner_only.denied`.
- The public presentation gate (`gate()`) is unchanged: public pages and `/api/intelligence/*` keep withholding entry,
  stop, targets and capital-based sizes while `ACTIONABLE_RECOMMENDATIONS` / `PERSONALIZED_RECOMMENDATIONS` are off.
  The agents' own servers, pages and schedulers use `agentGate()`, which carries levels only in owner mode.
- The schedulers (`/api/cron/agent`, `/api/cron/xi-monitor`, `/api/cron/xi-discovery`) and the Telegram bot run in
  either mode; they act for the owner's account and still need `CRON_SECRET` / the Telegram secret.
- Crypto levels still need `CRYPTO_RECOMMENDATIONS`. `LIVE_EXECUTION` stays hard-disabled. Compliance-panel entries
  never unlock the switch.
- With `ACTIONABLE_RECOMMENDATIONS` on, the old platform-wide behaviour returns (every administrator, and public
  levels); the agent health panel then shows a warning.

**Recommended production settings (Vercel → Settings → Environment Variables, then one redeploy):**

| Variable | Value |
|---|---|
| `TXP_OWNER_PRIVATE_RESEARCH` | `1` |
| `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` | `0` |
| `TXP_FLAG_PERSONALIZED_RECOMMENDATIONS` | `0` |

## XI.25A.09 Agent dashboards

Each private agent page (Equity, Futures, Options, Commodity, Forex, Crypto) now ends with the same server panel,
"Autonomous research", for its own lanes. It shows:
- **Universe and coverage:** the lane's universe, its size and the session; then scanned, qualified, watch, withheld,
  rejected, insufficient and failed counts, how many are still queued, and any block.
- **Market watch:** every instrument scanned this session, with its outcome and reason. Qualified rows come first and
  queued rows last.
- **Recommendations the agent found itself:** instrument, action, horizon, entry, stop-loss, targets, the underlying stop
  for options, the exits (time, partial, trailing, final), the latest monitor event and how many events there are.
  Replay records carry a REPLAY badge.
- **The chart of the exact instrument:**

  | Record | Chart opened |
  |---|---|
  | Stock | `NSE:<symbol>` |
  | Crypto | `DELTA:<symbol>` |
  | Future or option | The contract-master token, as `NFO:<token>` (the option's own premium chart) |
  | Option not in the master | No chart. The underlying's chart is never shown in its place; it appears only as a separate, labelled link. |
  | MCX or CDS | No chart, with the reason (no source) |

- **History:** closed records, and a link to the archive filtered to the instrument.

The equity universe is now NIFTY Total Market: NIFTY 500 plus Microcap 250, 751 stocks locally. It holds every member of
every NIFTY index the platform lists; NIFTY 500 is the fallback. Options use every NFO index and stock option underlying in
the contract master (6 and 218 locally). Futures use every NFO future underlying (6 and 218).

## XI.25A.10 Functional acceptance

The market is closed (25 Dec). Acceptance therefore ran as a **labelled historical replay** in an isolated scratch database
(`txp_replay`, a copy of the local real-data database). Nothing here is a live recommendation, and no production data was
touched.

- **How replay works:** `POST /api/agent/xintelligence/discovery {"action":"replay","at":…}`.
  - Owner only, and only where `XI_REPLAY_ENV=1`, which production never sets.
  - Records get the dedupe key prefix `replay|`, a `[REPLAY]` reason prefix and an `original.replay` label.
- **No future leakage.** The engines read every stored bar, so a replay time must be after the close of the newest stored
  session. A replay at 17 Dec was refused. The replay ran at 18 Dec 21:00 IST, the newest session's evening.
- **Crypto is excluded.** Delta data is live-only, so a past time has no crypto prices. The first attempt showed a negative
  data age.

Replay result, session 2026-12-18 (four bounded batches):

| Lane | Universe | Scanned | Qualified | Watch | Rejected | Recorded |
|---|---|---|---|---|---|---|
| Equity (swing/positional) | 751 | 100 | 6 | 3 | 91 | 6 |
| Investment (medium-term) | 751 | 100 | 6 | 3 | 91 | 6 |
| Index options | 6 | 6 | 0 | 5 | 1 | 0 |
| Stock options | 218 | 65 | 0 | 52 | 13 | 0 |
| Index futures | 6 | 6 | 0 | 5 | 1 | 0 |
| Stock futures | 218 | 100 | 0 | 82 | 18 | 0 |
| Commodity | 11 | 11 | 0 | 0 | 11 | 0 |
| Forex | 10 | 10 | 0 | 0 | 10 | 0 |
| Crypto | 4 | not replayable | — | — | — | — |

- Derivatives became **watch**, not qualified. Their engines withhold entries from end-of-day prices until a live quote
  confirms them (a broker session is needed).
- Commodity and forex were **rejected**: no MCX or CDS source.
- Nothing was manufactured to fill the table.

| # | Acceptance item | Evidence | Status |
|---|---|---|---|
| A10.01 | 017 readiness | `/admin/database` audit (A.01) and the archive verification (A.02); local scratch databases at 001–020 | Local: demonstrated. **Production: waits for the owner to apply 017/019/020** |
| A10.02 | Authenticated archive access | Archive page and APIs are admin-only (404 otherwise); archive verification on `/admin/database` | Demonstrated locally |
| A10.03 | Scheduler heartbeat | Real worker against `next start`: `discovery:scheduler` and `discovery:monitor` heartbeats; scheduler panel (A.05) | Local: demonstrated. **Production: needs `CRON_SECRET` and a worker host** |
| A10.04 | Genuine market data | Replay used the real NSE bhavcopy rows stored for 18 Dec; provenance and staleness checks block stale data | Demonstrated (EOD only; no broker session here) |
| A10.05 | Discovery without positions | The replay database has no open positions; 12 records came from discovery alone | Demonstrated |
| A10.06 | Discovery without manual selection | Universes come from the constituent lists and contract master; no symbol was chosen | Demonstrated |
| A10.07 | Coverage by asset class | Table above, and the per-lane coverage on every agent page | Demonstrated (partial lanes say partial) |
| A10.08 | Qualification and rejection reasons | Market watch lists every instrument with its reason (e.g. "range-bound market without a qualifying entry", "NIFTYFPI is not a known NSE stock or index") | Demonstrated |
| A10.09 | Qualified persistence | 12 archived records (`xi_discovery`, replay-labelled) with ORIGINAL events | Demonstrated |
| A10.10 | Entry/SL/targets/exits | Each record shows entry, stop, 2–3 targets, and time, partial, trailing and final exits | Demonstrated |
| A10.11 | Exact instrument charts | Stocks open their own chart; option and future ids resolve to their contract token (tested against the real local token 35028, NIFTY 20000 CE); no underlying substitution | Equity demonstrated; derivatives by test (no derivative qualified on EOD data) |
| A10.12 | Continuous follow-up | The real monitor tick appended a DATA_INTERRUPTED event to every replay record whose price was older than its limit, because nothing is inferred from stale prices. It also showed the defect fixed in this PR (XAUTO.12). | Demonstrated (append-only); live follow-up needs a session |
| A10.13 | Immutable history | ORIGINAL kept; the monitor only appended events; the archive verification checks no-update and no-delete | Demonstrated |
| A10.14 | Owner-only enforcement | Replay, manual run and `/admin/activation` check the owner's user ID; other admins get 403/404 | Demonstrated by tests |
| A10.15 | Live execution disabled | `isEnabled("LIVE_EXECUTION")` is always false; XAlgo has no live route (security test) | Demonstrated |

**Actual production scans during a session: not yet possible.** They need these owner actions, then one market session:
- migrations 017/019/020 applied;
- `CRON_SECRET` set and a worker host chosen;
- the owner-only permission approved;
- a Dhan session connected.

This is the remaining evidence.

## XAUTO.01–25 gap register

| ID | Gap | State |
|---|---|---|
| XAUTO.01 | Equity universe was NIFTY 500 only, not every NIFTY index | **Fixed (this PR)**: NIFTY Total Market |
| XAUTO.02 | BSE option and future underlyings (SENSEX, BANKEX, SENSEX50) are listed but not scanned | Open: add BFO lanes after an owner decision on BSE data |
| XAUTO.03 | Options: exact expiry, strike and CE/PE recorded per recommendation | Done (XI.10 contract engine; `contract` field) |
| XAUTO.04 | Option records opened the underlying's chart (archive evidence link) | **Fixed (this PR)** on agent pages: the contract's own premium chart, or none |
| XAUTO.05 | Future records had no contract chart | **Fixed (this PR)**: contract token chart |
| XAUTO.06 | Crypto records had no chart link | **Fixed (this PR)**: `DELTA:<symbol>` |
| XAUTO.07 | Commodity (MCX) has no data source | Owner: enable the Dhan MCX segment, then approve an MCX integration package |
| XAUTO.08 | Currency derivatives (CDS) have no data source | Owner: approve a CDS package (NSE CDS bhavcopy plus the broker currency segment) |
| XAUTO.09 | Derivatives cannot qualify on end-of-day data | By design: needs a live broker session (Dhan) |
| XAUTO.10 | The equity engine gives swing, positional and medium-term the same levels; only the time exit differs | Open: methodology decision for the owner (no engine change without approval) |
| XAUTO.11 | NIFTYFPI is in the contract master but not in the index map, so it is rejected each session | Open: map the index or exclude it from the universe |
| XAUTO.12 | The monitor wrote DATA_INTERRUPTED (immutable) for records whose evidence had not been scanned yet | **Fixed (this PR)**: such records wait for their first evidence |
| XAUTO.13 | Monitor evidence pages 8 instruments per tick, so many open records take several minutes to refresh | Open: performance |
| XAUTO.14 | Replay cannot go before the newest session: the engines have no as-of bar cutoff | Open: point-in-time bar loading for full historical replays. Per-contract F&O history (migration 021) now stores the derivative sessions such a replay would read |
| XAUTO.15 | Crypto is not replayable (live-only source) | Documented; stored crypto candles would be needed |
| XAUTO.16 | Stock options cover 218 underlyings at 3 s pacing (about 11 minutes) | Done: completes over several scheduler ticks; the panel says "partial" until then |
| XAUTO.17 | Agent pages lacked universe, market watch, autonomous records, levels, exits, monitoring, rejected/watch, history and charts | **Fixed (this PR)** |
| XAUTO.18 | Crypto levels withheld while CRYPTO_RECOMMENDATIONS is off | Owner (A.08) |
| XAUTO.19 | Agents need the platform-wide ACTIONABLE_RECOMMENDATIONS flag | **Fixed (owner-only switch)**; owner sets `TXP_OWNER_PRIVATE_RESEARCH=1` and the flag to 0 |
| XAUTO.20 | Dhan tokens needed a daily login | **Fixed (PR 167)**; first production renewal to be confirmed |
| XAUTO.21 | Production migrations 017/019/020 | Owner |
| XAUTO.22 | Scheduler host and `CRON_SECRET` | Owner |
| XAUTO.23 | The NSE holiday list is not loaded locally (25 Dec read as a trading day) | Open: confirm the production calendar has the 2026 holidays |
| XAUTO.24 | Fundamentals dataset (investment lane) | Owner: licence a provider |
| XAUTO.25 | Evidence of production scans during a live session | Waits for XAUTO.19, 21 and 22, then one session |

## Final report

| Asset class | Universe | Market data | History | Scanner operational | Scanned (replay) | Qualified | Entry/SL/targets | Charts | Archive | Monitoring | Blockers | Owner action |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Equity | 751 (Total Market) | NSE EOD; live with a broker | 283 sessions | Yes (local) | 100 | 6 | Yes | Own chart | Yes | Yes | Production migrations, scheduler | 017/019/020, `CRON_SECRET`, worker |
| Investment | 751 | NSE EOD | 283 sessions | Yes (local) | 100 | 6 | Yes (levels as swing, XAUTO.10) | Own chart | Yes | Yes | As equity; fundamentals | Fundamentals licence |
| Index options | 6 underlyings | EOD; live chain with Dhan | Few sessions locally | Yes (local) | 6 | 0 (watch 5) | When qualified | Contract premium chart | Yes | Yes | Live session needed | Connect Dhan |
| Stock options | 218 | EOD; live with Dhan | As above | Yes (partial per tick) | 65 | 0 (watch 52) | When qualified | Contract premium chart | Yes | Yes | Live session; pacing | Connect Dhan |
| Index futures | 6 | EOD; live with a broker | As above | Yes | 6 | 0 (watch 5) | When qualified | Contract chart | Yes | Yes | Live session | Connect Dhan |
| Stock futures | 218 | EOD; live with a broker | As above | Yes | 100 | 0 (watch 82) | When qualified | Contract chart | Yes | Yes | Live session | Connect Dhan |
| Commodity | 11 | **None** | None | Rejects with reason | 11 | 0 | — | None | — | — | No MCX source | MCX decision |
| Forex | 10 | **None** | None | Rejects with reason | 10 | 0 | — | None | — | — | No CDS source | CDS decision |
| Crypto | 4 | Delta public, live | On request | Yes (live only) | not replayable | — | Withheld (flag) | Delta chart | Yes | Yes | CRYPTO flag | A.08 decision |

**Needs owner approval (nothing below is done from here):**
- **Production migrations:** 017 (recommendation archive), 019 (multi-asset archive), 020 (scheduler jobs), 021
  (per-contract F&O history, DATA-003/004: about 5 MB per stored option session; every session is kept unless
  `FO_HISTORY_SESSIONS` sets a limit) and 022 (daily data-only backups, DATA-011: about 1.8 MB per session on the
  server). With everything kept, Neon storage grows by roughly 1.7 GB a year; check it against the Neon plan. Apply them
  from `/admin/database` with the plan token, after a Neon backup branch.
- **Environment variables (Vercel):**
  - `CRON_SECRET` (required for every scheduler endpoint and for Dhan renewal);
  - `BACKUP_TOKEN` (at least 32 random characters) to copy the daily backups to your computer with
    `scripts/backup-pull.mjs` (docs/operations/DATA_BACKUPS.md);
  - `AGENT_OWNER_EMAIL`, if it should differ from the first `ADMIN_EMAILS` entry;
  - optional, paid: `ANTHROPIC_API_KEY`;
  - optional, paid: `QUANT_ENGINE_URL`, `QUANT_ENGINE_TOKEN`, `QUANT_ENGINE_MODE=shadow`;
  - after approval of the A.08 plan: the owner-only switch.
- **Never set in production:** `XI_REPLAY_ENV`, `TXP_FLAG_LIVE_EXECUTION` (it has no effect anyway).
- **Scheduler:** `scripts/xi-monitor-worker.mjs` on an always-on host, or cron-job.org calling `/api/cron/xi-monitor` every
  minute and `/api/cron/xi-discovery` every 5 minutes, with `Authorization: Bearer $CRON_SECRET`. The existing daily Vercel
  crons stay.
- **Data subscriptions or segments:**
  - none are required for equity, futures and options beyond the owner's existing Dhan account and its Data API plan;
  - MCX and CDS each need the segment enabled and an integration package;
  - fundamentals need a licensed dataset;
  - none are purchased without approval.

## Owner actions so far

1. Open `/admin/database` on www.tradestxpro.com after this PR is deployed. Confirm the deployment and endpoint, and
   send the summary (pending list and plan token). No credentials are needed in chat.
2. Approve the migration plan, take the Neon backup branch, and apply.
3. XI.25A.05: set `CRON_SECRET` and choose the worker or cron-job.org (see "Owner setup" above).
4. XI.25A.08: approve or reject the owner-only research activation plan.
5. XI.25A.06: confirm on Broker connections after the first cron run that Dhan shows a renewed expiry; decide on MCX and CDS (no purchase without approval).
6. XI.25A.07: decide on `ANTHROPIC_API_KEY` and the optional Python engine (paid).
7. XI.25A.09–10: review the final report; decide XAUTO.10 (horizon-specific equity levels) and XAUTO.02 (BSE derivatives).
