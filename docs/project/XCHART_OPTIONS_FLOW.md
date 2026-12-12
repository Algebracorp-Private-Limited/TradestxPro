# XGamma: Options flow and premium flow (B.45)

B.45 adds an **Options and premium flow** view to the XGamma strip, beside the Greek exposure view (B.42–B.44).
It works on one expiry of the current option chain, the same chain the exposure view uses, and shows:
- observed session volume and open-interest change by strike, for calls and puts;
- an **estimated** traded premium by strike;
- splits by side and by moneyness;
- a descriptive volume-relative-to-OI screen.

Engine: `lib/xchart-pro/gamma/flow.ts`, version `xflow-premium-1`.
Chart: `components/chart/pro/use-chart-gex.tsx`.
To open it, use Gamma Exposure → "Options flow and premium flow by strike", or the View selector in the strip.

## 1. What the data is, and what it is not

The option chain carries, per contract:
- the session's cumulative volume;
- the OI and its change since the previous session;
- one price (see §2).

It does **not** carry:
- **Individual trades.** There are no prints, sizes or times. One contract's volume may be one trade or a thousand.
- **Aggressor side.** Nothing shows whether a trade lifted the offer or hit the bid, so the strip never says
  calls were "bought" or puts "sold". Every contract traded has a buyer and a seller.
- **Participants.** Nothing identifies who traded. No flow is labelled institutional, "smart money" or
  dealer activity.
- **Direction.** A call premium larger than the put premium is not a bullish reading, and the strip does not
  present it as one.

A test enforces this wording. `FLOW_FORBIDDEN` blocks the following terms, both in the engine's text and in the
UI copy of the flow panel:
- participant terms: smart money, institutional, whales;
- side terms: bought, sold, aggressor;
- direction terms: bullish, bearish;
- trade-event terms: sweeps, "dealers are".

## 2. Definitions

All quantities are per contract (strike × side). Volume and OI are quantities of the underlying: NSE reports
them that way, and the end-of-day chain converts contracts × lot. So no lot multiplier is applied.

| Quantity | Definition |
|---|---|
| Estimated premium | volume × reference price |
| Reference price | End of day: the bhavcopy close of the contract. Live chain: the bid/ask midpoint, else the last price. |
| Premium of net OI change | OI change × reference price. Positive: open interest added in the session. Negative: reduced. |
| Premium put/call ratio | Σ put premium ÷ Σ call premium |
| Volume put/call ratio | Σ put volume ÷ Σ call volume |
| Moneyness | Near the money when \|K − S\| / S ≤ 1% (setting `atmBandPct`). Otherwise ITM: a call with K < S, a put with K > S. Otherwise OTM. |
| Volume ≥ k× OI screen | volume / OI ≥ k (default 1), and the contract's volume is at least 2% of its side's total volume (`minVolumeShare`). Sorted by the ratio, top 5. |

**Why this is an estimate.** The exchange's turnover sums each trade's quantity × that trade's price. Here one
price stands in for all of the day's trades:
- On end-of-day data, the close lies inside the day's range, but intraday premium moves are lost.
- On a live chain, the mid is the price *now*. Applied to volume traded earlier in the session, it is a further
  approximation.

The NSE bhavcopy file does carry a turnover column, but the app's `fo_contracts` table does not store it.
Storing it needs a schema change, which is not part of this package; §6 lists it as a follow-up.

**Missing inputs.**
- A contract with volume but no positive price is left out of premium. It is still counted in volume.
- The strip reports this coverage as priced contracts and the share of volume priced.
- With no traded volume, or no priced contract, the view says so and draws nothing.
- No value is invented.

## 3. On the chart

At each strike, two bars grow from the right edge of the price pane:
- estimated call premium in purple, in the upper half of the strike's slot;
- put premium in slate, in the lower half.

Bar length is proportional to premium. The colours are the XGamma pair, with no green or red, because a side is
not a direction.

A dotted mark shows spot. Labels for the three largest legs sit above the candles and avoid overlapping each other.

## 4. Validation

`tests/xchart-pro-options-flow.test.ts` has 5 tests:
1. **Exact arithmetic on a hand-checked chain.** Premium per leg, totals, the premium and volume put/call ratios,
   and the OI-change premium (including a negative change). It also checks the coverage counts with one unpriced
   leg, the ordering of the largest legs, and that their shares sum to 1.
2. **Moneyness.** Calls and puts classify in opposite directions, the band boundary holds, shares sum to 1 on each
   side, and widening the band moves every strike into "near the money".
3. **The volume/OI screen.** The default threshold, a lower threshold, and the minimum-share rule.
4. **Refusals.** No spot, no volume and no price are each refused. The analyze-route mapping is checked
   (missing fields stay null), and the live price basis is labelled.
5. **Wording and wiring.** The forbidden-terms check runs on the engine text and the flow panel's source. The
   test also checks the View selector, the menu item and the terminal action, and this document.

**Performance (synthetic benchmark, not a production measurement).** About 23 µs per 41-strike chain on the
development container (2,000 runs after warm-up). It runs once per chain response, in a `useMemo` hook.

## 5. Counting

The flow view is **one operational analytical overlay** (13 → 14). The OI-change premium, the moneyness split
and the volume/OI screen are parts of the same view, not separate tools. No indicator, strategy or detector count
changes. No validated study: no claim is made about what flow predicts.

## 6. Limitations and follow-ups

- **One snapshot, one expiry.** There is no intraday flow history. Recording chain snapshots over a session needs
  a server-side recorder and storage, which needs authorisation.
- **Estimated premium, not reported turnover.** Storing the bhavcopy turnover column would give the exact
  end-of-day figure, but needs a schema change and authorisation.
- **No trade-level option flow.** Block, sweep or aggressor analysis needs an options trade feed with sides. No
  verified provider integrated here supplies one (see the data-capability register).
