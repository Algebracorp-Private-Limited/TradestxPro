/**
 * XI.25 testing and production acceptance register (pure data). Every mandatory test category from the XI programme
 * points at named tests in this repository; tests/xi-acceptance.test.ts fails if any file or test name disappears, so
 * the register cannot drift into claiming coverage that does not exist.
 */
export type Evidence = { file: string; test: string };
export type Mandatory = { id: string; label: string; evidence: Evidence[]; note?: string };

const e = (file: string, test: string): Evidence => ({ file: `tests/${file}`, test });

export const MANDATORY_TESTS: Mandatory[] = [
  { id: "unit", label: "Unit tests", evidence: [e("indicators.test.ts", "RSI matches Wilder reference values"), e("xalgo.test.ts", "order state machine: partial fills accumulate"), e("compliance.test.ts", "feature gates match the specification exactly")] },
  { id: "integration", label: "Integration tests", evidence: [e("readiness.test.ts", "readiness: live checks against a database"), e("recommendation-archive.test.ts", "multi-day idea keeps its original ID"), e("app-browser-signed-in.test.ts", "user isolation: one user's watchlists are invisible to another")] },
  { id: "regression", label: "Regression tests", evidence: [e("agent-reconciliation.test.ts", "RSI is a neutral 50 when prices do not move"), e("feature-gates.test.ts", "gates: defaults: only demos and analytics are on; live execution can never be enabled")] },
  { id: "migration", label: "Database migration tests", evidence: [e("recommendation-archive.test.ts", "migration 017 is registered and the archive is detected"), e("xalgo.test.ts", "migration 018: unique client order id, live orders impossible, append-only events"), e("readiness.test.ts", "readiness: live checks against a database")] },
  { id: "owner_auth", label: "Owner-only authorization tests", evidence: [e("app-browser-signed-in.test.ts", "admin-only pages: the admin sees them, a signed-in non-admin gets a 404"), e("feature-gates.test.ts", "gates: agents are admin-only AND need ACTIONABLE_RECOMMENDATIONS"), e("compliance.test.ts", "authorisation is enforced at all eight layers")] },
  { id: "entitlement", label: "User entitlement tests", evidence: [e("compliance.test.ts", "subscriptions: plans change ordinary features only"), e("quant-integration-failures.test.ts", "unentitled user and withdrawn calculation: blocked before any request")] },
  { id: "overlay_prefs", label: "Chart overlay preference tests", evidence: [e("xintel-overlays.test.ts", "the 15 overlays from the programme exist and are all OFF by default"), e("xintel-overlays.test.ts", "overlay preferences belong to the signed-in admin; records to the agent owner")] },
  { id: "indicators", label: "Technical indicator consistency tests", evidence: [e("agent-reconciliation.test.ts", "Options Agent indicators are lib/ta's"), e("indicators.test.ts", "RSI matches Wilder reference values")] },
  { id: "patterns", label: "Chart pattern tests", evidence: [e("xchart-pro-patterns.test.ts", "head and shoulders: top, inverse and invalid"), e("xchart-pro-patterns.test.ts", "XABCD classification is invariant under price translation")] },
  { id: "greeks", label: "Greeks calculation tests", evidence: [e("xi-options.test.ts", "Greeks are per unit, per lot and per position"), e("xchart-pro-greek-exposure.test.ts", "vanna and charm closed forms match central differences")] },
  { id: "payoff", label: "Payoff calculation tests", evidence: [e("xi-options.test.ts", "scenarios reprice up, down, IV and decay, and the payoff separates expiry from today")] },
  { id: "futures", label: "Futures calculation tests", evidence: [e("xi-futures.test.ts", "basis expansion and contraction compare with the previous session's basis"), e("xi-futures.test.ts", "every expiry gets its own row, and rollover is the share of OI beyond the near month")] },
  { id: "replay", label: "Historical replay tests", evidence: [e("xchart-pro-xreplay.test.ts", "causality: a strategy replayed to bar k closes exactly the trades the full run closed by bar k"), e("xintel-overlays.test.ts", "replay draws only archived records made before the cursor")] },
  { id: "no_repaint", label: "No-repainting tests", evidence: [e("xchart-pro-auto-draw.test.ts", "no future-bar leakage: output at bar i is identical with and without the bars after i (no repaint)")] },
  { id: "no_lookahead", label: "No-look-ahead-bias tests", evidence: [e("intelligence-monitoring.test.ts", "backtest: no look-ahead (results on a prefix are unchanged by later bars)"), e("xchart-pro-xreplay.test.ts", "OI cut-off: weekly bars only take sessions before the next bar")] },
  { id: "missing_data", label: "Missing-data tests", evidence: [e("quant-integration-failures.test.ts", "missing data: a leg without implied volatility or a series too short is refused"), e("xi-xrisk.test.ts", "missing inputs are unavailable, never assumed to pass")] },
  { id: "stale_data", label: "Stale-data tests", evidence: [e("xi-monitor.test.ts", "stale data interrupts; hard risk acts first"), e("xi-mtf.test.ts", "blocked data never qualifies a direction: stale bars withhold the verdict"), e("xalgo.test.ts", "pipeline: a clean signal goes to paper")] },
  { id: "duplicate_rec", label: "Duplicate recommendation tests", evidence: [e("recommendation-archive.test.ts", "same idea re-affirmed (not duplicated)")] },
  { id: "immutable", label: "Immutable recommendation history tests", evidence: [e("recommendation-archive.test.ts", "the database refuses UPDATE, DELETE and TRUNCATE"), e("recommendation-archive.test.ts", "the spec's example history: five separately recorded versions; the original never changes")] },
  { id: "cross_day", label: "Cross-day monitoring tests", evidence: [e("recommendation-archive.test.ts", "multi-day idea keeps its original ID"), e("xi-monitor.test.ts", "the schedule follows the NSE session; crypto runs on weekends; missed daily tasks catch up")] },
  { id: "ai_outage", label: "AI provider outage tests", evidence: [e("xi-ai-review.test.ts", "unavailable providers leave the rules-based review in place"), e("quant-integration-failures.test.ts", "circuit breaker: after repeated transient failures the engine is not called")] },
  { id: "broker_disconnect", label: "Broker disconnection tests", evidence: [e("xalgo.test.ts", "broker disconnection: the order becomes UNKNOWN after one attempt and is never retried")] },
  { id: "scheduler_failure", label: "Scheduler failure tests", evidence: [e("xi-monitor.test.ts", "missed daily tasks catch up"), e("cron-auth.test.ts", "cron: without a configured secret, spend-capable routes fail closed")] },
  { id: "worker_restart", label: "Worker restart tests", evidence: [e("xalgo.test.ts", "worker restart: orders reloaded from the store resume by reconciliation"), e("xi-monitor.test.ts", "backoff, health and the cron route's secret")] },
  { id: "idempotency", label: "Order idempotency tests using simulation", evidence: [e("xalgo.test.ts", "idempotency: the same signal yields the same client order id"), e("xalgo.test.ts", "migration 018: unique client order id")] },
  { id: "partial_fill", label: "Partial-fill reconciliation tests using simulation", evidence: [e("xalgo.test.ts", "simulated broker: timeout → UNKNOWN → reconcile takes the broker's state; never resubmits"), e("xalgo.test.ts", "order state machine: partial fills accumulate")] },
  { id: "paper", label: "Paper trading tests", evidence: [e("intelligence-paper.test.ts", "paper trading: orders fill on later sessions"), e("intelligence-paper.test.ts", "position accounting: averaging, partial close, flip")] },
  { id: "risk_limits", label: "Risk-limit tests", evidence: [e("xi-xrisk.test.ts", "hard limits block"), e("xalgo.test.ts", "pipeline: a clean signal goes to paper; every failed rule blocks with a recorded reason")] },
  { id: "emergency", label: "Emergency control tests", evidence: [e("xalgo.test.ts", "emergency controls: stop actions are safe, releases are not"), e("xalgo.test.ts", "out-of-band emergency endpoint: bearer secret, constant-time, stop only")] },
  { id: "security", label: "Security tests", evidence: [e("xalgo.test.ts", "security: XAlgo never reaches a broker order endpoint"), e("intelligence-safety.test.ts", "facts sent to AI providers contain market analysis only"), e("app-browser-signed-in.test.ts", "expired, unknown and tampered sessions are sent to /login")] },
  { id: "mobile", label: "Mobile interface tests", evidence: [e("app-browser-signed-in.test.ts", "mobile and desktop: owner and admin pages render without script errors or horizontal overflow")], note: "Runs at 390×844 in Chromium, Firefox and WebKit in the app-browser CI job." },
  { id: "desktop", label: "Desktop interface tests", evidence: [e("app-browser-signed-in.test.ts", "mobile and desktop: owner and admin pages render"), e("app-browser-signed-in.test.ts", "analytics pages render for a signed-in user without script errors")] },
];

