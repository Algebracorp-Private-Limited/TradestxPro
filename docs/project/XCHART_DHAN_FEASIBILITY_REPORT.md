# XChart PRO — Dhan and NSE Market-Data Feasibility Report (B.01.5; B.32 assessment brought forward)

> **Superseded by B.32:** see `XCHART_DATA_CAPABILITY_ASSESSMENT.md` (generated from `lib/xchart-pro/data-capability.ts`). This B.01 assessment is kept as the historical record; it predates the app's Dhan history, quote and option-chain integration.

## Method

- Existing integration inspected: `lib/brokers/dhan-auth.ts` (consent → login → tokenId), `lib/brokers/quotes.ts` (REST `POST https://api.dhan.co/v2/marketfeed/ohlc`), `lib/intelligence/market-data/capabilities.ts`. There is **no** Dhan historical-data, option-chain, depth or WebSocket client in the repository today.
- Official documentation (`https://dhanhq.co/docs/v2/`) is blocked from the build environment; facts below come from **web-search summaries of the official pages** (URLs cited per row). Every limit and entitlement is therefore **UNVERIFIED until an authenticated test by the owner**.
- **Actual test result: NOT TESTED for every field.** The owner's Dhan Data API subscription exists, but no credentials/session are available here, and passwords, PINs, TOTP or API secrets are never requested. A test plan is given at the end.

## Rights (apply to every row)

- **Storage rights:** UNVERIFIED — governed by Dhan API terms and NSE market-data policy; treat as personal-use, store only for the subscribing user's analysis.
- **Display rights:** Display to the subscribing user's own session only (current platform policy, capabilities.ts entitlement 'user-broker-session').
- **Redistribution restrictions:** No redistribution assumed; commercial redistribution would need an NSE data-vendor licence. A data subscription is not assumed to grant commercial redistribution.
- **Actual test result:** NOT TESTED — no owner Dhan session/credentials in the build environment; never request passwords/PIN/TOTP.

## Per-field assessment

