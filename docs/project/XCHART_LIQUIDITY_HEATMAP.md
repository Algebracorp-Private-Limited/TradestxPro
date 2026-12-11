# XChart PRO — Historical liquidity heatmaps (B.40)

Status: the engine and the view are implemented and tested. **No provider sells depth history.** The only history is
depth the user records. Server-side recording is designed in §6 but **not built**: it needs a production database
migration, a worker and authorisation.

| Part | File |
| --- | --- |
| Engine (`xliquidity-heatmap-1`) | `lib/xchart-pro/liquidity/heatmap.ts` |
| View | `components/chart/pro/heatmap-view.tsx` |
| Panel (Heatmap view of the B.39 DOM panel) | `components/chart/pro/dom-panel.tsx` |

## 1. Sources

| Source | What it is |
| --- | --- |
| **This browser's session** | The DOM panel keeps each live five-level snapshot it receives while it is open (B.39 route, every 3 s while visible). They are held **in memory only**, up to 20,000 per symbol, which is about 16 hours at 3 s. When the cap is reached the oldest are dropped, and the count is shown. Nothing is uploaded or stored. **Download session** saves them as a `txp-microstructure-v1` recording with `redistribution: "not-permitted"`, so the user can load them again later. |
| **Recording file** | Depth lines in a B.33 recording the user loads. The file is read in the browser. |

## 2. Method

The grid has time buckets across and price rows up. The tick is inferred from the level spacing unless it is given.
When the price range would need more than 1,500 rows, rows are coarsened by a whole number of ticks; sizes in a row
are summed, and `rowTicks` reports the factor.

**How long a snapshot holds:**
- A snapshot describes the book from its **receipt time** until the next snapshot, capped at `maxGapS` (default 30 s).
- The last snapshot holds for the median interval, or until `end` if one is given.
- A snapshot never reaches back in time.

**Where a price counts as observed:**
- On each side, a price is observed only within the snapshot's visible range, from the best level to the deepest.
- Inside that range, a price with no order counts as **0**.
- Outside it, the size is **unknown** (NaN, drawn blank). A five-level book therefore paints a narrow band around the
  touch, and the spread is never painted.

**Cell value:** the time-weighted average displayed size over the part of the bucket in which that price was
observed. It is kept separately for bids and asks.

**Per column:**
- `coverage`: the observed share of the bucket. Columns with no snapshot are shaded as gaps.
- `mid`: the time-weighted mid, drawn as a line.

**Counted and reported:**
- gaps longer than `maxGapS`;
- rejected snapshots: out of time order, another instrument, or no receipt time.

**Colour:** full colour is at the 99.5th percentile of the shown cells, on a linear scale so large resting sizes stand out (`cellQuantile`). This is a display scale only:
it is not a signal, and nothing downstream uses it.

All sizes are **resting liquidity, never executed volume**. A cell that changes does not show whether orders were
filled, cancelled or spoofed. B.41 (`XCHART_ORDERBOOK_ANALYSIS.md`) sets out what can and cannot be inferred.

## 3. Causality

A cell uses only snapshots received before the cell ends. A test builds the heatmap from the first *k* snapshots and
checks that every column ending before snapshot *k* has the same values and coverage as in the full heatmap.

## 4. The view

- **Controls:** bucket (Auto, which keeps the grid within 600 columns, or 1 s to 15 min) and side (bids and asks, bids,
  or asks).
- **Summary line:** source, snapshots, grid size, observed share of time, gaps and rejections.
- **Hover line:** time, price, bid and ask averages ("not observed" where blank) and the column's coverage.
- **Theme:** colours follow the theme tokens and redraw when the theme changes.

## 5. Where it is in the app

- **Quick toolbar:** the **Liquidity** button opens the DOM panel on its heatmap, and closes it again.
- **DOM panel:** the Ladder / Heatmap switch changes view.
- **Right panel:** **Liquidity Intelligence** has an "Open liquidity heatmap" button.
- **Liquidity menu:** stays planned. Its heatmap item is now "Server-recorded liquidity history", planned for B.50, with
  the reason (migration and authorisation) and a pointer to the quick toolbar.

## 6. Server-side recording: design only (not built)

Building it needs authorisation for:
- a production database migration;
- a long-running worker per connected user (the B.33 feed client), or scheduled quote polling;
- the storage cost.

**Proposed storage:**
- A table `depth_snapshots (user_id, instrument, received_at, exchange_time NULL, levels, bids JSONB, asks JSONB, source)`.
- The primary key is `(user_id, instrument, received_at)`.
- Rows are owned per user, with entitlement `user-broker-session`, never shared, and deleted with the account.
- Retention would be set by the owner (for example 30 sessions). Rows would be purged daily.

**Estimates** (from `estimateSessionBytes`, using about 290 bytes per five-level line from the synthetic recording):

| Depth and frequency | Per instrument per session (22,500 s) |
| --- | --- |
| Five levels every 3 s | about 2.2 MB |
| Twenty levels every 1 s (about 1.1 kB per line) | about 25 MB |

These are planning numbers, not measurements of a real feed.

## 7. Validation

`tests/xchart-pro-heatmap.test.ts` (5 tests, synthetic snapshots) covers:
- hand-computed time-weighted cells, including an empty observed price (0), prices outside the visible range (NaN), the
  unpainted spread, coverage, mid and two bucket sizes;
- capped holds and gaps, `end`, rejections (order and instrument), input errors, the column cap and empty input;
- prefix causality over 120 seeded snapshots at three cut points;
- tick inference, row coarsening, the colour quantile and the automatic bucket;
- the app wiring, and that session capture is in memory only:
  - no browser storage, eval, order paths, or requests from the view;
  - the download carries `redistribution: "not-permitted"`.

Synthetic benchmark (`npm run bench:microstructure`, not a production measurement): 10,000 twenty-level snapshots in
15 s buckets (667 × 81 cells) took about 50 ms.

## 8. Not done

- Server-side recording and retention (§6; B.50, needs authorisation).
- Queue analysis and order-level iceberg detection (no market-by-order data; see `XCHART_ORDERBOOK_ANALYSIS.md`, B.41).
- A heatmap overlay on the main price chart: it is drawn in the panel only.
