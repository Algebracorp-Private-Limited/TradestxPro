# Market Intelligence and Option Screener PRO: Work Package 1 acceptance

**Scope:**
- OSC-01: instrument identity and duplicate correction.
- OSC-02: stock and index option finder.
- OSC-03: actual expiry management.
- OSC-04: basic paired option chain.
- OSC-05: basic server-side screening.
- OSC-16: chart links for options (from the owner's chart request).

**Status:** complete. Work Package 2 has not started and waits for owner authorization. The MKT and OSC ids sit under the Phase 4.1 master register; B.01–B.70 are unchanged.

## Pull requests

| PR | Items | Merged |
| --- | --- | --- |
| #128 | Repository audit (items 1–16), OSC-01, OSC-03 | f74fa49 |
| #129 | OSC-02 | 5e009aa |
| #130 | OSC-04, OSC-05, OSC-16 | 633b7a4 |

Before each merge, all 14 CI jobs passed (benchmarks skipped by design), the Vercel preview deployment succeeded, and Codex reported no findings on the merged commit. Every Codex finding raised along the way was fixed and resolved; none was dismissed.

## Acceptance per item

| Item | Criterion | Evidence | Result |
| --- | --- | --- | --- |
| OSC-01 | Find the cause of the duplicates by tracing the data, not by assumption; fix it at the source, not by hiding rows | `OPTION_DUPLICATE_ROOT_CAUSE_REPORT.md`. There were 0 identity collisions in the real files. The "duplicates" were contracts with the same label in different expiries (40% of the top 300 rows). Every row now has a canonical id and an actual expiry date; repeated labels went from 26/63 to 0. Collisions are counted at ingest. Migration 014 adds a unique index. | Pass. Migration 014 is not applied to production (owner approval). |
| OSC-02 | No hardcoded F&O universe; search stocks and indices | `OPTION_FINDER.md`. The universe comes from the contract master and live expiries. Ranked symbol and company search, keyboard navigation, index constituents, recent picks. The query takes 52–60 ms on the real master. | Pass |
| OSC-03 | No hardcoded expiry weekdays and no made-up expiries | `OPTION_EXPIRY_VALIDATION.md`. Only listed expiries are used. Nearest and next are resolved per underlying. Expired contracts are excluded and counted. Month-end comes from the listed dates. Impossible dates are rejected. | Pass |
| OSC-04 | Paired chain with no made-up prices, quotes or depth | `OPTION_CHAIN_EOD.md`. Without a broker, listed strikes are paired with the newest NSE end-of-day session and labelled as such. Spot and model IV/Greeks come from the same session, or stay empty. Bid, ask and depth stay empty. The agent, intelligence layer and strategy builder are excluded. | Pass |
| OSC-05 | Server-side screening, no truncation, exact totals | `OPTION_SCREENER_FILTER_INVENTORY.md`, `OPTION_SCREENER_PERFORMANCE_REPORT.md`. All filters and non-IV sorts run in SQL with exact totals and paging. A differential test checks 15 cases. On the real 26,057-contract session: 56–115 ms, or about 300 ms when every IV must be computed. | Pass |
| OSC-16 | Charts available to options | Underlying chart links on the Options page and every screener row; contract chart links where the master lists the token. Contract candles need the user's broker, and the chart page says so. | Pass |

## Validation

- **Automated tests:** the full suite after #130 is 1,250 tests, 1,239 pass, 0 fail, 11 skipped (database-only cases that skip without a local database).
  - New WP1 suites: `option-screener-identity`, `option-finder`, `option-screener-server`, `option-chain-eod`.
  - All fixtures are synthetic and labelled as such.
- **Real public data** (local scratch database only):
  - NSE F&O UDiFF bhavcopy, session 18 Dec 2026;
  - ICICI security master;
  - the real `getOptionChain`, run end to end.
- **Browser:** Playwright, light/dark × desktop/mobile, for each PR. No page errors and no horizontal overflow. Before and after screenshots were sent with each PR.
- **Static checks:** `tsc --noEmit` and eslint (`--max-warnings 0`) are clean.

## Constraints observed

- **Data integrity:** no prices, quotes, depth, OI, Greeks or expiries were made up. Missing values stay empty and say why.
- **Infrastructure and approvals:** no paid service, no new data source, no scraping. No production migration, no deployment beyond Vercel previews, no live trading.
- **AI cost:** no AI requests per contract and no paid AI calls.
- **Process:** existing tests were not weakened. XChart PRO work was not interrupted. Phase 4.1Q was not started.

## Open items (owner)

1. Approve migrations 013 and 014 for production. 014 is the contract-identity unique index.
2. Licensing and redistribution: the end-of-day chain and screener show public NSE bhavcopy data. Confirm redistribution terms before public exposure. Broker-sourced data stays per user, under that user's own session.
3. Known data gap: 122 bhavcopy contracts are not in the broker master. They are screened, but have no contract chart link.
4. Work Package 2 (Market Intelligence MKT items and the remaining OSC items): awaiting authorization.
