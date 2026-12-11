# XGamma: Delta, Vanna, Charm and Vega Exposure (B.43)

B.43 extends the B.42 exposure engine (`docs/project/XCHART_XGAMMA_EXPOSURE.md`) from gamma to four more
Greeks. It uses the same chain, the same sign scenarios, the same B.03.9 result contract and the same chart
strip. Every figure is **modelled** from public open interest and Greeks. It is never anyone's actual
positions. A sign, positive or negative, carries no directional meaning.

## 1. Inputs

The input is the platform's existing option chain (`/api/intelligence/option-chain/analyze`). It gives, for one
expiry:
- observed OI per contract;
- IV, delta, gamma and vega per contract, with `greeksSource` (`broker` or `model`).

NSE reports option OI as a quantity of the underlying (shares or index units). The contract multiplier on OI is
therefore 1, and the lot size is shown for reference only.

## 2. Formulas

In each formula, S is spot, OI is per contract, and the sum runs over the calls and puts at each strike.

| View | Short | Per contract | Unit |
|---|---|---|---|
| Gamma exposure (B.42) | GEX | Γ · OI · S² · 1% | ₹ per 1% move of the underlying |
| Delta exposure | DEX | Δ · OI · S | ₹ of delta notional |
| Vanna exposure | VEX | vanna · OI · S | ₹ of delta notional per 1 vol point |
| Charm exposure | CHEX | charm · OI · S | ₹ of delta notional per calendar day |
| Vega exposure | VGEX | vega · OI | ₹ per 1 vol point |

### Where each Greek comes from

| Greek | Source |
|---|---|
| Delta | The chain's value: the broker's where supplied, else the chain's model value. If missing, the existing pricer (`greeks()` in `lib/intelligence/options/pricing.ts`) on the contract's IV. |
| Vega | Same rule as delta. Vega is per vol point. |
| Vanna | Always modelled: ∂Δ/∂σ ÷ 100 (per vol point), from `bsVannaCharm` in `lib/options/bs.ts`. |
| Charm | Always modelled: −∂Δ/∂T ÷ 365 (per calendar day that passes), from `bsVannaCharm`. |

`bsVannaCharm` is an addition to the existing TypeScript Black-Scholes module, not a new pricing engine. It uses
the quant engine's scaling (`services/quant-engine/app/derivatives/options.py`). At expiry, or with zero
volatility, it returns 0 for both Greeks.

### Rules that apply to every Greek

- **Missing inputs:** a contract without the input a Greek needs is left out and counted. Vanna and charm need
  IV; delta and vega need a value or IV.
- **Sign of the Greek:** each Greek keeps its own sign. A put's delta is negative, so call and put DEX partly
  offset even in the unsigned view.

## 3. Sign scenarios

These are the four B.42 scenarios. The scenario sign multiplies the Greek's own sign.
- **Unsigned** adds one long contract per unit of OI.
- **The three scenarios** assume a side for the participants opposite public OI. Each is an assumption, never
  observed positioning.

Every result passes `validateExposure`: units, multiplier, spot, model inputs, labels without dealer or
directional wording, the scenario/source rules, and total = strike sum.

## 4. Spot profile

`exposureProfile(chain, kind)` gives the total at spot ±10% (41 steps). It re-prices each contract's Greek with
its own IV and its time to expiry held fixed (sticky strike). Contracts without IV are excluded and counted.

The profile is a model sensitivity, not a forecast. In particular, a zero crossing of DEX or vanna is not a
level. Gamma levels are B.44.

## 5. In the app

- **Opening it:** chart quick toolbar **DEX** (opens the strip on delta) and **GEX** (opens it on gamma), and
  Gamma Exposure menu → "Modelled delta, vanna, charm and vega exposure".
- **The strip:** a **Greek** selector (GEX, DEX, VEX, CHEX, VGEX), plus expiry, sign, total with its unit,
  calls and puts, the three largest strikes, coverage (broker vs computed Greeks) and the profile.
- **The overlay:** bars per strike from the right edge, labels for the three largest strikes with their unit,
  and a spot marker.
- **Colours:** purple and slate only. No green or red.

## 6. Validation

All tests are in `tests/xchart-pro-greek-exposure.test.ts` (5 tests).

- **Vanna and charm closed forms:** match central differences of the existing `bsGreeks` delta, for calls and
  puts, with and without a dividend yield, from short to long expiries.
  - Call vanna equals put vanna. With q = 0, call charm equals put charm.
  - Expiry and zero volatility give 0.
- **Cross-engine:** the TypeScript vanna and charm match the Python quant engine to a maximum relative
  difference of 2.6e-16 on four contracts. This was a one-off check during development.
- **Hand-computed values:**
  - DEX and VGEX from supplied Greeks, with the put delta sign kept;
  - totals for every scenario;
  - broker vs model counts;
  - the contract check.
- **VEX and CHEX:** equal Σ vanna·OI·S and Σ charm·OI·S. Contracts without IV are counted and skipped. No IV
  and no delta, no spot, or an expired chain each give "unavailable".
- **Invariances:**
  - Parity: equal call and put OI under the long-calls/short-puts scenario gives DEX = OI·S per strike.
  - Call and put vega, vanna and charm are equal.
  - Scaling every price by k scales every rupee exposure by k.
  - The profile at spot equals the exposure.
  - Unsigned DEX rises with spot.
- **Wiring:** the analyze mapping carries delta and vega. The DEX action and quick button are active, the
  Greek selector exists, and the colours are non-directional.
- **B.42:** the tests still pass. The wiring assertion now matches `openGreek("gamma")`, because GEX and DEX
  share one strip.

## 7. Limits

- One expiry at a time. Term structure and multi-expiry aggregation are not implemented.
- Vanna and charm are always modelled (Black-Scholes-Merton, q = 0, the platform risk-free rate), even when
  the broker supplies other Greeks.
- With end-of-day data, figures describe the chain as of that day's close.
- OI does not reveal sides. Every signed view is a scenario.

## 8. Counts

Operational analytical overlays go from 8 to 12: delta, vanna, charm and vega exposure by strike.

- **Counted:** each is a distinct calculation with its own formula, unit and tests. They share the strip and
  the overlay drawing code.
- **Not counted separately:** sign scenarios, expiries and the profile.
- **Nothing else changes:** the gamma-confluence automatic tools stay unavailable.
