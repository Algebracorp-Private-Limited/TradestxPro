import type { Migration } from "./index.ts";

/**
 * Named saved charts (multi-chart layouts) of each user, added with Phase 4.1B B.31. `setup` is the declarative
 * ChartSetup JSON (symbols, timeframes, chart types, indicator parameters), validated by the server before every
 * write. No market data, drawings, results or credentials are stored here.
 */
export const SAVED_CHARTS: Migration = {
  id: "012-saved-charts",
  description: "Per-user named saved charts (multi-chart layouts)",
  sql: `
CREATE TABLE IF NOT EXISTS saved_charts (
  user_id      BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chart_id     TEXT        NOT NULL CHECK (chart_id ~ '^c-[a-z0-9-]{1,46}$'),
  name         TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  setup        JSONB       NOT NULL,
  modified_at  BIGINT      NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chart_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_charts_user_name ON saved_charts (user_id, lower(name));
`,
};
