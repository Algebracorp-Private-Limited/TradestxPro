# XChart PRO — DeepCharts Competitive Assessment (B.01.3; B.31 and B.51 assessments brought forward)

## Evidence method and limits

`deepcharts.com` cannot be fetched from the build environment (blocked). Findings come from **web-search summaries of official DeepCharts pages**; no authenticated or premium feature was accessed and no proprietary algorithm is known to us. Where a methodology is not public, the proposed implementation is an **original TradestXPro methodology**, independently designed, and is never claimed to reproduce DeepCharts behaviour. No DeepCharts text, code or graphics are reused.

Official references discovered: https://www.deepcharts.com/pro-offers · https://www.deepcharts.com/features/deepgamma · https://www.deepcharts.com/helpcenter/article/deep-v-tracker · https://www.deepcharts.com/changelog/v16 · https://www.deepcharts.com/helpcenter · https://www.deepcharts.com/

## New Studies

### 1. Deep Frame Engine

| Field | Assessment |
|---|---|
| Official feature name | Deep Frame Engine |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Named as a new study (statistical framing of a session; inferred from the name only). |
| Verified capabilities | Feature name listed on the offers page. |
| Unverified proprietary behaviour | All behaviour and calculations (proprietary; not publicly described). |
| Required market data | Trade-level volume-at-price; session metadata. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XFrame Intelligence (original): session volume profile, POC/VAH/VAL, opening location, value migration and historical conditional outcome distributions. |
| Dependencies | B.23 volume profile, B.32/B.33 data, B.03 overlay contract. |
| Feasibility | Feasible with OHLCV approximation now (labelled); true profile needs intraday trade data. |
| Implementation package | B.52 |
| Acceptance criteria | Every framed level carries source snapshot, method, data quality; out-of-sample outcome stats; no claim of reproducing Deep Frame Engine. |

### 2. Deep Trades Reversal

| Field | Assessment |
|---|---|
| Official feature name | Deep Trades Reversal |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Named as a reversal study based on trade activity (inferred from name). |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Signal definition, thresholds, inputs. |
| Required market data | Individual trades with side; depth. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | Candlestick reversal detectors (61), equity setup engine. |
| Proposed original implementation | XReversal Intelligence (original) combining absorption, delta divergence, exhaustion, failed breakout, OI reversal, candle confirmation. |
| Dependencies | B.35–B.38, B.24, B.17. |
| Feasibility | Partially feasible: OHLCV/OI components now; trade components need data not verified on Dhan. |
| Implementation package | B.53 |
| Acceptance criteria | Formation/confirmation/invalidation timestamps; no future-bar leakage; walk-forward event study. |

### 3. Deep Radar

| Field | Assessment |
|---|---|
| Official feature name | Deep Radar |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Named as a multi-instrument scanning study. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Ranking criteria. |
| Required market data | Cross-instrument quotes, volume, OI. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | MarketScan AI, F&O scanner. |
| Proposed original implementation | XMarket Radar (original): pressure, relative volume, OI expansion/contraction, trend, volatility regime, percentiles, conflict detection. |
| Dependencies | B.24, B.23, MarketScan. |
| Feasibility | Feasible on EOD data now; intraday needs live feed. |
| Implementation package | B.54 |
| Acceptance criteria | Percentile ranks computed only from past data; conflicts shown, not hidden. |

### 4. Deep V Tracker 2.0

| Field | Assessment |
|---|---|
| Official feature name | Deep V Tracker 2.0 |
| Official source | https://www.deepcharts.com/helpcenter/article/deep-v-tracker |
| Publicly documented purpose | Volume-zone tracking with pattern and absorption/pressure modules (per help-centre summary). |
| Verified capabilities | Help-centre summary mentions pattern module (acceleration/exhaustion/slowdown) and absorption & pressure zones. |
| Unverified proprietary behaviour | Exact zone algorithm and thresholds. |
| Required market data | Trade-level volume and side. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XVolume Tracker (original): significant clusters, persistence, migration, untested POC, lifecycle. |
| Dependencies | B.23, B.34–B.36. |
| Feasibility | Approximation feasible from OHLCV; true version needs trades. |
| Implementation package | B.55 |
| Acceptance criteria | Zones carry lifecycle and evidence; approximations labelled. |

