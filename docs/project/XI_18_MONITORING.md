# XI.18: Continuous monitoring and recovery

The monitor page is owner-only, at `/agent/xintelligence/monitor`. The state API is `GET /api/agent/xintelligence/monitor`. The tick is `GET /api/cron/xi-monitor` (needs the CRON_SECRET), and the worker is `scripts/xi-monitor-worker.mjs`.

## Audit

| Found | Decision |
|---|---|
| `/api/cron/agent`: a cron-job.org heartbeat each minute. The options rules (`lib/agent/rules.ts`: HOLD / TRAIL_SL / BOOK_PARTIAL / EXIT) and the equity holding monitor refresh prices and archive follow-ups. | Kept unchanged. XI.18 reads the prices they store and does not duplicate their archive events. |
| `lib/intelligence/monitoring/*`: user alerts, plan lifecycle, notifications. | Reused (`notify`). |
| NSE `TradingCalendar` (holidays, sessions). | Reused for the schedule. |
| Archive (XI.20) event kinds are a CHECK constraint. | The new actions are stored in monitor state and in notifications. Migration 018 became the XAlgo order store; the archive event kinds are added by **migration 019** (XI.25A.01, `lib/migrations/019-archive-multi-asset.ts`), which needs owner approval to apply. |

## Decision engine (`monitor-decision.ts`, pure)

There are 14 actions: ENTER, HOLD, ADD, TRAIL SL, PARTIAL EXIT, REDUCE, HEDGE, EXIT, REVERSAL WARNING, REVERSAL CONFIRMED, RE-ENTRY WATCH, WAIT, NO TRADE and DATA INTERRUPTED.

Severity levels:

| Level | Meaning |
|---|---|
| L1 | Early warning |
| L2 | Multiple evidence groups deteriorating |
| L3 | Confirmed invalidation |
| L4 | Emergency risk breach |

Precedence (the first match wins):
1. Stale or missing prices give **DATA INTERRUPTED**.
2. Hard risk acts at once, without waiting for indicators or AI:
   - a loss limit gives EXIT (L4);
   - an exposure breach gives REDUCE (L4);
   - a trade through the stop, even intrabar, gives EXIT (L3).
3. Targets: T2 gives EXIT, T1 gives PARTIAL EXIT, and after T1 the action is TRAIL SL.
4. Reversal evidence: the XI.06 groups (trend, momentum, structure, volume, patterns, derivatives, volatility) plus the market regime as breadth.
   - **L3 REVERSAL CONFIRMED:** 3 or more groups, or a structure break plus one more group, all on completed candles.
   - **L2:** 2 groups. The action is REDUCE in profit, otherwise REVERSAL WARNING with "do not add to a losing position".
   - **L1:** any single group, or provisional (intrabar) evidence only. An intrabar bar never confirms.
5. Otherwise HOLD. ADD applies only in profit with a separately qualified setup. HEDGE applies on event risk while in profit.

The engine never auto-reverses (`autoReverse: false`). RE-ENTRY WATCH only watches, and a new trade needs its own qualification. It never adds to a loser.

## Schedule (`monitor-schedule.ts`, NSE calendar)

| Task | When |
|---|---|
| Pre-market | 08:30–09:15 |
| Initial scan | after 09:20 |
| Wider market | every 15 min |
| Priority (position underlyings) | every 5 min |
| Positions | every minute |
| EOD review | after 15:35, catching up later the same day if missed |
| Crypto (Delta BTC/ETH, `XI_MONITOR_CRYPTO`) | every 5 min, around the clock |

Weekends and loaded holidays run only crypto. A failing task backs off for 1, 2, 4 … 30 minutes.

## Persistence and recovery

State lives in `agent_settings.settings.xiMonitor`, an existing table, so **no migration**. It holds:
- last runs, failures, backoff and the heartbeat;
- the scan cursor (pages of 8 instruments, so a long queue resumes where it stopped);
- evidence, the market context and decisions;
- the last 60 runs and the daily summaries, including no-position days and failed runs.

The tick:
- takes a database lock (overlaps are harmless);
- is bounded at 240 s, leaving the rest due for the next tick;
- notifies (in-app) on a changed action at L2 or above, or on EXIT, PARTIAL EXIT, REDUCE, REVERSAL CONFIRMED or DATA INTERRUPTED.

## Hosting (owner action)

Run the worker on an always-on host (for example, the Python engine's host):

```bash
XI_MONITOR_URL=https://www.tradestxpro.com CRON_SECRET=… node scripts/xi-monitor-worker.mjs
```

- It retries with backoff (5 s up to 5 min) and stops cleanly on SIGTERM.
- An external scheduler (cron-job.org) can call `/api/cron/xi-monitor` every minute as a fallback.
- It is not a Vercel cron: the Hobby plan allows only daily crons.
- The page shows worker health: ok within 3 min of the last heartbeat, warn within 15 min, down after that.

## Live check (local)

Ticks simulated on Monday 21 Dec 2026 with one temporary RELIANCE holding (since removed):

| Time (IST) | Ran | Duration |
|---|---|---|
| 09:30 | initial scan, wider, priority, positions, crypto | 2.8 s |
| 09:36 | priority, positions, crypto | 0.1 s |
| 15:40 | EOD and crypto | — |
| 15:41 | nothing due | — |

The holding was REVERSAL CONFIRMED (L3): trend, momentum, volume and structure all bearish on completed daily bars. One notification was sent and not repeated. The day summary was recorded.
