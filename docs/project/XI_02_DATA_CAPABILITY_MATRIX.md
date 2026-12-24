# XI.02 Market-data capability matrix

Generated from `lib/intelligence/market-data/provider-matrix.ts` (do not edit by hand; `tests/provider-matrix.test.ts` checks it).
The live view, with the owner's connected brokers, is the admin page `/admin/data-capabilities`.

Classes: **Real-time** is the provider's live endpoint, called on request (a broker with the owner's own session) (no latency is measured or claimed);
**End of day** is official end-of-day files; **Theoretical (model)** is computed by the platform and labelled as model output;
**Not wired** means the provider offers it and the platform does not call it yet; **—** means not offered.
A cell is shown as available only where the repository calls the source; the test checks each cited file contains its marker.
No data subscription is assumed to permit storage beyond the owner's own analysis, display to others, or redistribution.

| Source | Intraday candles | Daily candles | Live quotes (LTP) | Bid / ask and depth | Option chain | Open interest | Implied volatility | Greeks | Index and stock futures | Commodities (MCX) | Currency derivatives (NSE CDS) | Crypto |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Dhan | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Not wired | Not wired | — |
| ICICI Direct (Breeze) | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Theoretical (model) | Theoretical (model) | Real-time | Not wired | Not wired | — |
| Angel One (SmartAPI) | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Real-time | Not wired | Not wired | — |
| Zerodha (Kite Connect) | Real-time | Real-time | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | — |
| Upstox | Real-time | Real-time | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | — |
| Fyers | Real-time | Real-time | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | — |
| Kotak Neo | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | Not wired | — |
| NSE end-of-day files | — | End of day | — | — | End of day | End of day | — | — | End of day | — | — | — |
| Delta Exchange India | — | — | — | — | — | — | — | — | — | — | — | Real-time |
| TradestXPro models | — | — | — | — | — | — | Theoretical (model) | Theoretical (model) | — | — | — | — |

## Platform gaps

- Commodities (MCX): no source in the platform supplies it yet.
- Currency derivatives (NSE CDS): no source in the platform supplies it yet.

## Evidence and notes

### Dhan

Access: The owner's own Dhan session (data plan on the Dhan account).

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | integrated | real-time | `lib/brokers/adapters.ts` (`/charts/intraday`) | 1, 5, 15 and 60-minute bars; 30-minute is built from 15-minute bars. |
| Daily candles | integrated | real-time | `lib/brokers/adapters.ts` (`/charts/historical`) | Daily bars from Dhan's history endpoint. |
| Live quotes (LTP) | integrated | real-time | `lib/brokers/quotes.ts` (`dhanQuotes`) | Batched LTP quotes. |
| Bid / ask and depth | integrated | real-time | `lib/options/chain.ts` (`https://api.dhan.co/v2/marketfeed/quote`) | Five-level depth for equities and F&O contracts. |
| Option chain | integrated | real-time | `lib/options/chain.ts` (`https://api.dhan.co/v2/optionchain`) | Full chain with top bid/ask. |
| Open interest | integrated | real-time | `lib/options/chain.ts` (`previous_oi`) | OI and previous OI from the option chain. |
| Implied volatility | integrated | real-time | `lib/options/chain.ts` (`implied_volatility`) | Broker IV from the option chain. |
| Greeks | integrated | real-time | `lib/options/chain.ts` (`greeks`) | Broker Greeks from the option chain. |
| Index and stock futures | integrated | real-time | `lib/brokers/quotes.ts` (`dhanQuotes`) | Futures quotes and candles through the same endpoints as other contracts. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### ICICI Direct (Breeze)

Access: The owner's own Breeze API session.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | integrated | real-time | `lib/brokers/adapters.ts` (`historicalcharts`) | 1, 5 and 30-minute bars; 15-minute and 1-hour are built from them. |
| Daily candles | integrated | real-time | `lib/brokers/adapters.ts` (`historicalcharts`) | Daily bars from Breeze historical charts. |
| Live quotes (LTP) | integrated | real-time | `lib/brokers/quotes.ts` (`breezeQuote`) | One request per instrument; the platform keeps within Breeze's per-minute limit. |
| Bid / ask and depth | integrated | real-time | `lib/options/chain.ts` (`https://api.icicidirect.com/breezeapi/api/v1/quotes`) | Best bid and ask for F&O contracts. |
| Option chain | integrated | real-time | `lib/options/chain.ts` (`https://api.icicidirect.com/breezeapi/api/v1/optionchain`) | Chain with LTP, best bid/ask, OI and OI change. |
| Open interest | integrated | real-time | `lib/options/chain.ts` (`chnge_oi`) | OI and OI change from the option chain. |
| Implied volatility | integrated | theoretical | `lib/options/chain.ts` (`greeksSource: "model"`) | Breeze's chain carries no IV: the platform computes it from premiums (model output). |
| Greeks | integrated | theoretical | `lib/options/chain.ts` (`greeksSource: "model"`) | Computed by Black-Scholes from the model IV (model output). |
| Index and stock futures | integrated | real-time | `lib/brokers/quotes.ts` (`breezeQuote`) | Futures quotes through the quotes endpoint. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### Angel One (SmartAPI)

