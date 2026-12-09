# XChart Pro — Measurement and monetary risk (Phase 4.1B.12)

| Part | File |
|---|---|
| Calculation | `lib/xchart-sdk/drawings/risk.ts` |
| Rendering | `positionTool` and `price-range` in `lib/xchart-sdk/drawings/tools.ts` |
| Tests | `tests/xchart-pro-risk.test.ts` |

> **Illustration only**
> - The position tools are chart illustrations. They place no orders, connect to no broker, and enable nothing in live trading or the Trade Copier.
> - Costs are entered by the user and are never estimated.
> - Outcomes are evaluated only on bars that actually printed.

## 1. Settings

All settings are validated style keys, saved with the drawing.

| Setting | Meaning | Validation |
|---|---|---|
| Account size | Account value in account currency | 0 – 10¹³ |
| Risk per trade (%) | Share of the account at risk | 0 – 100 |
| Quantity | Units; overrides risk sizing when set | 0 – 10⁹ |
| Lot size | Units per lot; sized quantities round **down** to whole lots | > 0 |
| Tick size | Price increment; distances are also shown in ticks | > 0 |
| Round-trip costs | Total cost of entering and exiting the whole position | 0 – 10¹² |

The price range takes quantity and tick size only.

## 2. Sizing and money

- **Per unit:** risk = |entry − stop| and reward = |target − entry|. The signs follow the side.
- **Quantity:** an explicit quantity if set. Otherwise floor(account × risk% / 100 / risk-per-unit / lot) × lot.
  - A small epsilon keeps exact divisions exact under floating point; for example 3 / 0.1 is sized as 30.
  - A stop on the wrong side sizes nothing.
- **Money:** risk = qty × risk-per-unit + costs, and reward = qty × reward-per-unit − costs.
- **Shown on the chart:**
  - net R:R after costs;
  - % of account at risk;
  - quantity and lots;
  - ticks on the target and stop labels.
- **Unchanged:** the original price R:R label and the target and stop percentages.

## 3. Outcome on real bars

The position is evaluated from the bar after the entry bar to the box end, the later of the target and stop anchors. The entry is assumed filled at the entry price on the entry bar. On each bar, in order:

| Order | Condition | Result |
|---|---|---|
| 1 | The bar opens at or beyond the stop | **stopped**, filled at the open (gap), not at the stop |
| 2 | The bar opens at or beyond the target | **target**, filled at the open (gap) |
| 3 | The bar's range contains both levels | **ambiguous**: the bar's internal path is not known from OHLC, so no outcome is guessed |
| 4 | The bar touches the stop, or the target | **stopped** or **target** at that level |

If no exit happens in the box, the position is **open**, marked at the last close in the box. If no bar after the entry is loaded, it is **pending**.

The money result uses the actual exit price, including a gap fill, and subtracts costs. The tests cover every branch, long and short.

## 4. Price range

The existing price and % label gains:
- ticks: Δprice / tick size, rounded;
- money: Δprice × quantity, when a quantity is set.

## 5. Counting

No new tools. This package adds settings and evaluation to the existing long position, short position and price range, which were already counted.