### 5. Deep Flow

| Field | Assessment |
|---|---|
| Official feature name | Deep Flow |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Named as an order-flow momentum study (inferred). |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | All methodology. |
| Required market data | Classified trades, depth. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XFlow Momentum (original): arrival rate, aggressive volume, delta velocity/acceleration, price impact. |
| Dependencies | B.33–B.36. |
| Feasibility | Not currently feasible: requires trade-level side data not verified on Dhan. |
| Implementation package | B.56 |
| Acceptance criteria | Unavailable state until data verified; no proxy presented as observed flow. |

### 6. Deep Zones

| Field | Assessment |
|---|---|
| Official feature name | Deep Zones |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Named as an automatic zone study. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Zone construction. |
| Required market data | Price, volume, order flow. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | Support/resistance in equity setup engine. |
| Proposed original implementation | XSmart Zones (original) multi-factor zones with source, formation time, methodology, strength score, lifecycle, invalidation. |
| Dependencies | B.04 zones, B.06 clusters, B.23, B.42. |
| Feasibility | Feasible for price/volume factors now. |
| Implementation package | B.57 |
| Acceptance criteria | Strength score documented as a score, not a probability. |

## Premium Features

### 7. DeepGamma Institutional

| Field | Assessment |
|---|---|
| Official feature name | DeepGamma Institutional |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Gamma exposure research tier (premium). |
| Verified capabilities | Listed as premium; DeepGamma page describes hedging-flow anticipation from options data. |
| Unverified proprietary behaviour | Model, data vendor fields, sign conventions. |
| Required market data | Option chain with OI, Greeks; participant data. |
| Mathematical methodology available publicly | Generic GEX = Σ Γ·OI·multiplier·S²·0.01 is public knowledge; their exact variant unknown. |
| Existing TradestXPro equivalent | OptionVision Greeks (Black-Scholes, QuantLib validated). |
| Proposed original implementation | XGamma Institutional (original research): term structure, scenarios, historical snapshots, with explicit sign assumptions. |
| Dependencies | B.42–B.44, B.64. |
| Feasibility | Feasible as modelled, OI-based exposure; never 'dealer positioning'. |
| Implementation package | B.64 |
| Acceptance criteria | Units, multiplier, sign assumption and provenance on every value. |

### 8. DeepGamma Prime

| Field | Assessment |
|---|---|
| Official feature name | DeepGamma Prime |
| Official source | https://www.deepcharts.com/features/deepgamma |
| Publicly documented purpose | Modelled gamma levels for index products. |
| Verified capabilities | Page summary: anticipates market-maker hedging flows using CBOE participant data for SPX (also NDX/QQQ/SPY); web version separate subscription. |
| Unverified proprietary behaviour | Calculation details; US participant data not applicable to NSE. |
| Required market data | Option chain, OI, Greeks; (US) participant data. |
| Mathematical methodology available publicly | Public GEX formula only. |
| Existing TradestXPro equivalent | OptionVision. |
| Proposed original implementation | XGamma Prime (original): modelled exposure, gamma flip, walls, regime for NIFTY/BANKNIFTY/FINNIFTY options from NSE chain. |
| Dependencies | B.42–B.44, Dhan option chain. |
| Feasibility | Feasible as modelled exposure; NSE has no equivalent of CBOE participant feed verified. |
| Implementation package | B.63 |
| Acceptance criteria | Never labelled as actual dealer positioning; positive gamma ≠ bullish. |

### 9. DeepGamma Chain

