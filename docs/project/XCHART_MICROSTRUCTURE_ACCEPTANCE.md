# XChart microstructure integration and acceptance (Phase 4.1B B.50)

B.50 closes Milestone 8 (B.33–B.49). It adds no new analytical tool.

It does four things:
- tests the whole microstructure chain as one system;
- extends the B.49 multi-AI reading to the Depth of Market view;
- records benchmarks;
- states plainly what is complete, what is partial and what is blocked.

## Status definitions

- **Complete:** the analysis is implemented, tested and on screen for the data TradestXPro can lawfully obtain today. That data is a file the user loads, the user's own broker depth, or public option-chain OI.
- **Partial:** a named part of the package is missing. The table says which part.
- **Blocked:** the part needs data or authorisation that is not available. Nothing is shown in its place, and no substitute is fabricated.

## Acceptance matrix

| Package | Name | Status | What works | What is missing or blocked |
|---|---|---|---|---|
| B.33 | Trade-level and order-book architecture | Partial | Dhan feed and depth decoders, normalisation with provenance, book checks and metrics, the trade-classification gate, recorder and file format | Live trade feed: **Blocked**. Dhan publishes no individual trades. A broker or vendor adapter (for example TrueData) needs your authorisation and the user's own credentials. A server-side feed worker is not deployed. Market-by-order data is **Blocked** (not offered by connected providers). |
| B.34 | XFlow footprint engine | Complete | True footprint from identified trades; labelled approximation from recordings | Live footprint **Blocked** on the trade feed (B.33) |
| B.35 | Delta and cumulative volume delta | Complete | Delta, CVD with session reset, divergences, coverage | Live CVD **Blocked** on the trade feed |
| B.36 | Absorption, exhaustion and imbalance | Complete | Events and zones on footprints; descriptive only | Live events **Blocked** on the trade feed |
| B.37 | XTape Time and Sales | Complete | Tape from trades, or an approximate interval tape (labelled) | Live tape **Blocked** on the trade feed |
| B.38 | Big Trades and aggregated transactions | Complete | Same-side aggregation; fixed or causal percentile thresholds | Live big trades **Blocked**; size never identifies participants |
| B.39 | XLiquidity Depth of Market | Partial | Read-only 5-level DOM from the user's own broker every 3 s, or from recordings | 20-level streaming needs a per-user worker (**Blocked**: infrastructure authorisation). There is no order entry, by design. |
| B.40 | Historical liquidity heatmaps | Partial | Heatmaps from recordings and from in-browser capture | Server-side recording needs a database migration and authorisation (**Blocked**) |
| B.41 | Iceberg, stop-run and order-book analysis | Partial | Snapshot inference of touch changes, withdrawals and refill episodes (labelled); stop-run sweeps on bars | True iceberg and queue detection need market-by-order data (**Blocked**) |
| B.42 | XGamma Exposure engine | Complete | Modelled exposure from public OI with sign scenarios | Never presented as dealer positioning |
| B.43 | Delta, Vanna, Charm and Vega Exposure | Complete | Modelled exposures from public OI | Same model limits as B.42 |
| B.44 | Gamma flip, walls and regimes | Complete | Modelled levels and regimes | No claim that price reacts at these levels; no out-of-sample study yet |
| B.45 | Options flow and premium flow | Partial | Session volume, OI change and estimated premium from the chain | Trade-level options flow and aggressor side **Blocked** (no options trade feed) |
| B.46 | Advanced volume and exposure profiles | Partial | Composite volume profile with nodes; exposure profiles | Anchored OI profile planned (no per-contract OI history) |
| B.47 | Order-flow strategy library | Complete | Six strategies on any source normalised to TradeEvent; approximations refused unless the user opts in | Live runs **Blocked** on the trade feed |
| B.48 | Order-flow and liquidity backtesting | Complete | Session, cost and walk-forward backtests; liquidity event study | Event-level book replay **Blocked** (no incremental book events) |
| B.49 | Multi-AI microstructure analysis | Complete | Footprint reading on the shared consensus engine; facts recomputed on the server; grounding and participant-claim checks | No real provider answer recorded; paid providers not activated |
| B.50 | Microstructure integration and acceptance | Complete | This document; the order-book AI reading; end-to-end tests; benchmarks | — |

## What B.50 adds

### Order-book multi-AI reading

The order-book reading appears in Depth of Market → Analysis, under the event outcomes. It uses the same `POST /api/intelligence/microstructure` route with `kind: "orderbook"`.

1. **Browser** (`orderBookPayload`): sends at most the last 600 depth snapshots (up to 20 levels a side; prices and displayed sizes only) and the quote snapshots in the same span (at most 3,000). If the quotes would exceed that, the snapshots are trimmed to start where the kept quotes start, so no snapshot is analysed without trading context. Nothing is sent until the user clicks.
2. **Server validation** (`validateBookInput`):
   - times strictly increase;
   - levels are best-first with distinct prices;
   - the best bid is below the best ask;
   - level counts are within limits;
   - quotes are finite and in time order.

   The body cap is 600 kB.
