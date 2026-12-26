import type { Migration } from "./index.ts";

/**
 * Order flow recorded from the owner's broker live feed (Dhan first). The recorder (scripts/feed-recorder.ts, run on
 * the owner's own server) classifies each feed update and sends one row per instrument and minute:
 * - `cells`: [price, bid (sell-aggressor) volume, ask (buy-aggressor) volume, unknown-side volume] at tick resolution;
 * - `min_delta` / `max_delta`: the running delta's extremes inside the minute, so larger bars aggregate exactly;
 * - `matched` / `total`: volume tied to an update's last traded quantity vs the feed's total volume change (coverage).
 * Broker feeds send updates, not every trade, so the footprint built from these rows is labelled "broker ticks" with
 * its coverage. Entitlement: the owner's own broker session, shown to the owner only. `flow_recorder` keeps the
 * recorder's last heartbeat. Old minutes are pruned after FLOW_KEEP_DAYS; the raw day files stay on the owner's server.
 * Not applied by the application: apply with scripts/migrate.ts after owner review.
 */
export const FLOW_MINUTES: Migration = {
  id: "023-flow-minutes",
  description: "Order flow per instrument and minute from the owner's broker live feed, and the recorder heartbeat",
  sql: `
CREATE TABLE IF NOT EXISTS flow_minutes (
  series      TEXT        NOT NULL,
  source      TEXT        NOT NULL CHECK (source IN ('dhan-feed', 'icici-feed')),
  t0          BIGINT      NOT NULL CHECK (t0 % 60 = 0),
  o           DOUBLE PRECISION NOT NULL CHECK (o > 0),
  h           DOUBLE PRECISION NOT NULL,
  l           DOUBLE PRECISION NOT NULL,
  c           DOUBLE PRECISION NOT NULL,
  cells       JSONB       NOT NULL,
  min_delta   DOUBLE PRECISION NOT NULL,
  max_delta   DOUBLE PRECISION NOT NULL,
  events      INTEGER     NOT NULL CHECK (events >= 0),
  matched     DOUBLE PRECISION NOT NULL CHECK (matched >= 0),
  total       DOUBLE PRECISION NOT NULL CHECK (total >= matched),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (h >= l AND h >= o AND h >= c AND l <= o AND l <= c),
  PRIMARY KEY (series, source, t0)
);
CREATE INDEX IF NOT EXISTS flow_minutes_t0_idx ON flow_minutes (t0);
CREATE TABLE IF NOT EXISTS flow_recorder (
  source      TEXT        PRIMARY KEY CHECK (source IN ('dhan-feed', 'icici-feed')),
  seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  info        JSONB       NOT NULL DEFAULT '{}'::jsonb
);`,
};
