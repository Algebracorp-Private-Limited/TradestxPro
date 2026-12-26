/**
 * Phase 4 database migrations.
 *
 * Unlike `lib/schema.ts` (applied automatically by `db()`), these are NEVER applied by the
 * application. They are applied explicitly with `scripts/migrate.ts --apply` against a chosen
 * database, after review. Features that need these tables check for them and report
 * "not configured" when they are missing. Migrations are append-only: never edit an applied one.
 */
import { DEVELOPER_ACCOUNTS } from "./001-developer-accounts.ts";
import { INTELLIGENCE_CORE } from "./002-intelligence-core.ts";
import { MARKET_SCAN } from "./003-market-scan.ts";
import { FO_FUTURES } from "./004-fo-futures.ts";
import { TRADE_MONITORING } from "./005-trade-monitoring.ts";
import { ALERTS_NOTIFICATIONS } from "./006-alerts-notifications.ts";
import { PAPER_TRADING } from "./007-paper-trading.ts";
import { QUANT_SHADOW } from "./008-quant-shadow.ts";
import { SHARED_RATE_LIMITS } from "./009-shared-rate-limits.ts";
import { CHART_DRAWINGS } from "./010-chart-drawings.ts";
import { USER_STRATEGIES } from "./011-user-strategies.ts";
import { SAVED_CHARTS } from "./012-saved-charts.ts";
import { XCHART_HANDOFF } from "./013-xchart-handoff.ts";
import { CONTRACT_IDENTITY } from "./014-contract-identity.ts";
import { EQUITY_MARKET_DATA } from "./015-equity-market-data.ts";
import { MARKET_BREADTH } from "./016-market-breadth.ts";
import { RECOMMENDATION_ARCHIVE } from "./017-recommendation-archive.ts";
import { XALGO_ORDERS } from "./018-xalgo-orders.ts";
import { ARCHIVE_MULTI_ASSET } from "./019-archive-multi-asset.ts";
import { XI_DISCOVERY_JOBS } from "./020-xi-discovery-jobs.ts";
import { FO_HISTORY } from "./021-fo-history.ts";
import { DATA_BACKUPS } from "./022-data-backups.ts";
import { FLOW_MINUTES } from "./023-flow-minutes.ts";

export type Migration = { id: string; description: string; sql: string };

export const MIGRATIONS: Migration[] = [DEVELOPER_ACCOUNTS, INTELLIGENCE_CORE, MARKET_SCAN, FO_FUTURES, TRADE_MONITORING, ALERTS_NOTIFICATIONS, PAPER_TRADING, QUANT_SHADOW, SHARED_RATE_LIMITS, CHART_DRAWINGS, USER_STRATEGIES, SAVED_CHARTS, XCHART_HANDOFF, CONTRACT_IDENTITY, EQUITY_MARKET_DATA, MARKET_BREADTH, RECOMMENDATION_ARCHIVE, XALGO_ORDERS, ARCHIVE_MULTI_ASSET, XI_DISCOVERY_JOBS, FO_HISTORY, DATA_BACKUPS, FLOW_MINUTES];

/** Bookkeeping table for applied migrations. */
export const MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id          TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  checksum    TEXT NOT NULL,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);`;
