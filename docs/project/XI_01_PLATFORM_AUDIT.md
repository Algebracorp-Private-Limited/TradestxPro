# XI.01 — Platform audit and Options Agent repair

Audit date: 2026-12-23 (repository `main` at ca203f6). This is the first stage of the XI.01–XI.25 programme. The audit
comes before any new development, as the programme requires. "Verified in code" means the behaviour was read in the
source and covered by tests. Production state can't be read from the development environment: no production
database, Vercel dashboard or broker sessions. Where that matters, an item says **owner check**, and the new
Agent Health tab now shows the live answer.

## 1. Options Agent: why the recommendation page was empty

**Confirmed root cause: the threshold for showing research was the same as the threshold for qualifying a recommendation.**

| Step | Threshold | Source |
|---|---|---|
| Rule engine proposes a contract (BUY) | \|bias score\| ≥ 22 | `lib/agent/engine.ts` `buildPlan(…, threshold = 22)` |
| Conviction without a Claude review | round(\|bias\| × 1.25 × 0.9) | `lib/agent/scanplan.ts` `conviction()` |
| Idea listed after a scan ("Conviction 80+ ideas") | conviction ≥ 80 | `IDEA_MIN_CONVICTION` |
| Telegram trade alert | conviction ≥ owner setting (default 85) | `settings.telegram.minConviction` |

- **Rules only.** A signal needs |bias| ≥ 71 to reach conviction 80. The bias score is built from:
  - EMA, VWAP and RSI: up to 48 points
  - PCR: 15
  - Near-ATM OI change: 15
  - Call/put side: 12
  - OI support and resistance: 6
  - Max pain (positional only): 6

  So only near-perfect agreement of every input reaches 80.
- **With Claude.** A TAKE at confidence c gives 0.5 × rule + 0.5 × c. At c = 80 the bias still has to be ≥ 64.
- **Without a review.** Claude reviews at most "Max Claude reviews per scan" (default 5). Every other signal is rules only.

The result was that most scans produced real research: signals, levels and Claude reviews. The page still said
"None at conviction 80 or above", without saying what had been found or why it didn't qualify. That research was
only visible as the raw table under *Alerts & setup → Last scan*.

**Repair in this PR. No standard was lowered.**

- `lib/agent/research.ts` keeps three thresholds apart:
  - research visibility: every analysed instrument is shown;
  - qualification: conviction 80, unchanged;
  - notification: the owner's Telegram setting, unchanged.
- Every scan row now gets one of four tiers, with its reason and the conditions it still lacks:
  - **Qualified**: conviction 80+ with a priced contract, or a defined-risk strategy whose own conviction is 80+.
  - **Awaiting confirmation**: a rule signal below 80, or a Claude WAIT.
  - **Developing (watchlist)**: |bias| 15–21.
  - **Rejected**: data error, no edge, no liquid contract, past the cutoff, or a Claude AVOID.
- `lib/agent/service.ts` records each row's stage, its rule strength, the chain timestamp and the broker. Rows stored
  before this change are still classified, from their existing fields.
- *Last scan* shows the tier counts above the ideas. Each tier opens a table: bias, strength, conviction, reason and
  what is still needed.

## 2. Agent Health dashboard

There is a new **Agent health** tab on `/agent`, served by `GET /api/agent/health`. It uses the same gate as every
agent API: admins only, and only while `ACTIONABLE_RECOMMENDATIONS` is on. It always describes the agent owner's
account, because scheduled scans and monitoring run for the owner. It shows:

- **Scheduler**: last heartbeat, last completed scan, next scheduled scan.
- **Research**: instruments selected, analysed and failed; the four tiers; rejection reasons with counts;
  opportunities awaiting confirmation; qualified recommendations.
