# XI.25 Testing and production acceptance

Programme status at the end of XI.01–XI.25. **Live execution is disabled throughout** (`isEnabled("LIVE_EXECUTION")` is always false; `xalgo_orders` has `CHECK (live = false)`; every live broker adapter refuses to trade).

## Stages

| Stage | Packages | Status | Documents |
|---|---|---|---|
| 1 Repair and consolidate | XI.01–XI.03 | Merged | XI_01_PLATFORM_AUDIT, XI_02_DATA_CAPABILITY_MATRIX, XI_03_XCHART_ARCHITECTURE |
| 2 Autonomous intelligence | XI.04–XI.15 | Merged | XI_04 … XI_15 |
| 3 Strategies and recommendation management | XI.16–XI.20 | Merged | XI_16 … XI_20 |
| 4 Chat and performance | XI.21–XI.22 | In review (stacked PRs) | XI_21_CHAT, XI_22_PERFORMANCE_JOURNAL |
| 5 Private XAlgo | XI.23 | In review | XI_23_XALGO |
| 6 Compliance and readiness | XI.24–XI.25 | In review | XI_24_COMPLIANCE, this document |

The register `lib/xi-acceptance.ts` lists the stages and the evidence for every mandatory test. `tests/xi-acceptance.test.ts` fails if a category, a test file or a named test disappears.

## Mandatory tests → evidence

