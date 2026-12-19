import type { Migration } from "./index.ts";

/**
 * Option and futures contract identity (Market & Option Screener WP1, OSC-01).
 *
 * `derivative_contracts` is keyed by (exchange, token). This adds the contract identity as a second unique key, so two
 * tokens can never describe the same contract: (exchange, underlying, expiry, strike, option_type), with NULL strike
 * and type (futures) compared as equal (PostgreSQL 15+). The real ICICI security master of 19 Dec 2026 has no
 * collisions (93,445 option contracts). The sync skips and counts any colliding row instead of failing.
 * `fo_contracts` already has the identity as its primary key.
 * Not applied by the application: apply with scripts/migrate.ts after owner review.
 */
export const CONTRACT_IDENTITY: Migration = {
  id: "014-contract-identity",
  description: "Unique contract identity on derivative_contracts (exchange, underlying, expiry, strike, option_type)",
  sql: `
CREATE UNIQUE INDEX IF NOT EXISTS derivative_contracts_identity_uq
  ON derivative_contracts (exchange, underlying, expiry, strike, option_type) NULLS NOT DISTINCT;
`,
};