- **Connections and data**: broker connectivity (the owner's ICICI or Dhan session and its expiry), AI model status,
  the last chain retrieval time. The broker response carries no exchange quote time, so real market-data freshness is shown as unknown, never estimated.
- **Monitoring**: open positions and their last check, the market session from the NSE calendar, the flag and the
  owner configuration.
- **Administrator action required**: a list built from the problems above.

The page is never silently empty. With no scan, it says why: agents off, scheduler never called, scans stopped,
or market closed.

**Scheduler.** `/api/cron/agent` now records a heartbeat on every authorised call:

- outside market hours;
- on weekends;
- when the flag is off.

So "the scheduler is not calling" can be told apart from "the market is closed". Market hours now come from the
shared NSE trading calendar (`agentWindow`, `lib/agent/scanplan.ts`) instead of a hard-coded weekday check. No NSE
holiday list is loaded, so a weekday holiday is reported as *unverified*. The existing frozen-spot guard still stops
alerts on such a day.

## 3. Verification of the fifteen items

| # | Item | Status | Evidence / what remains |
|---|---|---|---|
| 1 | Dhan and ICICI authentication | Verified in code; **owner check** for live sessions | `lib/brokers/adapters.ts` (icici, dhan, kotak, zerodha, upstox, fyers, angel), `lib/brokers/store.ts` (status, expiry, last error). Sessions expire daily; Agent Health shows the current state. |
| 2 | Market-data availability and permissions | Verified in code | Live chains and candles come from the **owner's own** broker session (`entitlement: user-broker-session`). `/api/health` reports server market data `not_connected`; there is no shared feed. Redistribution rights are not assumed. |
| 3 | Live option chain | Verified in code; **owner check** | `loadChain` in `lib/agent/service.ts`; failures now appear as *Rejected: data or broker error*, with the broker's message. |
| 4 | Historical candles | Verified in code | `getBars` (`lib/chart-data.ts`), broker preference Dhan → ICICI → others. |
| 5 | Futures data | Partial | Live futures via broker quotes. End-of-day `fo_futures` needs **migration 004** (not applied). |
| 6 | Claude connectivity | Verified in code; **owner check** | `ANTHROPIC_API_KEY`; refusal, rate-limit and auth errors are returned, never invented. Multi-provider client exists (`lib/intelligence/ai-providers`: anthropic, openai, gemini). |
| 7 | External scheduler | **Repaired visibility**; **owner check** | The Vercel Hobby plan's daily crons only run instruments and EOD jobs (`vercel.json`). The agent needs cron-job.org every minute. A heartbeat is now recorded on every authorised call. |
| 8 | Agent owner configuration | Verified in code | `AGENT_OWNER_EMAIL`, else the first `ADMIN_EMAILS` entry (`ownerUserId`). Shown in Agent Health. |
| 9 | Database migrations | Verified | Agent tables are in `lib/schema.ts` (auto-applied). Migrations 004, 008, 009, 013, 014, 015 and 016 await owner approval. |
| 10 | Scan persistence | Partial | Only the **last** scan is stored (`agent_settings.state.lastScanResult`). No history or archive. XI.20 needs append-only recommendation tables (a new migration). |
| 11 | Recommendation thresholds | **Repaired** | Section 1. |
| 12 | Scan universe | Verified in code | Indices plus every F&O stock by NSE industry (NIFTY 500 file), up to 120 symbols, 6 per scheduler minute (`lib/agent/universe.ts`, `scanplan.ts`). Not hard-coded. |
| 13 | Trading calendar and timings | **Repaired** | NSE calendar for weekends and hours. Holiday list not loaded (no licensed source configured), reported as unverified. Intraday cutoff 14:30, square-off 15:10. |
| 14 | `ACTIONABLE_RECOMMENDATIONS` | Verified | `TXP_FLAG_ACTIONABLE_RECOMMENDATIONS`, default **off**. Every agent API and the scheduler require it (`tests/feature-gates.test.ts`). `LIVE_EXECUTION` can never be enabled (`lib/flags.ts`). |
| 15 | Recommendation and alert filters | Verified, unchanged | Ideas ≥ 80; Telegram ≥ owner setting (default 85); repeat window; quiet mode; frozen-spot guard; intraday cutoff. |

## 4. Inventory

### Existing and working

- Options Agent:
  - chain metrics, technicals, bias, contract choice, plan and trade maths;
  - Claude review;
  - position monitor (stop, trail, targets, time exits);
  - Telegram commands;
  - any-contract buy/sell analyser.
- Equity Agent (`lib/agent/equity`): analysis, holdings monitor, Claude research.
- AI Intelligence (`/ai-intelligence`): equity, investment, market scan, monitor, option chain, paper, strategy,
  TradeVision, workspace.
- XChart SDK and XChart Pro: 203 indicators (195 working in the browser audit) and 169 drawing tools (150 working);
  OptionVision, XGamma, XInterest, XVolume, flow, replay, strategy builder, consensus, signals, auto-draw. See
  `/admin/chart-reference`.
- XScript (`lib/xscript`): sandboxed scripting with no broker access.
- Strategy library and tester (`lib/intelligence/strategy`, `lib/xchart-pro/strategy`), paper-trading engine
  (`lib/intelligence/paper`), risk sizing and costs (`lib/intelligence/risk`).
- Market dashboard (WP1/WP2): overview, indices, sectors, movers, breadth, heatmap, equity watch, option chain,
  option screener.
- Admin hub (`/admin`): chart reference, readiness, algo waitlist, Options Agent.

### Partially implemented

- **Python quant engine** (`services/quant-engine`): built and tested, but not hosted. 114 pattern detectors and the
  higher-order Greeks need it.
- **Futures intelligence** (`lib/intelligence/futures`): end-of-day data needs migration 004.
- **Fundamentals** (`lib/intelligence/fundamentals`): import-only dataset. There is no licensed feed, so investment
  analysis says INSUFFICIENT DATA without an import.
- **Crypto**: Delta Exchange India public candles and tickers on charts. No crypto agent.
- **Monitoring** (`lib/intelligence/monitoring`): conditions, lifecycle and alerts exist. Continuous monitoring
  depends on the external per-minute scheduler, not a persistent worker.
- **Subscriptions**: `users.plan` (trial) is stored and displayed. No entitlement enforcement was found for
  ordinary features.

### Missing

- XIntelligence orchestrator and specialist agents (XI.04)
- Commodity and forex agents (XI.11, XI.12). MCX instruments are catalogued; no commodity research.
- Opportunity Centre page (XI.19)
- Immutable recommendation archive (XI.20)
- Chat SDK: no chat integration exists in the repository (XI.21)
- Agent performance journal (XI.22)
- XAlgo control centre and order management. Only the algo waitlist page exists (XI.23).
- Regulatory and compliance control panel (XI.24)
- Optional recommendation overlays on XChart (XI.03)
- Persistent background worker (XI.18)

### Needed repair (beyond this PR)

- Scan history is overwritten every scan (item 10).
- Monitoring and scans stop if the external scheduler stops; there is no worker.
- No holiday list.
- Conviction calibration (XI.17 asks for calibration from historical validation and paper trading before any
  threshold change).

## 5. Data dependencies

| Need | Source today | Gap |
|---|---|---|
| Live quotes, chains, depth, intraday candles | Owner's broker session (ICICI, Dhan) | Expires daily; per-user; no redistribution right assumed |
| End-of-day equity, F&O, indices | NSE bhavcopy / PR bundle (EOD job) | NSE redistribution terms unconfirmed (owner) |
| EOD futures | `fo_futures` | Migration 004 |
| Option per-contract history (IV rank, OI momentum) | None (newest session only) | New history table (migration) |
| Fundamentals | Imported dataset only | Licensed provider |
| News, earnings, corporate actions, economic calendar | None licensed | Licensed provider (MKT-18–21) |
| Commodities, forex | Instrument catalogue only | Broker market-data entitlement (MCX/CDS) or a licensed feed |
| Crypto | Delta Exchange India public market data | On-chain, funding and liquidations need a verified source |
| Higher-order Greeks, 114 patterns | Python engine | Hosting and migrations 008/009 |

## 6. Regulatory dependencies

- Actionable research stays owner-only behind `ACTIONABLE_RECOMMENDATIONS`, which is off by default.
- Public actionable research and personalised advice remain **disabled**. They need SEBI Research Analyst and
  Investment Adviser registration; NISM certification is not registration.
- `LIVE_EXECUTION` is hard-wired off in `lib/flags.ts`.
- Public XAlgo, black-box strategies and third-party account execution are not implemented and must stay disabled.
  They need algo-provider empanelment, broker arrangements and strategy approval.
- Crypto and forex services need a separate legal review. Securities approvals don't cover them.

## 7. Proposed next stage (for owner approval)

Stage 1 continues with:

- **XI.02**: a unified market-data capability matrix, building on `lib/xchart-pro/data-capability.ts`;
- **XI.03**: optional XIntelligence overlays on XChart, all off by default and persisted per user and workspace;
- **XI.20**: the append-only recommendation archive. It is prerequisite infrastructure for XI.18–XI.22, so it's
  proposed early, as a migration for approval.
