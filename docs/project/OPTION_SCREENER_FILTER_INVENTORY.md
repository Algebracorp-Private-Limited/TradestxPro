# Option screener filter inventory (WP1)

All filters run on the newest NSE F&O end-of-day session (`fo_contracts`), with contracts whose expiry is before today (India) excluded. Since OSC-05, every filter below except IV is evaluated in SQL over the whole session, before sorting and paging. Totals are exact.

The code is in `lib/options/screener-core.ts`. Inputs are checked by `sanitizeOptFilters`: out-of-range numbers are clamped, and unknown values are dropped.

| Filter | Values | Rule | Where |
| --- | --- | --- | --- |
| Underlying type | all / index / stock | `inst` = IDO (index options) or STO (stock options) | SQL |
| Call / Put | all / CE / PE | `opt` | SQL |
| Underlying | a listed symbol (finder, OSC-02) | `underlying =` | SQL |
| Expiry | all / near / next / a listed date | near/next = 1st/2nd live listed expiry **of each underlying**. A date must be a real calendar date. | SQL |
| Min contracts | ≥ 0 | `contracts >=` | SQL |
| Min OI (lots) | ≥ 0 | `oi_qty >= n × lot` | SQL |
| Min / max price ₹ | 0 – 10,000,000 | `close` | SQL |
| Moneyness | all / ITM / ATM / OTM | Uses the session's own underlying close. ATM = within half the listed strike step (1% of spot if there is a single strike). CE is ITM below spot, PE above. None when the underlying close is missing. | SQL |
| OI signal | long / short / cover / unwind | Sign of the price change and of the OI change. None when either is zero or there is no previous close. | SQL |
| Min / max % change | −100 – 100,000 | `(close / prev_close − 1) × 100`. Contracts with no previous close never match. | SQL |
| Min OI change % | −100 – 1,000,000 | `oi_chg / (oi − oi_chg) × 100`. Contracts with no previous OI never match. | SQL |
| Min / max IV % | 0 – 1000 | Black-Scholes IV from the close, at the session close, with the 6.5% rate. Needs an underlying close. | Memory, over the rows that passed every SQL filter |

## Sorts

| Sort | Where |
| --- | --- |
| Contracts, OI (lots), OI change (lots), OI change %, % change, premium traded, expiry | SQL: `ORDER BY … NULLS LAST`, ties broken by underlying, expiry, strike and type |
| IV % | Memory, over the rows that passed every SQL filter, with the same tie order |

## Paging

- `offset` and `limit`, with a maximum of 500 rows per request. The UI uses pages of 100.
- `total` is the number of contracts that match, never capped.

## Presets (`components/options/option-screener.tsx`)

| Preset | Filters | Sort |
| --- | --- | --- |
| Most active contracts | nearest expiry | contracts ↓ |
| Most active calls / puts | CE or PE, nearest expiry | contracts ↓ |
| Long build-up | OI signal long, ≥ 500 contracts | OI change ↓ |
| Short build-up | OI signal short, ≥ 500 contracts | OI change ↓ |
| Short covering | OI signal cover, ≥ 500 contracts | % change ↓ |
| Long unwinding | OI signal unwind, ≥ 500 contracts | OI change ↑ |
| Highest OI addition | nearest expiry | OI change ↓ |
| Top premium gainers | ≥ 1000 contracts, price ≥ ₹2 | % change ↓ |
| High implied volatility | ATM, ≥ 500 contracts | IV ↓ |
| Liquid OTM under ₹20 | OTM, price ≤ ₹20, ≥ 2000 contracts, nearest expiry | contracts ↓ |

The presets are parameter sets over the same filters. They are not separate screens and are not counted as separate features.
