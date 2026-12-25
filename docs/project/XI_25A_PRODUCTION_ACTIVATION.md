# XI.25A Production activation and autonomous recommendation pipeline

Living document for XI.25A. It records what is verified in production, what is not, and every owner action needed.
Nothing here has been applied to production: no migration, flag, scheduler or subscription is changed without the
owner's authorisation.

## Status

| Step | Scope | State |
|---|---|---|
| XI.25A.01 | Production database audit, migration plan, migrations 019 and 020 | **Built (this PR)**. Production state to be read by the owner on `/admin/database`. |
| XI.25A.02 | Archive activation and verification | Waiting for the owner to apply the reviewed plan |
| XI.25A.03–04 | Autonomous discovery pipeline for every asset class | Next PR |
| XI.25A.05 | Scheduler: durable jobs, leases, checkpoints, coverage | Next PR (tables in migration 020) |
| XI.25A.06–08 | Market data, AI and quant, owner permission audits | Later PR |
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

## Owner actions so far

1. Open `/admin/database` on www.tradestxpro.com after this PR is deployed. Confirm the deployment and endpoint, and
   send the summary (pending list and plan token). No credentials are needed in chat.
2. Approve the migration plan, take the Neon backup branch, and apply.
3. Decisions for XI.25A.05, covered in that PR:
   - the scheduler host: cron-job.org calling `/api/cron/agent` and `/api/cron/xi-monitor`, or the
     `scripts/xi-monitor-worker.mjs` worker on an always-on host;
   - `CRON_SECRET`;
   - whether to switch `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS` on for the owner.
