import type { Migration } from "./index.ts";

/**
 * XI.23 XAlgo order management store (owner only; simulation and paper only in this release).
 *
 * - `xalgo_orders`: one row per order with its current state. `(user_id, client_order_id)` is UNIQUE, so the same
 *   signal can never create a second order (idempotency in the database, not only in code). `live` is CHECKed false:
 *   no live order can be stored in this release.
 * - `xalgo_order_events`: the append-only state history of every order (UPDATE, DELETE and TRUNCATE refused except the
 *   cascade from deleting the owning user).
 * Control and configuration live in agent_settings; actions are audited in the existing audit_logs.
 * Not applied by the application: apply with scripts/migrate.ts after the owner's review.
 */
export const XALGO_ORDERS: Migration = {
  id: "018-xalgo-orders",
  description: "XAlgo orders (idempotent, simulation/paper only) and their append-only events",
  sql: `
CREATE TABLE IF NOT EXISTS xalgo_orders (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_order_id  TEXT        NOT NULL,
  signal_id        TEXT        NOT NULL,
  mode             TEXT        NOT NULL CHECK (mode IN ('paper', 'assisted')),
  live             BOOLEAN     NOT NULL DEFAULT false CHECK (live = false),
  strategy         TEXT        NOT NULL,
  instrument       TEXT        NOT NULL,
  asset_class      TEXT        NOT NULL,
  side             TEXT        NOT NULL CHECK (side IN ('BUY', 'SELL')),
  qty              INTEGER     NOT NULL CHECK (qty > 0),
  order_type       TEXT        NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT')),
  limit_price      DOUBLE PRECISION,
  stop_loss        DOUBLE PRECISION,
  target           DOUBLE PRECISION,
  ref_price        DOUBLE PRECISION,
  ref_price_at     TIMESTAMPTZ,
  state            TEXT        NOT NULL,
  filled_qty       INTEGER     NOT NULL DEFAULT 0 CHECK (filled_qty >= 0 AND filled_qty <= qty),
  avg_fill_price   DOUBLE PRECISION,
  broker           TEXT        NOT NULL,
  broker_order_id  TEXT,
  paper_order_id   BIGINT,
  pipeline         JSONB       NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_order_id)
);
CREATE INDEX IF NOT EXISTS xalgo_orders_user_idx ON xalgo_orders (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS xalgo_order_events (
  id         BIGSERIAL PRIMARY KEY,
  order_id   BIGINT      NOT NULL REFERENCES xalgo_orders(id) ON DELETE CASCADE,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  state      TEXT        NOT NULL,
  note       TEXT        NOT NULL,
  actor      TEXT        NOT NULL
);
CREATE INDEX IF NOT EXISTS xalgo_order_events_order_idx ON xalgo_order_events (order_id, id);

CREATE OR REPLACE FUNCTION txp_xalgo_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'xalgo_order_events is append-only: % is not allowed', TG_OP;
END $$;
DROP TRIGGER IF EXISTS xalgo_order_events_immutable ON xalgo_order_events;
CREATE TRIGGER xalgo_order_events_immutable BEFORE UPDATE OR DELETE ON xalgo_order_events FOR EACH ROW EXECUTE FUNCTION txp_xalgo_events_immutable();
DROP TRIGGER IF EXISTS xalgo_order_events_no_truncate ON xalgo_order_events;
CREATE TRIGGER xalgo_order_events_no_truncate BEFORE TRUNCATE ON xalgo_order_events FOR EACH STATEMENT EXECUTE FUNCTION txp_xalgo_events_immutable();`,
};
