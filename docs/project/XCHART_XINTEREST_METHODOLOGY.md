# XInterest Intelligence — methodology (B.24)

| Part | File |
|---|---|
| Data reader | `lib/xchart-pro/oi-store.ts` |
| API | `app/api/charts/oi/route.ts` |
| Calculations | `lib/xchart-pro/analytics/xinterest.ts` |
| Chart panes, layer and markers | `components/chart/pro/use-chart-xinterest.ts` |
| Strip and side panel | `components/chart/pro/xinterest-panel.tsx` |
| Tests | `tests/xchart-pro-xinterest.test.ts` (including a database test of the reader) |

## 1. Data actually used

The only data source is the **NSE F&O bhavcopy**, already loaded by the end-of-day job. Nothing new is purchased or
integrated.

| Table | Content | Used for |
|---|---|---|
| `fo_activity` | Per underlying, per session and per class (index/stock futures and options): total OI, call OI, put OI and contracts | Daily OI series |
| `fo_contracts` | The **latest session's** option chain per contract: strike, CE/PE, OI and OI change | Strike profile |

The capability matrix classifies OI intelligence as **S** for daily data per underlying and **D** for per-contract or
intraday data. This package therefore:

- shows daily, weekly and monthly charts only. Intraday charts get an explicit unavailable reason.
- has no per-contract OI history. Basis, rollover and OI-formula indicators remain planned (B.33).
- has no OI for indices without F&O (for example NIFTY 500) or for non-F&O stocks; they get a reason.

## 2. What OI is not

- Open interest counts open contracts. It **does not show who holds long or short positions**.
- The price/OI combinations carry their conventional names ("long build-up", "short covering", "short build-up",
  "long unwinding"). Each is described as a statement about price and OI changes only. The wording reuses the Futures
  AI function `priceOiPattern`; it is not re-implemented.
- No dealer, institutional or participant positioning is inferred. NSE's participant-wise OI is aggregate and not used.
- Strike OI concentrations are a snapshot. The UI does not call them support or resistance.
- Max pain reuses `maxPain` from `lib/options/bs.ts`. It is a descriptive statistic, not a forecast.
- No probabilities, scores or recommendations are produced.

## 3. Alignment

- **Daily bars:** a bar receives the session with the same IST date.
- **Weekly and monthly bars:** a bar receives the **last** session inside it, because OI is a stock, not a flow.
- **Missing sessions:** the bar gets no value (NaN). OI is never carried forward or interpolated, and changes are not
  computed across a gap.
- **Stale latest session:** if the newest bar has no F&O session yet, the strip reports the latest loaded session and
  says so.

## 4. Series and statistics

- **Futures OI:** the sum of all futures expiries (index or stock). It drops when a series expires. The UI notes that
  changes around expiry mostly reflect expiry and rollover.
- **OI change:** absolute and % change against the previous bar. The pane shows OI added and OI reduced separately.
- **Put-call OI ratio:** put OI ÷ call OI, summed across all option expiries.
- **Price/OI combination per bar:** the sign of the chart close change (the underlying, not the future) combined with
  the sign of the futures OI change.
- **Unusual OI changes (causal):**
  - z = the bar's OI % change measured against the previous 50 finite changes; at least 25 are required;
  - |z| ≥ 2 is marked as an expansion or a contraction, with the conventional combination name;
  - the threshold is fixed and descriptive, not fitted.
- **Percentile rank (causal):** the current futures OI and put-call ratio among the previous 250 values plus the
  current one. At least 20 values are required.
- **Strike profile:** for one expiry chosen from the next 4 unexpired ones (default nearest), using the latest session:
  - per-strike call and put OI, or the session's OI change;
  - totals, the expiry's put-call ratio and the three largest call and put strikes with their share of the total;
  - max pain.

  It is drawn at the right of the price pane at strike prices, for visible strikes only:
  - widths scale to the largest visible value;
  - calls are red and puts green, or amber and blue in colour-blind mode;
  - negative changes are drawn as outlined, lighter bars;
  - max pain is a dashed line with an axis label.

A test checks causality: changing later values does not change earlier events or percentiles.

## 5. Counts

Operational analytical overlays go from 3 to **7**. The four new overlays are:

1. the futures OI pane (OI level, with OI change as its second view);
2. the put-call OI ratio pane;
3. the latest-session strike OI profile (OI and OI-change views, with max pain);
4. the unusual-OI-change markers.

The OI and OI-change views of one series are counted once. The quick-toolbar entries and the strip toggles are not
counted. No indicator, strategy or detector counts change.

## 6. Performance

The analysis of 500 daily bars runs well under 300 ms; the test asserts this bound. The API makes two indexed queries
per symbol, and the client caches the result per symbol.

## 7. Limitations and next steps

- End-of-day data only. Intraday and per-contract OI need a recorded broker feed (B.32–B.33 assessment).
- Futures basis and rollover are not computed, because `fo_futures` keeps only the latest session per contract.
- The strike profile is the latest session only. Strike-level OI history, OI heatmaps and OI migration across strikes
  need recording (B.40 and B.46).
- Gamma and other exposure measures are B.42–B.44 and will reuse this chain data with modelled Greeks, labelled as
  models.
