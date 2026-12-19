import type { Migration } from "./index.ts";

/**
 * XChart send-to integrations (Phase 4.1B addendum, S.06).
 *
 * - Durable alerts on chart sources: the `xchart_source` alert condition stores a declarative signal, pattern or
 *   consensus definition in `price_alerts.params` (validated by the server; no code), evaluated by the existing daily
 *   monitor on end-of-day candles. Needs migrations 005 and 006.
 * - Research archive of chart sources: the definition the user saved, with the server's end-of-day evaluation of it
 *   at save time (or the definition alone when it only runs on the chart). Rows belong to one user.
 * Not applied by the application: apply with scripts/migrate.ts after review.
 */
export const XCHART_HANDOFF: Migration = {
  id: "013-xchart-handoff",
  description: "XChart send-to: durable alerts on chart signals, patterns and consensus rules; chart research archive",
  sql: `
ALTER TABLE price_alerts DROP CONSTRAINT IF EXISTS price_alerts_condition_check;
ALTER TABLE price_alerts ADD CONSTRAINT price_alerts_condition_check CHECK (condition IN (
  'close_above', 'close_below', 'high_above', 'low_below', 'pct_change_above', 'pct_change_below',
  'rsi_above', 'rsi_below', 'cross_above_sma', 'cross_below_sma', 'cross_above_ema', 'cross_below_ema', 'volume_spike',
  'oi_change_pct_above', 'oi_change_pct_below', 'atm_iv_above', 'atm_iv_below', 'setup_signal', 'xchart_source'));

CREATE TABLE IF NOT EXISTS xchart_research_archive (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument  TEXT        NOT NULL,
  timeframe   TEXT        NOT NULL,
  label       TEXT        NOT NULL,
  source      JSONB       NOT NULL,
  snapshot    JSONB       NOT NULL,
  note        TEXT        NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS xchart_research_archive_user_idx ON xchart_research_archive (user_id, created_at DESC);
`,
};
