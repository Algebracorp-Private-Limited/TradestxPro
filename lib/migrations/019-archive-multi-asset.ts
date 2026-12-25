import type { Migration } from "./index.ts";

/**
 * XI.25A.01 Recommendation archive for every agent and the autonomous pipeline. Widens migration 017 without editing it.
 *
 * - `agent`: adds futures, commodity, forex, crypto and investment (017 allowed options and equity only, so the other
 *   specialist agents could not archive anything).
 * - `source`: adds xi_discovery (the autonomous discovery pipeline) and xi_monitor (follow-ups from the XI.18 monitor).
 * - Event `kind`: adds the XI.18 monitor actions (ADD, REDUCE, HEDGE, the reversal states, RE-ENTRY WATCH, WAIT,
 *   NO TRADE, DATA INTERRUPTED) and the lifecycle facts ENTRY_TRIGGERED, TARGET_HIT and STOP_HIT. The XI.18 document
 *   said this "would need migration 018"; 018 became the XAlgo order store, so it is done here.
 * - A UNIQUE index on (user, research date, dedupe key): the same recommendation can be stored once per day, enforced
 *   by the database and not only by the store's transaction. (017 is new in production, so no duplicates exist.)
 * Immutability is unchanged: the 017 triggers still refuse UPDATE, DELETE and TRUNCATE of rows.
 */
const AGENTS = "'options', 'equity', 'futures', 'commodity', 'forex', 'crypto', 'investment'";
export const ARCHIVE_MULTI_ASSET: Migration = {
  id: "019-archive-multi-asset",
  description: "Archive for every agent and the autonomous pipeline: wider agent/source/event-kind checks, once-a-day uniqueness",
  sql: `
ALTER TABLE agent_recommendations DROP CONSTRAINT IF EXISTS agent_recommendations_agent_check;
ALTER TABLE agent_recommendations ADD CONSTRAINT agent_recommendations_agent_check CHECK (agent IN (${AGENTS}));
ALTER TABLE agent_recommendations DROP CONSTRAINT IF EXISTS agent_recommendations_source_check;
ALTER TABLE agent_recommendations ADD CONSTRAINT agent_recommendations_source_check CHECK (source IN (
  'scan_signal', 'scan_strategy', 'scan_equity', 'owner_position', 'owner_holding', 'xi_discovery', 'xi_monitor'));
ALTER TABLE agent_research_runs DROP CONSTRAINT IF EXISTS agent_research_runs_agent_check;
ALTER TABLE agent_research_runs ADD CONSTRAINT agent_research_runs_agent_check CHECK (agent IN (${AGENTS}));
ALTER TABLE agent_recommendation_events DROP CONSTRAINT IF EXISTS agent_recommendation_events_kind_check;
ALTER TABLE agent_recommendation_events ADD CONSTRAINT agent_recommendation_events_kind_check CHECK (kind IN (
  'ORIGINAL', 'REAFFIRMED', 'HOLD', 'TRAIL_SL', 'PARTIAL_EXIT', 'EXIT', 'AI_REVIEW',
  'POSITION_LOGGED', 'POSITION_RETRACTED', 'LEVELS_EDITED', 'POSITION_CLOSED', 'NOT_TRIGGERED', 'EXPIRED', 'CANCELLED', 'FAILED',
  'SUPERSEDED', 'CORRECTION',
  'ADD', 'REDUCE', 'HEDGE', 'REVERSAL_WARNING', 'REVERSAL_CONFIRMED', 'RE_ENTRY_WATCH', 'WAIT', 'NO_TRADE', 'DATA_INTERRUPTED',
  'ENTRY_TRIGGERED', 'TARGET_HIT', 'STOP_HIT'));
CREATE UNIQUE INDEX IF NOT EXISTS agent_recommendations_once_per_day ON agent_recommendations (user_id, research_date, dedupe_key);
`,
};