| # | Mandatory test | Evidence (file — test name) |
|---|---|---|
| 1 | Unit tests | `indicators.test.ts` — “RSI matches Wilder reference values”<br>`xalgo.test.ts` — “order state machine: partial fills accumulate”<br>`compliance.test.ts` — “feature gates match the specification exactly” |
| 2 | Integration tests | `readiness.test.ts` — “readiness: live checks against a database”<br>`recommendation-archive.test.ts` — “multi-day idea keeps its original ID”<br>`app-browser-signed-in.test.ts` — “user isolation: one user's watchlists are invisible to another” |
| 3 | Regression tests | `agent-reconciliation.test.ts` — “RSI is a neutral 50 when prices do not move”<br>`feature-gates.test.ts` — “gates: defaults: only demos and analytics are on; live execution can never be enabled” |
| 4 | Database migration tests | `recommendation-archive.test.ts` — “migration 017 is registered and the archive is detected”<br>`xalgo.test.ts` — “migration 018: unique client order id, live orders impossible, append-only events”<br>`readiness.test.ts` — “readiness: live checks against a database” |
| 5 | Owner-only authorization tests | `app-browser-signed-in.test.ts` — “admin-only pages: the admin sees them, a signed-in non-admin gets a 404”<br>`feature-gates.test.ts` — “gates: agents are admin-only AND need ACTIONABLE_RECOMMENDATIONS”<br>`compliance.test.ts` — “authorisation is enforced at all eight layers” |
| 6 | User entitlement tests | `compliance.test.ts` — “subscriptions: plans change ordinary features only”<br>`quant-integration-failures.test.ts` — “unentitled user and withdrawn calculation: blocked before any request” |
| 7 | Chart overlay preference tests | `xintel-overlays.test.ts` — “the 15 overlays from the programme exist and are all OFF by default”<br>`xintel-overlays.test.ts` — “overlay preferences belong to the signed-in admin; records to the agent owner” |
| 8 | Technical indicator consistency tests | `agent-reconciliation.test.ts` — “Options Agent indicators are lib/ta's”<br>`indicators.test.ts` — “RSI matches Wilder reference values” |
| 9 | Chart pattern tests | `xchart-pro-patterns.test.ts` — “head and shoulders: top, inverse and invalid”<br>`xchart-pro-patterns.test.ts` — “XABCD classification is invariant under price translation” |
| 10 | Greeks calculation tests | `xi-options.test.ts` — “Greeks are per unit, per lot and per position”<br>`xchart-pro-greek-exposure.test.ts` — “vanna and charm closed forms match central differences” |
| 11 | Payoff calculation tests | `xi-options.test.ts` — “scenarios reprice up, down, IV and decay, and the payoff separates expiry from today” |
| 12 | Futures calculation tests | `xi-futures.test.ts` — “basis expansion and contraction compare with the previous session's basis”<br>`xi-futures.test.ts` — “every expiry gets its own row, and rollover is the share of OI beyond the near month” |
| 13 | Historical replay tests | `xchart-pro-xreplay.test.ts` — “causality: a strategy replayed to bar k closes exactly the trades the full run closed by bar k”<br>`xintel-overlays.test.ts` — “replay draws only archived records made before the cursor” |
| 14 | No-repainting tests | `xchart-pro-auto-draw.test.ts` — “no future-bar leakage: output at bar i is identical with and without the bars after i (no repaint)” |
| 15 | No-look-ahead-bias tests | `intelligence-monitoring.test.ts` — “backtest: no look-ahead (results on a prefix are unchanged by later bars)”<br>`xchart-pro-xreplay.test.ts` — “OI cut-off: weekly bars only take sessions before the next bar” |
| 16 | Missing-data tests | `quant-integration-failures.test.ts` — “missing data: a leg without implied volatility or a series too short is refused”<br>`xi-xrisk.test.ts` — “missing inputs are unavailable, never assumed to pass” |
| 17 | Stale-data tests | `xi-monitor.test.ts` — “stale data interrupts; hard risk acts first”<br>`xi-mtf.test.ts` — “blocked data never qualifies a direction: stale bars withhold the verdict”<br>`xalgo.test.ts` — “pipeline: a clean signal goes to paper” |
| 18 | Duplicate recommendation tests | `recommendation-archive.test.ts` — “same idea re-affirmed (not duplicated)” |
| 19 | Immutable recommendation history tests | `recommendation-archive.test.ts` — “the database refuses UPDATE, DELETE and TRUNCATE”<br>`recommendation-archive.test.ts` — “the spec's example history: five separately recorded versions; the original never changes” |
| 20 | Cross-day monitoring tests | `recommendation-archive.test.ts` — “multi-day idea keeps its original ID”<br>`xi-monitor.test.ts` — “the schedule follows the NSE session; crypto runs on weekends; missed daily tasks catch up” |
| 21 | AI provider outage tests | `xi-ai-review.test.ts` — “unavailable providers leave the rules-based review in place”<br>`quant-integration-failures.test.ts` — “circuit breaker: after repeated transient failures the engine is not called” |
| 22 | Broker disconnection tests | `xalgo.test.ts` — “broker disconnection: the order becomes UNKNOWN after one attempt and is never retried” |
| 23 | Scheduler failure tests | `xi-monitor.test.ts` — “missed daily tasks catch up”<br>`cron-auth.test.ts` — “cron: without a configured secret, spend-capable routes fail closed” |
| 24 | Worker restart tests | `xalgo.test.ts` — “worker restart: orders reloaded from the store resume by reconciliation”<br>`xi-monitor.test.ts` — “backoff, health and the cron route's secret” |
| 25 | Order idempotency tests using simulation | `xalgo.test.ts` — “idempotency: the same signal yields the same client order id”<br>`xalgo.test.ts` — “migration 018: unique client order id” |
| 26 | Partial-fill reconciliation tests using simulation | `xalgo.test.ts` — “simulated broker: timeout → UNKNOWN → reconcile takes the broker's state; never resubmits”<br>`xalgo.test.ts` — “order state machine: partial fills accumulate” |
| 27 | Paper trading tests | `intelligence-paper.test.ts` — “paper trading: orders fill on later sessions”<br>`intelligence-paper.test.ts` — “position accounting: averaging, partial close, flip” |
| 28 | Risk-limit tests | `xi-xrisk.test.ts` — “hard limits block”<br>`xalgo.test.ts` — “pipeline: a clean signal goes to paper; every failed rule blocks with a recorded reason” |
| 29 | Emergency control tests | `xalgo.test.ts` — “emergency controls: stop actions are safe, releases are not”<br>`xalgo.test.ts` — “out-of-band emergency endpoint: bearer secret, constant-time, stop only” |
| 30 | Security tests | `xalgo.test.ts` — “security: XAlgo never reaches a broker order endpoint”<br>`intelligence-safety.test.ts` — “facts sent to AI providers contain market analysis only”<br>`app-browser-signed-in.test.ts` — “expired, unknown and tampered sessions are sent to /login” |
| 31 | Mobile interface tests | `app-browser-signed-in.test.ts` — “mobile and desktop: owner and admin pages render without script errors or horizontal overflow”<br>*Runs at 390×844 in Chromium, Firefox and WebKit in the app-browser CI job.* |
| 32 | Desktop interface tests | `app-browser-signed-in.test.ts` — “mobile and desktop: owner and admin pages render”<br>`app-browser-signed-in.test.ts` — “analytics pages render for a signed-in user without script errors” |

