/**
 * Dhan and NSE market-data capability assessment (Phase 4.1B package B.32), as data.
 *
 * Supersedes the tables of XCHART_DHAN_FEASIBILITY_REPORT.md (B.01.5) and XCHART_MARKET_DATA_CAPABILITY_MATRIX.md
 * (B.01.6): those were written before the repository called Dhan's history, quote and option-chain endpoints.
 *
 * Evidence, in order of strength:
 *  1. Repository code that calls the endpoint today (`integration.files`, checked by tests to contain the path).
 *  2. Dhan's official Python SDK, dhanhq 2.3.0 (MIT licence, from PyPI): endpoint paths, request fields and the
 *     WebSocket packet layouts. Read as documentation; no code is copied.
 *  3. Web-search summaries of https://dhanhq.co/docs/v2/ (the site is not reachable from the build environment).
 *     Limits from this source are marked UNVERIFIED.
 *  4. The owner's own probe run (`DHAN_PROBES`, lib/xchart-pro/dhan-probe.ts), started from XChart. Until a run is
 *     recorded the test result says so: nothing here claims a test that did not happen.
 *
 * Binding interpretation rules are in `INTERPRETATION_RULES`. A data subscription is never assumed to grant
 * storage beyond the subscriber's own analysis, display to anyone else, or commercial redistribution.
 */

export type Availability =
  | "documented" // the provider documents an endpoint or feed for it
  | "derived" // obtained from another documented field (e.g. order-book snapshots from depth packets)
  | "not-documented" // no endpoint, feed or packet field for it in the SDK or the public documentation
  | "external"; // not a Dhan product; comes from NSE or our own store

export type Integration = {
  status: "integrated" | "partial" | "not-integrated" | "not-available";
  /** Repository files that call the endpoint (each must contain `marker`). */
  files: string[];
  marker?: string;
  note: string;
};

export type DataField = {
  id: string;
  name: string;
  provider: string;
  endpoint: string;
  subscription: string;
  coverage: string;
  frequency: string;
  timestamp: string;
  history: string;
  rateLimit: string;
  connections: string;
  storage: string;
  display: string;
  redistribution: string;
  availability: Availability;
  integration: Integration;
  /** Official SDK file (dhanhq 2.3.0) that documents the endpoint or packet, when there is one. */
  sdk?: string;
  /** Owner probe that verifies the field (DHAN_PROBES id), if one exists. */
  probe?: string;
};

export const ASSESSMENT_EVIDENCE = {
  date: "2026-12-11",
  sdk: "dhanhq 2.3.0 (MIT) — src/dhanhq/_historical_data.py, _option_chain.py, _market_feed.py, marketfeed.py, fulldepth.py, _security.py",
  docs: "https://dhanhq.co/docs/v2/ (not reachable from the build environment; web-search summaries only)",
  ownerTest:
    "No Dhan session exists in the build environment and passwords, PINs, TOTP codes and API secrets are never requested. The owner runs the read-only probe from XChart → Data capability with their own connected Dhan account; results hold only shapes and counts, never prices.",
} as const;

const SUB = "Dhan Data API (owner subscription)";
const PUBLIC = "Public file (no subscription)";
const STORAGE = "UNVERIFIED (Dhan API terms, NSE market-data policy): keep for the subscribing user's own analysis only";
const DISPLAY = "Only to the subscribing user, in their own session (capabilities.ts entitlement 'user-broker-session')";
const REDIST = "None assumed. Commercial redistribution needs an NSE data-vendor licence; a subscription does not grant it";
const PUB_STORAGE = "Reference data; cache allowed for platform use (UNVERIFIED licence terms)";
const PUB_DISPLAY = "Instrument attributes may be shown to users";
const PUB_REDIST = "Do not republish the file; derived attributes only";
const NONE = "—";

const R_DATA = "Data APIs: 5 req/s published (UNVERIFIED); daily cap stated as 100,000 in docs summary and 20,000 on a marketing page — conflict, UNVERIFIED";
const R_QUOTE = "Quote APIs: 1 req/s, up to 1,000 instruments per request (published, UNVERIFIED)";
const R_CHAIN = "1 unique request per 3 s (published, UNVERIFIED)";
const C_FEED = "Live feed: up to 5 connections × 5,000 instruments (published, UNVERIFIED); SDK subscribes in batches of 100";
const C_D20 = "20-level feed: SDK subscribes up to 50 instruments per message";
const C_D200 = "200-level feed: SDK allows 1 instrument per connection";

