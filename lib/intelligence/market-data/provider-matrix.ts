/**
 * XI.02 provider capability matrix: for every data source the platform can use, which data it gives the platform,
 * of which class (real-time, end-of-day, theoretical, unavailable), and the repository code that proves it.
 *
 * It builds on, and does not replace, the existing registers:
 *  - `capabilities.ts` (data kinds the engines may ask for, platform-wide);
 *  - `lib/xchart-pro/data-capability.ts` (B.32: the detailed Dhan and NSE assessment, with rate limits and rights).
 * This file answers the per-provider question those two do not: "if the owner connects provider X, which of these
 * cells become available, and which stay unavailable whatever they connect?"
 *
 * Rules:
 *  - A cell is `integrated` only when `files` exist and contain `marker`; tests check every one.
 *  - A provider documenting something we do not call is `not-integrated`, never `integrated`.
 *  - Model output (Black-Scholes IV / Greeks) is class `theoretical` and is never labelled as broker data.
 *  - No data subscription is assumed to grant storage, display to others, or commercial redistribution.
 *  - Nothing here is a measured latency: "real-time" means "the broker's live endpoint at request time".
 */

export type DataClass =
  | "real-time" // the provider's live endpoint, called on request with the owner's own session
  | "eod" // official end-of-day files (one row per instrument per session)
  | "theoretical" // computed by TradestXPro from other fields (model output)
  | "unavailable"; // no source wired in the platform

export type CellStatus =
  | "integrated" // the platform calls it today (evidence in `files`)
  | "not-integrated" // the provider offers it, the platform does not call it yet
  | "not-offered"; // the provider does not offer it (or not for this asset class)

export type Field =
  | "intraday-candles" | "daily-candles" | "quotes" | "depth" | "option-chain" | "open-interest" | "iv" | "greeks"
  | "futures" | "commodities" | "forex" | "crypto";

export const FIELDS: { id: Field; label: string; needs: string }[] = [
  { id: "intraday-candles", label: "Intraday candles", needs: "Intraday charts, intraday indicators, agent trend and ATR" },
  { id: "daily-candles", label: "Daily candles", needs: "Daily charts, screeners, backtests" },
  { id: "quotes", label: "Live quotes (LTP)", needs: "Market watch, position monitoring" },
  { id: "depth", label: "Bid / ask and depth", needs: "Liquidity and spread checks, order-book views" },
  { id: "option-chain", label: "Option chain", needs: "Options Agent, Option Screener, strategy builder" },
  { id: "open-interest", label: "Open interest", needs: "OI analysis, PCR, max pain" },
  { id: "iv", label: "Implied volatility", needs: "IV views, premium pricing, IV-based filters" },
  { id: "greeks", label: "Greeks", needs: "Strategy risk, Greek P&L, gamma exposure" },
  { id: "futures", label: "Index and stock futures", needs: "Futures charts, basis, rollover" },
  { id: "commodities", label: "Commodities (MCX)", needs: "Commodity charts and analysis" },
  { id: "forex", label: "Currency derivatives (NSE CDS)", needs: "Forex charts and analysis" },
  { id: "crypto", label: "Crypto", needs: "Crypto charts and analysis" },
];

export type Cell = {
  status: CellStatus;
  class: DataClass;
  /** Repository files that call the source (each must contain `marker`). Required when `integrated`. */
  files?: string[];
  marker?: string;
  /** Database table the source needs on this deployment (e.g. one created by an unapplied migration). */
  requiresTable?: string;
  note: string;
};

export type Provider = {
  id: string;
  name: string;
  kind: "broker" | "exchange-files" | "public-api" | "model";
  access: string;
  cells: Record<Field, Cell>;
};

const NO = (note = "Not offered by this provider.", status: CellStatus = "not-offered"): Cell => ({ status, class: "unavailable", note });
const LATER = (note: string): Cell => ({ status: "not-integrated", class: "unavailable", note });

const BROKER_FIELDS = ["intraday-candles", "daily-candles", "quotes", "depth", "option-chain", "open-interest", "iv", "greeks", "futures"] as const;
const ADAPTERS = "lib/brokers/adapters.ts";
const QUOTES = "lib/brokers/quotes.ts";
const CHAIN = "lib/options/chain.ts";
const ANGEL_MKT = "lib/brokers/angel-market.ts";

/** Commodity and currency segments: offered by most brokers, but the platform has no instrument master, no
 *  calendar-aware session for them in the agent, and no adapter call that passes MCX / CDS segments. */
const MCX_LATER = LATER("The broker offers MCX, but the platform has no commodity instrument master or adapter call yet.");
const CDS_LATER = LATER("The broker offers NSE currency derivatives, but the platform has no currency instrument master or adapter call yet.");

