# XChart PRO — trade-level and order-book architecture (B.33)

Status: library code, tested on synthetic packets. **Not deployed, not wired to any route, never run against Dhan.**
Companion to `XCHART_DATA_CAPABILITY_ASSESSMENT.md` (B.32), which records what data the account offers.

## 1. The constraint everything follows from

Dhan's documented feeds are **broadcast snapshots**. A Quote/Full packet carries the last traded price, last traded
quantity, last trade time and cumulative volume *as of that broadcast*. Several trades can happen between two
packets; the packet does not say how many, at what prices, or which side was the aggressor. There is no trade
identifier, no trade-print stream and no order-level (market-by-order) feed in the SDK or public docs.

Therefore, by construction in this layer:

| Rule | Where it is enforced |
|---|---|
| A quote packet never becomes a `TradeEvent`. | `normalize.ts` emits `QuoteEvent`s only; tests assert no `tradeId`. |
| A change in cumulative volume is an **interval**, not a trade. | `inferFlowFromSnapshots` returns `InferredFlow` (`kind: "inferred"`, provenance `nature: "approximated"`, `missing: ["individual trades", "aggressor flag"]`). |
| True classification accepts only identified, observed exchange trade prints. | `classifyTrades` rejects prints without an id, non-observed data, or any source other than `exchange-trade-feed`. |
| True and approximate delta never mix. | `tradeDelta` has `basis: "classified-trades"`; `approximateDelta` has `basis: "snapshot-approximation"` and a label. Different types, different functions. |
| Displayed depth is resting liquidity, not executed volume. | `bookMetrics` returns `basis: "resting-liquidity"`; `diffDepth` returns `derived: "snapshot-difference"` with a note that a change can be a fill, a cancel or a reprice. |
| Each feature reports what it can honestly run on. | `orderFlowModes(caps)` → `true` / `approximate` / `unavailable`, with a reason. With today's verified data (`ohlcv`, `volume`, `oi`) every order-flow feature is `unavailable`. |

## 2. Layers

```
WebSocket bytes ──► dhan-codec ──► normalize ──► ┬─► book      (checks, metrics, diffs on DepthSnapshot)
 (injected socket)   decode only    B.03          ├─► health    (session-aware staleness, gaps, out-of-order)
                                    contracts +   ├─► recorder  (versioned JSONL, ring buffer, rights header)
                                    provenance    └─► trades    (classification gate · inferred intervals · feature modes)
                                                                       │
                                                                       ▼
                                                     B.34–B.41 features (footprint, delta, tape, DOM, heatmap…)
feed-client: connect · subscribe · decode · normalise · health · reconnect (owns none of the analytics)
```

| File | Responsibility | Pure? |
|---|---|---|
| `lib/xchart-pro/microstructure/dhan-codec.ts` | Little-endian decoders for live-feed packets (ticker 2, quote 4, OI 5, prev-close 6, status 7, full 8, disconnect 50) and depth frames (20/200 levels, codes 41/51/50, several messages per frame). Subscription builders (batches of 100 / 50 / 1), segment and id validation, URL builders, `redactUrl`. | Yes |
| `normalize.ts` | Packet → B.03 `QuoteEvent` / `DepthSnapshot` / `OIObservation` with full `Provenance` (provider Dhan, `nature: observed`, `quality: provider`, entitlement `user-broker-session`, receipt time, sequence). `DepthAssembler` pairs bid and ask packets and marks the book `stale` if the two sides are more than `maxSkewS` apart. | Yes (assembler holds state) |
| `book.ts` | `checkBook` (monotonic sides, valid levels, orders ≤ qty, tick grid, crossed book), `bookMetrics` (spread, ticks, mid, microprice, imbalance), `diffDepth`. | Yes |
| `trades.ts` | Tick rule, quote rule (with a binary-float midpoint tolerance), prevailing quote with delay, Lee–Ready; `classifyTrades`, `tradeDelta`; `inferFlowFromSnapshots`, `approximateDelta`; `orderFlowModes`. | Yes |
| `health.ts` | NSE session state (09:15–15:30 IST, weekends) and per-instrument `FeedHealth`: `live` / `stale` / `closed` / `never`, out-of-order exchange times, maximum gap. | Yes |
| `recorder.ts` | `txp-microstructure-v1` JSON Lines: header (owner, provider, entitlement, `redistribution: "not-permitted"`, LTT offset) then compact lines. Only observed data may be recorded. Strict parser. Fixed-capacity circular buffer per instrument with drop counts. | Yes |
| `feed-client.ts` | `DhanFeedClient`: injected socket factory, subscribe on open, decode → normalise → `onData`, disconnect handling (805–809 stop; others reconnect), exponential back-off 1 s → 30 s, max attempts, graceful stop (`RequestCode 12`, close 1000). Never logs; state reasons use `redactUrl`. | No (I/O via injection) |

## 3. Decisions

1. **Snapshots are not trades.** See §1. The type system keeps them apart; tests pin it.
2. **Exchange time is a parameter.** The SDK formats LTT as UTC, but whether Dhan's epoch is IST-shifted is
   UNVERIFIED. `lttOffsetS` defaults to 0 and is set from the owner's B.32 probe (`exchangeTime = ltt − offset`).
   Receipt time is always stamped by us; a missing LTT gives `exchangeTime: null`, never a guess.
