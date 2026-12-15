# XChart PRO — XEffort Intelligence (B.58)

XEffort Intelligence is an **original TradestXPro methodology**. It does not reproduce, and is not claimed to
reproduce, any third-party study or any named trader's method. No proprietary methodology is publicly available
(`XCHART_STUDY_READINESS.md`, B.51; `XCHART_COMPETITIVE_AUDIT.md`, entry 10).

It compares the **effort** spent on a bar with the **result** obtained, and ranks the ratio against the
instrument's own past.
* Effort: volume, and where supplied, OI change, delta or displayed depth consumed.
* Result: the absolute close-to-close move.

The ratios are descriptive. None of them is a forecast, a probability or evidence of who traded.

**Code:**
* `lib/xchart-pro/studies/xeffort.ts` (engine);
* `components/chart/pro/use-chart-xeffort.tsx` (chart markers and strip).

**Tests:** `tests/xchart-pro-xeffort.test.ts`.

**Where to open it:** **Advanced Studies → XEffort Intelligence**.

## Data

* Bars: OHLCV, completed bars only.
  * Series without reliable volume, such as indices, return an explicit unavailable state (`volumeUnavailable`, B.23).
  * At least `minSamples + 1` bars are needed.
* OI (optional): futures OI aligned to daily bars by XInterest (B.24).
  * On the chart it is used when XInterest is on a daily F&O chart.
  * OI is never carried forward; missing days give no ratio.
* Delta (optional): a per-bar signed delta from a trade-level footprint (B.35 `deltaSeries`).
  * It is file-only and is not wired to the chart.
  * The chart reports it as unavailable, with the reason.
* Depth consumed (optional): per-bar displayed depth consumed from a depth file (B.33/B.39 book metrics).
  * It is file-only and is reported as unavailable on the chart.
  * Displayed quantities are not executed volume.

## Per-bar measures (bar *i*, using bars ≤ *i* only)

| Measure | Definition |
|---|---|
| Move | \|c[i] − c[i−1]\| |
| Movement per unit volume (raw) | move / v[i]. Unavailable when v[i] ≤ 0, or when v[i] < `minVolumeFrac` (0.1) × the median volume of the previous `lookback` bars, so that thin bars do not dominate. |
| Volume-adjusted efficiency | raw / median(raw of the previous `lookback` bars). It needs at least half the window. 1 = typical for this instrument. |
| Efficiency percentile | Rank of raw within the last `lookback` bars, including *i* (B.24 `percentileRank`, at least `minSamples` values). Class: ≥ p80 efficient; ≤ p20 inefficient (effort without result); otherwise typical. |
| OI-adjusted movement | move / \|OI[i] − OI[i−1]\|, with its own past-only percentile. |
| Delta efficiency | move / \|delta[i]\|. |
| Aggression vs movement | \|delta\| percentile ≥ `aggressionPct` (80) while the move percentile ≤ `quietPct` (30): large aggression with little result. It complements the B.36 footprint effort rule, which works inside the bar. |
| Liquidity resistance | move / displayed depth consumed. |
| Absorption proxy | Volume percentile ≥ `proxyVolPct` (90) and range ≤ `proxyRangeAtr` (0.6) × ATR(14) of the previous bar. Every event carries the label "absorption proxy (OHLCV)"; it is never presented as observed absorption, which needs trade-level data (data-capability: trade-events). |

Defaults: `lookback` 50, `minSamples` 20. Every bar without a ratio carries a reason, for example "Zero or missing
volume.".

## Chart

* **Markers.** The last 40 absorption proxies are marked "abs?" below the bar.
* **The strip shows:**
  * the last completed bar: move, volume, raw ratio, scaled efficiency, percentile and class, and the OI-adjusted
    movement when OI is on;
  * counts of efficient, inefficient and unavailable bars;
  * the proxy count and the latest proxy;
  * the unavailable components, with reasons.
* **Settings:** lookback (20, 50, 100 or 250 bars) and the proxy volume percentile (p80–p95).

## Validation

`tests/xchart-pro-xeffort.test.ts` covers the following.

* **Known ratios.**
  * Synthetic bars that move 2 points on 1,000 volume give 0.002 per unit and an efficiency of 1.
  * An 8-point bar gives 0.008 per unit, an efficiency of 4 and percentile 100.
  * The OI, delta and depth ratios are checked the same way.
* **Causality.**
  * Results on a prefix equal the full-series results for the same bars.
  * Editing a later bar changes no earlier value.
* **Unavailable states.**
  * Zero-volume and thin bars return unavailable, with a reason.
  * Series without volume, and too-short series, are unavailable.
  * Inputs that are misaligned with the bars are rejected.
* **Proxy labelling.**
  * A planted high-volume, narrow-range bar is a proxy event.
  * Every event carries the proxy label.
  * Aggression and delta efficiency are unavailable without file delta.
* **Readiness.**
  * Component ids and labels equal the B.51 readiness entry.
  * The menu entry is active.

The competitive-audit entry 10 equivalent now opens XEffort (and volume intelligence). It stays **partial**:
* Nasdaq futures are out of scope.
* Trade-level and depth inputs need files.

## Limits

* **Proxy volume.** OHLCV volume is a bar total; it is not split by aggressor side. Close-to-close movement ignores
  the path inside the bar.
* **Noise on illiquid instruments.** Efficiency is noisy on illiquid instruments. The minimum-volume rule removes the
  thinnest bars, but it does not make the ratio meaningful on very thin series.
* **OI-adjusted movement** is daily and covers F&O instruments only. OI change mixes opening and closing positions
  and does not identify participants.
* **Delta efficiency, aggression vs movement and liquidity resistance** need trade-level or depth files. They are not
  available from OHLCV or from WebSocket quote snapshots.
* **No statistical validation.** No out-of-sample claim is made about what follows efficient or inefficient bars;
  the study is descriptive.
