import type { Migration } from "./index.ts";

/**
 * Equity market data for the Market Intelligence terminal (WP2: MKT-05 Market Movers, MKT-09 Equity Market Watch).
 *
 * `equity_day_stats` holds, per NSE equity and session, the fields of NSE's public daily PR bundle that the raw
 * candles do not carry: previous close and 52-week high/low as NSE publishes them, traded value (turnover), number
 * of trades, market capitalisation, price-band (circuit) hits, whether the security is an exchange-traded fund (the
 * bundle's ETF list) and NSE's corporate-action indicator for the session (e.g. XB ex-bonus, XD ex-dividend). NSE's
 * previous close is not adjusted on an ex-date, so sessions with a price-changing action are flagged, not compared. `atr_ratio` is
 * derived by the snapshot build (ATR(14) against its own average of the previous 50 sessions). Kept for 90 days.
 * Not applied by the application: apply with scripts/migrate.ts after owner review. Without it the market pages
 * still work from the existing snapshot and show these fields as unavailable.
 */
export const EQUITY_MARKET_DATA: Migration = {
  id: "015-equity-market-data",
  description: "equity_day_stats: NSE PR bundle fields (prev close, turnover, trades, 52-week range, market cap, band hits, ETF flag, corporate-action indicator)",
  sql: `
CREATE TABLE IF NOT EXISTS equity_day_stats (
  symbol      TEXT             NOT NULL,
  d           DATE             NOT NULL,
  series      TEXT,
  prev_close  DOUBLE PRECISION,
  turnover    DOUBLE PRECISION,
  trades      DOUBLE PRECISION,
  high52      DOUBLE PRECISION,
  low52       DOUBLE PRECISION,
  mcap        DOUBLE PRECISION,
  band_hit    CHAR(1)          CHECK (band_hit IN ('U', 'L')),
  atr_ratio   DOUBLE PRECISION,
  is_etf      BOOLEAN          NOT NULL DEFAULT false,
  corp_ind    TEXT,
  PRIMARY KEY (symbol, d)
);
CREATE INDEX IF NOT EXISTS equity_day_stats_d ON equity_day_stats (d);
`,
};