| Field | Assessment |
|---|---|
| Official feature name | DeepGamma Chain |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Option-chain exposure view. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Layout and metrics. |
| Required market data | Option chain. |
| Mathematical methodology available publicly | Public. |
| Existing TradestXPro equivalent | OptionVision chain, OI analytics. |
| Proposed original implementation | XGamma Chain (original): strike/expiry OI, modelled GEX/DEX per strike. |
| Dependencies | B.42, Dhan option chain (1 req/3 s). |
| Feasibility | Feasible. |
| Implementation package | B.62 |
| Acceptance criteria | Observed vs modelled columns separated. |

### 10. Deep NQ Effort by Fabervaale

| Field | Assessment |
|---|---|
| Official feature name | Deep NQ Effort by Fabervaale |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Third-party effort study for Nasdaq futures. |
| Verified capabilities | Name listed (attributed to a third party). |
| Unverified proprietary behaviour | Methodology (third-party IP). |
| Required market data | Trades, volume. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XEffort Intelligence (original): price movement per unit volume, delta efficiency, OI-adjusted movement. |
| Dependencies | B.23, B.35. |
| Feasibility | OHLCV-based efficiency feasible now; delta variants need trades. |
| Implementation package | B.58 |
| Acceptance criteria | No claim of reproducing the third-party study. |

### 11. Deep Trades

| Field | Assessment |
|---|---|
| Official feature name | Deep Trades |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Large/aggregated trades visualisation. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Aggregation rules. |
| Required market data | Individual trades. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XTrade Intelligence: large trade detection from verified trade records only. |
| Dependencies | B.33, B.38. |
| Feasibility | Blocked: individual trade prints not found in Dhan public docs. |
| Implementation package | B.38/B.59 |
| Acceptance criteria | Unavailable state until trade-level data is verified. |

### 12. Deep V-Tracker

| Field | Assessment |
|---|---|
| Official feature name | Deep V-Tracker |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Earlier version of the volume tracker. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Algorithm. |
| Required market data | Trades. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | Covered by XVolume Tracker. |
| Dependencies | B.55. |
| Feasibility | As #4. |
| Implementation package | B.55 |
| Acceptance criteria | As #4 (not counted twice). |

### 13. Pattern Builder & Auto-Backtester

| Field | Assessment |
|---|---|
| Official feature name | Pattern Builder & Auto-Backtester |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | User-defined patterns with automatic backtesting. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Rule language, statistics. |
| Required market data | OHLCV (+ order flow). |
| Mathematical methodology available publicly | Backtesting methodology is public knowledge. |
| Existing TradestXPro equivalent | Backtest engine (walk-forward), pattern detectors. |
| Proposed original implementation | XPattern Builder (typed declarative rules, no code execution) + automatic pattern backtester with MFE/MAE, walk-forward, out-of-sample. |
| Dependencies | B.03 rule contract, B.60–B.61, B.22. |
| Feasibility | Feasible on OHLCV. |
| Implementation package | B.60–B.61 |
| Acceptance criteria | Look-ahead and survivorship controls; no fabricated results. |

## General Features

### 14. Big Trades

| Field | Assessment |
|---|---|
| Official feature name | Big Trades |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Highlight large executed trades. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Thresholds. |
| Required market data | Individual trades. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | As Deep Trades. |
| Dependencies | B.33. |
| Feasibility | Blocked (data). |
| Implementation package | B.38 |
| Acceptance criteria | Never derived from cumulative-volume deltas. |

### 15. Multi-year historical data

| Field | Assessment |
|---|---|
| Official feature name | Multi-year historical data |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Long historical datasets. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Depth/granularity. |
| Required market data | Historical bars/ticks. |
| Mathematical methodology available publicly | None found in public sources. |
| Existing TradestXPro equivalent | ~420 daily sessions NSE; SDK supports large series. |
| Proposed original implementation | Dhan historical (daily since inception; intraday limited window, UNVERIFIED) + recording. |
| Dependencies | B.32, B.16. |
| Feasibility | Daily: feasible; tick history: not available. |
| Implementation package | B.32 |
| Acceptance criteria | Coverage report per instrument. |

### 16. All Orderflow Indicators

