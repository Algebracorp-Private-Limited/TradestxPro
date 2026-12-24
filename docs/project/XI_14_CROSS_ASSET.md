# XI.14 — Cross-asset intelligence engine

Owner-only page: `/agent/xintelligence/cross-asset`.
API: `GET /api/agent/xintelligence/cross-asset?focus=NIFTY&basket=RELIANCE,TCS`.
Research only: there is no order path.

## Audit

| Area | Found | Decision |
|---|---|---|
| Shared research | XI.04 `ResearchContext` + `serverSources`: daily bars, regime, futures, chain analytics and sector performance, each loaded once with provenance. | Reused. Every relationship uses the agents' verified series; nothing is re-fetched by a new gateway. |
| Correlation | XI.11 `returnsCorrelation`: daily returns joined on common dates, with a first-half/second-half stability check. | Reused for every pair. |
| Series on the platform | NSE equities, indices and India VIX (EOD). NIFTY BANK (14) and NIFTY IT (10) constituents are stored. NIFTY chain IV covers the current session only. Delta BTC daily candles. Agent stock and option positions. | Used as listed. |
| Not on the platform | Gold, crude, DXY, rates, USD/INR, global liquidity, IV history. | The relationship is reported as unavailable, naming each missing series. |

## Relationships

| Relationship | Computed from | Output |
|---|---|---|
| Equity + Futures + Options | Focus instrument's regime direction, futures price/OI aggregate (inference), option OI change (inference). | Aligned, conflicting or insufficient; validates or rejects a directional opportunity. |
| Banking stocks + BANKNIFTY | NIFTY BANK and each constituent's daily bars. | 60-session correlation per bank (with stability); share of banks moving with the index over 20 sessions → broad / mixed / narrow. |
| Gold + DXY + rates | — | Unavailable (no commodity, DXY or rate series). |
| Crude + USD/INR | — | Unavailable (no commodity or currency series). |
| Sector rotation + equity volume | 1W and 1M sectoral index returns relative to NIFTY 50; constituents' 20/60-session volume ratio. | Leaders, laggards, emerging leadership (1-week rank ≥ 3 places above the 1-month rank), and volume confirmation where constituents exist. |
| India VIX + option IV | VIX percentile over 250 sessions; NIFTY ATM IV now; VIX–NIFTY 60-session correlation. | Rich, cheap or mid-range premium and the option structures that suit it. IV is compared at one point because no IV history is stored. |
| Crypto + global liquidity | BTC (Delta) and NIFTY returns on common dates, over 60 and 120 sessions. | Co-movement or independence. Global liquidity is unavailable. |
| Portfolio + correlated exposures | The basket given, or the owner's open stock and option positions: pairwise 60-session correlation and industry weights (by position value when known). | Highly correlated pairs (≥ 0.7), industry concentration (≥ 40%), and a heat-map matrix. |

A correlation describes its window only. It changes over time and is never treated as a permanent or predictive rule. The stability check flags windows whose halves disagree.

## Live check (local, NSE EOD to 18 Dec, Delta live)

- **NIFTY:** regime, futures and option OI all bullish ("aligned 3/3").
- **Banks:** 7 of 14 up over 20 sessions (mixed); median correlation with BANKNIFTY 0.61.
- **Volatility:** VIX 13.39, the 42nd percentile; ATM IV 16.88%.
- **Crypto:** BTC–NIFTY correlation −0.01 over 60 sessions (independent).
- **Basket:** TCS/INFY correlation 0.78, flagged.

## Limitations

- Sector volume confirmation covers only sectors with stored constituents (NIFTY BANK, NIFTY IT).
- Commodity, currency, rate and global-liquidity relationships wait on those data sources (see XI.11/XI.12 owner actions).
- The XI.04 orchestrator does not call this engine yet; XI.15/XI.16 consolidation can consume `crossAsset()` directly.
