# Market Intelligence PRO and Option Screener PRO: initial repository audit (WP1)

Audit date: 19 Dec 2026, on `main` after PR #127.

The MKT-xx and OSC-xx ids sit under the Phase 4.1 master register (`MASTER_COMPLETION_REGISTER.md`,
234 requirements). B.01–B.70 are unchanged. Status vocabulary: **confirmed defect** (reproduced against
code and real data) or **proposed improvement** (a capability gap, not a fault).

Real public files used for tracing: the NSE F&O bhavcopy for 18 Dec 2026 and the ICICI security master of
19 Dec 2026. They were analysed in a scratch area and are not committed.

## 1. `main`
Clean at the PR #127 merge commit. There are no open PRs, so XChart PRO work is not interrupted.

## 2. Pending PRs
None open.

## 3. Market routes and components
- **Pages:**
  - `/markets` (indices, every NSE/BSE equity, plus an `AiAnalysis` block);
  - `/markets/indices` (index components);
  - `/screener` (stock screener);
  - `/instrument/[exchange]/…`;
  - `/derivatives/[underlying]`.
- **APIs:** `/api/markets/{overview,ticker,constituents,index-catalog,instruments,index-components,indices}`.
- **Proposed:** the MKT-xx workstreams (movers, breadth, sectors, news) are for WP2 and later.

## 4. Option Screener routes and components
- **Pages:**
  - `/options` (chain, `components/options/options-terminal.tsx`);
  - `/options/screener` (`components/options/option-screener.tsx`);
  - `/options/strategies`;
  - `/ai-intelligence/option-chain`.
- **APIs:**
  - `/api/options/{chain,screener,underlyings,depth,activity}`;
  - `/api/intelligence/options/{analyze,compare}`;
  - `/api/intelligence/option-chain/analyze`.
- **Confirmed:** the screener's underlying field is free text, with no list or search of the 218 stock
  underlyings (OSC-02).
- **Confirmed:** row identity is ambiguous (see §8).

## 5. Instrument-master ingestion
- The ICICI public security master goes to `instruments` and `derivative_contracts` (`lib/instruments.ts`,
  `lib/instrument-map.ts`). The sync is atomic (delete and reinsert in one transaction), and expired
  contracts are dropped by IST date.
- **Confirmed:** the hand-written `INDEX_SYMBOLS` maps `NIF150` to `NIFTYFPI150`, but NSE's ticker is
  `NIFTYFPI` (1,157 contracts).
- **Confirmed:** `INDEX_UNDERLYINGS` (master.ts) is a hand-written list that omits NIFTYFPI, although the
  settlement test also checks `instrument_type` (`…IDX`), which covers it.

## 6. Broker security-id mappings
- `derivative_contracts.token` is the exchange token. The Dhan, Angel and ICICI chain adapters
  (`lib/options/chain.ts`) resolve by underlying, expiry and token.
- In the real master there are 0 identity collisions across tokens and 0 underlyings listed on both NFO
  and BFO.
- **Proposed:** a unique index on (exchange, underlying, expiry, strike, option_type), as migration 014.
  It is not applied and needs owner approval.

## 7. Option expiry handling
- Expiries come from the data (bhavcopy `XpryDt`, master `ExpiryDate`), never generated, and no expiry
  weekday is hardcoded. In the real file `XpryDt` equals `FininstrmActlXpryDt` on every row.
- **Confirmed:**
  - the screener shows "Nearest" / "Next" without the date they resolve to;
  - expired contracts are not excluded when the stored session is behind today;
  - there is no expires-today state.

## 8. Duplicate option contracts
- Root cause traced end to end. See `OPTION_DUPLICATE_ROOT_CAUSE_REPORT.md`.
- The rows are distinct contracts in different expiries, and the expiry appears only in muted secondary
  text: 40% of the top 300 rows share a main line with another row.
- No duplicate exists in the source, the table or the API.

