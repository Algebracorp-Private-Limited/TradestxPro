# Option finder (OSC-02)

Work Package 1, PR 2. This PR adds one stock and index option finder that both the Options page and the option screener use.

## Defect it closes

The audit (`MARKET_OPTION_REPOSITORY_AUDIT.md`) found two problems:

- The screener's underlying field was free text (`Underlying (e.g. NIFTY)`). A typo or an unlisted symbol returned an empty screen with no explanation, and there was no way to browse what is listed.
- The Options page had its own picker inside `options-terminal.tsx`, so the two pages could not share one.

## Design

| Part | File | Notes |
| --- | --- | --- |
| Universe | `lib/options/underlying-list.ts` | `derivative_contracts` (broker contract master), `OPTIDX`/`OPTSTK` only, `expiry >= today (India)`. Nothing is hardcoded. Underlyings whose options have all expired, or that have futures only, are left out. |
| Per-underlying facts | same | Nearest live expiry, number of live expiries, and lot size of the nearest expiry's contracts. All are read from the listed contracts; none are derived from weekday rules. |
| API | `GET /api/options/underlyings` | Same shape as before (`indices`, `stocks`, and `?index=` constituents), now with `kind`, `nearestExpiry`, `expiries` and `lotSize`. Existing consumers (strategy builder, watchlist option add) read only the old fields. |
| Search | `lib/options/finder.ts` | Pure ranking: exact symbol, then symbol prefix, then company-name words in order ("state bank", "reliance"), then symbol substring, then name substring. Filler words (Limited, Ltd, India…) are ignored. |
| Recent picks | `lib/options/finder.ts` | Stored in this browser only (`txp.options.recent.v1`). Wrapped in try/catch, validated on read, at most 8, newest first. |
| Component | `components/options/underlying-finder.tsx` | Combobox and listbox with keyboard support (↑/↓/Enter/Esc), an All/Indices/Stocks filter, an expandable list of index constituents (from NSE index files; constituents without listed options are counted), and a nearest-expiry/lot line on each row. |

## Where it is used

- **Options page:** replaces the inline `UnderlyingPicker`, with the same navigation (`/options?u=…&exchange=…`).
- **Option screener:** replaces the free-text input.
  - The list is limited to `NFO`, because the screener reads the NSE F&O end-of-day session (`fo_contracts`). BSE underlyings would always return nothing.
  - Choosing an underlying resets a specific expiry date that may not be listed for it, and an index/stock type filter that would hide it.
  - **Open chain →** links to the Options page for the chosen underlying.
  - **Clear — all underlyings** restores the market-wide screen.

## Not in this PR

- Chart deep links from the chain and screener (OSC-16) come in WP1 PR 3.
- The paired chain (OSC-04) and server-side screening without the 20,000-row cap (OSC-05) also come in PR 3.

## Tests

`tests/option-finder.test.ts` uses synthetic fixtures only and covers:

- ranking;
- the recent-list sanitiser;
- the contract-master universe on a scratch database: expired and futures-only underlyings are excluded, the nearest-expiry lot is used, a BFO index is kept, and an expiry is live on its own day;
- source checks that both pages use the shared component and that no symbol list is hardcoded.

## Performance

The ICICI security master (94,123 NFO/BFO contracts) was loaded into a local scratch database. The result was 9 index and 218 stock underlyings, and the query took 52–60 ms warm.

The first version used a per-underlying subquery for the lot size, which took 1.3–2.1 s. It was replaced by one aggregate pass, `array_agg(lot_size ORDER BY expiry)`.