| Field | Assessment |
|---|---|
| Official feature name | All Orderflow Indicators |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Order-flow indicator suite. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | List and formulas. |
| Required market data | Classified trades, depth. |
| Mathematical methodology available publicly | Generic definitions public. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XFlow suite (footprint, delta, CVD, imbalance). |
| Dependencies | B.34–B.36. |
| Feasibility | Blocked on trade-side data; approximations only if labelled. |
| Implementation package | B.34–B.36 |
| Acceptance criteria | Observed vs approximated always labelled. |

### 17. Deep Replay

| Field | Assessment |
|---|---|
| Official feature name | Deep Replay |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Historical market replay. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Tick replay fidelity. |
| Required market data | Historical bars/ticks. |
| Mathematical methodology available publicly | Public concept. |
| Existing TradestXPro equivalent | None on /charts. |
| Proposed original implementation | XReplay PRO bar replay (OHLCV) then recorded-tick replay. |
| Dependencies | B.27, B.68. |
| Feasibility | Bar replay feasible. |
| Implementation package | B.27/B.68 |
| Acceptance criteria | No future bars visible during replay. |

### 18. Advanced DOM

| Field | Assessment |
|---|---|
| Official feature name | Advanced DOM |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Depth of market ladder. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Features. |
| Required market data | Market depth feed. |
| Mathematical methodology available publicly | Public concept. |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XLiquidity DOM from Dhan 20-level (and 200-level if entitled) depth. |
| Dependencies | B.39, Dhan depth WebSocket. |
| Feasibility | Feasible for live display if entitlement verified; redistribution rights UNVERIFIED. |
| Implementation package | B.39 |
| Acceptance criteria | Shows displayed quantities, never as executed volume. |

### 19. Demo Trading

| Field | Assessment |
|---|---|
| Official feature name | Demo Trading |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Simulated trading. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Fill model. |
| Required market data | Quotes. |
| Mathematical methodology available publicly | Public concept. |
| Existing TradestXPro equivalent | Paper trading engine (migration 007). |
| Proposed original implementation | Extend XPaper Trading. |
| Dependencies | B.68. |
| Feasibility | Feasible. |
| Implementation package | B.68 |
| Acceptance criteria | Simulated fills labelled. |

### 20. Portfolio Risk Manager

| Field | Assessment |
|---|---|
| Official feature name | Portfolio Risk Manager |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Account-level risk controls. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Rules. |
| Required market data | Positions, quotes. |
| Mathematical methodology available publicly | Public concepts. |
| Existing TradestXPro equivalent | Risk sizing/costs, portfolio optimisation foundation (4.1A). |
| Proposed original implementation | XPortfolio Risk Manager. |
| Dependencies | B.65. |
| Feasibility | Feasible. |
| Implementation package | B.65 |
| Acceptance criteria | Limits are advisory; no automated order placement. |

### 21. Trade Copier — Beta

| Field | Assessment |
|---|---|
| Official feature name | Trade Copier — Beta |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Copy trades across accounts. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Mechanics. |
| Required market data | Broker execution APIs. |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | Not implemented: live trading and trade copying are prohibited without regulatory approval. |
| Dependencies | Regulatory assessment. |
| Feasibility | Not authorised. |
| Implementation package | Deferred (Section 10) |
| Acceptance criteria | Requires SEBI/commercial approval; disabled. |

### 22. Deep Templates

| Field | Assessment |
|---|---|
| Official feature name | Deep Templates |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Saved chart templates. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Format. |
| Required market data | None. |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | SDK layouts. |
| Proposed original implementation | XTemplates. |
| Dependencies | B.15, B.67. |
| Feasibility | Feasible. |
| Implementation package | B.67 |
| Acceptance criteria | Versioned, validated imports. |

### 23. 24/7 Support

| Field | Assessment |
|---|---|
| Official feature name | 24/7 Support |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Customer support. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | SLA. |
| Required market data | n/a |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | Help Centre/support tickets (Section 10 roadmap). |
| Dependencies | Commercial. |
| Feasibility | Business decision. |
| Implementation package | Section 10 |
| Acceptance criteria | Not a software deliverable in B-programme. |

