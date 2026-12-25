import type { Migration } from "./index.ts";

/**
 * XI.25A.05 Durable state for the autonomous discovery pipeline and its workers.
 *
 * - `xi_scan_runs`: one run per lane per session (UNIQUE run_key), with honest coverage counters: queued, scanned,
 *   qualified, rejected, watch, failed. A run that cannot start says why (status 'blocked', blocked_reason).
 * - `xi_scan_items`: one row per instrument in a run: its checkpoint. A restarted worker resumes from the queued and
 *   due-for-retry rows; attempts and next_attempt_at give retry with backoff; UNIQUE (run, instrument) prevents
 *   duplicate work. A qualified item points at the archived recommendation.
 * - `xi_job_leases`: named leases with an expiry (a distributed lock that works through a pooled connection, where
 *   session advisory locks do not), so two workers or the legacy and XI crons never run the same job at once.
 * - `xi_worker_heartbeats`: the last heartbeat of each worker, for the status page.
 */
export const XI_DISCOVERY_JOBS: Migration = {
  id: "020-xi-discovery-jobs",
  description: "Autonomous discovery: scan runs with coverage, per-instrument checkpoints, job leases, worker heartbeats",
  sql: `
CREATE TABLE IF NOT EXISTS xi_scan_runs (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_key       TEXT        NOT NULL,
  lane          TEXT        NOT NULL,
  asset_class   TEXT        NOT NULL CHECK (asset_class IN ('equity', 'investment', 'index_option', 'stock_option', 'index_future', 'stock_future', 'commodity', 'forex', 'crypto')),
  session_date  DATE        NOT NULL,
  universe      TEXT        NOT NULL,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  status        TEXT        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'blocked')),
  blocked_reason TEXT,
  queued        INTEGER     NOT NULL DEFAULT 0 CHECK (queued >= 0),
  scanned       INTEGER     NOT NULL DEFAULT 0 CHECK (scanned >= 0),
  qualified     INTEGER     NOT NULL DEFAULT 0 CHECK (qualified >= 0),
  rejected      INTEGER     NOT NULL DEFAULT 0 CHECK (rejected >= 0),
  watch         INTEGER     NOT NULL DEFAULT 0 CHECK (watch >= 0),
  failed        INTEGER     NOT NULL DEFAULT 0 CHECK (failed >= 0),
  note          TEXT        NOT NULL DEFAULT '',
  CONSTRAINT xi_scan_runs_key UNIQUE (user_id, run_key)
);
CREATE INDEX IF NOT EXISTS xi_scan_runs_user_started ON xi_scan_runs (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS xi_scan_items (
  run_id          BIGINT      NOT NULL REFERENCES xi_scan_runs(id) ON DELETE CASCADE,
  instrument      TEXT        NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'scanning', 'qualified', 'rejected', 'watch', 'failed', 'skipped')),
  attempts        INTEGER     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ,
  claimed_by      TEXT,
  claimed_until   TIMESTAMPTZ,
  scanned_at      TIMESTAMPTZ,
  reason          TEXT,
  rec_id          BIGINT      REFERENCES agent_recommendations(id),
  detail          JSONB       NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT xi_scan_items_pk PRIMARY KEY (run_id, instrument)
);
CREATE INDEX IF NOT EXISTS xi_scan_items_due ON xi_scan_items (run_id, status, next_attempt_at);

CREATE TABLE IF NOT EXISTS xi_job_leases (
  name        TEXT        PRIMARY KEY,
  holder      TEXT        NOT NULL,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS xi_worker_heartbeats (
  worker  TEXT        PRIMARY KEY,
  at      TIMESTAMPTZ NOT NULL,
  info    JSONB       NOT NULL DEFAULT '{}'::jsonb
);
`,
};
