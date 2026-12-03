# Market-data provider evaluation (4.1A.1.5, register DATA-010)

**Purpose:** decide how TradestXPro should get the market data its blocked requirements need, without activating any paid subscription. No vendor was contacted and no account was opened. **Vendor prices are not quoted here, because they change: obtain current written quotes before deciding.**

## 1. What the app uses today

| Data | Source | Freshness | Licence position |
|---|---|---|---|
| Daily OHLCV, OI, breadth, index constituents | NSE public end-of-day files (bhavcopy, index files) | EOD | Public files; shown as end-of-day |
| Live quotes, live option chain with bid/ask, broker IV and Greeks, intraday history | **The user's own broker session**: ICICI Direct (Breeze) and Dhan are wired for data; Kotak, Zerodha, Upstox, Angel One and Fyers are listed in `lib/brokers/catalog.ts` | Real-time for that user | Each user sees their own broker's data under their own broker agreement. The app does not redistribute it to other users. |
| Crypto | Delta Exchange public API | Real-time | Public API |

`docs/intelligence/market-data.md` keeps the capability register: what is available, partial or missing.

## 2. Requirements still blocked by data

| Register id | Needs | Why the current sources do not cover it |
|---|---|---|
| DATA-001 | Live quotes with streaming, failover and subscriptions for **all users** | Broker sessions are per user and per login: they cannot feed users without a session, or a shared scanner. |
| DATA-002 | Intraday candle engine (1–60 minute) with history | Not in public EOD files. Broker history is per user and rate-limited. |
| DATA-003 | Historical option chains, premiums, OI, IV and Greeks | Not in public files beyond the latest session. |
| DATA-005 | IV rank and percentile, skew, smile and term-structure **history** | Needs DATA-003. The analytics exist (`/v1/options/surface`), but the history does not. |

## 3. Options

| Option | Covers | Constraints | Cost type |
|---|---|---|---|
| **A. Keep per-user broker sessions** (today) | Live data and history for each logged-in user | Not multi-user. Daily login per broker. Per-broker rate limits. No stored history for others. | Free to the app; brokers may charge users for API plans |
| **B. NSE-authorised data vendor** (real-time and historical feeds for redistribution in an application) | DATA-001, 002, 003, then 005 | **Showing exchange data to many users needs a vendor or exchange licence:** per-user or per-display fees, usage reporting, and compliance obligations. | Recurring subscription plus per-user exchange fees |
| **C. Exchange data products directly** (NSE's own historical and real-time products) | Historical depth (003, 005); real-time with a licence | Licensing and onboarding with the exchange; integration effort. | Licence fees |
| **D. Self-built history from broker sessions** | Gradually builds DATA-003 and 005 for underlyings the owner's own session can see | Personal-use data cannot be redistributed. Gaps whenever the session is down. Not a basis for a multi-user product. | Free; owner-only use |

## 4. Evaluation criteria

Score each shortlisted vendor in writing on:
- **Licence:** is redistribution to app users permitted, and which exchange fees apply?
- **Coverage:** NSE cash, F&O and indices, and BSE.
- **Depth:** levels of market depth, and tick versus snapshot data.
- **History:** intraday bars, option chains, IV, and how far back.
- **Delivery:** WebSocket or REST, reconnect behaviour, heartbeats, and a status page.
- **Rate limits and the support SLA.**
- **Data corrections and corporate actions.**
- **Security:** credential handling, IP allow-listing, audit logs.
- **Contract:** minimum term, exit terms, price per user and per symbol.
- **Integration effort with the existing adapters** (`lib/brokers/adapters.ts`, `lib/intelligence/market-data`).

## 5. Recommendation

1. **Now:** keep option A for live and per-user data, and option D only for the owner's own analytics. Pay for nothing; nothing needs activating.
2. **Before any multi-user live feature:**
   - Shortlist two or three NSE-authorised vendors.
   - Get written quotes that include exchange per-user fees.
   - Score them against §4.
   - Decide with legal input on the display and redistribution terms.

   This is an **owner decision with recurring cost**. It is not activated by this milestone.
3. **Keep the app's provenance model:** every record carries its source, freshness and entitlement (`lib/intelligence/core/freshness.ts`). That way any new source plugs in with labelling, and EOD or delayed data is never shown as live.