3. **Recomputation** (`bookFacts`, version `xbook-facts-1`): the server rebuilds the engine inputs and runs the existing B.41 `analyzeOrderBook` and B.48 `liquidityEventStudy`. No second analysis engine is added. The facts are:
   - snapshot count and span, gaps, segments;
   - median spread;
   - mean displayed-size imbalance, and the share of time the bid or ask side was heavy;
   - mid change;
   - touch-change counts;
   - withdrawn levels and refill episodes by side;
   - each event group's outcomes, with `few` flags.

   At least 30 two-sided snapshots are needed.
4. **Providers:** every configured provider reads the identical prompt (`xchart.orderbook@1`) and answers bid-heavy, ask-heavy, balanced or insufficient about **displayed** liquidity. The prompt says that displayed size is not traded volume and can be withdrawn. It also says a withdrawn level is not evidence of spoofing and a refill is not evidence of an iceberg. Participant-identity claims, ungrounded numbers and unknown fact ids make a member abstain.
5. **Rule reading:** a deterministic reading is shown separately: mean imbalance ≥ +0.1 is bid-heavy, ≤ −0.1 is ask-heavy, otherwise balanced.

### End-to-end acceptance tests

`tests/xchart-pro-microstructure-acceptance.test.ts` has 7 tests:

1. **Trades chain.** Footprint, delta series, tape and aggregated prints all keep every share. Delta per bar matches the footprint. Strategy bars are the final footprint bars. The AI facts recomputed from the browser payload equal the footprint's delta and volume, and the backtest uses the runner's own trades.
2. **End-to-end causality.** A prefix of the trades gives identical results up to the cut for:
   - completed footprint bars;
   - delta and CVD;
   - flow events;
   - every order-flow strategy's entries, counting open positions;
   - the AI fact z-scores.
3. **Recording chain.** Recorder → file → import round-trips every price, size, time and cumulative volume exactly, and the analysis gives the same result from the file as from the stream. The approximation flag survives footprint → tape → strategy (refused by default, labelled when the user opts in) → AI facts.
4. **Order-book chain.** The DOM ladder, `bookMetrics` and `analyzeOrderBook` agree on imbalance. A payload validated and rebuilt on the server reproduces the analysis exactly (touch changes, withdrawals and refills). The AI facts' event counts equal the event study's.
5. **Order-book AI.** Covers malformed-book refusals, the insufficient-data threshold, the grounding envelope, participant-claim rejection (a negated mention passes), the identical snapshot hash, and a majority with named dissent.
6. **Missing or invalid input.** Empty trades, empty books, one-sided books, garbage files and null bodies fail safely with an explicit status.
7. **Register and document.** Every package from B.33 to B.50 is authorised in the register and has a row in the matrix above.

### Audit finding while testing

The causality test first reported that `of-exhaustion-fade` had an entry at bar 36 in the full run that was missing in a 40-bar prefix. I checked every order-flow operand series on the prefix against the full run, and they are identical. The cause was the engine's reporting convention: a position still open at the end of the data is returned as `open`, not as a closed trade. This is not future-bar leakage. The test now counts open positions, and no product code changed.

## Benchmarks (synthetic)

These are CPU-only figures from `scripts/microstructure-bench.ts` (Node 22, a 4-core 2.3 GHz Xeon container, median of 7 runs). They are **not production feed measurements**.

| Step | Figure |
|---|---|
| Decode a full feed packet | 3.3 million packets/s |
| Decode a 20-level depth frame | 1.28 million frames/s |
| Footprint, incremental | 2.4 million trades/s |
| Footprint from 225,000 trades | 116 ms (375 bars) |
| deltaSeries, 375 bars | 1.2 ms |
| flowEvents, 375 bars | 4.5 ms |
| Tape from 225,000 trades | 30 ms |
| aggregateTrades, 225,000 trades | 112 ms |
| domLadder, 10,000 twenty-level snapshots | 159 ms |
| liquidityHeatmap, 10,000 snapshots | 53 ms |
| analyzeOrderBook, 10,000 snapshots and 10,000 quotes | 146 ms |
| B.49 payload, validation and facts (240 bars, 57 kB) | 1.8 ms |
| B.50 payload, validation and facts (600 twenty-level snapshots, 354 kB) | 33 ms |

## Governance carried through Milestone 8

- No live trading, order entry or Trade Copier.
- No paid provider or data subscription was activated.
- No production migration.
- User files stay in the browser. Only the summaries for the AI reading are sent, after an explicit click and a disclosure.
- Displayed depth is never called traded volume.
- Snapshot volume changes are never called trades.
- Aggressor side and size are never used to identify participants.
- OI-based exposure is never called dealer positioning.
- No confidence score is presented as a probability.