### Added in XI.25

- **Broker disconnection:** `submitToAdapter` makes one attempt. A connectivity failure leaves the order UNKNOWN and it is never retried; a live adapter's refusal REJECTS it.
- **Worker restart:** orders reloaded from the store are reconciled against the broker book and never resubmitted.
- **Mobile and desktop interface:** owner and admin pages at 390×844 and 1440×900, with no script errors and no horizontal overflow. Runs in Chromium, Firefox and WebKit in the app-browser CI job.
  - The new test found two real overflows on mobile: the compliance enforcement table and the XIntelligence agents table. Both are fixed.

### Defects found during acceptance (fixed in this PR)

| Defect | Where | Effect before the fix | Fix |
|---|---|---|---|
| POST body read twice | XI.17 xrisk (already in production), XI.21 chat, XI.22 journal, XI.23 XAlgo, XI.24 compliance routes | `userHandler`/`adminHandler` already parse `req.json()`, so a second read gets nothing. Every POST action on these routes had an empty body: the chat said "Ask a question.", XRisk saves and XAlgo/compliance actions were refused. | Routes use the handler's `body`. A new test rejects any handler route that calls `req.json()`. |
| Light-theme inversion | Compliance and XAlgo forms; a few stat tiles | `bg-white` and `text-ink` are remapped by the light theme, so inputs were black and some figures nearly invisible. | Theme tokens `bg-panel` and coloured text. |
| Mobile overflow | Compliance enforcement table (193 px), XIntelligence agents table (329 px) | Horizontal page scroll at 390 px | Stacked list and scroll container |
| Floating watchlist button | Every page under 1280 px | Covered the chat's Ask button | Bottom padding on the content and form |

The earlier end-to-end checks called the server functions directly, not the HTTP routes, which is why the body defect was missed. XI.25 adds HTTP-level checks of each POST route against a production build.

## Operational readiness

| Item | State | Owner action |
|---|---|---|
| Migrations 004, 008–018 | Code merged or in review; production application needs approval | Approve and run `scripts/migrate.ts --apply` |
| CRON_SECRET + cron-job.org (`/api/cron/xi-monitor` every minute) or hosting `scripts/xi-monitor-worker.mjs` | Not configured | Configure |
| ANTHROPIC_API_KEY (and other AI providers) | Not set: AI review is off, the rules-based review is used | Optional |
| Python quant engine hosting | Not hosted: TS-only mode | Optional |
| Daily broker login (Dhan) | Manual | Daily |
| MCX and CDS data sources | None: commodity and forex agents say so | Decide on a provider |
| XALGO_EMERGENCY_SECRET | Optional out-of-band stop | Optional |
| NSE redistribution terms; crypto and RBI legal review | Open | Legal |

## Regulatory dependencies

All public regulated functions stay disabled (see XI_24_COMPLIANCE): public actionable research, personalised advice, public XAlgo, black-box subscriptions and third-party execution. Private owner live execution is *disabled pending separate authorisation*. NISM certification is not a SEBI registration. Activation needs verified registrations, an audited request and a reviewed release.
