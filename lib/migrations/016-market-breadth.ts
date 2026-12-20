import type { Migration } from "./index.ts";

/**
 * Daily market breadth history for the Market Intelligence terminal (WP2: MKT-07 Market Breadth).
 *
 * `market_breadth_daily` holds, per calculation universe ("MARKET" or an NSE index key) and session, the number of
 * members that advanced, declined or were unchanged against their previous-session close, the number left out
 * because of a price-changing corporate action, and the number compared. `membership` fingerprints the membership
the row was computed with (the index's constituent list, or the ETF list left out of the market), so a stored history
is used only while the membership is unchanged and is recomputed in full when a list is refreshed. The end-of-day job computes it from the
 * stored candles (one shared calculation, `lib/market/breadth.ts`), so the advance/decline line and the McClellan
 * Oscillator are read rather than recomputed on every request. Not applied by the application: apply with
 * scripts/migrate.ts after owner review. Without it the breadth page computes the history on request (slower).
 */
export const MARKET_BREADTH: Migration = {
  id: "016-market-breadth",
  description: "market_breadth_daily: advances, declines, unchanged and corporate-action exclusions per universe and session",
  sql: `
CREATE TABLE IF NOT EXISTS market_breadth_daily (
  universe     TEXT        NOT NULL,
  d            DATE        NOT NULL,
  advances     INTEGER     NOT NULL,
  declines     INTEGER     NOT NULL,
  unchanged    INTEGER     NOT NULL,
  excluded     INTEGER     NOT NULL,
  compared     INTEGER     NOT NULL,
  membership   TEXT        NOT NULL,
  computed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (universe, d),
  CHECK (advances >= 0 AND declines >= 0 AND unchanged >= 0 AND excluded >= 0),
  CHECK (compared = advances + declines + unchanged)
);
`,
};
