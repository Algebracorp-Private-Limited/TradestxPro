# Market breadth and heatmap methodology (MKT-07, MKT-06)

Pages: `/markets/breadth` and `/markets/heatmap`. Both use end-of-day NSE data and the same equity scope as the
market watch and movers (`equityScope` in `lib/market/equities.ts`). That scope supplies the session's change, the ETF
flag, the sector and the corporate-action guards, each derived in one place. The breadth engine is
`lib/market/breadth.ts`; the AI dashboard (`lib/intelligence/dashboard.ts`) and the analysis facts (`lib/analysis.ts`)
call it rather than keeping their own counts.

## Calculation universe

| Universe | Members | Notes |
|---|---|---|
| All NSE equities (default) | Every stock in the latest screener snapshot | ETFs on NSE's ETF list (PR bundle) are left out. Without migration 015 ETFs cannot be told apart and are included. |
| An NSE index | The index's current NSE constituent list | Any index with a loadable list (`CONSTITUENT_FILES`). |

Every page states the member count, the stocks compared and the stocks left out.

## Current session

- **Advances / declines / unchanged.** Session close against NSE's previous close (the PR bundle, or the previous
  traded candle when it is missing, so a stock that skipped the previous session is still compared, as in the
  history).
- **Left out of the comparison.** A stock with a split, bonus, rights or other price-changing corporate action on the
  session is not compared. NSE does not adjust the previous close on an ex-date. XD and XI are price-neutral and
  stay in. A stock with no previous close is also left out.
- **A/D ratio.** Advances ÷ declines. It is not shown when there are no declines.
- **New 52-week highs and lows.** These use the same rules as the movers' 52-week categories. The session high must be at
  or above the 52-week high (or the low at or below the 52-week low). A stock with a price-changing action in the
  last year is left out.
- **% above EMA 20 / 50 / 200.** The close is compared with the snapshot's EMA, which is built from unadjusted candles.
  A stock with a price-changing action in the last 90 days (EMA 20/50) or the last year (EMA 200) is left out.
  - The denominator is the number of stocks with that EMA, and the page shows it.
- **Bullish and bearish participation.** These use the market watch's trend rule.
  - Bullish: close > EMA20 > EMA50 > EMA200.
  - Bearish: close below EMA200.
  - The denominator is the stocks that have all three averages and no action in the last year.
- **Sector breadth.** The same counts for each NSE sector with at least 3 stocks, strongest advance share first.
  - Sectors come from NSE's industry classification in its index lists, preferring NIFTY Total Market, then
    NIFTY 500, then any other loaded list.
  - Unclassified stocks count only in the totals.

## History

- **Daily advances and declines.**
  - Each member that traded on a session is compared with its previous traded close. This follows NSE's
    previous-close convention: a stock that skipped sessions is compared with its last close, looked up before the
    window when needed, so any window gives the same counts for a session.
  - The latest session matches the current-session counts exactly: 1,350 / 1,723 / 66 on 18 Dec 2026.
  - A member with a price-changing action on a session, where the PR bundle is loaded, is excluded for that session.
  - The market universe leaves out the ETFs on NSE's latest ETF list.
  - Index universes apply today's constituent list to past sessions, so stocks that left the index are not counted
    (survivorship). The page says so.
- **Storage.** `market_breadth_daily` (migration 016, not auto-applied) holds counts per universe and session.
  - After loading files, the end-of-day job recomputes the last 30 sessions for the market and every loaded index
    list in a single pass. It recomputes the full 250 sessions when any universe is short, such as on the first run
    or for a newly loaded list.
  - A stored history behind the latest session is not served. The page then computes it on request.
  - The ETF list is the one from the last loaded PR bundle. A session without a bundle (only ATR rows written) keeps
    the previous list.
  - Each row records a fingerprint of the membership it was computed with: the constituent list for an index, the
    ETF list for the market. When a list is refreshed, the stored history is not served, and the next end-of-day
    refresh recomputes that universe in full and removes the rows from the previous membership.
  - A stored history with a missing session between its first and last row is not served. This covers refreshes
    missed for more than 30 sessions, and backfilled sessions. The next refresh rebuilds that universe in full.
  - Without migration 016 the page always computes it on request.
- **Advance/decline line.** The cumulative sum of advances − declines from the first session shown. Its level is
  relative; its direction is what matters.