### 24. Freeze Feature

| Field | Assessment |
|---|---|
| Official feature name | Freeze Feature |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Freeze a chart state for study. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Semantics. |
| Required market data | Chart state. |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XFreeze versioned analytical snapshot (contract in B.03). |
| Dependencies | B.03, B.66. |
| Feasibility | Feasible. |
| Implementation package | B.66 |
| Acceptance criteria | Frozen data visibly distinct from live. |

## Commercial and Educational Features

### 25. AI Assistant and monthly token allocation

| Field | Assessment |
|---|---|
| Official feature name | AI Assistant and monthly token allocation |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | AI assistant with token quota. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Model/provider. |
| Required market data | Chart context. |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | TradeVision AI, Multi-AI consensus foundation. |
| Proposed original implementation | XChart AI over deterministic snapshots; usage credits in Section 10. |
| Dependencies | B.29, 4.1G-O. |
| Feasibility | Feasible; paid providers need authorisation. |
| Implementation package | B.29 |
| Acceptance criteria | AI interprets computed values only. |

### 26. Deeptrader Cup

| Field | Assessment |
|---|---|
| Official feature name | Deeptrader Cup |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Trading competition. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Rules. |
| Required market data | n/a |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | TradestXPro Trading Championship (Section 10). |
| Dependencies | Regulatory/commercial. |
| Feasibility | Needs assessment. |
| Implementation package | Section 10 |
| Acceptance criteria | Not built in B-programme. |

### 27. Orderflow Mastery Course

| Field | Assessment |
|---|---|
| Official feature name | Orderflow Mastery Course |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Education. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Content (copyrighted). |
| Required market data | n/a |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | XAcademy (original content). |
| Dependencies | Commercial. |
| Feasibility | Business decision. |
| Implementation package | Section 10 |
| Acceptance criteria | Original material only. |

### 28. Discord community

| Field | Assessment |
|---|---|
| Official feature name | Discord community |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Community. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | n/a |
| Required market data | n/a |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | Trader Community (Section 10). |
| Dependencies | Commercial. |
| Feasibility | Business decision. |
| Implementation package | Section 10 |
| Acceptance criteria | — |

### 29. Profile Framing Sessions

| Field | Assessment |
|---|---|
| Official feature name | Profile Framing Sessions |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Live educational sessions on profile framing. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Content. |
| Required market data | n/a |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | Educational content (Section 10). |
| Dependencies | Commercial. |
| Feasibility | Business decision. |
| Implementation package | Section 10 |
| Acceptance criteria | — |

### 30. Weekly market levels

| Field | Assessment |
|---|---|
| Official feature name | Weekly market levels |
| Official source | https://www.deepcharts.com/pro-offers |
| Publicly documented purpose | Published weekly levels. |
| Verified capabilities | Name listed. |
| Unverified proprietary behaviour | Level methodology. |
| Required market data | Market data. |
| Mathematical methodology available publicly | n/a |
| Existing TradestXPro equivalent | None. |
| Proposed original implementation | Weekly research (Section 10); any published levels must follow research-analyst regulations. |
| Dependencies | Regulatory. |
| Feasibility | Needs SEBI RA assessment. |
| Implementation package | Section 10 |
| Acceptance criteria | Not built in B-programme. |

## Summary

- Distinct capability families: 30 named features map to 24 distinct engineering items (Deep V-Tracker and Deep V Tracker 2.0 → one; Big Trades and Deep Trades → one family; commercial items are not software).
- Data-blocked on verified Dhan public documentation: true footprint, cumulative delta, Big/Deep Trades, order-flow momentum (no individual trade prints with aggressor side found).
- Feasible now with labelled approximations: framing, zones, radar, effort (OHLCV/OI-based), modelled gamma exposure.
- Not authorised: Trade Copier, competitions, paid research and education (Section 10).
