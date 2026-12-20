# Market mover screening rules (MKT-05) and equity market watch fields (MKT-09)

Both pages read one query, `queryEquities` in `lib/market/equities.ts`, so a value means the same thing everywhere.
Sources are listed in `MARKET_DATA_SOURCE_REGISTER.md`. All values are end of day for the latest NSE session.

## Common definitions

- **Previous close**: NSE's previous close (PR bundle); without migration 015, the previous session's candle close.
- **Change, change %**: close − previous close, and close ÷ previous close − 1. Not shown on a session with a
  price-changing corporate action (any CORP_IND except XD and XI), because NSE's previous close is not adjusted.
- **Gap %**: open ÷ previous close − 1, with the same corporate-action rule.
- **Relative volume**: volume ÷ average volume of the previous 20 sessions (from the screener snapshot).
- **52-week high/low**: NSE's figure; without migration 015, our candles when at least 245 sessions exist.
- **ATR ratio**: ATR(14) on the latest session ÷ mean ATR(14) of the previous 50 sessions.
- **Build-up**: near-month stock future (the nearest expiry on or after the session), from the F&O bhavcopy of the
  same session as the equity snapshot; if the F&O file for that session is not loaded, no build-up is shown. Price change against the
  future's previous close; OI change against the previous OI. Same rule as the Futures AI `priceOiPattern`: price up
  and OI up is long build-up, price up and OI down is short covering, price down and OI up is short build-up, price
  down and OI down is long unwinding. Unchanged OI gives no label. OI shows open positions, not who holds them.
- **Universe**: every NSE equity in the snapshot (series EQ, BE, BZ, SM, ST). ETFs are excluded unless the ETF filter
  includes them (needs migration 015 to identify them).
- **Ties**: every ordering ends with the symbol, so results and pages are stable.

## Categories

Top 10, Top 20, Top 50 or All (100 per page). Filters: index (any NSE list we can load), sector, F&O or cash only,
ETFs, price range, minimum market cap (₹ crore), minimum volume, minimum turnover (₹ crore) and the user's watchlist.
A filter on a field a source does not provide excludes every stock rather than being ignored.

| # | Category | Rule | Order | Needs |
|---|---|---|---|---|
| 1 | Top gainers | change % > 0 | change % ↓ | — |
| 2 | Top losers | change % < 0 | change % ↑ | — |
| 3 | Most traded by volume | volume > 0 | volume ↓ | — |
| 4 | Most traded by turnover | turnover > 0 | turnover ↓ | migration 015 |
| 5 | Unusual volume | relative volume ≥ 2.5 and volume ≥ 100,000 (the stock screener's "Unusual volume" preset) | relative volume ↓ | — |
| 6 | Relative volume | relative volume known | relative volume ↓ | — |
| 7 | 52-week high | session high ≥ 52-week high, no price-changing action in the last year | change % ↓ | — |
| 8 | 52-week low | session low ≤ 52-week low, no price-changing action in the last year | change % ↑ | — |
| 9 | All-time high | **Not available**: needs adjusted history since listing | — | full history |
| 10 | All-time low | **Not available** | — | full history |
| 11 | Gap-up | open > previous session's high | gap % ↓ | — |
| 12 | Gap-down | open < previous session's low | gap % ↑ | — |
| 13 | Intraday breakout | **Not available**: needs intraday bars | — | intraday feed |
| 14 | Intraday breakdown | **Not available** | — | intraday feed |
| 15 | Upper circuit | hit its upper price band during the session (NSE band-hit list) | change % ↓ | migration 015 |
| 16 | Lower circuit | hit its lower price band | change % ↑ | migration 015 |
| 17 | Bullish technical signals | MACD(12,26,9) histogram turned positive this session | change % ↓ | — |
| 18 | Bearish technical signals | MACD(12,26,9) histogram turned negative this session | change % ↑ | — |
| 19 | Long build-up | future price up, OI up | \|OI change %\| ↓ | migration 004 |
| 20 | Short build-up | future price down, OI up | \|OI change %\| ↓ | migration 004 |
| 21 | Short covering | future price up, OI down | \|OI change %\| ↓ | migration 004 |
| 22 | Long unwinding | future price down, OI down | \|OI change %\| ↓ | migration 004 |
| 23 | Volatility expansion | ATR ratio ≥ 1.3 | ATR ratio ↓ | migration 015 |
| 24 | Volatility contraction | ATR ratio ≤ 0.7 | ATR ratio ↑ | migration 015 |

Technical categories (17, 18, 23, 24) leave out a stock with a price-changing corporate action in the last 90 days,
because the indicators are computed from unadjusted candles. Gap categories leave out a stock whose action is on the
session itself. 52-week categories leave out a stock with such an action in the last 366 days, because neither NSE's
52-week range nor the candle range is adjusted. Corporate-action rows are kept for 400 days for this; the guard covers
only sessions whose PR bundle has been loaded (the job backfills 25 sessions, then keeps up daily).

A category that cannot run says why on the page; it is never filled with approximations.

## Real-data check (NSE 18 Dec 2026, 3,460 equities, scratch database)

| Category | Stocks | Time |
|---|---|---|
| Top gainers / losers | 1,350 / 1,723 | 53–61 ms |
| Turnover | 3,123 | 30 ms |
| Unusual volume | 144 | 13 ms |
| 52-week high / low | 90 / 173 | 44–75 ms |
| Gap-up / gap-down | 376 / 196 | 46–48 ms |
| Upper / lower circuit | 86 / 135 | 21 ms |
| Bullish / bearish MACD | 145 / 129 | 25–26 ms |
| Long build-up / short build-up / short covering / long unwinding | 40 / 48 / 84 / 46 | 48–50 ms |
| Volatility expansion / contraction | 123 / 261 | 59–63 ms |
| Market watch, NIFTY 50 by market cap | 50 | 12 ms |
| Market watch, all equities, 500 rows | 3,141 | 49 ms |

## Equity market watch (MKT-09)

Searchable (symbol or company name), sortable by any numeric column with nulls last, paged 100 rows at a time.
Columns: symbol, company name, sector, LTP (session close), change, change %, open, high, low, previous close, volume,
turnover, relative volume, market cap, 52-week high and low, technical trend (close > EMA20 > EMA50 > EMA200 is up,
close < EMA200 is down, otherwise mixed; the stock screener's rule), RSI 14 and F&O eligibility. Symbols open in
XChart. Badges mark F&O, ETF and corporate actions.

- **Saved layouts**: column sets saved by name in the browser (up to 10).
- **Watchlists**: filter by one of the user's watchlists; add any row to a watchlist. Watchlist filters are scoped
  to the signed-in user.
- **Not yet**: news availability (news work package, MKT-18 to MKT-21) and a basic-industry column (no source).
