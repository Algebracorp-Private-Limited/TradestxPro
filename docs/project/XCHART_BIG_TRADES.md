# XChart PRO — Big Trades and aggregated transactions (B.38)

Status: the engine and the panel are implemented and tested. **No live trade data exists in the app.** Big trades are
found in a trades file the user loads into their own browser. The Order Flow menu's "Big trades and aggregated
transactions on live data" item stays planned, because the provider (Dhan) publishes no individual trades. See
`XCHART_DATA_CAPABILITY_ASSESSMENT.md`.

The engine is `lib/xchart-pro/flow/big-trades.ts` (version `xtrade-big-1`). It reads the B.37 tape
(`lib/xchart-pro/flow/tape.ts`). The panel is the "Big trades" mode of `components/chart/pro/tape-panel.tsx`.

## 1. Input: identified trades only

The engine accepts only trade rows from a trades CSV. It refuses rows from a B.33 quote-snapshot recording with the
error "snapshot intervals are not trades and cannot be aggregated". A change in cumulative volume between two snapshots
may hold several trades. It cannot be split into trades or merged as one. In the panel, a recording shows a notice
in place of the big-trade view.

## 2. Aggregation (optional)

Exchanges can report one large order as several fills at the same moment. Aggregation shows those fills together.

`aggregateTrades(rows, { windowMs, samePrice })` merges **consecutive** rows into one print when all of these hold:
- they have the same aggressor side;
- the row's time is within `windowMs` of the print's first fill (0 = the same timestamp only);
- with `samePrice` (the default), they have the same price.

A print keeps:
- its first and last times;
- its volume-weighted price, low and high;
- its total size and number of fills;
- the trade ids.

Aggregation does not claim that the fills came from one order or one participant. The panel offers four settings: Off,
Same moment (0 ms), ≤ 100 ms and ≤ 1 s.

## 3. Threshold

`bigTrades(prints, rule)` uses one of two rules:

| Rule | A print is big when |
| --- | --- |
| `fixed` | `min ≤ size` (and `size ≤ max` when `max` is given) |
| `percentile` | `size ≥` the p-quantile (nearest rank) of the sizes of the previous `lookback` prints. The print itself is never part of its own threshold. No print is judged until `minHistory` earlier prints exist (the warm-up). |

The panel offers four rules:
- the 99th, 99.5th or 99.9th percentile of the previous 500 prints, needing 100 before it judges;
- a fixed minimum.

Each big trade carries the threshold that applied to it.

**Ties:** the comparison is `≥`. When sizes come from a few lot multiples, the percentile can equal the most common
large size. Then more than 1 − p of prints are flagged. In the synthetic benchmark, sizes cycle from 1 to 7. The 99th
percentile is 7, so one print in seven is flagged. The summary shows the count and share, so this is visible.

## 4. Causality

The percentile threshold for print *i* uses prints *i − lookback … i − 1* only. A test confirms that adding later
prints never changes an earlier decision or threshold. Aggregation never merges across a later print of the other side.

## 5. Output and the panel

The result holds:
- the rule's description;
- the big trades;
- the warm-up count;
- totals: prints, volume, big volume, and big buy, sell and unknown-side volume.

The panel shows the summary and a canvas with the price path of all prints. On the canvas, each big print is a bubble:
- its area is proportional to size;
- it is green for buy-aggressor, red for sell-aggressor and grey for unknown;
- its colours follow the theme.

A list shows the 300 most recent big prints, with time, price (or the range when fills differ), size, side, fills and
threshold.

"Big" describes size only. It does not identify who traded, and it does not say that a participant was an institution.

## 6. Where it is in the app

- **Quick toolbar:** the "Big Trades" item opens the Time and Sales panel in Big trades mode, and closes it again.
- **Time and Sales panel:** the Tape / Big trades toggle switches mode.
- **Order Flow menu:** the "Big trades and aggregated transactions on live data" item stays planned (B.50), with a
  pointer to the quick toolbar.
- **Advanced Studies:** the XTrade study stays planned (B.59).
- **Competitive audit:** "Big Trades" stays `blocked-data`. The file-only engine is listed as its partial equivalent
  path.

## 7. Validation

`tests/xchart-pro-big-trades.test.ts` (5 tests) covers:
- aggregation: same-moment, window, side and price breaks; refusal of interval rows;
- the fixed rule with min and max, and its input errors;
- a hand-computed percentile threshold with warm-up;
- prefix causality: a decision never changes when later prints are added;
- the app wiring and the panel's absence of network, storage or eval.

Synthetic benchmark (`npm run bench:microstructure`, not a production measurement), 225,000 trades:
- `aggregateTrades` (same moment) took about 140 ms;
- `bigTrades` at the 99th percentile of the previous 500 took about 73 ms.

## 8. Not done

- Live big trades: these need a licensed trade-by-trade feed (B.50).
- Participant identification is not possible from trade data alone.
- Alerts on big trades are left to the alert packages.
