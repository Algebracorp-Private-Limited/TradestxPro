# XI.05 — Autonomous Market Intelligence

Owner-only, research only. Page: `/agent/xintelligence/market`. API: `GET /api/agent/xintelligence/market` (`adminHandler`). It researches the market environment before any instrument, and always produces research: when no opportunity qualifies, it lists watchlist candidates with the conditions that remain unsatisfied.

## Audit: what was reused

| Research area | Source (existing) | State |
|---|---|---|
| Major indices | `lib/market/indices.ts` `indexPerformance` (1d … 1y) | wired |
| Sectoral indices, sector rotation, relative strength | `indexPerformance` over `SECTORAL_INDICES`, relative to NIFTY 50 | wired |
| Market breadth, leading / weak sectors | `lib/market/breadth.ts` `breadthSnapshot` | wired |
| Top 10 gainers / losers, unusual volume | `lib/market/equities.ts` `queryEquities` (same rules as Market Movers) | wired |
| Market volatility | India VIX bars, NIFTY realised volatility and ATR from the regime engine | wired |
| Market regime | `lib/intelligence/technical/regime.ts`, mapped by `classifyMarket` | wired |
| Opportunities (investment, swing, positional) | `lib/intelligence/equity/setup.ts` over NIFTY 50 | wired |
| Intraday, scalping | equity engine refuses without real-time quotes and intraday bars | reported unavailable |
| Hedging, strategy trading | `rankStrategies` on the NIFTY chain (protective structures / defined-risk) | wired |
| Economic calendar, announcements, earnings, news, global markets, institutional flows, material events | none licensed | reported unavailable, never estimated |

No new engine: the brief uses one XI.04 `ResearchContext` (regime, VIX, breadth, sectors, chain each loaded once), one regime classification per stock shared by every horizon, and the scanner's bar loader (`loadSeries`, now exported).

## Market regime classes

`classifyMarket` maps the regime engine onto the programme's ten classes:

- Trends keep their class: Strong/Moderate bullish/bearish (a 20-session breakout/breakdown counts as Moderate).
- Without a trend: Event-driven (a known scheduled event), else Volatility expansion (ATR expanding), else Volatility contraction (contracting range), else Range-bound (sideways, mean reversion) or Consolidation (low/high-volatility consolidation), else Uncertain.
- `also` lists every class that holds (e.g. Strong bullish + Volatility contraction).
- Event-driven is never assigned without an events calendar; the page says so.

## Sector rotation

Quadrants from performance relative to NIFTY 50: 1-month and 1-week both above = Leading; 1-month above, 1-week below = Weakening; 1-month below, 1-week above = Improving; both below = Lagging. A reading, not a forecast.

## Opportunity board

- Qualified: the equity engine's ENTER IF CONFIRMED / WAIT FOR CONFIRMATION setups (each still needs its confirmation).
- Watchlist: WATCHLIST setups with their unmet conditions (the confirmation trigger and the engine's reasons).
- A class is "not researched" with the engine's single reason when every setup is insufficient for the same reason (intraday horizons, stale data).
- The equity engine uses one rule set for the daily-bar horizons (they differ in the time exit); a board repeating another says so. Horizon-specific rules arrive with XI.06.
- No entry, stop or target is shown; ranks are not probabilities.

## Verification

The brief runs the XI.04 verification over every source it loaded (shared context and each stock's bars): stale, synthetic or invalid data blocks, and the page shows the blockers. Research evaluation time is passed into the server sources, so freshness is judged on one clock.

## Limitations

- End-of-day data: research for the next session; intraday and scalping need a real-time feed and stored intraday bars.
- The equity scan covers NIFTY 50; commodity, forex and crypto are not scanned (no data entitlement, XI.11–XI.13).
- No news, events, earnings, global-market or institutional-flow source.
