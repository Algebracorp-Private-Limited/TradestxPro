# XI.13 — Crypto intelligence agent

Owner-only page: `/agent/xintelligence/crypto` · API: `GET /api/agent/xintelligence/crypto?asset=BTC`.
Research only: no order path.

## Audit

| Area | Found | Decision |
|---|---|---|
| Crypto data | `lib/delta.ts`: Delta Exchange India public candles and product list, used by XChart only. | Reused and extended with the public ticker (funding, OI, OI change over 6 hours, basis, best bid/ask, 24-hour stats) and the product specification (contract value, initial and maintenance margin, fees, leverage limits). The candle cache key now includes the bar count. |
| Research core | XI.11/XI.12 `asset-core.ts` (`researchFeed`). | Reused: XI.06 profiles on the perpetual's own candles, gated opportunities, seasonality, volatility, correlation. |
| Regulation | `ACTIONABLE_RECOMMENDATIONS`, `PERSONALIZED_RECOMMENDATIONS`. | New flag `CRYPTO_RECOMMENDATIONS` (off by default). Crypto levels need both it and `ACTIONABLE_RECOMMENDATIONS`; securities approvals do not authorise crypto services. |
| Provenance | Entitlements covered broker sessions, EOD files and licensed feeds. | New entitlement `public-api` for Delta's public market data (a snapshot, delayed by at most 2 minutes to count as live). |

## What the agent provides

- **Assets:** BTC, ETH, SOL, XRP. Each has a USD perpetual and an INR spot pair.
- **Derivatives:**
  - funding per interval and annualised, assuming 3 intervals a day;
  - funding per lot per day;
  - basis to the spot index;
  - OI in USD and its 6-hour change;
  - 6-hour price/OI positioning (an inference).
- **Liquidity:** top-of-book spread in basis points and 24-hour turnover.
- **Technical analysis:** XI.06 intraday (5m/15m/30m/1h), positional (1h/4h/1D) and swing (1D/1W/1M) profiles on completed candles only. Monthly bars are aggregated from daily candles.
- **Volatility and correlation:**
  - realised volatility annualised over 365 days, and ATR;
  - 60-day correlation with Bitcoin, with a stability check (not predictive).
- **Margin:** the exchange's initial margin is read from the product spec (verified). Capital per lot is shown at the platform's 2× leverage cap, never the exchange's maximum.
- **Risk controls:** leverage cap, liquidation risk, funding, fees, 24-hour market, custody, and the absence of securities-market protections.
- **Not configured:** liquidation data, exchange flows, on-chain data, Bitcoin dominance, sentiment and global liquidity.

## Monitoring

The market trades 24 hours a day. No scheduled crypto monitor is configured, so the research refreshes on each request. A 24-hour monitor needs the scheduler (owner action).

## Limitations

- Depth beyond the best bid/ask is not read.
- The XI.04 orchestrator's crypto agent does not load Delta data yet; it points to this page.
- Monthly profiles need 60 months of history; younger products report the 1M frame as unavailable.
