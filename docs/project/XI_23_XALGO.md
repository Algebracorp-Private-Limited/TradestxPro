# XI.23 XAlgo — private algorithmic trading infrastructure

Owner only. Not public, not part of any subscription, no third-party account execution. **Live order placement is not possible in this release.**

## Audit (before building)

| Existing | Used for |
|---|---|
| `lib/flags.ts` `LIVE_EXECUTION` (always false) | XAlgo reports it and ignores any env setting |
| `lib/brokers/*` (7 broker logins, vault, quotes, history) | Authentication, connectivity, quotes; credentials stay in the vault |
| Paper engine, migration 007 (`lib/intelligence/paper`) | Paper destination for XAlgo orders (no new simulator) |
| Strategy registry + XStrategy (XI.16) | Algorithm signals (no new strategy or backtest engine) |
| XRisk (XI.17) `portfolioState` | Step 3 inputs: holdings, realised P&L |
| `audit_logs` | Every XAlgo action (`xalgo.*`) |
| `agent_settings` JSONB | Config, controls, algorithms (no migration needed) |

## New

- `lib/xalgo/core.ts` (pure): 5 modes, 17 control-centre sections, sanitised risk config, emergency controls, order state machine, deterministic client order ids, broker-event application with partial fills, reconciliation, 18 pre-trade checks, the nine-step pipeline.
- `lib/xalgo/broker.ts`: one adapter interface, capability table for Dhan, ICICI, Kotak, Zerodha, Upstox, Angel and Fyers; live adapters throw `LiveExecutionDisabled`; `SimBroker` for tests (acks, partial fills, rejections, timeouts).
- `lib/xalgo/dhan-readonly.ts`: GET-only `/v2/fundlimit`, `/v2/positions`, `/v2/holdings`, `/v2/orders`.
- `lib/xalgo/server.ts`: state, signal submission, paper routing, owner authorisation, paper reconciliation, cancel-pending workflow, algorithm runs, audit trail.
- Migration `018-xalgo-orders` (**not applied in production; needs owner approval**): `xalgo_orders` with `UNIQUE (user_id, client_order_id)`, `CHECK (live = false)`, `mode IN ('paper','assisted')`, `filled_qty <= qty`; `xalgo_order_events` append-only.
- API: `GET/POST /api/agent/xalgo` (owner); `POST /api/emergency/xalgo` (bearer `XALGO_EMERGENCY_SECRET`, stop only).
- Page `/agent/xalgo` with 17 sections; nav "XAlgo (private)"; admin hub entry.

## Order workflow

1. Validated research signal → 2. strategy rules (approved strategy, instrument and asset-class allowlists) → 3. independent XRisk and limit checks (quantity, value, capital/allocation, risk at stop, daily and weekly loss, open positions, correlated exposure, margin, data freshness, rate limit, trading hours, expiry, events) → 4. mode, owner authorisation, emergency controls, duplicates, order store → 5. block and record the reason → 6. OMS (paper or approval queue only) → 7. permitted adapter (paper engine) → 8. reconcile → 9. monitoring resumes.

- Modes 4 (private autonomous) and 5 (public) always block at step 4.
- Assisted proposals wait for the owner; an authorised proposal is re-checked and then recorded as BLOCKED because live execution is disabled.
- Idempotency: client order id = hash(signal, strategy, instrument, side, qty, mode), checked in code and by the database unique key.
- Unknown states (timeouts) are reconciled against the broker book; an order the broker does not know is left for investigation and never resubmitted.

## Emergency controls

Pause algorithms, block new orders, block additional exposure, disable live capability (already off), stop everything: immediate. Releasing needs the owner's password again. Cancelling pending orders is a separate confirmed workflow; positions are never closed automatically. All actions audited.

## Limitations

- Paper routing covers NSE cash equities; F&O and crypto XAlgo signals are recorded and blocked.
- Margin is not available in simulation (the check passes only outside private autonomous mode).
- Event-calendar flags come from the signal; there is no event feed.
- Algorithms run on demand from the page; scheduling them is future work (would reuse the XI.18 worker).
- Read-only Dhan sync needs the daily Dhan login.

## Owner actions

- Approve and apply migration 018.
- Optionally set `XALGO_EMERGENCY_SECRET` (24+ characters) for the out-of-band stop.
- Live execution needs separate authorisation, broker/exchange approvals and a new release.
