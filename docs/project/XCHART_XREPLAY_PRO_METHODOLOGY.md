# XReplay PRO: simulated trading during bar replay (B.68)

XReplay PRO adds an order ticket to bar replay (B.27). While replaying, you place simulated orders against what you
can see; as the cursor moves forward, they fill on later bars by fixed rules. **Everything is simulated.** No order
leaves the browser, nothing contacts a broker, and the panel says so on every screen. Live trading and the Trade
Copier stay disabled.

Code: `lib/xchart-pro/replay/xreplay-pro.ts` (pure simulator), `components/chart/pro/xreplay-trade.tsx` (ticket and
blotter), wiring in `components/chart/chart-terminal.tsx`. Tests: `tests/xchart-pro-xreplay-pro.test.ts`.

## No duplicate engine

The fill rules, position accounting and costs are the existing ones:

| Concern | Source |
| --- | --- |
| Market and limit fills, gap rules, validity | `tryFill` in `lib/intelligence/paper/engine.ts` (paper trading) |
| Stop orders | the same `tryFill`, extended in this package with a `STOP` type (below) |
| Average price, realised P&L, flips | `applyFill`, `cashDelta` in the same engine |
| Charges (STT, exchange, SEBI, stamp, GST, brokerage) | `estimateCosts` in `lib/intelligence/risk/costs.ts` (NSE schedule) |
| Win-rate interval | `wilson` in `lib/intelligence/backtest/stats.ts` |

XReplay PRO itself adds only bracket orders, slippage, round-trip bookkeeping and the replay-specific ordering below.
The server-side paper store still accepts only MARKET and LIMIT orders; the STOP type is used by the replay simulator.

## Causality

`simulate(orders, cancels, bars, cursor, settings)` is a pure function that reads only `bars[0..cursor]`; the
terminal passes the replay view (`data.bars`), which is already cut at the cursor. Consequences, all tested:

- An order placed while viewing bar *k* can fill from bar *k + 1* at the earliest. A market order fills at bar
  *k + 1*'s open.
- Changing, adding or removing bars after the cursor does not change any result.
- Stepping forward one bar never changes a fill that already happened; it can only add new ones.

## Fill model

Per bar, working orders are tried in this order: market orders, protective stops, other orders in placement order,
then targets. Prices are those of the paper engine:

| Order | Fills when | Fill price |
| --- | --- | --- |
| Market | the next bar | that bar's open, plus slippage |
| Limit buy | low ≤ limit | min(open, limit), no slippage |
| Limit sell | high ≥ limit | max(open, limit), no slippage |
| Stop buy | high ≥ trigger | max(open, trigger), plus slippage |
| Stop sell | low ≤ trigger | min(open, trigger), plus slippage |

A bar that opens beyond the level (a gap) fills at the open, never at a price the bar did not trade. Slippage
(default 5 bps, adjustable from 0 to 500) is always adverse and applies to market and stop fills only, as these
execute at market. Fill prices keep the instrument's precision (only money totals are rounded to paise), so
sub-paisa instruments fill at their real prices. Limit and stop orders expire after their validity in bars (1 to 5000).

## Bracket orders

An entry can carry a stop-loss, a target or both. When the entry fills, the legs are created as a stop order and a
limit order for the same quantity. When one fills, the other is cancelled (one-cancels-other).

- **Both touched in one bar.** The path inside a bar is unknown, so the stop is assumed to come first (the
  conservative reading). The target is never assumed.
- **Stop touched on the entry bar.** After the entry fills, the rest of that bar may already reach the stop. It is
  taken as a stop-out at the stop, or at the entry price if the bar gapped through it. This check runs after every
  market order of that bar has filled at the open, so a market exit queued together with the entry closes the
  position first. The fill is noted as "stopped
  on the entry bar (intrabar order assumed adverse)".
- **Position closed by other orders.** If you close the position manually or reverse it, the legs are cancelled
  ("position already closed") at that fill, before any later order in the same bar, so a same-bar re-entry never
  inherits the old trade's stop or target.

Bracket R multiples use the distance from the average entry to the bracket stop times the largest quantity held
during the trade. Trades without a
stop have no R.

## Cancels and rewinding

A cancel made while viewing bar *c* applies from bar *c + 1*; an order that already filled on or before *c* stays
filled. Bracket legs can be cancelled one by one.

If you move the replay cursor back before an order was placed, the order is removed. Cancels made after the new
cursor are undone too: you are now before they happened. A note says how many orders were removed. Playing only
moves forward, so it never removes anything.

## Accounting

- **Cash (default).** Buying spends the traded value and charges, selling receives it. A buy that would take
  simulated cash below zero is rejected.
- **Futures.** Cash moves by realised P&L and charges only. Margin is not modelled, and the panel says so.
- **Short selling** is on by default and can be turned off, which rejects any sell that would go below zero.
  Carrying a short cash-equity position across bars draws a warning: in India, cash shorts must be closed the same
  day.
- **Charges** use the NSE schedule for the trade date in IST (equity delivery by default; intraday, futures, options
  or none can be chosen) with brokerage per order (default ₹20). If no schedule covers a date, its charges are 0 and
  a warning says so.
- **Equity** is marked at each bar's close.

## Statistics

The statistics are counts and sums over your own closed simulated trades: closed trades, wins, win rate, net P&L,
profit factor, average trade, average R, maximum drawdown (on bar-close equity), charges and average holding. The
win rate carries a 95% Wilson interval, which shows how little a handful of trades says. None of these is a
probability or a forecast. Past simulated results do not predict future results.

## Storage and export

The session (orders, cancels and settings) is kept in this browser's localStorage (`txp.xpro.replaysim.v1`), keyed
to the symbol, timeframe and the first bar's time, because order positions are bar indexes and are only meaningful
for that series. If the series changes, a new session starts. Export writes a JSON file with
`format: "xreplay-pro-session"`, `simulated: true` and the notice above, together with the instrument, settings,
orders, cancels, fills, trades and statistics. Reset clears the orders and asks for confirmation first. At most 500
orders are kept per session.

## Not available

- **Tick replay.** XReplay PRO replays bars. Tick-by-tick replay needs recorded ticks for the session, and this
  deployment has none. No tick is ever synthesised from bars.
- **Order-book queue position, partial fills and latency.** Each order fills in full or not at all.
- **Broker routing.** There is no path from this panel to any broker, by design.