const notDoc = (id: string, name: string, why: string): DataField => ({
  id, name, provider: "Not found in Dhan SDK or public docs", endpoint: NONE, subscription: NONE, coverage: NONE, frequency: NONE,
  timestamp: NONE, history: NONE, rateLimit: NONE, connections: NONE, storage: NONE, display: NONE, redistribution: NONE,
  availability: "not-documented",
  integration: { status: "not-available", files: [], note: why },
});

const WS_NOTE = "Decoder, normaliser and a reconnecting client exist as library code (lib/xchart-pro/microstructure, B.33), tested on synthetic packets only. Nothing in the app starts it: no route, worker or deployment, and it has not run against Dhan. REST snapshots are used today.";

/** The 37 data fields required by B.01.5 / B.32, in specification order. */
export const DATA_FIELDS: DataField[] = [
  {
    id: "equity-ohlcv", name: "Equity OHLCV", provider: "Dhan; NSE bhavcopy (daily)",
    endpoint: "POST /v2/charts/historical (daily); POST /v2/charts/intraday (1, 5, 15, 25, 60 min); NSE equity bhavcopy → candles table",
    subscription: SUB, coverage: "NSE_EQ, BSE_EQ", frequency: "Daily; intraday 1/5/15/25/60 min",
    timestamp: "Bar open time as epoch seconds (IST session)", history: "Daily: SDK allows any range; intraday: SDK docstring says last 5 trading days per request (longer windows UNVERIFIED)",
    rateLimit: R_DATA, connections: "n/a (REST)", storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/brokers/adapters.ts"], marker: "/charts/intraday", note: "Dhan adapter history(): daily and intraday charts in the user's session." },
    sdk: "_historical_data.py", probe: "equity-daily",
  },
  {
    id: "index-ohlcv", name: "Index OHLCV", provider: "Dhan; NSE index bhavcopy (daily)",
    endpoint: "POST /v2/charts/historical, /v2/charts/intraday with exchangeSegment IDX_I", subscription: SUB, coverage: "NSE and BSE indices (IDX_I)",
    frequency: "As equity", timestamp: "Bar open time (epoch seconds)", history: "As equity; index volume is 0 (indices do not trade)",
    rateLimit: R_DATA, connections: "n/a (REST)", storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/brokers/adapters.ts"], marker: "IDX_I", note: "Same adapter; INDEX_IDS maps index names to Dhan security ids." },
    sdk: "_historical_data.py", probe: "index-intraday",
  },
  {
    id: "futures-ohlcv", name: "Futures OHLCV", provider: "Dhan",
    endpoint: "POST /v2/charts/historical, /v2/charts/intraday with NSE_FNO + FUTIDX/FUTSTK, oi=true; expiryCode 0–3 (continuous)", subscription: SUB,
    coverage: "NSE_FNO, BSE_FNO futures", frequency: "Daily; intraday 1/5/15/25/60 min", timestamp: "Bar open time (epoch seconds)",
    history: "Live contracts; expired contracts only through expiryCode rolling (UNVERIFIED for futures)",
    rateLimit: R_DATA, connections: "n/a (REST)", storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/brokers/adapters.ts", "lib/chart-data.ts"], marker: "NSE_FNO", note: "Contract charts (contractBars) through the Dhan adapter with oi=true." },
    sdk: "_historical_data.py", probe: "future-intraday",
  },
  {
    id: "option-ohlcv", name: "Options premium OHLCV", provider: "Dhan",
    endpoint: "POST /v2/charts/historical, /v2/charts/intraday with NSE_FNO + OPTIDX/OPTSTK, oi=true", subscription: SUB,
    coverage: "Live NSE_FNO and BSE_FNO options", frequency: "Daily; intraday 1/5/15/25/60 min", timestamp: "Bar open time (epoch seconds)",
    history: "Live contracts only (expired: see next row)", rateLimit: R_DATA, connections: "n/a (REST)", storage: STORAGE, display: DISPLAY,
    redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/brokers/adapters.ts", "lib/chart-data.ts"], marker: "contract", note: "Option contract charts through the Dhan adapter." },
    sdk: "_historical_data.py", probe: "option-intraday",
  },
  {
    id: "expired-options", name: "Historical expired-options data", provider: "Dhan",
    endpoint: "POST /v2/charts/rollingoption (expiryFlag WEEK|MONTH, expiryCode, strike ATM±n, CALL|PUT, requiredData open/high/low/close/iv/volume/strike/oi/spot)",
    subscription: SUB, coverage: "Index and stock options, by strike relative to spot (not by contract)", frequency: "Intraday 1/5/15/25/60 min",
    timestamp: "Bar time (epoch seconds)", history: "Rolling expired series; how far back is UNVERIFIED. Greeks are not among the fields",
    rateLimit: R_DATA, connections: "n/a (REST)", storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "not-integrated", files: [], note: "Not called by the app. Needed for premium and IV history (B.27 replay, B.42+ studies)." },
    sdk: "_historical_data.py", probe: "expired-options",
  },
  {
    id: "live-feed", name: "Live market feed", provider: "Dhan",
    endpoint: "WebSocket wss://api-feed.dhan.co?version=2 — Ticker (code 15), Quote (17), Full (21) subscriptions; OI and previous-close packets",
    subscription: SUB, coverage: "All Dhan segments", frequency: "Event-driven broadcast snapshots — not one packet per trade",
    timestamp: "LTT as epoch seconds in the packet (SDK formats it as UTC; whether it is IST-shifted is UNVERIFIED); receipt time must be stamped by us",
    history: "None (live only)", rateLimit: NONE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "not-integrated", files: [], note: WS_NOTE }, sdk: "marketfeed.py",
  },
  {
    id: "ltp", name: "Last traded price", provider: "Dhan",
    endpoint: "POST /v2/marketfeed/ltp, /v2/marketfeed/ohlc, /v2/marketfeed/quote; feed Ticker/Quote/Full packets", subscription: SUB,
    coverage: "All", frequency: "Per REST call (polled) or per packet", timestamp: "LTT", history: "Live only",
    rateLimit: R_QUOTE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/brokers/quotes.ts"], marker: "/marketfeed/ohlc", note: "Live quotes (12 s cache per user)." },
    sdk: "_market_feed.py", probe: "quote",
  },
  {
    id: "ltq", name: "Last traded quantity", provider: "Dhan",
    endpoint: "POST /v2/marketfeed/quote (last_quantity); feed Quote/Full packets (LTQ)", subscription: SUB, coverage: "All",
    frequency: "Per call / packet", timestamp: "LTT", history: "Live only", rateLimit: R_QUOTE, connections: C_FEED,
    storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "not-integrated", files: [], note: "The quote call is made for depth, but last quantity is not read." },
    sdk: "marketfeed.py", probe: "quote",
  },
  {
    id: "ltt", name: "Last trade timestamp", provider: "Dhan",
    endpoint: "POST /v2/marketfeed/quote (last_trade_time); feed packets (LTT)", subscription: SUB, coverage: "All",
    frequency: "Per call / packet", timestamp: "Exchange last-trade time, seconds resolution", history: "Live only",
    rateLimit: R_QUOTE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "not-integrated", files: [], note: "Not read today; quotes carry the broker-call time." },
    sdk: "marketfeed.py", probe: "quote",
  },
  {
    id: "cum-volume", name: "Cumulative traded volume", provider: "Dhan",
    endpoint: "POST /v2/marketfeed/quote (volume); feed Quote/Full packets (volume)", subscription: SUB, coverage: "All",
    frequency: "Per call / packet", timestamp: "Snapshot at LTT", history: "Live; daily totals via historical bars",
    rateLimit: R_QUOTE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "partial", files: ["lib/options/chain.ts"], marker: "volume", note: "Option-chain volume per leg. Differences between snapshots are never treated as trades." },
    sdk: "marketfeed.py", probe: "quote",
  },
  {
    id: "bid-ask", name: "Best bid and ask", provider: "Dhan",
    endpoint: "POST /v2/optionchain (top_bid/top_ask); POST /v2/marketfeed/quote (depth level 1); feed Full packet", subscription: SUB,
    coverage: "All", frequency: "Per call / packet", timestamp: "Snapshot", history: "Live only", rateLimit: `${R_QUOTE}; chain ${R_CHAIN}`,
    connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts"], marker: "top_bid_price", note: "Option chain legs carry best bid/ask and quantities." },
    sdk: "_option_chain.py", probe: "option-chain",
  },
  {
    id: "depth", name: "Market depth", provider: "Dhan",
    endpoint: "POST /v2/marketfeed/quote (depth.buy/sell); feed Full packet (5 × price, qty, orders per side)", subscription: SUB,
    coverage: "All", frequency: "Per call / packet", timestamp: "Snapshot (no per-level time)", history: "Live only; history only if we record it",
    rateLimit: R_QUOTE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts"], marker: "/marketfeed/quote", note: "contractDepth(): option contract depth panel." },
    sdk: "marketfeed.py", probe: "quote",
  },
  {
    id: "depth-5", name: "Five-level depth", provider: "Dhan",
    endpoint: "POST /v2/marketfeed/quote; feed Full packet (100-byte depth block = 5 levels)", subscription: SUB, coverage: "All",
    frequency: "Per call / packet", timestamp: "Snapshot", history: "Live only", rateLimit: R_QUOTE, connections: C_FEED,
    storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts", "app/api/charts/depth/route.ts"], marker: "5 levels", note: "Shown as 'Dhan · 5 levels' in the option depth panel and the B.39 DOM ladder (stocks, futures and options; polled while open)." },
    sdk: "marketfeed.py", probe: "quote",
  },
  {
    id: "depth-20", name: "Twenty-level depth", provider: "Dhan",
    endpoint: "WebSocket wss://depth-api-feed.dhan.co/twentydepth — separate bid (code 41) and ask (51) packets of 20 × price (float64), qty, orders",
    subscription: SUB, coverage: "NSE equity and F&O (published)", frequency: "Per update", timestamp: "Snapshot; bid and ask arrive in separate packets",
    history: "Live only", rateLimit: NONE, connections: C_D20, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "not-integrated", files: [], note: WS_NOTE }, sdk: "fulldepth.py",
  },
  {
    id: "depth-full", name: "Full-depth products", provider: "Dhan",
    endpoint: "WebSocket wss://full-depth-api.dhan.co/ — 200 levels, bid/ask packets with row count", subscription: "Possibly a separate paid tier (UNVERIFIED; not purchased and not to be purchased without authorisation)",
    coverage: "NSE (published)", frequency: "Per update", timestamp: "Snapshot", history: "Live only", rateLimit: NONE, connections: C_D200,
    storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "not-integrated", files: [], note: `${WS_NOTE} Entitlement unknown.` }, sdk: "fulldepth.py",
  },
  notDoc("trade-events", "Individual executed trade events", "No trade-print endpoint or packet. Feed packets are snapshots (LTP/LTQ/LTT), which can skip trades between broadcasts."),
  notDoc("trade-ids", "Trade identifiers", "No packet carries a trade id."),
  notDoc("aggressor", "Aggressor-side classification", "No buyer/seller-initiated flag in any documented packet."),
  {
    id: "book-snapshots", name: "Order-book snapshots", provider: "Dhan (derived)",
    endpoint: "Depth packets / quote calls (5, 20 or 200 levels)", subscription: SUB, coverage: "As depth", frequency: "Per packet", timestamp: "Snapshot",
    history: "Only what we record ourselves (B.40)", rateLimit: R_QUOTE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST,
    availability: "derived", integration: { status: "partial", files: ["lib/options/chain.ts"], marker: "/marketfeed/quote", note: "Single 5-level snapshots on request; nothing recorded." },
    sdk: "marketfeed.py", probe: "quote",
  },
  notDoc("book-events", "Incremental order-book events", "Depth arrives as full snapshots; no add/update/delete messages."),
  {
    id: "mbp", name: "Market by Price data", provider: "Dhan (derived)",
    endpoint: "Depth levels are price-aggregated (price, quantity, order count)", subscription: SUB, coverage: "As depth", frequency: "Per packet", timestamp: "Snapshot",
    history: "Live only", rateLimit: R_QUOTE, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "derived",
    integration: { status: "partial", files: ["lib/options/chain.ts"], marker: "/marketfeed/quote", note: "5-level MBP snapshot only." }, sdk: "marketfeed.py", probe: "quote",
  },
  notDoc("mbo", "Market by Order data", "No order-level feed."),
  notDoc("order-ids", "Individual order identifiers", "No order ids in market data (only the user's own orders in the trading API)."),
  notDoc("order-add", "Order additions", "No order-level events."),
  notDoc("order-modify", "Order modifications", "No order-level events."),
  notDoc("order-cancel", "Order cancellations", "No order-level events."),
  {
    id: "oi", name: "Open Interest", provider: "Dhan; NSE F&O bhavcopy",
    endpoint: "POST /v2/optionchain (oi, previous_oi); /v2/marketfeed/quote (oi, oi_day_high/low); feed OI packet; NSE F&O bhavcopy", subscription: `${SUB}; NSE public EOD`,
    coverage: "NSE_FNO, BSE_FNO", frequency: "Per call / packet; EOD from bhavcopy", timestamp: "Snapshot; bhavcopy session date",
    history: "See Historical OI", rateLimit: `${R_QUOTE}; chain ${R_CHAIN}`, connections: C_FEED, storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts"], marker: "opnInterest", note: "Option chain OI per leg; XInterest (B.24) uses EOD OI." },
    sdk: "_option_chain.py", probe: "option-chain",
  },
  {
    id: "historical-oi", name: "Historical OI", provider: "Dhan; NSE F&O bhavcopy",
    endpoint: "charts/historical and charts/intraday with oi=true (bars carry open_interest); rollingoption 'oi'; fo_activity table (per underlying, daily)", subscription: `${SUB}; NSE public EOD`,
    coverage: "Per contract (Dhan); per underlying (our store)", frequency: "Bar / daily", timestamp: "Bar time / session date",
    history: "Dhan: per contract while live; our store: daily per underlying since backfill", rateLimit: R_DATA, connections: "n/a", storage: STORAGE,
    display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "partial", files: ["lib/brokers/adapters.ts"], marker: "oi: true", note: "Requested with contract bars; not yet mapped into the bar's oi field. Daily per-underlying OI is stored." },
    sdk: "_historical_data.py", probe: "future-intraday",
  },
  {
    id: "option-chain", name: "Option-chain data", provider: "Dhan; NSE F&O bhavcopy (EOD)",
    endpoint: "POST /v2/optionchain, POST /v2/optionchain/expirylist", subscription: SUB, coverage: "Index and stock options",
    frequency: "On request", timestamp: "Snapshot at request time", history: "Live only", rateLimit: R_CHAIN, connections: "n/a (REST)",
    storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts"], marker: "/v2/optionchain", note: "Option chain (Dhan preferred broker)." },
    sdk: "_option_chain.py", probe: "option-chain",
  },
  {
    id: "iv", name: "Implied volatility", provider: "Dhan (vendor model); TradestXPro (computed, labelled)",
    endpoint: "POST /v2/optionchain (implied_volatility); rollingoption 'iv' (expired)", subscription: SUB, coverage: "Options", frequency: "On request",
    timestamp: "Snapshot", history: "Expired series via rollingoption; live chain snapshot only", rateLimit: R_CHAIN, connections: "n/a",
    storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts"], marker: "implied_volatility", note: "Vendor IV used when present; otherwise computed and labelled." },
    sdk: "_option_chain.py", probe: "option-chain",
  },
  {
    id: "greeks", name: "Greeks", provider: "Dhan (vendor model, inputs undocumented); TradestXPro (computed, labelled)",
    endpoint: "POST /v2/optionchain (greeks.delta/gamma/theta/vega)", subscription: SUB, coverage: "Options", frequency: "On request", timestamp: "Snapshot",
    history: "Live only (rollingoption has no Greeks)", rateLimit: R_CHAIN, connections: "n/a", storage: STORAGE, display: DISPLAY, redistribution: REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/options/chain.ts"], marker: "greeksSource", note: "Marked greeksSource 'broker'." },
    sdk: "_option_chain.py", probe: "option-chain",
  },
  {
    id: "instrument-master", name: "Exchange instrument master", provider: "Dhan; NSE contract files",
    endpoint: "GET https://images.dhan.co/api-data/api-scrip-master.csv (compact) and api-scrip-master-detailed.csv; NSE files → derivative_contracts", subscription: PUBLIC,
    coverage: "All Dhan instruments", frequency: "Daily file", timestamp: "File date", history: "Current only", rateLimit: NONE, connections: "n/a",
    storage: PUB_STORAGE, display: PUB_DISPLAY, redistribution: PUB_REDIST, availability: "documented",
    integration: { status: "partial", files: ["lib/schema.ts"], marker: "derivative_contracts", note: "Our own NSE contract table; NSE tokens are used as Dhan security ids. Dhan's file is not loaded." },
    sdk: "_security.py", probe: "instrument-master",
  },
  {
    id: "expiry", name: "Expiry", provider: "Dhan; NSE contract files", endpoint: "POST /v2/optionchain/expirylist; scrip master; derivative_contracts.expiry",
    subscription: `${SUB}; ${PUBLIC}`, coverage: "F&O", frequency: "Daily / on request", timestamp: "Date", history: "Current", rateLimit: R_CHAIN, connections: "n/a",
    storage: PUB_STORAGE, display: PUB_DISPLAY, redistribution: PUB_REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/schema.ts"], marker: "expiry", note: "From derivative_contracts." }, sdk: "_option_chain.py", probe: "expiry-list",
  },
  {
    id: "strike", name: "Strike", provider: "Dhan; NSE contract files", endpoint: "Option chain keys; scrip master; derivative_contracts.strike", subscription: PUBLIC,
    coverage: "Options", frequency: "Daily", timestamp: NONE, history: "Current", rateLimit: NONE, connections: "n/a",
    storage: PUB_STORAGE, display: PUB_DISPLAY, redistribution: PUB_REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/schema.ts"], marker: "strike", note: "From derivative_contracts." }, sdk: "_security.py", probe: "option-chain",
  },
  {
    id: "lot-size", name: "Lot size", provider: "Dhan; NSE contract files", endpoint: "Scrip master (lot size column); derivative_contracts.lot_size", subscription: PUBLIC,
    coverage: "F&O", frequency: "Daily", timestamp: NONE, history: "Current only — point-in-time lot sizes are not kept", rateLimit: NONE, connections: "n/a",
    storage: PUB_STORAGE, display: PUB_DISPLAY, redistribution: PUB_REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/schema.ts"], marker: "lot_size", note: "From derivative_contracts." }, sdk: "_security.py", probe: "instrument-master",
  },
  {
    id: "tick-size", name: "Tick size", provider: "Dhan; NSE contract files", endpoint: "Scrip master (tick size column); derivative_contracts.tick_size", subscription: PUBLIC,
    coverage: "All", frequency: "Daily", timestamp: NONE, history: "Current", rateLimit: NONE, connections: "n/a",
    storage: PUB_STORAGE, display: PUB_DISPLAY, redistribution: PUB_REDIST, availability: "documented",
    integration: { status: "integrated", files: ["lib/schema.ts"], marker: "tick_size", note: "From derivative_contracts." }, sdk: "_security.py", probe: "instrument-master",
  },
  {
    id: "calendar", name: "Exchange session calendars", provider: "NSE (holiday circulars) — not a Dhan product", endpoint: "NSE holiday circulars; XChart calendars (sessions and time zones)",
    subscription: "Public", coverage: "NSE", frequency: "Annual, with ad-hoc special sessions", timestamp: "IST dates", history: "Per circular", rateLimit: NONE, connections: "n/a",
    storage: "Public information", display: "Allowed", redistribution: "Facts, not the circular documents", availability: "external",
    integration: { status: "partial", files: ["lib/intelligence/market-data/capabilities.ts"], marker: "exchange-calendars", note: "Session hours exist; no holiday dataset is bundled (register XB-002)." },
  },
];

