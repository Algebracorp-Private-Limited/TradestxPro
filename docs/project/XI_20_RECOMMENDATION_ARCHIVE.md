# XI.20 Immutable recommendation archive

Status: built and tested. **Not active in production until migration 017 is approved and applied.** Until then the
agents work exactly as before, and the archive page shows an amber "migration 017 not applied" notice.

## Why a new store

The audit before this phase found that nothing kept the original recommendation:

- `agent_settings.state.lastScanResult` is overwritten by every scan.
- `agent_positions.stop_loss` and `advice` are updated in place when the monitor trails a stop.
- Alerts are append-only text with no levels.

So XI.20 adds an append-only store. It does not replace those tables, which still drive the agents.

## Tables (migration `017-recommendation-archive`)

| Table | One row per | Never changes after insert |
|---|---|---|
| `agent_recommendations` | original recommendation (recommendation ID, parent ID, research date, agent, source, asset class, instrument, underlying, strategy and strategy version, horizon, action, entry, stop, targets, underlying stop, conviction, reason, original payload, data, indicator, risk and chart-annotation snapshots, market-data time, AI provider and model, mode) | yes |
| `agent_recommendation_events` | decision (event ID, recommendation ID, version 1…n, time, kind, previous and revised levels, previous and revised conviction, reason, indicator snapshot, market-data time, AI provider and model, notification status, execution status, position reference, fills, outcome, the event a correction corrects, details) | yes |
| `agent_research_runs` | scan run, including failed, expired, cancelled and no-opportunity runs | yes |

Event kinds: ORIGINAL, REAFFIRMED, HOLD, TRAIL_SL, PARTIAL_EXIT, EXIT, AI_REVIEW, POSITION_LOGGED, LEVELS_EDITED,
POSITION_CLOSED, NOT_TRIGGERED, EXPIRED, CANCELLED, FAILED, SUPERSEDED, CORRECTION.

### Immutability is enforced by the database

The trigger `txp_archive_immutable()` refuses every UPDATE and TRUNCATE on the three tables, and every DELETE except:

- a cascade from deleting the owning user (account deletion), and
- a session that runs `SET LOCAL txp.archive_purge = 'on'` for an authorised retention purge.

The application code only inserts (a test checks that `store.ts` contains no UPDATE or DELETE on these tables).
A version number is unique per recommendation, and events are added under a row lock, so two writers cannot both take
the same version.

## The five-event example from the programme

The test "the five-version example history" records exactly this, and the screenshot shows the result:

| v | Time | Decision | Levels |
|---|---|---|---|
| 1 | 09:35 | Original recommendation | entry 100, SL 90, T1 115, T2 125 |
| 2 | 10:05 | HOLD | — |
| 3 | 10:30 | PARTIAL EXIT | — |
| 4 | 10:45 | TRAIL SL | SL 90 → 108 |
| 5 | 11:15 | EXIT | — |

The recommendation row keeps entry 100, SL 90 and targets 115/125 after all five events. The page shows the latest
status and keeps the original levels beside it.

## Where records come from (agent hooks)

`lib/agent/archive/hooks.ts` is best effort: it never throws into the agent, and it does nothing while migration 017 is
missing. It caches readiness: true for the life of the process, false for five minutes.

| Agent action | Archived as |
|---|---|
| Options scan finished | one recommendation per rule signal (the picked contract and its levels) and per strategy idea at conviction 80 or more, each with its Telegram notification status; plus the run |
| Same setup seen again | REAFFIRMED (a new day, or a changed conviction), never a second recommendation |
| Different untriggered setup in the same slot | new recommendation whose parent is the old one; the old one gets SUPERSEDED |
| Scan failed, frozen feed, expired or cancelled | a run with that status (failed runs are deduplicated per 30 minutes) |
| Owner logs a position or buys a stock | POSITION_LOGGED linked to the matching open recommendation (or a new owner recommendation), with execution `owner_recorded` and the fill |
| Monitor changes its advice | HOLD, TRAIL_SL, PARTIAL_EXIT or EXIT with previous and revised levels |
| Claude reviews a position | AI_REVIEW with the model |
| Owner edits levels | LEVELS_EDITED |
| Position closed or stock sold | POSITION_CLOSED with exit price and outcome |
| Entry window passed with no position | NOT_TRIGGERED (intraday: same session; positional: 1 session; equity: 5 sessions); after the option's expiry: EXPIRED |
| Equity scan finished | one recommendation per BUY row |

Not archived: the dashboard's ad-hoc scans (`scanSymbols`), which are owner experiments, not agent recommendations.

## Execution honesty (archive rules 8 and 9)

- An untriggered idea is never a trade: it is "Not triggered" or "Expired" and is counted separately.
- Execution is `owner_recorded` for positions the owner typed in. They are not broker-verified fills and are labelled
  "owner-recorded (unverified)".