export const STAGES = [
  { stage: 1, name: "Repair and consolidate", packages: ["XI.01", "XI.02", "XI.03"], docs: ["XI_01_PLATFORM_AUDIT", "XI_02_DATA_CAPABILITY_MATRIX", "XI_03_XCHART_ARCHITECTURE"] },
  { stage: 2, name: "Autonomous intelligence", packages: ["XI.04", "XI.05", "XI.06", "XI.07", "XI.08", "XI.09", "XI.10", "XI.11", "XI.12", "XI.13", "XI.14", "XI.15"], docs: ["XI_04_MULTI_AGENT_ARCHITECTURE", "XI_05_MARKET_INTELLIGENCE", "XI_06_MULTI_TIMEFRAME", "XI_07_FUNDAMENTALS", "XI_08_EQUITY", "XI_09_FUTURES", "XI_10_OPTIONS", "XI_11_COMMODITY", "XI_12_FOREX", "XI_13_CRYPTO", "XI_14_CROSS_ASSET", "XI_15_MULTI_AI"] },
  { stage: 3, name: "Strategies and recommendation management", packages: ["XI.16", "XI.17", "XI.18", "XI.19", "XI.20"], docs: ["XI_16_XSTRATEGY", "XI_17_SCORING_XRISK", "XI_18_MONITORING", "XI_19_OPPORTUNITY_CENTRE", "XI_20_RECOMMENDATION_ARCHIVE"] },
  { stage: 4, name: "Chat and performance", packages: ["XI.21", "XI.22"], docs: ["XI_21_CHAT", "XI_22_PERFORMANCE_JOURNAL"] },
  { stage: 5, name: "Private XAlgo", packages: ["XI.23"], docs: ["XI_23_XALGO"] },
  { stage: 6, name: "Compliance and readiness", packages: ["XI.24", "XI.25"], docs: ["XI_24_COMPLIANCE", "XI_25_ACCEPTANCE"] },
] as const;
