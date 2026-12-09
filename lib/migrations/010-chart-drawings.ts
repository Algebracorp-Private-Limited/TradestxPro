import type { Migration } from "./index.ts";

/**
 * Server-side chart drawings (Phase 4.1B.16). One row per user, chart and drawing; a deleted drawing stays as a
 * tombstone (data NULL) so other devices learn about the deletion. `version` is the chart revision at which the row
 * last changed: it is both the row's optimistic-concurrency version and the cursor for incremental reads.
 * `chart_drawing_sets` holds each chart's current revision and the revision up to which tombstones were purged.
 * Rows hold drawing geometry, style and text written by the user; no market data and no credentials.
 */
export const CHART_DRAWINGS: Migration = {
  id: "010-chart-drawings",
  description: "Per-user chart drawings with revisions and tombstones (cross-device drawing sync)",
  sql: `
CREATE TABLE IF NOT EXISTS chart_drawing_sets (
  user_id          BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chart_key        TEXT        NOT NULL CHECK (char_length(chart_key) BETWEEN 1 AND 128),
  revision         BIGINT      NOT NULL DEFAULT 0,
  purged_revision  BIGINT      NOT NULL DEFAULT 0,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chart_key)
);
CREATE TABLE IF NOT EXISTS chart_drawings (
  user_id      BIGINT      NOT NULL,
  chart_key    TEXT        NOT NULL,
  drawing_id   TEXT        NOT NULL CHECK (drawing_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  data         JSONB,
  deleted      BOOLEAN     NOT NULL DEFAULT false,
  version      BIGINT      NOT NULL,
  modified_at  BIGINT      NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chart_key, drawing_id),
  FOREIGN KEY (user_id, chart_key) REFERENCES chart_drawing_sets(user_id, chart_key) ON DELETE CASCADE,
  CHECK ((deleted AND data IS NULL) OR (NOT deleted AND data IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS chart_drawings_version_idx ON chart_drawings (user_id, chart_key, version);
`,
};
