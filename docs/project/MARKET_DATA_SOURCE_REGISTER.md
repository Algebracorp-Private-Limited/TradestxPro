# Market data source register (Market Intelligence terminal)

Work Package 2. One row per source that feeds the market pages. Everything is **end of day** unless a user connects a
broker, which upgrades index tiles to live quotes but does not change the movers or market-watch tables.
Nothing on these pages is estimated: a value a source does not provide is shown as "—" with the reason.

| Source | Publisher, file | What we take | Refresh | Stored in | Used by |
|---|---|---|---|---|---|
| NSE equity bhavcopy | NSE archives, `content/cm/BhavCopy_NSE_CM_0_0_0_<yyyymmdd>_F_0000.csv.zip` (UDiFF) | Open, high, low, close, volume per equity (series EQ, BE, BZ, SM, ST) | Daily after 18:30 IST; three years kept (the last 420 days first, older days 15 per night) | `candles` (`NSE:<symbol>`) → `screener_snapshot` | Close, change (fallback), gaps, volume, relative volume, EMAs, RSI, MACD, ATR |
| NSE index close | NSE archives, `content/indices/ind_close_all_<ddmmyyyy>.csv` | Index OHLC, change, P/E, P/B, dividend yield | Daily | `candles` (`NSEIDX:<key>`), `market_indices` | Index tiles, ticker strips, index hub and heatmap, sector and index detail (performance, relative strength, technicals, latest valuation), charts |
| NSE PR bundle | NSE archives, `archives/equities/bhavcopy/pr/PR<ddmmyy>.zip`: `pd`, `mcap`, `bh`, `etf` files | Previous close, turnover (traded value), trades, 52-week high/low, corporate-action indicator; market cap; price-band hits; ETF list | Daily; last 25 sessions loaded, 90 days kept (corporate-action rows 400 days) | `equity_day_stats` (**migration 015, not applied**) | Change %, turnover, market cap, circuits, ETF exclusion, corporate-action guard, 52-week range |
| NSE F&O bhavcopy | NSE archives, `content/fo/BhavCopy_NSE_FO_0_0_0_<yyyymmdd>_F_0000.csv.zip` | Near-month stock-futures price and open interest | Daily; newest session (only matched to an equity snapshot of the same session) | `fo_futures` (**migration 004, not applied**) | Long/short build-up, short covering, long unwinding |
| NSE index constituents | NSE archives, `content/indices/ind_<name>list.csv` | Members and NSE "Industry" of each listed index, including NIFTY TOTAL MARKET (750); sector preference NIFTY TOTAL MARKET, NIFTY 500, then any other loaded list | On use; refreshed after 3 days | `index_constituents` | Index filter, sector column and filter |
| ICICI security master | ICICI Direct public file `NewSecurityMaster/SecurityMaster.zip` | Company name, F&O eligibility, instrument id | Daily sync | `instruments` | Names, F&O flag, add-to-watchlist |
| Derived: daily breadth | Computed from the stored candles and PR corporate-action flags (`lib/market/breadth.ts`) | Advances, declines, unchanged and corporate-action exclusions per universe (market, each loaded index list) and session | End-of-day job: last 30 sessions recomputed, 250 kept current | `market_breadth_daily` (**migration 016, not applied**; computed on request without it) | Advance/decline line, McClellan Oscillator, breadth divergence |

## Coverage on real data (NSE session 18 Dec 2026, scratch database)

- 169 NSE indices in the daily index file: 22 broad, 30 sectoral, 49 thematic, 47 strategy, 12 fixed income, 9
  volatility and derivatives; 28 with a loadable constituent list, 5 with listed F&O. See
  `MARKET_INDEX_AND_SECTOR_INVENTORY.md`.

- 3,460 NSE equities in the snapshot; 319 are ETFs (excluded by default; a filter includes them).
- PR bundle: 3,444 symbols, 3,079 with a market cap, 87 upper and 135 lower price-band hits.
- Sector (NSE Industry from NIFTY TOTAL MARKET): 747 stocks, about 90% of market cap and 85% of turnover. Other
  stocks show "—". NSE's finer "basic industry" is not in any file we use, so there is no separate industry column.
- Futures: 218 F&O stocks with a near-month future.

## Known limits

- **Corporate actions.** NSE does not adjust the previous close or our candles on an ex-date. On a bonus, split,
  rights or other price-changing action (CORP_IND other than XD or XI), the day's change, gap and 52-week comparison
  are not shown, and the stock is left out of price-move categories. Technical categories (MACD, ATR) leave out a
  stock with such an action in the stored PR window (up to 90 days). Example: CHOICEIN went ex-bonus 1:1 on 18 Dec
  2026 and would otherwise have been the day's top loser at −49%.
- **52-week range.** NSE's published figure when the PR bundle is loaded, otherwise our candles (at least 245
  sessions). Neither is adjusted for corporate actions earlier in the year, so 52-week categories leave out a stock
  with a price-changing action in the last 366 days of loaded PR data. Actions before the first loaded PR session are
  not known; the backfill loads 25 sessions, so full coverage builds up over a year of daily runs.
- **All-time high/low and intraday breakouts** are not available: we hold about 18 months of unadjusted daily
  candles and no intraday bars.
- **Index contribution analysis** is not available: NSE's constituent files carry no free-float weights.
- **Global indices, commodities and currencies** (third ticker strip) need a licensed source with redistribution
  rights; none is configured.
- **Index valuation history**: only NSE's latest P/E, P/B and dividend yield are stored.
- **News availability** (market watch, sectors) arrives with the news work package (MKT-18 to MKT-21).

## Licensing

NSE archive files are published on NSE's public website. The owner is confirming NSE's terms for redistribution to
TradestXPro users before public release (open owner item since WP1). No broker data feeds these pages, so no personal
broker entitlement is redistributed. ICICI's security master is a public reference file.

## Pre-existing defect found (not changed here)

The stock screener (`/screener`) and `screener_snapshot.change_pct` compare the close with the previous unadjusted
candle, so on a bonus or split ex-date they show a false move (CHOICEIN −49.47% on 18 Dec 2026). The market pages use
NSE's previous close and the corporate-action guard instead. Fixing the stock screener is proposed for a later PR.