export const PROVIDERS: Provider[] = [
  {
    id: "dhan", name: "Dhan", kind: "broker", access: "The owner's own Dhan session (data plan on the Dhan account)",
    cells: {
      "intraday-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker: "/charts/intraday", note: "1, 5, 15 and 60-minute bars; 30-minute is built from 15-minute bars." },
      "daily-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker: "/charts/historical", note: "Daily bars from Dhan's history endpoint." },
      quotes: { status: "integrated", class: "real-time", files: [QUOTES], marker: "dhanQuotes", note: "Batched LTP quotes." },
      depth: { status: "integrated", class: "real-time", files: [CHAIN], marker: "https://api.dhan.co/v2/marketfeed/quote", note: "Five-level depth for equities and F&O contracts." },
      "option-chain": { status: "integrated", class: "real-time", files: [CHAIN], marker: "https://api.dhan.co/v2/optionchain", note: "Full chain with top bid/ask." },
      "open-interest": { status: "integrated", class: "real-time", files: [CHAIN], marker: "previous_oi", note: "OI and previous OI from the option chain." },
      iv: { status: "integrated", class: "real-time", files: [CHAIN], marker: "implied_volatility", note: "Broker IV from the option chain." },
      greeks: { status: "integrated", class: "real-time", files: [CHAIN], marker: "greeks", note: "Broker Greeks from the option chain." },
      futures: { status: "integrated", class: "real-time", files: [QUOTES], marker: "dhanQuotes", note: "Futures quotes and candles through the same endpoints as other contracts." },
      commodities: MCX_LATER, forex: CDS_LATER, crypto: NO(),
    },
  },
  {
    id: "icici", name: "ICICI Direct (Breeze)", kind: "broker", access: "The owner's own Breeze API session",
    cells: {
      "intraday-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker: "historicalcharts", note: "1, 5 and 30-minute bars; 15-minute and 1-hour are built from them." },
      "daily-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker: "historicalcharts", note: "Daily bars from Breeze historical charts." },
      quotes: { status: "integrated", class: "real-time", files: [QUOTES], marker: "breezeQuote", note: "One request per instrument; the platform keeps within Breeze's per-minute limit." },
      depth: { status: "integrated", class: "real-time", files: [CHAIN], marker: "https://api.icicidirect.com/breezeapi/api/v1/quotes", note: "Best bid and ask for F&O contracts." },
      "option-chain": { status: "integrated", class: "real-time", files: [CHAIN], marker: "https://api.icicidirect.com/breezeapi/api/v1/optionchain", note: "Chain with LTP, best bid/ask, OI and OI change." },
      "open-interest": { status: "integrated", class: "real-time", files: [CHAIN], marker: "chnge_oi", note: "OI and OI change from the option chain." },
      iv: { status: "integrated", class: "theoretical", files: [CHAIN], marker: "greeksSource: \"model\"", note: "Breeze's chain carries no IV: the platform computes it from premiums (model output)." },
      greeks: { status: "integrated", class: "theoretical", files: [CHAIN], marker: "greeksSource: \"model\"", note: "Computed by Black-Scholes from the model IV (model output)." },
      futures: { status: "integrated", class: "real-time", files: [QUOTES], marker: "breezeQuote", note: "Futures quotes through the quotes endpoint." },
      commodities: MCX_LATER, forex: CDS_LATER, crypto: NO(),
    },
  },
  {
    id: "angel", name: "Angel One (SmartAPI)", kind: "broker", access: "The owner's own SmartAPI session",
    cells: {
      "intraday-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker: "getCandleData", note: "1 minute to 1 hour bars." },
      "daily-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker: "getCandleData", note: "Daily bars." },
      quotes: { status: "integrated", class: "real-time", files: [QUOTES], marker: "angelQuoteMap", note: "Batched quotes." },
      depth: { status: "integrated", class: "real-time", files: [CHAIN], marker: "angelQuotes", note: "Depth from the full-mode quote." },
      "option-chain": { status: "integrated", class: "real-time", files: [CHAIN], marker: "angelChain", note: "Built from quotes on the contracts of one expiry." },
      "open-interest": { status: "integrated", class: "real-time", files: [CHAIN], marker: "opnInterest", note: "OI from the full-mode quote; no OI change." },
      iv: { status: "integrated", class: "real-time", files: [ANGEL_MKT], marker: "angelOptionGreeks", note: "Broker IV from the option Greeks endpoint." },
      greeks: { status: "integrated", class: "real-time", files: [ANGEL_MKT], marker: "angelOptionGreeks", note: "Broker Greeks from the option Greeks endpoint." },
      futures: { status: "integrated", class: "real-time", files: [QUOTES], marker: "angelQuoteMap", note: "Futures quotes." },
      commodities: MCX_LATER, forex: CDS_LATER, crypto: NO(),
    },
  },
  ...(
    [
      ["zerodha", "Zerodha (Kite Connect)", "instruments/historical"],
      ["upstox", "Upstox", "historical-candle"],
      ["fyers", "Fyers", "/data/history"],
    ] as const
  ).map(([id, name, marker]): Provider => ({
    id, name, kind: "broker", access: `The owner's own ${name} session`,
    cells: {
      "intraday-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker, note: "Charts only: history is wired, nothing else is." },
      "daily-candles": { status: "integrated", class: "real-time", files: [ADAPTERS], marker, note: "Charts only." },
      quotes: LATER("Offered by the broker; the platform does not call its quote endpoint yet."),
      depth: LATER("Offered by the broker; not called yet."),
      "option-chain": LATER("Not called yet: the Options Agent cannot use this broker."),
      "open-interest": LATER("Not called yet."),
      iv: LATER("Not called yet (the platform could compute model IV once quotes are wired)."),
      greeks: LATER("Not called yet."),
      futures: LATER("Candles work through history; futures quotes are not called yet."),
      commodities: MCX_LATER, forex: CDS_LATER, crypto: NO(),
    },
  })),
  {
    id: "kotak", name: "Kotak Neo", kind: "broker", access: "The owner's own Kotak Neo session",
    cells: {
      ...(Object.fromEntries(BROKER_FIELDS.map((f) => [f, LATER("Only login is wired; no market-data call is made to Kotak yet.")])) as Record<(typeof BROKER_FIELDS)[number], Cell>),
      commodities: MCX_LATER, forex: CDS_LATER, crypto: NO(),
    },
  },
  {
    id: "nse", name: "NSE end-of-day files", kind: "exchange-files", access: "Public bhavcopy files, ingested daily by the EOD job",
    cells: {
      "intraday-candles": NO("End-of-day files have no intraday bars. (NSE's intraday website API is not used: unauthorised scraping.)"),
      "daily-candles": { status: "integrated", class: "eod", files: ["lib/eod.ts"], marker: "INSERT INTO candles", note: "Equity and index daily bars; not corporate-action adjusted." },
      quotes: NO("End-of-day files have closing prices only."),
      depth: NO("End-of-day files have no bid/ask."),
      "option-chain": { status: "integrated", class: "eod", files: ["lib/eod.ts"], marker: "fo_activity", note: "Latest session's F&O bhavcopy: close, OI, OI change and volume per contract; no bid/ask." },
      "open-interest": { status: "integrated", class: "eod", files: ["lib/eod.ts"], marker: "fo_activity", note: "End-of-day OI and OI change; history per underlying only." },
      iv: NO("End-of-day files carry no IV; the platform can compute model IV from closing premiums."),
      greeks: NO("End-of-day files carry no Greeks."),
      futures: { status: "integrated", class: "eod", files: ["lib/eod.ts"], marker: "fo_futures", requiresTable: "fo_futures", note: "Per-contract futures prices need migration 004 (not yet approved for production)." },
      commodities: NO("NSE files do not cover MCX."),
      forex: NO("Currency bhavcopies are not ingested."),
      crypto: NO(),
    },
  },
  {
    id: "delta", name: "Delta Exchange India", kind: "public-api", access: "Public market-data endpoints, no account needed",
    cells: {
      "intraday-candles": NO("Indian equity and F&O are not on Delta."),
      "daily-candles": NO("Indian equity and F&O are not on Delta."),
      quotes: NO("Indian equity and F&O are not on Delta."),
      depth: NO("Not called."),
      "option-chain": NO("Crypto options are not used by the platform."),
      "open-interest": NO("Not called."),
      iv: NO("Not called."),
      greeks: NO("Not called."),
      futures: NO("Crypto perpetuals only, covered under Crypto."),
      commodities: NO(), forex: NO(),
      crypto: { status: "integrated", class: "real-time", files: ["lib/delta.ts"], marker: "/v2/history/candles", note: "Crypto candles, product list, tickers (funding, open interest, basis, best bid/ask) and product specifications from public endpoints." },
    },
  },
  {
    id: "model", name: "TradestXPro models", kind: "model", access: "Computed on the platform from other fields",
    cells: {
      "intraday-candles": NO("Never computed."), "daily-candles": NO("Never computed."), quotes: NO("Never computed."), depth: NO("Never computed."),
      "option-chain": NO("Never computed."), "open-interest": NO("Never computed."),
      iv: { status: "integrated", class: "theoretical", files: [CHAIN], marker: "greeksSource: \"model\"", note: "IV solved from an observed premium; labelled model output." },
      greeks: { status: "integrated", class: "theoretical", files: ["lib/options/bs.ts"], marker: "export function bsGreeks", note: "Black-Scholes Greeks from IV; labelled model output." },
      futures: NO("Never computed."), commodities: NO("Never computed."), forex: NO("Never computed."), crypto: NO("Never computed."),
    },
  },
];

