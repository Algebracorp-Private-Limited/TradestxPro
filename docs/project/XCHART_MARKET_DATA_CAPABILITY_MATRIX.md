# XChart PRO — Market-Data Capability Matrix (B.01.6)

> **Superseded by B.32:** see `XCHART_DATA_CAPABILITY_ASSESSMENT.md` (generated from `lib/xchart-pro/data-capability.ts`). This B.01 assessment is kept as the historical record; it predates the app's Dhan history, quote and option-chain integration.

Classes: **S** supported by existing verified data · **A** supported using explicitly labelled approximations ·
**D** requires additional data (available from a provider but not integrated) · **R** requires historical recording ·
**L** requires licensed third-party data · **N** not currently feasible.

"Verified data" today = NSE bhavcopy daily OHLCV (`candles`), F&O bhavcopy per-underlying OI (`fo_activity`),
broker quotes/option chain in the user's own session (`capabilities.ts`). Dhan feed items are **D** until the
owner test in `XCHART_DHAN_FEASIBILITY_REPORT.md` passes.

## Required minimum matrix

| Feature | Minimum data requirement | Class | Notes |
|---|---|---|---|
| Technical indicators | OHLCV | S | 202 indicators on daily bars; intraday NSE bars **D** (Dhan intraday) |
| Statistical trendlines | Historical prices | S | B.04 regression/quantile/swing tools |
| Volume profiles | Trade-level volume-at-price or labelled approximation | A now; D/R for true | OHLCV approximation spreads each bar's volume over its range — labelled "approximate profile" |
| OI intelligence | Timestamped futures/options OI | S (daily per underlying); D (per contract intraday) | B.24 uses the S part: daily per-underlying OI and the latest-session chain (`XCHART_XINTEREST_METHODOLOGY.md`) |
| Modelled GEX | Option chain, OI, Greeks, lot size | D (Dhan chain) / S (EOD chain + computed Greeks, labelled modelled) | Never dealer positioning |
| DOM | Market-depth feed | D | Dhan 5/20-level; 200-level possibly paid tier (not purchased) |
| Liquidity heatmap | Historical depth observations | R | Requires recording depth snapshots ourselves |
| True footprint | Individual trades with side classification | N | No trade prints with aggressor side found |
| True cumulative delta | Classified executed trades | N | |
| Big Trades | Individual trade records | N | |
| Iceberg detection | Order-level events or labelled inference | N (true) / A (labelled refill-episode inference from depth and quote snapshots, B.41) | |
| Queue analysis | Order-level data and priority rules | N | No MBO |
| Historical order-book replay | Recorded order-book events | R (snapshots only) | Snapshot replay, not event replay |
| Actual dealer positioning | Classified participant data | L/N | NSE publishes participant-wise OI (daily, aggregate) — category-level only, not dealer books |

## B.01–B.07 feature classification

| Feature | Class |
|---|---|
| All manual drawing tools (trend, channels, Fibonacci, pitchfork, Gann) | S (anchors only) |
| Regression, quantile, ATR, volatility, Donchian, Keltner, VWAP channels; swing/multi-touch/breakout trendlines; auto Fibonacci; auto pitchfork; statistical median-line and Fibonacci outcome analysis | S (OHLCV) |
| Volume-weighted / volume-confirmed tools | S (bar volume) — volume-at-price variants A |
| OI-confirmed trendline/channel/Fibonacci/pitchfork | S for daily per-underlying OI when supplied; unavailable state otherwise |
| Liquidity-confirmed tools | D/R → explicit unavailable state |
| Order-flow-confirmed tools | N → explicit unavailable state |
| Gamma-confluence tools | D (needs B.42 XGamma engine) → explicit unavailable state |
| Multi-timeframe tools | S (resampling of available bars; no intraday NSE store) |

Rule: where data is missing the tool returns `{ status: "unavailable", missing: [...], blocker }`; nothing is
silently substituted.
