# Paired option chain without a broker, and chart links (OSC-04, OSC-16)

## OSC-04: end-of-day paired chain

**Defect.**
- Without a connected broker, `/api/options/chain` returned the listed strikes with every price, OI and volume empty.
- Users without a broker saw an empty chain, even though the nightly NSE F&O session holds closes and OI for every listed contract.

**Change.** In `lib/options/eod-chain.ts` and `lib/options/chain.ts`:
- When no broker supplies a live chain for an NFO underlying, the listed strikes (from the contract master) are paired with the newest end-of-day session for that underlying and expiry. Each side gets:
  - the closing price;
  - the change against the previous close;
  - OI and its change;
  - traded quantity (contracts × lot).
- The session's own underlying close becomes the spot. If the session has no underlying close, the spot stays empty and so do the model IV and Greeks; a live quote or another day's close is never used.
- IV and Greeks are modelled at that session's close, so prices, spot and time come from the same moment.
- Bid, ask and depth are not in an end-of-day file and stay empty.
- A strike that the session does not list stays empty.
- BSE (BFO) underlyings have no end-of-day source here and are unchanged.
- The response adds `dataSource` (`"broker" | "eod" | null`) and `eodSession`.

**Scope.**
- Only the Options terminal asks for this fill: it calls `/api/options/chain?…&eod=1`, which sets `getOptionChain(…, { eodFallback: true })`.
- The strategy builder uses the same route without `eod=1`, so it never receives end-of-day premiums.
- The options agent, the Telegram bot and the intelligence layer (`liveChain`) still receive an unpriced chain without a broker, so closing prices are never treated as live prices for trade ideas.

**UI.**
- A note above the chain: "End-of-day chain · NSE F&O session <date>".
- The price column reads **Close**, not LTP.
- The status badge reads "End of day · <date>".
- The contract panel says "close · <date>".
- The contract-count cards name the session instead of "today".

## OSC-16: charts available to options

- `lib/options/chart-links.ts` builds links in the chart terminal's existing symbol formats:
  - `NSEIDX:` / `BSEIDX:` + index key;
  - `NSE:` + stock;
  - `NFO:` / `BFO:` + contract token.
- **Options page:** a "📈 Chart →" link for the underlying in the header. The contract panel keeps "Contract chart" and "Underlying chart", now built by the helper; the duplicated index map was removed.
- **Screener:** every row links to the underlying's chart. It also links to the contract's chart when the contract master lists its NFO token; tokens are looked up for the shown rows only.
- Contract candles come from the user's broker history. Without a broker, the chart page already says "Connect a broker to chart option and futures contracts". No candles are made up.