/** Feature classes of B.01.6. */
export type FeatureClass = "S" | "A" | "D" | "R" | "L" | "N";
export const CLASS_LABEL: Record<FeatureClass, string> = {
  S: "Supported by existing verified data",
  A: "Supported using explicitly labelled approximations",
  D: "Requires additional data (documented by the provider, not integrated)",
  R: "Requires historical recording",
  L: "Requires licensed third-party data",
  N: "Not currently feasible",
};

export type FeatureRow = {
  feature: string;
  minimum: string;
  /** Classes that apply today, strongest first (e.g. S for the daily part, D for the intraday part). */
  classes: FeatureClass[];
  /** DATA_FIELDS ids the TRUE (non-approximate) version needs. */
  needs: string[];
  note: string;
  packages: string[];
};

/** The B.01.6 required matrix, re-assessed against the fields above. */
export const FEATURE_MATRIX: FeatureRow[] = [
  { feature: "Technical indicators", minimum: "OHLCV", classes: ["S"], needs: ["equity-ohlcv", "index-ohlcv"], note: "202 indicators on daily bars; intraday bars through the user's Dhan session.", packages: ["B.30"] },
  { feature: "Statistical trendlines", minimum: "Historical prices", classes: ["S"], needs: ["equity-ohlcv"], note: "Regression, quantile and swing tools (B.04).", packages: ["B.04"] },
  { feature: "Volume profiles", minimum: "Trade-level volume-at-price or labelled approximation", classes: ["A", "N"], needs: ["trade-events"], note: "Profiles spread each bar's volume across its range and are labelled approximate; a true profile needs trade prints. B.46 adds a composite profile over the last N bars with high- and low-volume nodes (same approximation, same label).", packages: ["B.23", "B.46"] },
  { feature: "OI intelligence", minimum: "Timestamped futures/options OI", classes: ["S", "D"], needs: ["oi", "historical-oi"], note: "Daily per-underlying OI and live chain OI are used; per-contract intraday OI is requested but not yet mapped. B.45 adds options and premium flow from the same chain snapshot: session volume, OI change and an estimated premium (volume × bhavcopy close, or × current mid on a live chain) per strike and side. Estimated, not the exchange's reported turnover; no prints, aggressor side or participant identity, so trade-level option flow (blocks, sweeps) stays unavailable.", packages: ["B.24", "B.45"] },
  { feature: "Modelled GEX", minimum: "Option chain, OI, Greeks and lot size", classes: ["S"], needs: ["option-chain", "oi", "greeks", "lot-size"], note: "All inputs available in the user's session. B.42 computes Γ·OI·S²·1% per strike from the existing chain (OI is a quantity, so no lot multiplier), unsigned by default with labelled sign scenarios; B.43 adds delta (Δ·OI·S), vanna, charm and vega exposure from the same chain (vanna and charm modelled from each contract's IV); B.44 adds call and put walls, the gamma flip of a stated sign scenario with an IV uncertainty band, and a regime label. B.46 adds a spot × IV grid of the model total and cumulative exposure by strike. A modelled estimate from public OI, never dealer positioning.", packages: ["B.42", "B.43", "B.44", "B.46"] },
  { feature: "DOM", minimum: "Market-depth feed", classes: ["D"], needs: ["depth", "live-feed"], note: "B.39: a read-only five-level ladder from the user's broker quote, asked for every 3 s while open (not every change), or from depth snapshots in a recording. The streaming 20-level feed needs a server-side worker per user; it is designed (B.33) but not deployed without authorisation (B.50).", packages: ["B.33", "B.39", "B.50"] },
  { feature: "Liquidity heatmap", minimum: "Historical depth observations", classes: ["R"], needs: ["book-snapshots"], note: "No provider history. B.40 draws the heatmap from depth the user records: a recording file, or the snapshots the DOM panel captures in the browser while open (memory only, downloadable). Server-side recording needs a migration and authorisation (B.50).", packages: ["B.40", "B.50"] },
  { feature: "True footprint", minimum: "Individual trades with suitable side classification", classes: ["N"], needs: ["trade-events", "aggressor"], note: "No trade prints or aggressor flag from the provider. The B.34 engine builds a true footprint only from a trades file the user loads (side as the file gives it, marked file-supplied), and an approximate one from B.33 recordings.", packages: ["B.34"] },
  { feature: "True cumulative delta", minimum: "Classified executed trades", classes: ["N"], needs: ["trade-events", "aggressor"], note: "Same blocker as footprint. The B.35 engine computes delta and CVD only from a trades file the user loads, or labels it approximate from B.33 recordings; unknown-side volume is excluded and reported as coverage. B.47 order-flow strategies run on the same trade footprint (any source normalised to TradeEvent: a file now, a broker or vendor trade feed once connected) and refuse snapshot approximations unless the user opts in. B.48 backtests them per session, across costs and walk-forward.", packages: ["B.35", "B.47", "B.48"] },
  { feature: "Big Trades", minimum: "Individual trade records", classes: ["N"], needs: ["trade-events", "trade-ids"], note: "LTQ snapshots can skip trades; not a trade record. The B.38 engine finds big trades only in a trades file the user loads and refuses snapshot intervals.", packages: ["B.38"] },
  { feature: "Iceberg detection", minimum: "Suitable order-level events or labelled inference", classes: ["N", "A"], needs: ["mbo", "order-modify"], note: "True detection needs order events. B.41 reports refill episodes at the best price from depth snapshots plus quote volume, labelled as consistent with hidden or replenished size (equally with new orders), never as identified icebergs.", packages: ["B.41"] },
  { feature: "Queue analysis", minimum: "Order-level data and exchange priority rules", classes: ["N"], needs: ["mbo", "order-ids"], note: "No market-by-order data; queue position cannot be estimated from aggregated levels. Reviewed in B.41: not implemented.", packages: ["B.41", "B.50"] },
  { feature: "Historical order-book replay", minimum: "Recorded order-book events", classes: ["R", "N"], needs: ["book-events"], note: "Snapshot replay is possible once recorded; event replay is not (no incremental events). B.48 studies what the mid did after recorded snapshot events (touch changes, withdrawn levels, refills, imbalance buckets), never across a recording gap.", packages: ["B.40", "B.48", "B.68"] },
  { feature: "Actual dealer positioning", minimum: "Appropriately classified participant data", classes: ["L", "N"], needs: [], note: "NSE participant-wise OI is daily and category-level, not dealer books. Never shown as dealer positioning.", packages: [] },
];

