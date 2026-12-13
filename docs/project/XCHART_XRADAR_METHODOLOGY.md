# XChart PRO — XMarket Radar (B.54)

XMarket Radar is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to reproduce, any
third-party scanner; no proprietary methodology is publicly available (`XCHART_STUDY_READINESS.md`, B.51). It computes
the same features for a list of instruments, ranks each feature across the list and against the instrument's own past,
and lists where the features disagree. **There is no blended radar score**: any weighting of the features would be
arbitrary, so the reader sorts by the feature they care about. Nothing here is a forecast or a probability.

Code: `lib/xchart-pro/studies/xradar.ts` (features, ranking), `lib/xchart-pro/studies/xradar-run.ts` (scan with
injected loaders), `app/api/intelligence/radar/route.ts` (route), `components/chart/pro/radar-panel.tsx` (UI).
Tests: `tests/xchart-pro-xradar.test.ts`. Open it from **Advanced Studies → XMarket Radar**.

## Scan

* Up to 25 `NSE:`, `NSEIDX:` or `BSEIDX:` symbols per scan, on the chart's timeframe; one request per click
  (rate limit `radar`, 6 per minute per user; feature flag `MARKET_ANALYTICS`).
* Bars come from the chart's data source (`getBars`); only **completed** bars are used (the forming bar is dropped).
* OI is the end-of-day futures OI of NSE F&O underlyings (`readOiData`, aligned with B.24 `alignOi`), on daily, weekly
  and monthly timeframes only. Nothing is filled in: a symbol without data is listed with the reason.

## Features (last completed bar; each uses that bar and earlier bars only)

| Feature | Definition | Source |
|---|---|---|
| Buying pressure / selling pressure | Σ max(±CLV, 0)·volume ÷ Σ volume over 20 bars; CLV = ((c − l) − (h − c)) ÷ (h − l), clamped to [−1, 1]; reported separately | new |
| Relative volume | volume ÷ mean of the previous 20 bars (same time-of-day slot intraday) | B.23 `relativeVolume` |
| OI change, OI change z | last futures OI change (%) and its z against the previous 50 changes, with the conventional price/OI label | B.24 `oiEvents`, `priceOiDays` |
| Trend strength, t-stat | 100·R² of log-close on time over 50 bars; direction only when abs(t) ≥ 2 | B.04 `trendStrength` |
| Volatility | EWMA (λ = 0.94) volatility of log returns, annualised (252 sessions; intraday 252 × bars per session) | new |
| Abnormal volume z | robust z of ln(1 + volume) against the median and MAD (×1.4826) of the previous 50 bars | new |
| 20-bar return | close ÷ close 20 bars earlier − 1 | new |

**Own-history percentile** = the feature's rank among its previous 250 values plus itself (B.24 `percentileRank`).
**Cross-instrument rank** = the feature's percentile among the instruments whose last completed bar is the latest in
the scan; instruments with an older last bar are marked **stale** and not ranked.

**Not on the radar:** liquidity strength and gamma concentration. One depth snapshot and one option chain per
instrument would exceed broker and exchange rate limits, so each row lists them as unavailable with that reason and
points to the DOM and Gamma Exposure views on the chart.

## Conflicts and alerts

* Conflicts: the direction of net pressure (abs(buy − sell) ≥ 0.1), trend (abs(t) ≥ 2) and the 20-bar return are
  compared; when some point up and others down, the disagreeing features are listed. A price move with falling OI is
  listed as "not confirmed by OI" with the conventional label (OI does not show who traded).
* Alerts (a list in the radar; nothing is sent anywhere): relative volume ≥ 2, abs(abnormal z) ≥ 3, volatility at or
  above the 95th percentile of its own past, abs(OI change z) ≥ 2.

## Validation

* Pressure: closes at the high are all buying, at the low all selling; zero-range bars contribute nothing.
* Causality: pressure, volatility and abnormal-volume series on a prefix equal the full-run series on the same bars;
  the feature vector on a prefix does not depend on later bars.
* A planted volume spike produces the relative-volume and abnormal-volume alerts; a trend with a sharp recent drop is
  listed as a conflict, not averaged into a score; falling OI on a rise is labelled conventionally and flagged.
* Ranking excludes stale instruments; the scan drops the forming bar, aligns OI by IST date, and reports per-symbol
  failures without failing the scan; intraday scans never request OI.

## Limits

* One scan covers at most 25 instruments; larger universes stay in the market scan (`/ai-intelligence/market-scan`).
* OI is end-of-day; intraday scans have no OI features.
* Ranks are relative to the scanned list: a different list gives different ranks.
