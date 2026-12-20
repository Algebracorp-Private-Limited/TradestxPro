# Market Intelligence master specification (MKT-01 to MKT-25)

This file maps each MKT workstream to the place it lives in the terminal, where its data comes from, and its status. Status follows `docs/project/MARKET_OPTION_IMPLEMENTATION_REGISTER.json`, and this file must agree with that register. MKT ids sit under the Phase 4.1 register (`docs/project/MASTER_COMPLETION_REGISTER.md`), and B.01–B.70 are not renumbered.

## Ground rules for every MKT item

- **Real data only.** Every figure comes from a named source: NSE's public end-of-day files, the user's own broker connection, or computed from those. No made-up prices, volume, OI, news, Greeks or market data. When an item has no source, it says why and shows nothing in its place.
- **One calculation per figure.** A figure shown on several pages comes from the same function each time:
  - the equity scope (`lib/market/equities.ts`);
  - breadth (`lib/market/breadth.ts`);
  - index performance (`lib/market/indices.ts`);
  - F&O totals (`lib/market/fo-activity.ts`);
  - the trading calendar (`lib/xchart-sdk/calendar`).
- **Licensing.** NSE files are public end-of-day data. Their redistribution terms are being confirmed with NSE before public release. A user's broker data is for that user only. News, announcements, economic calendars and global quotes need licensed sources with redistribution rights. None is configured, and nothing is scraped.
- **Wording.**
  - A put-call ratio describes positioning, not dealer exposure.
  - Price-based sector or flow proxies are not institutional flows.
  - A composite score is not a probability of profit.

## Status by workstream

| Id | Workstream | Where | Data source | Status |
|---|---|---|---|---|
| MKT-01 | Market Overview | `/markets` | All sources below, from one call (`/api/markets/dashboard`) | Tested (WP2 PR 4). News, announcements, economic events and sentiment are blocked (no source) |
| MKT-02 | Index Intelligence and ticker strips | `/markets/indices`, ticker strips | NSE daily index file, broker quotes | Tested, merged ([PR 134](https://github.com/Algebracorp-Private-Limited/TradestxPro/pull/134)). The global strip is blocked (no licensed source) |
| MKT-03 | Sector Intelligence | `/markets/sectors`, `/markets/indices/[key]` | NSE index file, constituent lists, equity bhavcopy | Tested, merged ([PR 134](https://github.com/Algebracorp-Private-Limited/TradestxPro/pull/134)). Contribution analysis is blocked (no index weights) |
| MKT-04 | Sector Rotation | — | Would use MKT-03 performance; no institutional-flow claims | Not started |
| MKT-05 | Market Movers | `/markets/movers` | NSE equity bhavcopy, PR bundle, F&O bhavcopy | Tested, merged ([PR 132](https://github.com/Algebracorp-Private-Limited/TradestxPro/pull/132)) |
| MKT-06 | Market Heatmap | `/markets/heatmap` | Shared equity scope | Tested, merged ([PR 133](https://github.com/Algebracorp-Private-Limited/TradestxPro/pull/133)) |
| MKT-07 | Market Breadth | `/markets/breadth` | Shared equity scope; stored A/D history | Tested, merged ([PR 133](https://github.com/Algebracorp-Private-Limited/TradestxPro/pull/133)) |
| MKT-08 | Market Sentiment | Overview widget (unavailable) | Would combine breadth, volatility and positioning | Not started. No composite score is shown until it is built and validated |
| MKT-09 | Equity Market Watch | `/markets/watch` | Shared equity scope | Tested, merged ([PR 132](https://github.com/Algebracorp-Private-Limited/TradestxPro/pull/132)) |
| MKT-10 – MKT-13 | Technical, pattern and breakout scanners; volume intelligence | Existing screener and MarketScan; to be extended | Existing engines (no duplicates) | Not started |
| MKT-14 – MKT-16 | OI intelligence; futures and options market watch | Existing derivatives pages; to be extended | NSE F&O bhavcopy, broker chains | Not started |
| MKT-17 | Institutional Activity | — | Needs published FII/DII and bulk/block data under suitable terms | Not started |
| MKT-18 – MKT-21 | XNews, earnings calendar, corporate actions, economic calendar | Overview widgets (unavailable) | Need licensed sources | Not started; blocked on licensing |
| MKT-22 – MKT-23 | Global markets; commodities and currency | Global ticker strip (unavailable) | Need licensed sources | Not started; blocked on licensing |
| MKT-24 | Market AI Briefing | Overview "AI market read" uses the existing analysis card | Existing analysis service; no new paid calls | Not started as its own item |
| MKT-25 | Personalized Market Dashboard | The overview's layout is kept per browser | Server-saved layouts need a migration (owner approval) | Not started |

## MKT-01 Market Overview

`/markets` shows one dashboard of 14 widgets, filled by one request (`GET /api/markets/dashboard`, signed-in users only). Each widget names its source and links to its full page.

| Widget | What it shows | Source and rule |
|---|---|---|
| Major indices | The user's dashboard indices | Broker quote when a broker is connected, otherwise NSE's close and its date (`runTickers`) |
| Market session | Pre-open, open, closing session or closed; local IST time; next open | Shared NSE trading calendar: pre-open 09:00–09:15, normal 09:15–15:30, closing session 15:40–16:00 IST. No holiday dataset is bundled, so weekday holidays are flagged as unverified |
| Market breadth | Advances, declines, unchanged, A/D ratio, 52-week highs and lows, share above EMA20/50/200 | `breadthSnapshot`, the same as `/markets/breadth`. Stocks with a price-changing corporate action are left out and counted |
| Market sentiment | Unavailable | MKT-08 is not built, so no score is invented |
| Sector performance | Every NSE sectoral index's session change, best to worst | NSE daily index file. The list is dynamic, not hardcoded |
| Top 10 gainers / losers | The largest rises and falls against NSE's previous close | `queryEquities` categories `gainers` and `losers`, the same as Market Movers |
| Most active | Most traded by turnover | `turnover` category. Falls back to volume, and says so, when the PR bundle (migration 015) is absent |
| F&O pulse | Contracts per segment, put-call ratio by OI for index and stock options, stock-futures build-up counts | NSE F&O bhavcopy via `foTotals`, shared with `/api/options/activity`. Build-up needs `fo_futures` (migration 004) |
| Market heatmap | Each sector shaded by the average change of its stocks | `breadthSnapshot` sectors, with the heatmap's diverging colour scale |
| Latest news, Corporate announcements, Economic events | Unavailable | No licensed source (MKT-18, 20, 21) |
| AI market read | The existing market analysis card | `/api/ai/analysis`: Claude when configured, otherwise the rule-based read. Educational, and not a probability of profit |

**Customising.** Widgets can be shown, hidden and moved up or down. The layout is saved in the browser (`localStorage`, wrapped so a blocked storage still works). Unknown ids are dropped, and widgets added later are appended, so no widget can be lost. Server-saved layouts across devices belong to MKT-25.

**Performance** (dev server, scratch DB, NSE session 18 Dec 2026, 3,141 stocks, 169 indices):
- First request (cold lists): 1.5 s.
- Warm requests: 0.31–0.36 s.

**Remaining blockers for MKT-01:**
- News, announcements and economic events need licensed sources.
- Sentiment needs MKT-08.
- Turnover, market cap and band hits need migration 015.
- Build-up needs migration 004.
- Both migrations are awaiting owner approval.