/**
 * The best class each field can reach across the given connected providers (plus the always-on sources).
 * `tables` lists the tables present on this deployment; a cell that needs a missing table does not count.
 * Without `tables`, every cell's table is assumed present (the static, code-level view).
 */
export function bestAvailable(connected: string[], tables?: Set<string>): Record<Field, { class: DataClass; from: string[] }> {
  const always = new Set(["nse", "delta", "model"]);
  const rank: Record<DataClass, number> = { "real-time": 3, eod: 2, theoretical: 1, unavailable: 0 };
  const out = {} as Record<Field, { class: DataClass; from: string[] }>;
  for (const { id: f } of FIELDS) {
    let best: DataClass = "unavailable";
    let from: string[] = [];
    for (const p of PROVIDERS) {
      if (!always.has(p.id) && !connected.includes(p.id)) continue;
      const c = p.cells[f];
      if (c.status !== "integrated") continue;
      if (tables && c.requiresTable && !tables.has(c.requiresTable)) continue;
      if (rank[c.class] > rank[best]) { best = c.class; from = [p.name]; }
      else if (rank[c.class] === rank[best] && best !== "unavailable") from.push(p.name);
    }
    out[f] = { class: best, from };
  }
  return out;
}

/** Tables the matrix depends on (checked on the deployment by the admin page). */
export const REQUIRED_TABLES = [...new Set(PROVIDERS.flatMap((p) => Object.values(p.cells).map((c) => c.requiresTable).filter((t): t is string => Boolean(t))))];

