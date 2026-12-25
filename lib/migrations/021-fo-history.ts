import type { Migration } from "./index.ts";

/**
 * DATA-003 / DATA-004: daily per-contract F&O history from the official NSE F&O bhavcopy.
 *
 * `fo_contracts` and `fo_futures` keep only the newest session (screener tables). These keep one row per contract per
 * session, so option premium charts, open-interest history, implied-volatility history and futures rollover can be
 * read from stored end-of-day data without a broker session. Only observed values are stored (open, high, low,
 * close, settlement, underlying price, OI, volume, turnover). Implied volatility and Greeks are derived on read with
 * a named model version and are never stored as if observed.
 *
 * Storage: the option table is about 26,000 rows (about 5 MB with its index) per session. Everything is kept by
 * default (owner's choice); FO_HISTORY_SESSIONS=N keeps only the newest N option sessions. Futures history (about
 * 650 rows per session) is kept in full.
 * Not applied by the application: apply with scripts/migrate.ts after owner review.
 */
export const FO_HISTORY: Migration = {
  id: "021-fo-history",
  description: "Daily per-contract NSE option and futures history (OHLC, settlement, OI, volume) from the F&O bhavcopy",
  sql: `
CREATE TABLE IF NOT EXISTS fo_option_history (
  d             DATE             NOT NULL,
  underlying    TEXT             NOT NULL,
  inst          TEXT             NOT NULL CHECK (inst IN ('IDO', 'STO')),
  expiry        DATE             NOT NULL,
  strike        DOUBLE PRECISION NOT NULL,
  opt           TEXT             NOT NULL CHECK (opt IN ('CE', 'PE')),
  open          DOUBLE PRECISION,
  high          DOUBLE PRECISION,
  low           DOUBLE PRECISION,
  close         DOUBLE PRECISION NOT NULL,
  settle        DOUBLE PRECISION,
  prev_close    DOUBLE PRECISION,
  underlying_px DOUBLE PRECISION,
  oi_qty        DOUBLE PRECISION NOT NULL,
  oi_chg_qty    DOUBLE PRECISION NOT NULL,
  contracts     DOUBLE PRECISION NOT NULL,
  turnover      DOUBLE PRECISION,
  lot           DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (underlying, expiry, strike, opt, d)
);
CREATE INDEX IF NOT EXISTS fo_option_history_d ON fo_option_history (d);

CREATE TABLE IF NOT EXISTS fo_future_history (
  d             DATE             NOT NULL,
  underlying    TEXT             NOT NULL,
  inst          TEXT             NOT NULL CHECK (inst IN ('IDF', 'STF')),
  expiry        DATE             NOT NULL,
  open          DOUBLE PRECISION,
  high          DOUBLE PRECISION,
  low           DOUBLE PRECISION,
  close         DOUBLE PRECISION NOT NULL,
  settle        DOUBLE PRECISION,
  prev_close    DOUBLE PRECISION,
  underlying_px DOUBLE PRECISION,
  oi_qty        DOUBLE PRECISION NOT NULL,
  oi_chg_qty    DOUBLE PRECISION NOT NULL,
  contracts     DOUBLE PRECISION NOT NULL,
  turnover      DOUBLE PRECISION,
  lot           DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (underlying, expiry, d)
);
CREATE INDEX IF NOT EXISTS fo_future_history_d ON fo_future_history (d);
`,
};
