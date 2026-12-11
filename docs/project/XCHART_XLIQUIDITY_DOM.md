# XChart PRO — XLiquidity Depth of Market (B.39)

Status: implemented and tested. The DOM is a **read-only** price ladder of resting orders. It has no order entry,
and live trading stays disabled.

| Part | File |
| --- | --- |
| Engine (`xliquidity-dom-1`) | `lib/xchart-pro/liquidity/dom.ts` |
| Broker depth → snapshot | `lib/xchart-pro/liquidity/broker-depth.ts` |
| Route | `app/api/charts/depth/route.ts` |
| Panel | `components/chart/pro/dom-panel.tsx` |

## 1. Sources

| Source | What it is | Label |
| --- | --- | --- |
| **Live (your broker)** | One read-only quote call to the user's own connected **Dhan** or **Angel One** session, giving five price levels per side with order counts. The panel asks every 3 s, only while it is open, the tab is visible and the user has not paused it. | "Broker", plus the provider, for example "Dhan · 5 levels" |
| **Recording file** | Depth snapshots (`t: "d"` lines) in a B.33 `txp-microstructure-v1` recording the user loads. The file is read in this browser and not uploaded. A slider steps through the snapshots in time order. | "Recording" |

**Not used:**
- ICICI Direct, which gives best bid and offer only.
- The streaming 20-level depth WebSocket. The B.33 client can decode it, but it needs a server-side worker per user,
  because the access token is in the socket URL. That worker is not deployed without authorisation (B.50).
- 200-level depth, which may be a separately paid tier (unverified). It was not purchased.

**Symbols:**
- NSE stocks (looked up by NSE token, which is Dhan's security id for `NSE_EQ`).
- NSE and BSE futures and options (`NFO:` and `BFO:` contract tokens).
- Indices have no order book. The route says so instead of returning anything.

**Route behaviour:**
- It requires a signed-in user and is rate-limited to 40 calls a minute per user.
- It sends `Cache-Control: no-store` and stores nothing.
- When no broker gives five-level depth, it returns `status: "unavailable"` with a reason. It never returns an empty
  or invented book.

## 2. What the ladder shows

The rows are the snapshot's price levels, highest first: asks above, bids below. **Gaps between prices are not filled
with zeros.** The source sends only its levels, and a missing price may simply be outside the five levels.

Each side shows:
- size;
- order count;
- a size bar, either per level or cumulative from the touch (the "Cumulative bars" option).

The best bid and best ask are highlighted.

**Metrics** come from the B.33 `bookMetrics`:

| Metric | Definition |
| --- | --- |
| Best bid and best ask | The touch prices |
| Spread | Best ask − best bid |
| Mid | (best bid + best ask) / 2 |
| Microprice | (bid × askQty + ask × bidQty) / (bidQty + askQty) at the touch |
| Imbalance | (bid − ask) / (bid + ask) of displayed size over the first five levels |

All sizes are **resting liquidity, never executed volume.**

**Checks** come from `checkBook`. The panel shows any problems:
- non-monotonic sides;
- invalid levels;
- more orders than quantity;
- a crossed or locked book.

**Freshness:**
- The provider gives no time for the book itself, so `exchangeTime` is null and listed as missing.
- The panel shows the receipt time and its age.
- A snapshot is **stale** when it is more than 10 s old during the NSE session. Outside the session it is labelled
  **market closed: last snapshot**.

## 3. Derived size changes

From the second snapshot of the same instrument onwards, each level shows **+/−**: the change in displayed size
since the previous snapshot at that price. The rules:

- The data has no order events. A fall may be a fill, a cancellation or a modification, and the panel says so. It never
  calls a change a trade, a pull or an iceberg (the B.41 Analysis view compares touch changes with trading seen in quote snapshots, still without calling them fills; see `XCHART_ORDERBOOK_ANALYSIS.md`).
- A change is reported only when the price lies inside the visible range of **both** snapshots on that side, from the
  best level to the deepest. A price that scrolled into view gets no change, not a fabricated "add". A price inside the
  previous range with nothing at it counts from zero.
- Two snapshots 3 s apart can hide many changes in between. The panel states that a snapshot every few seconds does not
  show every change.
- A previous snapshot of another instrument, or one received later, is ignored.

## 4. Replay causality

`snapshotIndexAt(snaps, t)` returns the last snapshot received at or before `t`. The recording slider moves through
snapshots in receipt order. Each ladder uses only that snapshot and the one before it, so there is no future leakage.

## 5. Where it is in the app

- **Quick toolbar:** the **DOM** button opens and closes the panel for the chart's symbol.
- **Right panel:** the **Depth of Market** entry has an "Open Depth of Market" button.
- **Layout presets:** **Liquidity and DOM** opens the panel.
- **Liquidity menu:** stays planned. Its DOM item is now "Streaming depth of market (20 levels, read-only)", planned for
  B.50, with a pointer to the quick toolbar. The heatmap is B.40.
- **Competitive audit:** "Advanced DOM" is now **partial**. The five-level ladder is live. Streaming depth and
  traded-at-price columns are not, because no trade prints exist.

## 6. Validation

`tests/xchart-pro-dom.test.ts` (6 tests, synthetic snapshots) covers:
- the ladder's price order, best levels, cumulative sizes, maximums, and hand-computed spread, mid, microprice and
  imbalance;
- derived changes, including:
  - a new price above the previous best (null);
  - an unchanged level (0);
  - a reduced level;
  - a level beyond the previous deepest (null);
  - an empty price inside the previous range (counted from 0);
  - the instrument and order guards;
- crossed-book detection, dropping empty slots, freshness states and the causal replay index;
- broker depth → snapshot provenance (exchange time null and listed as missing) and which symbols can have a book;
- recordings: depth lines become snapshots, and quotes stay separate;
- the app wiring, and that the panel and route are read-only:
  - no order paths, storage or eval;
  - the route uses `userHandler` and the rate limit;
  - the streaming client stays unwired.

**Not validated:** real broker responses. Those need the owner's session. Screenshots use a synthetic snapshot served
by a test stub, labelled "Synthetic demo".

Synthetic benchmark (`npm run bench:microstructure`, not a production measurement): `domLadder` with derived
changes over 10,000 twenty-level snapshots took about 140 ms, or about 14 µs per ladder.

## 7. Not done

- Streaming 20-level depth through a per-user server worker (B.50; needs authorisation).
- Historical depth and liquidity heatmaps: done in B.40 (`XCHART_LIQUIDITY_HEATMAP.md`) from recorded depth; server-side recording is B.50.
- Queue analysis and order-level iceberg detection (no market-by-order data; B.41 implemented the labelled snapshot analysis, `XCHART_ORDERBOOK_ANALYSIS.md`).
- Traded-at-price and volume-at-price columns on the ladder: these need individual trades.