3. **OI only for equity derivatives.** Full packets carry an OI field for every segment; it is emitted for `NSE_FNO`
   and `BSE_FNO` only, so equity rows never show a zero OI as if observed. Commodity and currency contracts are left
   out until their OI field is verified with a real packet.
4. **One process per user token, server-side.** The access token is personal to the user's broker session and is in
   the socket URL. The client therefore runs in a server-side worker per connected user (designed for B.39), never in
   the browser, and is not started without authorisation. Normalised objects reach that user's browser only
   (entitlement `user-broker-session`); nothing is shared between users.
5. **No persistence yet.** The recorder is an in-memory ring buffer with an export. Storage, retention and the
   migration were deferred from B.40 (which draws heatmaps from user-recorded depth) to B.50 and need authorisation for any production migration. Recorded data
   carries `redistribution: "not-permitted"`.
6. **200-level depth is not assumed.** Decoding is implemented and tested; the tier may be separately paid
   (UNVERIFIED) and is not to be purchased without authorisation. The client supports the live feed; the depth
   sockets reuse the same decoder when authorised.
7. **No new dependencies.** Node 22 has a global `WebSocket`; the socket is injected so tests use a fake.

## 4. How the next packages plug in

| Package | Uses | Mode today |
|---|---|---|
| B.34 XFlow footprint | `classifyTrades` (true) or `inferFlowFromSnapshots` binned by price (approximate, labelled) | unavailable until quote snapshots are recorded; then approximate |
| B.35 Delta / CVD | `tradeDelta` vs `approximateDelta` — never merged | as above |
| B.36 Absorption / exhaustion / imbalance | `bookMetrics.imbalance` (resting liquidity) + flow intervals | approximate at best |
| B.37 XTape | needs individual prints | unavailable (snapshots skip trades) |
| B.38 Big Trades | needs individual prints | unavailable (an interval is not a trade) |
| B.39 XLiquidity DOM | `checkBook`, `bookMetrics` on five-level broker quote depth (polled while open) or recorded depth; the streaming client in a per-user worker later (B.50) | done in B.39 with five-level snapshots (`XCHART_XLIQUIDITY_DOM.md`); streaming not deployed |
| B.40 Liquidity heatmap | `liquidityHeatmap` over recorded depth: a recording file or the DOM panel's in-browser session capture; persistence later (B.50) | done in B.40 from recorded depth (`XCHART_LIQUIDITY_HEATMAP.md`); server recording not built |
| B.41 Iceberg / stop-run / queue | depth + quote snapshots, OHLCV | touch changes, withdrawn large levels, labelled refill episodes (DOM Analysis view); stop-run sweeps from bars; queue and true iceberg unavailable (no order-level events) |

## 5. Validation

`tests/xchart-pro-microstructure.test.ts` (12 tests) builds **synthetic** packets with a test-only encoder at the
documented offsets — they are not market data. Covered: every live-feed packet and error path, multi-message and
truncated depth frames, 200-row frames, subscription batching and validation, URL redaction, provenance on every
normalised object, the bid/ask skew rule, book checks and metrics, textbook tick/quote/Lee–Ready sequences
(including a binary-float midpoint), classification rejections, inferred-flow resets and labels, feature modes,
session staleness, recorder strictness, ring-buffer ordering and drops, and the client (subscribe, decode,
reconnect back-off, stop on 807, token never in state). Static checks: the pure modules contain no network calls,
logging or `eval`, and no route or component imports the client.

**Not validated:** decoding of real Dhan packets, the LTT offset, connection limits, real update rates, and
behaviour under a real disconnect. These need the owner's session and are run with the B.32 probe or a
supervised B.39 trial.

## 6. Performance (synthetic)

`npm run bench:microstructure` — single-thread CPU throughput on synthetic packets on the build container
(Node 22, 4-core Xeon 2.1 GHz). Median of 7 runs of 200,000 operations. Not a production measurement; it excludes
network, TLS, the broker and the browser.

| Operation | Median |
|---|---|
| Decode full packet (162 B) | ≈ 4.2 M/s |
| Decode 20-level depth frame (bid + ask) | ≈ 1.7 M/s |
| Normalise full packet → quote + depth + OI | ≈ 3.6 M/s |
| `checkBook` + `bookMetrics`, 5 / 20 levels | ≈ 2.7 M/s / 1.2 M/s |
| Record a quote line (ring buffer) | ≈ 15.9 M/s |
| Serialise a 5-level depth line | ≈ 0.27 M/s |

While writing the benchmark, the recorder's first implementation (array `shift()` when full) measured ≈ 19 k
lines/s at capacity. It was replaced by a circular buffer; ordering after wrap-around is now tested.

## 7. What remains blocked

- Individual trade prints, trade ids and aggressor flags: not offered by Dhan → true footprint, true CVD, tape and
  Big Trades stay unavailable.
- Order-level (market-by-order) events: not offered → iceberg, queue and order-book replay unavailable.
- Running the client: needs a deployment decision (worker hosting) and authorisation; nothing is deployed.
- 200-level depth entitlement: unknown; no purchase without authorisation.
- LTT time zone: unverified until the owner's probe runs.