## 9. Server-side filtering and pagination
- **Confirmed:** the SQL truncates to the top 20,000 rows by contracts before applying moneyness, build-up,
  % change, OI-change and IV filters and sorting in memory. The real session has 26,057 contracts, so
  totals and OI sorts are incomplete.
- There is no pagination; the response is capped at 500 rows.
- To be fixed in WP1 PR 3 (OSC-05). **Resolved in WP1 PR 3:** every filter and non-IV sort now runs in SQL with an exact total and offset/limit paging (see `OPTION_SCREENER_PERFORMANCE_REPORT.md`).

## 10. Option-chain APIs
- `/api/options/chain`: broker-first (Dhan, Angel, ICICI), with an EOD OI fallback from `fo_contracts` and a
  10-second per-user cache.
- Strikes come from listed contracts (`derivative_contracts`); none are generated.
- **Proposed:** a paired, server-side, broker-independent EOD chain for users without a broker (OSC-04,
  PR 3). **Resolved in WP1 PR 3** (`OPTION_CHAIN_EOD.md`).

## 11. Caching and live updates
- The chain has an in-process cache (10 s, 300 entries).
- EOD files load through `runEod` with a lease lock.
- The screener has no cache and recomputes on every request.
- Live data reaches a user only from that user's own broker.

## 12. Dhan Data API capabilities and entitlements
- Documented in `XCHART_DATA_CAPABILITY_ASSESSMENT.md` / `XCHART_DHAN_FEASIBILITY_REPORT.md` (B.32).
- Broker data is per user and never redistributed. Public display uses NSE EOD files only.
- Redistribution rights for any third-party feed are **not verified**, so they remain blocked until the
  owner confirms licensing.

## 13. News and corporate announcements
- There is no news ingestion. The only news use is the equity agent's per-request Claude web search
  (`lib/agent/equity/research.ts`).
- `UNAVAILABLE_REFERENCE` lists corporate actions as unavailable.
- **Proposed:** MKT news architecture (WP2 or later), subject to licensing; no scraping.

## 14. Index and sector constituents
- `lib/constituents.ts` fetches NSE's published `ind_<file>list.csv` per index; SENSEX members are a
  static list.
- `/api/options/underlyings?index=` joins constituents to F&O underlyings, so the F&O stock universe is
  not hardcoded.

## 15. TypeScript and Python calculations
- Black-Scholes IV and Greeks: `lib/options/bs.ts`. Option analytics: `lib/intelligence/options/*`.
- The Python engine is documented in `PYTHON_ANALYTICS_ARCHITECTURE.md`; its hosting is still an owner
  action.
- **Confirmed (performance):** sorting by IV computes IV for every filtered row (up to 20,000) on each
  request. PR 3 will bound or move this.
- No duplicate engine will be created.

## 16. Chart, strategy, AI and monitoring integrations
- **Charts:** XChart charts NFO/BFO contracts through `contractBars` when a broker is connected. **Proposed:**
  deep links from the chain and screener rows to XChart (PR 3).
- **Strategies:** `/options/strategies`.
- **AI:** `AiAnalysis` on `/options/screener` and `/markets`, plus option-chain analyze endpoints.
- **Monitoring:** `lib/intelligence/monitoring/alerts.ts` reads `fo_contracts`.

## Work Package 1 plan (separate PRs)
1. **OSC-01 / OSC-03:**
   - canonical row identity;
   - actual expiry dates in the cells and the filter;
   - expired exclusion;
   - the NIFTYFPI fix;
   - collision reporting;
   - migration 014 (not applied).
2. **OSC-02:** stock and index option finder (searchable underlying picker with constituents) and the
   selection workflow.
3. **OSC-04 / OSC-05:**
   - paired EOD option chain;
   - server-side screening without truncation, with accurate totals and pagination;
   - chart deep links.

The results will be reported, and WP2 will not start until the owner authorises it.