/** Fields that no provider in the platform supplies today, whatever the owner connects. */
export const platformGaps = (): Field[] =>
  FIELDS.map((f) => f.id).filter((f) => !PROVIDERS.some((p) => p.cells[f].status === "integrated"));

export const CLASS_LABEL: Record<DataClass, string> = {
  "real-time": "Real-time",
  eod: "End of day",
  theoretical: "Theoretical (model)",
  unavailable: "Unavailable",
};

/** The matrix as Markdown (docs/project/XI_02_DATA_CAPABILITY_MATRIX.md is generated from this; a test keeps them equal). */
export function matrixMarkdown(): string {
  const cell = (c: Cell) => (c.status === "not-integrated" ? "Not wired" : c.status === "not-offered" ? "—" : CLASS_LABEL[c.class]);
  const esc = (t: string) => t.replace(/\|/g, "\\|");
  const lines = [
    "# XI.02 Market-data capability matrix",
    "",
    "Generated from `lib/intelligence/market-data/provider-matrix.ts` (do not edit by hand; `tests/provider-matrix.test.ts` checks it).",
    "The live view, with the owner's connected brokers, is the admin page `/admin/data-capabilities`.",
    "",
    "Classes: **Real-time** is the provider's live endpoint, called on request (a broker with the owner's own session) (no latency is measured or claimed);",
    "**End of day** is official end-of-day files; **Theoretical (model)** is computed by the platform and labelled as model output;",
    "**Not wired** means the provider offers it and the platform does not call it yet; **—** means not offered.",
    "A cell is shown as available only where the repository calls the source; the test checks each cited file contains its marker.",
    "No data subscription is assumed to permit storage beyond the owner's own analysis, display to others, or redistribution.",
    "",
    `| Source | ${FIELDS.map((f) => f.label).join(" | ")} |`,
    `|---|${FIELDS.map(() => "---").join("|")}|`,
    ...PROVIDERS.map((p) => `| ${p.name} | ${FIELDS.map((f) => cell(p.cells[f.id])).join(" | ")} |`),
    "",
    "## Platform gaps",
    "",
    ...platformGaps().map((g) => `- ${FIELDS.find((f) => f.id === g)!.label}: no source in the platform supplies it yet.`),
    "",
    "## Evidence and notes",
    "",
  ];
  for (const p of PROVIDERS) {
    lines.push(`### ${p.name}`, "", `Access: ${p.access}.`, "", "| Field | Status | Class | Evidence | Note |", "|---|---|---|---|---|");
    for (const f of FIELDS) {
      const c = p.cells[f.id];
      lines.push(`| ${f.label} | ${c.status} | ${c.class} | ${c.files ? c.files.map((x) => `\`${x}\` (\`${esc(c.marker!)}\`)`).join(", ") : ""} | ${esc(c.note)} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