export const INTERPRETATION_RULES = [
  "A WebSocket quote or full packet is a snapshot. It does not represent every individual executed trade.",
  "Changes in cumulative volume between snapshots are not independently identified trade events.",
  "Displayed order-book quantities are resting liquidity, never executed trade volume.",
  "Without trade identifiers and an aggressor side, true footprint, true cumulative delta, Big Trades, iceberg and queue analysis are not feasible. Any proxy is labelled an approximation.",
  "Dhan IV and Greeks are vendor-modelled values with undocumented inputs; TradestXPro values are labelled as model output with their inputs.",
  "A data subscription does not grant storage beyond the subscriber's own analysis, display to other users, or commercial redistribution.",
  "Modelled exposure from public OI is never described as actual dealer positioning.",
] as const;

/** Result text for a field when no owner probe run has been recorded. */
export function testResult(f: DataField): string {
  if (f.availability === "not-documented") return "Not testable: no documented endpoint or packet field";
  if (f.availability === "external") return "Not a Dhan field";
  if (f.probe) return `NOT TESTED — owner probe '${f.probe}' (no Dhan session in the build environment)`;
  return "NOT TESTED against Dhan — B.33 decoder verified on synthetic packets only; client not deployed";
}

export function capabilitySummary() {
  const by = <K extends string>(k: (f: DataField) => K) => DATA_FIELDS.reduce((m, f) => ((m[k(f)] = (m[k(f)] ?? 0) + 1), m), {} as Record<K, number>);
  return { fields: DATA_FIELDS.length, availability: by((f) => f.availability), integration: by((f) => f.integration.status), probed: DATA_FIELDS.filter((f) => f.probe).length };
}

