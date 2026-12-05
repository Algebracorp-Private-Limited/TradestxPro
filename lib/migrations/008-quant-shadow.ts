import type { Migration } from "./index.ts";

/**
 * Quant engine shadow-validation register (4.1A.2.6): one row per production comparison between the
 * app's TypeScript calculation (authoritative) and the Python engine's, or per failed engine call.
 * Holds calculation metadata only: no user ids, no prices from a user's broker session.
 */
export const QUANT_SHADOW: Migration = {
  id: "008-quant-shadow",
  description: "Quant engine shadow-validation observations (TypeScript vs Python on production inputs)",
  sql: `
CREATE TABLE IF NOT EXISTS quant_shadow_observations (
  id              BIGSERIAL PRIMARY KEY,
  observed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  session_d       DATE        NOT NULL,
  market_phase    TEXT        NOT NULL CHECK (market_phase IN ('pre-open', 'opening', 'session', 'closing', 'after-close', 'closed-day')),
  op              TEXT        NOT NULL,
  symbol          TEXT,
  timeframe       TEXT,
  outcome         TEXT        NOT NULL CHECK (outcome IN ('agreed', 'mismatch', 'engine-error', 'timeout')),
  compared        INTEGER     NOT NULL DEFAULT 0,
  max_diff        DOUBLE PRECISION,
  tolerance       DOUBLE PRECISION NOT NULL,
  ts_ms           DOUBLE PRECISION,
  py_ms           DOUBLE PRECISION,
  error_code      TEXT,
  missing_bars    INTEGER     NOT NULL DEFAULT 0,
  conditions      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  engine_revision TEXT
);
CREATE INDEX IF NOT EXISTS quant_shadow_time_idx ON quant_shadow_observations (observed_at DESC);
CREATE INDEX IF NOT EXISTS quant_shadow_op_idx ON quant_shadow_observations (op, outcome);
`,
};
