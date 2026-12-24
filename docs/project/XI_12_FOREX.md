# XI.12 — Forex intelligence agent

Owner-only page: `/agent/xintelligence/forex` · API: `GET /api/agent/xintelligence/forex?pair=USDINR`.
Research only: no order path.

## Audit

| Area | Found | Decision |
|---|---|---|
| Currency market data | None. The XI.02 provider matrix lists brokers that offer NSE CDS, but no adapter call or currency instrument master exists, and currency bhavcopies are not ingested. | Built on the XI.11 asset core with a pluggable feed; the page reports the gap. |
| Shared research | XI.11 `asset-core.ts`. | The per-feed research (curve, positioning, volatility, seasonality, gated opportunities) moved into `researchFeed()`, shared with XI.11 and XI.13. |

## What the agent provides

- Pairs: USDINR, EURINR, GBPINR, JPYINR (INR pairs); EURUSD, GBPUSD, USDJPY (cross pairs listed in India); AUDUSD, USDCHF, USDCAD (international, research only).
- Futures curve and the implied annualised forward premium of the near contract (the market's rate differential plus any basis).
- OI positioning (an inference), realised volatility and ATR, seasonality, the XI.06 swing and positional profiles, and currency strength across the pairs a feed supplies.
- Drivers: central bank policy, interest-rate differential, inflation, growth, the economic calendar and the Dollar Index. Each stays "not configured" until a source supplies it.
- Execution permission (`executionPermission`):
  - Exchange-traded INR and cross pairs: "eligible after legal review", on NSE or BSE currency derivatives only. INR pairs carry the RBI underlying-exposure caution.
  - International pairs: "not permitted", research only.
  - Live execution stays disabled in every case.

## Gates

These are the same as XI.11: levels are withheld when actionable recommendations are off or verification blocks, sizing when personalised recommendations are off, and a plan qualifies only on live prices.

## Limitations and owner actions

- Integrating a currency source needs:
  - a broker adapter call for NSE CDS, or ingestion of the currency bhavcopy;
  - a currency instrument master;
  - a legal review of the RBI exposure rules before any execution.
- No policy, rate or macro source is configured.