const esc = (s: string) => s.replace(/\|/g, "\\|");

export function renderCapabilityMarkdown(): string {
  const s = capabilitySummary();
  const L: string[] = [
    "# XChart PRO — Dhan and NSE Data Capability Assessment (B.32)",
    "",
    "_Generated from `lib/xchart-pro/data-capability.ts` by `scripts/data-capability-md.ts`. Do not edit by hand._",
    "",
    "Supersedes the tables in `XCHART_DHAN_FEASIBILITY_REPORT.md` (B.01.5) and `XCHART_MARKET_DATA_CAPABILITY_MATRIX.md` (B.01.6).",
    "",
    "## Evidence",
    "",
    `- Date: ${ASSESSMENT_EVIDENCE.date}`,
    `- Official SDK: ${ASSESSMENT_EVIDENCE.sdk}`,
    `- Documentation: ${ASSESSMENT_EVIDENCE.docs}`,
    `- Owner test: ${ASSESSMENT_EVIDENCE.ownerTest}`,
    "",
    `**${s.fields} fields.** Availability: ${Object.entries(s.availability).map(([k, v]) => `${k} ${v}`).join(", ")}. Integration: ${Object.entries(s.integration).map(([k, v]) => `${k} ${v}`).join(", ")}. Fields covered by an owner probe: ${s.probed}.`,
    "",
    "## Interpretation rules (binding)",
    "",
    ...INTERPRETATION_RULES.map((r, i) => `${i + 1}. ${r}`),
    "",
    "## Per-field assessment",
    "",
    "| Field | Provider | API endpoint or feed | Subscription | Coverage | Update frequency | Timestamp semantics | Historical availability | Rate limits | Concurrent connections | Storage rights | Display rights | Redistribution | In the app | Actual test result |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...DATA_FIELDS.map((f) =>
      `| ${[f.name, f.provider, f.endpoint, f.subscription, f.coverage, f.frequency, f.timestamp, f.history, f.rateLimit, f.connections, f.storage, f.display, f.redistribution, `${f.integration.status}${f.integration.files.length ? ` (${f.integration.files.map((x) => `\`${x}\``).join(", ")})` : ""} — ${f.integration.note}`, testResult(f)].map(esc).join(" | ")} |`,
    ),
    "",
    "## Feature capability matrix",
    "",
    ...Object.entries(CLASS_LABEL).map(([k, v]) => `- **${k}** — ${v}`),
    "",
    "| Feature | Minimum data requirement | Class | Notes | Packages |",
    "|---|---|---|---|---|",
    ...FEATURE_MATRIX.map((r) => `| ${[r.feature, r.minimum, r.classes.join(" / "), r.note, r.packages.join(", ") || "—"].map(esc).join(" | ")} |`),
    "",
    "## Owner probe",
    "",
    "XChart → Data capability → **Run Dhan probe** calls only read-only market-data endpoints with the owner's own connected Dhan session, one at a time within the published limits. It records HTTP status, latency, which fields are present, row counts, depth levels and timestamp formats — never prices — and can be copied into this document as the actual test result. No order, portfolio or fund endpoint is called.",
    "",
  ];
  return L.join("\n");
}
