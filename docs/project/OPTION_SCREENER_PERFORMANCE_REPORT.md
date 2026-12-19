# Option screener performance (WP1)

## Setup

- **Data:** the real public NSE F&O UDiFF bhavcopy for session 18 Dec 2026 (26,057 contracts) and the ICICI security master (94,123 NFO/BFO contracts).
- **Database:** both loaded into a **local scratch PostgreSQL 16** database. No production database was used.
- **Run:** "today" set to 19 Dec 2026, page of 300 rows, median of 4 warm runs.
- **Timing scope:** each time covers the whole request: the expiry list, the expired-contract count, the total, the page, the IVs and the contract tokens.

## Results (OSC-05, WP1 PR 3)

| Screen | Matches (exact total) | Shown | IVs computed | Rows with a chart token | ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Most active, all expiries | 26,057 | 300 | 300 | 300 | 115 |
| OI ↓, all expiries | 26,057 | 300 | 300 | 298 | 96 |
| Long build-up preset | 584 | 300 | 300 | 298 | 72 |
| Nearest expiry | 14,411 | 300 | 300 | 300 | 74 |
| High IV preset (ATM, IV ↓) | 358 | 300 | 358 | 300 | 56 |
| IV ↓, whole session (worst case) | 26,057 | 300 | 26,057 | 300 | 298 |
| Min IV 40% | 7,039 | 300 | 26,057 | 300 | 287 |
| Page 5 (offset 1,200) | 26,057 | 300 | 300 | 300 | 88 |

## Before (WP1 audit)

- The SQL kept only the top 20,000 rows by contracts, then filtered and sorted in memory.
- With 26,057 contracts, the totals and the OI, OI-change and % sorts left out 6,057 contracts.
- There was no paging.

## Bounds

- IV is computed for the shown page only, unless an IV filter or the IV sort is used. In that case it is computed for the rows that pass every SQL filter, at most one session (about 26k). That takes roughly 300 ms.
- `ivComputed` in the response reports the count.
- A page holds at most 500 rows, and `offset` is capped at 1,000,000.
- Contract tokens are looked up for the shown rows only, in one query.

## Underlying finder (OSC-02, WP1 PR 2)

- `listOptionUnderlyings` over the 94,123-contract master returns 9 indices and 218 stocks in 52–60 ms.