| Field | Provider | API endpoint or feed | Subscription requirement | Instrument coverage | Update frequency | Timestamp semantics | Historical availability | Rate limits | Concurrent connection limits |
|---|---|---|---|---|---|---|---|---|---|
| Equity OHLCV | Dhan | https://dhanhq.co/docs/v2/historical-data/ (/charts/historical, /charts/intraday) | Data API (owner subscription) | NSE/BSE equities | Daily; intraday 1/5/15/25/60 min | Bar open time (IST epoch) | Daily since listing; intraday limited window (≈5 years per summary, UNVERIFIED) | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | n/a (REST) |
| Index OHLCV | Dhan | https://dhanhq.co/docs/v2/historical-data/ | Data API (owner subscription) | NSE/BSE indices (IDX_I segment) | As above | Bar open time | As above | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | n/a |
| Futures OHLCV | Dhan | https://dhanhq.co/docs/v2/historical-data/ | Data API (owner subscription) | NSE_FNO futures (current contracts) | As above | Bar open time | Live contracts; expired contracts via rolling data (UNVERIFIED for futures) | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | n/a |
| Options premium OHLCV | Dhan | https://dhanhq.co/docs/v2/historical-data/ | Data API (owner subscription) | NSE_FNO options (live contracts) | As above | Bar open time | Live contracts only | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | n/a |
| Historical expired-options data | Dhan | https://docs.dhanhq.co/api/v2/data-apis (Expired Options Data / rolling options) | Data API (owner subscription) | Index options by ATM-relative strike | Intraday bars | Bar time | OHLC, IV, OI per summary; Greeks not confirmed | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | n/a |
| Live market feed | Dhan | https://dhanhq.co/docs/v2/live-market-feed/ (WebSocket: ticker / quote / full packets) | Data API (owner subscription) / trading API | All segments | Event-driven (exchange broadcast cadence; not every trade) | LTT in packet; receipt time must be stamped locally | None (live only) | — | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Last traded price | Dhan | https://dhanhq.co/docs/v2/live-market-feed/; https://dhanhq.co/docs/v2/market-quote/ | Data API (owner subscription) | All | Per packet / per REST call | LTT | Live only | Quote API 1 req/s | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Last traded quantity | Dhan | https://dhanhq.co/docs/v2/live-market-feed/ (quote/full packet) | Data API (owner subscription) | All | Per packet | LTT | Live only | — | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Last trade timestamp | Dhan | https://dhanhq.co/docs/v2/live-market-feed/; https://dhanhq.co/docs/v2/market-quote/ | Data API (owner subscription) | All | Per packet | Exchange LTT (seconds) | Live only | — | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Cumulative traded volume | Dhan | https://dhanhq.co/docs/v2/live-market-feed/ (quote/full) | Data API (owner subscription) | All | Per packet | Snapshot at LTT | Live only; daily totals via historical | — | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary). Differences between packets are NOT individual trades |
| Best bid and ask | Dhan | https://dhanhq.co/docs/v2/live-market-feed/ (full packet depth level 1); https://dhanhq.co/docs/v2/market-quote/ | Data API (owner subscription) | All | Per packet | Snapshot | Live only | Quote API 1 req/s | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Market depth (5-level) | Dhan | https://dhanhq.co/docs/v2/live-market-feed/ (full packet); https://dhanhq.co/docs/v2/market-quote/ (/marketfeed/quote) | Data API (owner subscription) | All | Per packet | Snapshot | Live only | Quote 1 req/s, ≤1000 instruments/request | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Twenty-level depth | Dhan | https://dhanhq.co/docs/v2/full-market-depth/ (20-level WebSocket) | Data API (owner subscription) | NSE equity & F&O | Per update | Snapshot; separate bid and ask packets | Live only | — | Up to 50 instruments per connection (summary) |
| Full-depth (200-level) | Dhan | https://dhanhq.co/docs/v2/full-market-depth/ (200-level WebSocket) | Possibly separate 'Pro Data' tier (≈₹999/month per https://docs.dhanhq.co/pricing — UNVERIFIED; not purchased) | NSE | Per update | Snapshot with price/qty/order count | Live only | — | 1 instrument per connection (summary) |
| Individual executed trade events | NOT FOUND in Dhan public documentation (search summaries) | — | — | — | — | — | — | — | — |
| Trade identifiers | NOT FOUND in Dhan public documentation (search summaries) | — | — | — | — | — | — | — | — |
| Aggressor-side classification | NOT FOUND in Dhan public documentation (search summaries) | — | — | — | — | — | — | — | — |
| Order-book snapshots | Dhan | Derived from depth packets (5/20/200 levels) | Data API (owner subscription) | As depth | Per packet | Snapshot | Live only; history only if recorded by us | — | As depth |
| Incremental order-book events | NOT FOUND in Dhan public documentation (search summaries) (depth arrives as snapshots) | — | — | — | — | — | — | — | — |
| Market by Price | Dhan | Depth packets are price-aggregated levels (MBP-style) | Data API (owner subscription) | As depth | Per packet | Snapshot | Live only | — | As depth |
| Market by Order | NOT FOUND in Dhan public documentation (search summaries) | — | — | — | — | — | — | — | — |
| Individual order identifiers | NOT FOUND in Dhan public documentation (search summaries) | — | — | — | — | — | — | — | — |
| Order additions / modifications / cancellations | NOT FOUND in Dhan public documentation (search summaries) | — | — | — | — | — | — | — | — |
| Open Interest | Dhan | https://dhanhq.co/docs/v2/live-market-feed/ (OI packet); https://dhanhq.co/docs/v2/market-quote/ (oi, oi_day_high/low) | Data API (owner subscription) | NSE_FNO | Per packet | Snapshot | Live; historical via OI in historical API (flag oi=true, summary) | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | Live feed: up to 5 WebSocket connections, up to 5,000 instruments each (UNVERIFIED from summary) |
| Historical OI | Dhan / NSE bhavcopy | https://dhanhq.co/docs/v2/historical-data/ (oi flag); NSE F&O bhavcopy (already stored per underlying in fo_activity) | Data API (owner subscription) / public EOD | NSE_FNO | Bar / daily | Bar time / session date | Daily per contract (Dhan, UNVERIFIED depth); per-underlying daily in our DB | Data API rate limits: 5 req/s, 100,000 req/day per docs summary (marketing page states 20,000/day — conflict, UNVERIFIED) | n/a |
| Option-chain data | Dhan | https://dhanhq.co/docs/v2/option-chain/ (/optionchain, /optionchain/expirylist) | Data API (owner subscription) | Index & stock options | On request | Snapshot at request | Live only | 1 unique request per 3 s | n/a |
| Implied volatility | Dhan | https://dhanhq.co/docs/v2/option-chain/ | Data API (owner subscription) | Options | On request | Snapshot | Live; expired via rolling data (summary) | 1 req/3 s | n/a |
| Greeks | Dhan | https://dhanhq.co/docs/v2/option-chain/ | Data API (owner subscription) | Options | On request | Snapshot (model by Dhan; model inputs not documented) | Live only | 1 req/3 s | n/a |
| Exchange instrument master | Dhan | https://dhanhq.co/docs/v2/instruments/ (CSV scrip master) | Public | All | Daily | File date | Current only | — | n/a |
| Expiry | Dhan | https://dhanhq.co/docs/v2/instruments/; https://dhanhq.co/docs/v2/option-chain/ (expirylist) | Public / Data API | F&O | Daily | — | Current | — | n/a |
| Strike | Dhan | https://dhanhq.co/docs/v2/instruments/ | Public | Options | Daily | — | Current | — | n/a |
| Lot size | Dhan / internal | https://dhanhq.co/docs/v2/instruments/; lib/market-data.ts instruments table | Public | F&O | Daily | — | Current (point-in-time history not kept) | — | n/a |
| Tick size | Dhan / internal | https://dhanhq.co/docs/v2/instruments/; lib/market-data.ts | Public | All | Daily | — | Current | — | n/a |
| Exchange session calendars | NSE (not Dhan) | NSE holiday circulars; register item XB-002 (NOT_STARTED) | Public | NSE | Annual | IST | Per circular | — | n/a |

## Interpretation rules (binding)

1. A WebSocket quote/full packet is a **snapshot**; it does not represent every executed trade.
2. Changes in cumulative volume between packets are **not** independently identified trade events and are never presented as trade prints, footprint cells or delta.
3. Displayed depth quantities are **resting liquidity**, never executed volume.
4. Without trade identifiers and aggressor side, true footprint, true cumulative delta, Big Trades, iceberg and queue analysis are **not feasible**; any proxy (e.g. tick-rule classification of LTP changes) must be labelled *approximation* and is not scheduled before B.33 review.
5. Dhan Greeks are vendor-modelled values; TradestXPro computed Greeks are labelled as model output with inputs.

## Owner test plan (to convert UNVERIFIED → verified)

1. Owner connects Dhan in-app (existing consent flow); no secret enters chat or logs.
2. Run read-only probes: historical daily/intraday for one equity, index, future, option; option chain for NIFTY nearest expiry; 5-level quote; 20-level depth for 1 instrument for 60 s; record packet counts, timestamps, sequence fields.
3. Record per-field result, observed rate limits and errors in this report; keep raw samples only in the owner's private environment.
4. Confirm with Dhan support in writing: storage, display and redistribution terms; 200-level depth entitlement and price.
