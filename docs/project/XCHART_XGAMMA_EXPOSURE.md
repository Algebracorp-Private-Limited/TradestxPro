# XGamma Exposure engine (B.42)

Status: implemented. Modelled gamma exposure (GEX) of one expiry's option chain on the chart, with explicit sign
scenarios and a spot-sensitivity profile. Read-only. Not dealer positioning.

## 1. Inputs (no new data source, no new pricer)

The existing chain-analytics route (`/api/intelligence/option-chain/analyze`, B.28) supplies, per strike and right:

| Field | Source |
|---|---|
| Open interest | Observed: the user's broker chain when connected, else the latest NSE F&O bhavcopy |
| IV | Broker IV where supplied, else implied from the premium by the existing pricer (`lib/intelligence/options/pricing.ts`) |
| Gamma | Broker Greeks where supplied, else Black-Scholes-Merton from that IV (same pricer) |
| Spot, lot size, expiry list, provenance | Same route |

B.42 adds `greeksSource` and `ivSource` to each row of that route's response (additive) so the panel can say how many
Greeks came from the broker and how many were computed. No other API change.

**OI units.** NSE reports option OI as a quantity of the underlying (shares or index units), not lots — the
bhavcopy column is `oi_qty`, and broker OI is combined with it elsewhere in the platform on that basis. The contract
multiplier applied to OI is therefore 1; the lot size is shown for reference only.

## 2. Calculation (`lib/xchart-pro/gamma/exposure.ts`)

Per contract, per 1% move of the underlying, in rupees (the B.03.9 `gammaExposurePerPct` with multiplier 1):

    GEX = Γ · OI · S² · 0.01

Per strike: call GEX, put GEX and their sum under the chosen sign. Totals, the five strikes with the largest
absolute exposure and each one's share, and coverage (the share of OI whose contract has a gamma; contracts without
gamma are left out and counted, never estimated).

The result is an `ExposureResult` (B.03.9 contract): units, multiplier, spot, model inputs (model, rate 6.5%,
dividend yield 0, IV source, valuation time), provenance (`nature: "modelled"`, `freshness` eod or live) and a label.
Every result is checked with `validateExposure` before display; the panel shows any failure.

Unavailable (explicit reason, nothing filled): no spot, no strikes, no contract with both OI and gamma, or an expiry
that has passed at the valuation time.

## 3. Sign scenarios

Open interest does not show who is long or short. The default is **unsigned** (call and put exposure added).

| Scenario | Opposite side of public OI | Call | Put |
|---|---|---|---|
| Unsigned (default) | none assumed | + | + |
| Opposite side short calls, long puts | public long calls, short puts | − | + |
| Opposite side short all options | public long every option | − | − |
| Opposite side long calls, short puts | public sells calls, buys puts (a common published convention) | + | − |

Each signed figure is labelled a scenario. Positive or negative exposure is drawn in purple or slate, never green or
red: the sign carries no directional meaning.

## 4. Spot profile

`gammaProfile` re-prices gamma for every contract with OI and IV at 41 hypothetical spot prices across ±10%, holding
each contract's IV and the time to expiry fixed (sticky strike), and sums the exposure under the chosen sign.
Contracts without IV are left out and counted. It is a sensitivity of the model, not a forecast. Where a signed
scenario's total changes sign is the "gamma flip"; flip, walls and regimes are B.44.

At the current spot the profile reproduces the per-strike total when gamma came from the same pricer and IV; with
broker Greeks the two can differ by the broker's own model.

## 5. Where it is in the app

- Gamma Exposure menu → "Modelled gamma exposure on the chart (GEX by strike)"; the quick toolbar GEX button; the
  right panel and the layout preset "Gamma Exposure".
- On the chart: horizontal bars at each strike from the right edge of the price pane, length ∝ |exposure|, the three
  largest labelled in rupees per 1% move, and a dotted marker at spot.
- Strip: expiry and sign selectors, totals (calls, puts, total), largest strikes, coverage and Greek sources, the
  profile, and the assumptions.
- NSE F&O underlyings only, hidden during replay before the last bar (the chain is the current one), same rule as
  OptionVision.

## 6. Validation

`tests/xchart-pro-xgamma.test.ts` (5 tests):

- hand-computed per-strike exposure, totals, top strikes and shares; every sign scenario's signs and total; the
  contract check passes and labels make no positioning or directional claim;
- coverage, skipped contracts, Greek-source counts and every unavailable case;
- invariances: exposure is linear in OI; scaling every price by k (same IV) scales exposure by k; the profile at spot
  reproduces the total; unsigned profile positive; contracts without IV counted;
- mapping of the route response and number formatting;
- app wiring (menu, quick toolbar, right panel, terminal handler), no directional colours, and the route's new
  Greek-source field.

## 7. Limits

- One expiry at a time; aggregation across expiries and exposure term structure are not built (B.44/B.63).
- End-of-day chains are a session old and their IV is implied from the closing premium.
- Delta, vanna, charm and vega exposure are B.43.
- The gamma-confluence automatic tools (trendline, channel, Fibonacci) still report unavailable: they need the chain
  passed to the auto-tool runner, which is left for B.44 with the levels they use.

## 8. Counts

Operational analytical overlays 7 → 8: the GEX-by-strike chart overlay, counted like the B.23/B.24 chart overlays
(one overlay across its sign scenarios and expiries; scenarios are settings, not separate overlays). No other count
changes. The three gamma-confluence automatic tools stay uncounted until they are operational.
