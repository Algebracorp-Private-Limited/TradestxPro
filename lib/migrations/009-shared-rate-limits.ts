import type { Migration } from "./index.ts";

/**
 * Shared rate-limit counters (4.1A.5.6): one row per key and one-minute window, so per-user endpoint limits hold
 * across every server instance. Rows hold an opaque key (endpoint and user id) and a count, nothing else; rows older
 * than ten minutes are deleted by the limiter itself.
 */
export const SHARED_RATE_LIMITS: Migration = {
  id: "009-shared-rate-limits",
  description: "Shared per-user rate-limit counters across server instances",
  sql: `
CREATE TABLE IF NOT EXISTS rate_limit_windows (
  key          TEXT        NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  hits         INTEGER     NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS rate_limit_windows_start_idx ON rate_limit_windows (window_start);
`,
};