Access: The owner's own SmartAPI session.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | integrated | real-time | `lib/brokers/adapters.ts` (`getCandleData`) | 1 minute to 1 hour bars. |
| Daily candles | integrated | real-time | `lib/brokers/adapters.ts` (`getCandleData`) | Daily bars. |
| Live quotes (LTP) | integrated | real-time | `lib/brokers/quotes.ts` (`angelQuoteMap`) | Batched quotes. |
| Bid / ask and depth | integrated | real-time | `lib/options/chain.ts` (`angelQuotes`) | Depth from the full-mode quote. |
| Option chain | integrated | real-time | `lib/options/chain.ts` (`angelChain`) | Built from quotes on the contracts of one expiry. |
| Open interest | integrated | real-time | `lib/options/chain.ts` (`opnInterest`) | OI from the full-mode quote; no OI change. |
| Implied volatility | integrated | real-time | `lib/brokers/angel-market.ts` (`angelOptionGreeks`) | Broker IV from the option Greeks endpoint. |
| Greeks | integrated | real-time | `lib/brokers/angel-market.ts` (`angelOptionGreeks`) | Broker Greeks from the option Greeks endpoint. |
| Index and stock futures | integrated | real-time | `lib/brokers/quotes.ts` (`angelQuoteMap`) | Futures quotes. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### Zerodha (Kite Connect)

Access: The owner's own Zerodha (Kite Connect) session.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | integrated | real-time | `lib/brokers/adapters.ts` (`instruments/historical`) | Charts only: history is wired, nothing else is. |
| Daily candles | integrated | real-time | `lib/brokers/adapters.ts` (`instruments/historical`) | Charts only. |
| Live quotes (LTP) | not-integrated | unavailable |  | Offered by the broker; the platform does not call its quote endpoint yet. |
| Bid / ask and depth | not-integrated | unavailable |  | Offered by the broker; not called yet. |
| Option chain | not-integrated | unavailable |  | Not called yet: the Options Agent cannot use this broker. |
| Open interest | not-integrated | unavailable |  | Not called yet. |
| Implied volatility | not-integrated | unavailable |  | Not called yet (the platform could compute model IV once quotes are wired). |
| Greeks | not-integrated | unavailable |  | Not called yet. |
| Index and stock futures | not-integrated | unavailable |  | Candles work through history; futures quotes are not called yet. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### Upstox

Access: The owner's own Upstox session.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | integrated | real-time | `lib/brokers/adapters.ts` (`historical-candle`) | Charts only: history is wired, nothing else is. |
| Daily candles | integrated | real-time | `lib/brokers/adapters.ts` (`historical-candle`) | Charts only. |
| Live quotes (LTP) | not-integrated | unavailable |  | Offered by the broker; the platform does not call its quote endpoint yet. |
| Bid / ask and depth | not-integrated | unavailable |  | Offered by the broker; not called yet. |
| Option chain | not-integrated | unavailable |  | Not called yet: the Options Agent cannot use this broker. |
| Open interest | not-integrated | unavailable |  | Not called yet. |
| Implied volatility | not-integrated | unavailable |  | Not called yet (the platform could compute model IV once quotes are wired). |
| Greeks | not-integrated | unavailable |  | Not called yet. |
| Index and stock futures | not-integrated | unavailable |  | Candles work through history; futures quotes are not called yet. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### Fyers

Access: The owner's own Fyers session.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | integrated | real-time | `lib/brokers/adapters.ts` (`/data/history`) | Charts only: history is wired, nothing else is. |
| Daily candles | integrated | real-time | `lib/brokers/adapters.ts` (`/data/history`) | Charts only. |
| Live quotes (LTP) | not-integrated | unavailable |  | Offered by the broker; the platform does not call its quote endpoint yet. |
| Bid / ask and depth | not-integrated | unavailable |  | Offered by the broker; not called yet. |
| Option chain | not-integrated | unavailable |  | Not called yet: the Options Agent cannot use this broker. |
| Open interest | not-integrated | unavailable |  | Not called yet. |
| Implied volatility | not-integrated | unavailable |  | Not called yet (the platform could compute model IV once quotes are wired). |
| Greeks | not-integrated | unavailable |  | Not called yet. |
| Index and stock futures | not-integrated | unavailable |  | Candles work through history; futures quotes are not called yet. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### Kotak Neo

