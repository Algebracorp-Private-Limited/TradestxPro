import type { Migration } from "./index.ts";

/**
 * User-defined strategies from the no-code builder (Phase 4.1B.21). One row per user and strategy; `spec` is the
 * declarative StrategySpec JSON, validated by the server before every write (no code is ever stored or executed).
 * Rows hold rule definitions written by the user; no market data, results or credentials.
 */
export const USER_STRATEGIES: Migration = {
  id: "011-user-strategies",
  description: "Per-user declarative strategies from the no-code strategy builder",
  sql: `
CREATE TABLE IF NOT EXISTS user_strategies (
  user_id      BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  strategy_id  TEXT        NOT NULL CHECK (strategy_id ~ '^u-[a-z0-9-]{1,46}$'),
  spec         JSONB       NOT NULL,
  modified_at  BIGINT      NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, strategy_id)
);
`,
};
