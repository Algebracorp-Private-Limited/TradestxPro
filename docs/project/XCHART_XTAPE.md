# XChart PRO — XTape Time and Sales (B.37)

Status: the engine and the panel are implemented and tested. **No live trade data exists in the app.** The tape is
built from a file the user loads into their own browser. The Order Flow menu's "Time and sales on live data" item
stays planned, because the provider (Dhan) publishes no individual trades. See
`XCHART_DATA_CAPABILITY_ASSESSMENT.md`.

The engine is `lib/xchart-pro/flow/tape.ts` (version `xtape-1`). The panel is
`components/chart/pro/tape-panel.tsx`.

## 1. Two inputs, never mixed

| Input | Rows | Label |
| --- | --- | --- |
| Trades CSV (`tapeFromTrades`) | One row per executed trade: time, price, size, aggressor side and side method. The side comes from the file (`file-supplied`) or the tick rule | "Trades from a file you supplied — not verified by TradestXPro" |
| B.33 recording (`tapeFromIntervals`) | One row per **change in cumulative volume between two quote snapshots**, from the interval's start to its end, with the side inferred from the price or quote move | "Approximate tape: … each row may hold several trades and is not an identified trade" |

The tape never treats a change in cumulative volume as a trade. It also never shows displayed order-book quantity as
traded volume.

## 2. Rows and rejections

Rows keep the file's time order. A row is rejected, with its reason, when:
- it is out of time order;
- it has no exchange time;
- its price or quantity is not positive.

The tick direction (▲ / ▼) compares each row's price with the previous row's in the file. That row may be hidden by a filter.

## 3. Filters and highlighting

- **Minimum size and side** (buy, sell or unknown) filter the list.
- **Highlight** marks rows at or above a fixed size: the 90th, 99th or 99.9th percentile of the sizes in the loaded
  file.
  - The percentile is computed once over the whole loaded file, and the panel names it as such.
  - It is a display threshold the user chooses. It does not feed any calculation.
  - It is not a classification of who traded.

## 4. Window statistics

`tapeWindow(rows, end, windowS)` covers rows with *end − window < t ≤ end*:
- row count and rows per minute;
- volume, split into buy, sell and unknown;
- delta (buy − sell);
- VWAP, high and low;
- the largest row.

It uses no row after `end`. By default the window ends at the latest row. Clicking a row ends the window at that
row, so the user sees only what was known at that moment.

## 5. Where it is in the app

- **Bottom panel → Time and Sales:** has an "Open Time and Sales" button.
- **Right panel → Time and Sales:** has an "Open Time and Sales" button.
- **Order Flow menu → "Time and sales on live data":** stays planned, with a pointer to these panels. B.50 covers
  live integration.

The panel:
- reads the file in the browser only, with no network calls and no storage;
- lists rows newest first, 200 per page;
- lets you download the filtered rows as CSV.

## 6. Validation

`tests/xchart-pro-tape.test.ts` has 5 tests on synthetic trades and snapshots with hand-computed values. They cover:
- order, tick direction and each rejection reason;
- window statistics, including the open window start and that a later large trade never enters an earlier window;
- filters and nearest-rank quantiles;
- the interval tape and its labels;
- workspace wiring and static checks (no network, storage or `eval` in the panel).

Performance is from a synthetic run of `npm run bench:microstructure` in the build container, on 225,000 trades:
- building the tape takes about 35 ms;
- 1,000 five-minute window queries take about 70 ms.

This is not a production measurement.

## 7. Not done

- **Live tape.** It needs trade-level data that the provider does not offer, or a licensed source.
- **Aggregation of trades into larger prints, and Big Trades:** done in B.38 (`XCHART_BIG_TRADES.md`), from files only.
- **Tape speed and alerts on the live chart:** B.50.