- `verified` (live) needs broker-confirmed fills, which cannot exist while live execution is disabled. The Live filter
  is therefore empty. `simulated` (paper) is reserved for paper fills.
- Win rate and average P&L use only closed recommendations with a recorded exit.
- Conviction is the strength of the setup, not a probability of profit.

## Corrections (rule 13)

`POST /api/agent/archive/correct` (owner only, `adminHandler`) adds a CORRECTION event with a reason, optionally the
event it corrects, a corrected exit price and outcome. The page shows the corrected result and marks it "corrected".
The original rows are unchanged. The correction stores the user ID, not the email.

A correction must agree with the recorded execution: a trade result (profit, loss, breakeven) or an exit price needs a
logged position that has been closed, and a logged trade cannot be corrected into a non-trade.

**Positions entered in error.** When the owner deletes an open position or holding (web delete, Telegram `/undo`),
the archive appends `POSITION_RETRACTED`. The mistaken `POSITION_LOGGED` and anything recorded for it stay in the
history, but the recommendation is no longer derived as triggered, counted as a trade, or protected from the
untriggered sweep. A recommendation that existed only because of that entry is cancelled. A closed position is history
and is never retracted. Owner edits from the web and from Telegram (`/sl`, `/target`) go through the same archived
helper and are recorded as `LEVELS_EDITED`.

## Archive interface: `/agent/archive` (owner only)

- Filters: calendar day, date range, asset class, instrument, strategy, horizon, original recommendation, final
  status, outcome (successful or unsuccessful) and mode (research only, owner-recorded, paper, live).
- Month calendar: green days have recommendations, blue days had research with no opportunity, red days had only
  failed runs.
- Unbiased performance cards over everything in scope, including untriggered ideas.
- Daily research summary, including no-opportunity and failed days.
- Each recommendation expands to its full chronology, its snapshots and an "Open XChart evidence" link.

### XChart evidence and historical replay (rule 12)

The link opens the chart with `ws=archive`, `rec=<id>` and `replayAt=<unix seconds of the recommendation>`. The
terminal starts replay at the last bar that had closed by then (a daily bar of the research day is still forming), so
nothing after the recommendation is visible until you step forward. During replay the XIntelligence overlays draw only
archived records made before the cursor's bar closed. The live position, last-scan and note overlays stay hidden.

The XI.03 overlays "Historical recommendations" and "Recommendation history" now read the archive:

- markers at each original recommendation and each later decision;
- the opened recommendation's original levels.

Premium levels are drawn only on the option contract's own chart; the index chart gets the underlying stop.

## Retention (rule 15)

Rows belong to the owner account and are deleted with it (cascade). Any other deletion is an explicit, reviewed purge:

```sql
BEGIN;
SET LOCAL txp.archive_purge = 'on';
DELETE FROM agent_recommendations WHERE user_id = $1 AND research_date < $2;  -- events cascade
DELETE FROM agent_research_runs WHERE user_id = $1 AND research_date < $2;
COMMIT;
```

A purge deletes only the rows in its date scope. `parent_id` (the recommendation a newer one superseded) is a plain
reference, not a cascading foreign key, so newer recommendations keep their full history and simply point at a purged
parent.

No automatic purge runs. The retention period is the owner's decision under the platform's privacy policy.

## Archive rules 1–15

| # | Rule | How |
|---|---|---|
| 1 | Organise by original research date | `research_date` (IST) on every row; the calendar and filters use it |
| 2 | Archive every trading day | every scheduled run is recorded |
| 3 | Preserve all follow-ups | append-only events with versions |
| 4 | Multi-day monitoring continues | events carry their own date; the recommendation keeps its original date |
| 5 | Cross-day updates link to the original | every event has the recommendation ID; supersession sets the parent ID |
| 6 | Keep closed, cancelled, failed and expired setups | terminal events; rows are never deleted |
| 7 | Record setups that never triggered | sweep adds NOT_TRIGGERED or EXPIRED |
| 8 | Untriggered is not completed | separate status, not counted in win rate |
| 9 | No "executed" without verified or simulated fills | execution status `owner_recorded` is labelled unverified; live stays empty |
| 10 | Never change entry or exit levels later | database triggers refuse UPDATE |
| 11 | Daily research summary | page table from runs and recommendations |
| 12 | Historical chart replay | `replayAt` link and archive overlays without look-ahead |
| 13 | Corrections only as new events | CORRECTION events through the owner API |
| 14 | Keep failed scans and no-opportunity days | `agent_research_runs` |
| 15 | Retention under security and privacy rules | owner-scoped rows, account-deletion cascade, explicit purge only |

## Owner actions

- Approve migration 017, then apply it with:
  `node --experimental-strip-types scripts/migrate.ts --database-url <url> --apply`.
  Do not paste the URL in chat.
- Nothing else is required: no new environment variables, providers or paid services.