Access: The owner's own Kotak Neo session.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Daily candles | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Live quotes (LTP) | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Bid / ask and depth | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Option chain | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Open interest | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Implied volatility | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Greeks | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Index and stock futures | not-integrated | unavailable |  | Only login is wired; no market-data call is made to Kotak yet. |
| Commodities (MCX) | not-integrated | unavailable |  | The broker offers MCX, but the platform has no commodity instrument master or adapter call yet. |
| Currency derivatives (NSE CDS) | not-integrated | unavailable |  | The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### NSE end-of-day files

Access: Public bhavcopy files, ingested daily by the EOD job.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | not-offered | unavailable |  | End-of-day files have no intraday bars. (NSE's intraday website API is not used: unauthorised scraping.) |
| Daily candles | integrated | eod | `lib/eod.ts` (`INSERT INTO candles`) | Equity and index daily bars; not corporate-action adjusted. |
| Live quotes (LTP) | not-offered | unavailable |  | End-of-day files have closing prices only. |
| Bid / ask and depth | not-offered | unavailable |  | End-of-day files have no bid/ask. |
| Option chain | integrated | eod | `lib/eod.ts` (`fo_activity`) | Latest session's F&O bhavcopy: close, OI, OI change and volume per contract; no bid/ask. |
| Open interest | integrated | eod | `lib/eod.ts` (`fo_activity`) | End-of-day OI and OI change; history per underlying only. |
| Implied volatility | not-offered | unavailable |  | End-of-day files carry no IV; the platform can compute model IV from closing premiums. |
| Greeks | not-offered | unavailable |  | End-of-day files carry no Greeks. |
| Index and stock futures | integrated | eod | `lib/eod.ts` (`fo_futures`) | Per-contract futures prices need migration 004 (not yet approved for production). |
| Commodities (MCX) | not-offered | unavailable |  | NSE files do not cover MCX. |
| Currency derivatives (NSE CDS) | not-offered | unavailable |  | Currency bhavcopies are not ingested. |
| Crypto | not-offered | unavailable |  | Not offered by this provider. |

### Delta Exchange India

Access: Public market-data endpoints, no account needed.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | not-offered | unavailable |  | Indian equity and F&O are not on Delta. |
| Daily candles | not-offered | unavailable |  | Indian equity and F&O are not on Delta. |
| Live quotes (LTP) | not-offered | unavailable |  | Indian equity and F&O are not on Delta. |
| Bid / ask and depth | not-offered | unavailable |  | Not called. |
| Option chain | not-offered | unavailable |  | Crypto options are not used by the platform. |
| Open interest | not-offered | unavailable |  | Not called. |
| Implied volatility | not-offered | unavailable |  | Not called. |
| Greeks | not-offered | unavailable |  | Not called. |
| Index and stock futures | not-offered | unavailable |  | Crypto perpetuals only, covered under Crypto. |
| Commodities (MCX) | not-offered | unavailable |  | Not offered by this provider. |
| Currency derivatives (NSE CDS) | not-offered | unavailable |  | Not offered by this provider. |
| Crypto | integrated | real-time | `lib/delta.ts` (`/v2/history/candles`) | Crypto candles, product list, tickers (funding, open interest, basis, best bid/ask) and product specifications from public endpoints. |

### TradestXPro models

Access: Computed on the platform from other fields.

| Field | Status | Class | Evidence | Note |
|---|---|---|---|---|
| Intraday candles | not-offered | unavailable |  | Never computed. |
| Daily candles | not-offered | unavailable |  | Never computed. |
| Live quotes (LTP) | not-offered | unavailable |  | Never computed. |
| Bid / ask and depth | not-offered | unavailable |  | Never computed. |
| Option chain | not-offered | unavailable |  | Never computed. |
| Open interest | not-offered | unavailable |  | Never computed. |
| Implied volatility | integrated | theoretical | `lib/options/chain.ts` (`greeksSource: "model"`) | IV solved from an observed premium; labelled model output. |
| Greeks | integrated | theoretical | `lib/options/bs.ts` (`export function bsGreeks`) | Black-Scholes Greeks from IV; labelled model output. |
| Index and stock futures | not-offered | unavailable |  | Never computed. |
| Commodities (MCX) | not-offered | unavailable |  | Never computed. |
| Currency derivatives (NSE CDS) | not-offered | unavailable |  | Never computed. |
| Crypto | not-offered | unavailable |  | Never computed. |

