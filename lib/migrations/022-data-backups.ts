import type { Migration } from "./index.ts";

/**
 * Daily data-only backups kept on the server. One compressed file per session and kind:
 * - `market`: that session's NSE market data (equity and index bars, F&O per-contract history and activity, day
 *   stats, breadth, screener snapshot, load status);
 * - `research`: that day's private research archive (recommendations, their events, research runs, scan runs and
 *   items).
 * Never users, sessions, credentials or broker tokens. `payload` is gzip-compressed NDJSON (a manifest line, then one
 * line per row) with its SHA-256, so a downloaded copy can be verified. Rebuilding a day replaces it and bumps
 * `version`. Once an off-site copy (the owner's MilesWeb server) confirms it holds a file with the same checksum, the
server copy's payload is cleared after a few days (`payload` NULL, `pruned_at` set); the row stays as the catalogue
entry. A file that was never confirmed is never pruned. Not applied by the application: apply with scripts/migrate.ts after owner review.
 */
export const DATA_BACKUPS: Migration = {
  id: "022-data-backups",
  description: "Daily data-only backups (market data and research archive), compressed with checksums",
  sql: `
CREATE TABLE IF NOT EXISTS data_backups (
  d           DATE        NOT NULL,
  kind        TEXT        NOT NULL CHECK (kind IN ('market', 'research')),
  version     INTEGER     NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  rows        INTEGER     NOT NULL CHECK (rows >= 0),
  tables      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  bytes       INTEGER     NOT NULL CHECK (bytes >= 0),
  sha256      TEXT        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  payload     BYTEA,
  -- Off-site copy confirmed (same SHA-256) and when; the server payload is cleared some days after confirmation.
  offsite_at     TIMESTAMPTZ,
  offsite_sha256 TEXT CHECK (offsite_sha256 IS NULL OR offsite_sha256 ~ '^[0-9a-f]{64}$'),
  pruned_at      TIMESTAMPTZ,
  CHECK (payload IS NOT NULL OR (pruned_at IS NOT NULL AND offsite_sha256 IS NOT NULL AND offsite_sha256 = sha256)),
  PRIMARY KEY (d, kind)
);
CREATE INDEX IF NOT EXISTS data_backups_created ON data_backups (created_at DESC);
`,
};