- **McClellan Oscillator.** EMA(19) − EMA(39) of ratio-adjusted net advances, (A − D) ÷ (A + D) × 1000. Ratio adjustment
  keeps a change in universe size from moving it.
  - It is shown only with at least 78 sessions of history (twice the slow period), so the SMA seed has decayed.
  - The EMA is the library's seeded EMA (`lib/ta/indicators.ts`).
  - A session with no advances and no declines (every compared stock unchanged) counts as 0 net advance, not an
    undefined ratio.
- **Breadth divergence (20 sessions).**
  - Bearish: the benchmark closes at or above its highest close of the previous 20 sessions while the A/D line stays
    below its own 20-session high.
  - Bullish: the mirror image at lows.
  - Benchmark: the universe's own NSE index series when stored, otherwise NIFTY Total Market.
  - The window is always the last 21 breadth sessions. If the benchmark lacks a close on any of them, divergence is
    shown as unavailable rather than computed over a different window.
  - It describes the latest session, not a forecast or a probability.

## Heatmap

- **Tiles.**
  - Sectors (default): each tile is a sector, and selecting one drills down to its stocks.
  - Stocks: each tile links to the chart. At most 400 stock tiles are drawn, keeping the largest by the chosen size
    (by market cap for equal weight), and the page discloses the cut.
  - Industries are not available: NSE's basic-industry classification has no licensed source here.
- **Colour metrics.**

  | Metric | Definition | Scale |
  |---|---|---|
  | % price change | Close against previous close; none on a price-changing ex-date | ±4% |
  | Volume change | Shares traded against the previous session; none on a price-changing ex-date | ±150% |
  | Relative volume | Volume ÷ 20-session average | 0.25× to 4× (log) |
  | Turnover | Traded value, NSE PR bundle (migration 015) | log, against the largest tile |
  | Relative strength | Return minus the benchmark index's return over the same last 20 equity sessions (a stock that did not trade on the start session is measured from its last close before it), in percentage points; none after a price-changing action in the last 90 days. The benchmark's 20 sessions end on the same equity session; without an index close for it, NIFTY Total Market is used, and without that, relative strength is unavailable | ±10 pp |
  | OI change | Near-month stock future open interest change, same session (migration 004); F&O stocks only | ±15% |

- **Size.** Market cap or turnover (both from the PR bundle, migration 015), or equal weight.
- **Sector aggregation.** A sector's area is the sum of its members' sizes; members without a size are left out of the
  area. Its colour is the members' mean value weighted by size (a simple mean with equal weight), over members with
  both a value and a size; for turnover it is the total.
- **Accessibility.** Each tile carries its value in its label, and a table view lists every tile. Missing values are
  hatched rather than shown as zero.

## Real-data check (scratch database, NSE sessions to 18 Dec 2026)

| Measure | Market | NIFTY 50 |
|---|---|---|
| Members | 3,141 (ETFs excluded) | 50 |
| Advances / declines / unchanged | 1,350 / 1,723 / 66 | 32 / 18 / 0 |
| Left out: corporate action | 2 | 0 |
| A/D ratio | 0.78 | 1.78 |
| New 52-week highs / lows | 90 / 173 | 4 / 0 |
| Above EMA 20 / 50 / 200 | 33.2% / 32.3% / 34.5% | 57.1% / 71.4% / 63.3% |
| Bullish / bearish participation | 15.2% / 65.5% | 32.7% / 36.7% |
| McClellan Oscillator | −23.4 | −25.4 |
| Divergence (20 sessions) | none | none |

The AI dashboard's old query, on the same session, reported 1,623 advances and 1,761 declines, and 39 / 45 "52-week
highs / lows":
- It counted 319 ETFs as stocks, 273 of them advancing.
- It counted ex-date artefacts as declines.
- Its "highs" were closes within 0.5% of the 52-week high.

That breadth calculation is replaced by this engine.

## Timings (same database)

| Operation | Time |
|---|---|
| Current-session breadth, market / NIFTY 50 | ~320 ms / ~10 ms |
| History, stored, per universe | 2–5 ms |
| History computed on request (no migration 016): market, 250 sessions / NIFTY 50 | ~1.9 s / ~0.1 s |
| End-of-day refresh, all 7 loaded universes: first run / daily | 3.1 s / 1.2 s |
| Heatmap query (3,141 stocks) | ~70 ms |

## Sources and licensing

NSE daily equity bhavcopy, PR bundle, F&O bhavcopy and index constituent lists. These are public end-of-day files;
redistribution terms are being confirmed with NSE before public release (see `MARKET_DATA_SOURCE_REGISTER.md`). No
broker data is used or redistributed.
