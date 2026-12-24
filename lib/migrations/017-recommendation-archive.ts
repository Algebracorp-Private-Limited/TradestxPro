import type { Migration } from "./index.ts";

/**
 * XI.20 Immutable recommendation archive.
 *
 * - `agent_recommendations`: one row per initial recommendation (the agent's research ideas, and positions or holdings
 *   the owner logged without one). The row is the ORIGINAL recommendation: it is never updated.
 * - `agent_recommendation_events`: the append-only history of every later decision (HOLD, TRAIL SL, PARTIAL EXIT,
 *   EXIT, AI reviews, positions logged and closed, untriggered or expired setups, corrections, outcomes), each linked to
 *   the original recommendation ID with its own version number.
 * - `agent_research_runs`: every scan run, including failed, expired and cancelled runs and runs that found nothing, so
 *   no-opportunity days are archived too.
 *
 * Immutability is enforced in the database: UPDATE and TRUNCATE are refused on all three tables, and DELETE is refused
 * unless it cascades from deleting the owning user (account deletion / retention) or the session sets
 * `txp.archive_purge = 'on'` for an authorised retention purge. Corrections are new CORRECTION events.
 * Not applied by the application: apply with scripts/migrate.ts after review.
 */
export const RECOMMENDATION_ARCHIVE: Migration = {
  id: "017-recommendation-archive",
  description: "XI.20 immutable recommendation archive: original recommendations, append-only decision events, research runs",
  sql: `
CREATE TABLE IF NOT EXISTS agent_recommendations (
  id                 BIGSERIAL PRIMARY KEY,
  user_id            BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The recommendation this one superseded. A plain reference, not a foreign key: a retention purge of an old
  -- recommendation must never cascade to newer ones outside the purge's scope (they keep their full history).
  parent_id          BIGINT,
  research_date      DATE        NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  agent              TEXT        NOT NULL CHECK (agent IN ('options', 'equity')),
  source             TEXT        NOT NULL CHECK (source IN ('scan_signal', 'scan_strategy', 'scan_equity', 'owner_position', 'owner_holding')),
  dedupe_key         TEXT        NOT NULL,
  asset_class        TEXT        NOT NULL CHECK (asset_class IN ('equity', 'option', 'option_strategy', 'future', 'commodity', 'forex', 'crypto')),
  instrument         TEXT        NOT NULL,
  underlying         TEXT        NOT NULL,
  strategy           TEXT        NOT NULL,
  strategy_version   TEXT        NOT NULL,
  horizon            TEXT        NOT NULL,
  action             TEXT        NOT NULL,
  entry              DOUBLE PRECISION,
  stop_loss          DOUBLE PRECISION,
  targets            JSONB       NOT NULL DEFAULT '[]'::jsonb,
  underlying_stop    DOUBLE PRECISION,
  conviction         INTEGER,
  reason             TEXT        NOT NULL,
  original           JSONB       NOT NULL,
  data_snapshot      JSONB       NOT NULL,
  indicator_snapshot JSONB,
  risk               JSONB,
  chart_snapshot     JSONB,
  market_data_at     TIMESTAMPTZ,
  ai_provider        TEXT,
  ai_model           TEXT,
  mode               TEXT        NOT NULL DEFAULT 'research' CHECK (mode IN ('research', 'paper', 'live'))
);
CREATE INDEX IF NOT EXISTS agent_recommendations_user_date ON agent_recommendations (user_id, research_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS agent_recommendations_user_key ON agent_recommendations (user_id, dedupe_key, id DESC);
CREATE INDEX IF NOT EXISTS agent_recommendations_user_underlying ON agent_recommendations (user_id, underlying, id DESC);
CREATE INDEX IF NOT EXISTS agent_recommendations_parent ON agent_recommendations (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS agent_recommendation_events (
  id                 BIGSERIAL PRIMARY KEY,
  rec_id             BIGINT      NOT NULL REFERENCES agent_recommendations(id) ON DELETE CASCADE,
  user_id            BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version            INTEGER     NOT NULL CHECK (version >= 1),
  at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  event_date         DATE        NOT NULL,
  kind               TEXT        NOT NULL CHECK (kind IN ('ORIGINAL', 'REAFFIRMED', 'HOLD', 'TRAIL_SL', 'PARTIAL_EXIT', 'EXIT', 'AI_REVIEW',
                       'POSITION_LOGGED', 'POSITION_RETRACTED', 'LEVELS_EDITED', 'POSITION_CLOSED', 'NOT_TRIGGERED', 'EXPIRED', 'CANCELLED', 'FAILED',
                       'SUPERSEDED', 'CORRECTION')),
  prev_levels        JSONB,
  new_levels         JSONB,
  prev_conviction    INTEGER,
  new_conviction     INTEGER,
  reason             TEXT        NOT NULL,
  indicator_snapshot JSONB,
  market_data_at     TIMESTAMPTZ,
  ai_provider        TEXT,
  ai_model           TEXT,
  notification_status TEXT       CHECK (notification_status IN ('sent', 'not_sent', 'failed', 'disabled')),
  execution_status   TEXT        NOT NULL DEFAULT 'none' CHECK (execution_status IN ('none', 'owner_recorded', 'simulated', 'verified')),
  position_ref       TEXT,
  fills              JSONB,
  outcome            TEXT        CHECK (outcome IN ('profit', 'loss', 'breakeven', 'not_triggered', 'expired', 'cancelled', 'failed')),
  corrects_event_id  BIGINT      REFERENCES agent_recommendation_events(id) ON DELETE CASCADE,
  details            JSONB,
  UNIQUE (rec_id, version)
);
CREATE INDEX IF NOT EXISTS agent_recommendation_events_user_date ON agent_recommendation_events (user_id, event_date DESC);
CREATE INDEX IF NOT EXISTS agent_recommendation_events_position ON agent_recommendation_events (user_id, position_ref) WHERE position_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS agent_research_runs (
  id                 BIGSERIAL PRIMARY KEY,
  user_id            BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  research_date      DATE        NOT NULL,
  at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  agent              TEXT        NOT NULL CHECK (agent IN ('options', 'equity')),
  status             TEXT        NOT NULL CHECK (status IN ('completed', 'failed', 'expired', 'cancelled')),
  scheduled          BOOLEAN     NOT NULL,
  total              INTEGER     NOT NULL DEFAULT 0,
  analysed           INTEGER     NOT NULL DEFAULT 0,
  errors             INTEGER     NOT NULL DEFAULT 0,
  signals            INTEGER     NOT NULL DEFAULT 0,
  recommendations    INTEGER     NOT NULL DEFAULT 0,
  note               TEXT        NOT NULL DEFAULT '',
  summary            JSONB       NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS agent_research_runs_user_date ON agent_research_runs (user_id, research_date DESC, id DESC);

CREATE OR REPLACE FUNCTION txp_archive_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (pg_trigger_depth() > 1 OR COALESCE(current_setting('txp.archive_purge', true), '') = 'on') THEN
    RETURN OLD; -- cascade from deleting the user, or an authorised retention purge
  END IF;
  RAISE EXCEPTION 'recommendation archive is append-only: % on % is not allowed (record a CORRECTION event instead)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;

DROP TRIGGER IF EXISTS agent_recommendations_immutable ON agent_recommendations;
CREATE TRIGGER agent_recommendations_immutable BEFORE UPDATE OR DELETE ON agent_recommendations FOR EACH ROW EXECUTE FUNCTION txp_archive_immutable();
DROP TRIGGER IF EXISTS agent_recommendations_no_truncate ON agent_recommendations;
CREATE TRIGGER agent_recommendations_no_truncate BEFORE TRUNCATE ON agent_recommendations FOR EACH STATEMENT EXECUTE FUNCTION txp_archive_immutable();
DROP TRIGGER IF EXISTS agent_recommendation_events_immutable ON agent_recommendation_events;
CREATE TRIGGER agent_recommendation_events_immutable BEFORE UPDATE OR DELETE ON agent_recommendation_events FOR EACH ROW EXECUTE FUNCTION txp_archive_immutable();
DROP TRIGGER IF EXISTS agent_recommendation_events_no_truncate ON agent_recommendation_events;
CREATE TRIGGER agent_recommendation_events_no_truncate BEFORE TRUNCATE ON agent_recommendation_events FOR EACH STATEMENT EXECUTE FUNCTION txp_archive_immutable();
DROP TRIGGER IF EXISTS agent_research_runs_immutable ON agent_research_runs;
CREATE TRIGGER agent_research_runs_immutable BEFORE UPDATE OR DELETE ON agent_research_runs FOR EACH ROW EXECUTE FUNCTION txp_archive_immutable();
DROP TRIGGER IF EXISTS agent_research_runs_no_truncate ON agent_research_runs;
CREATE TRIGGER agent_research_runs_no_truncate BEFORE TRUNCATE ON agent_research_runs FOR EACH STATEMENT EXECUTE FUNCTION txp_archive_immutable();
`,
};
