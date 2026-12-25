/**
 * XI.25A.06–08 production activation report (pure). The server (activation-server.ts) reads facts only: row counts,
 * latest session dates, broker connection status and expiry, and whether environment variables are SET (never their
 * values). This module turns those facts into the per-asset-class market-data table (A.06), the AI and quant status
 * (A.07) and the owner research-permission audit and plan (A.08).
 *
 * Rules:
 *  - A class is "operational" only when its source returned data; configured-but-silent is "partial".
 *  - A class with no integrated source is "not-configured" or "unsupported", never operational.
 *  - Nothing here is a measured latency, an entitlement grant or a redistribution right.
 *  - LIVE_EXECUTION is reported as hard-disabled: there is no switch for it.
 */

export type ActivationStatus = "operational" | "partial" | "stale" | "not-configured" | "unsupported";

export type BrokerFact = { broker: string; status: string; expiresAt: string | null; lastError: string | null; connectedAt: string | null };

export type DataFacts = {
  now: string;
  /** Latest session the platform expects official EOD files for (readiness.expectedEodSession). */
  expectedSession: string;
  eod: { kind: string; last: string | null; days: number }[];
  instruments: { exchange: string; count: number }[];
  lastInstrumentSync: string | null;
  derivatives: { exchange: string; type: string; contracts: number; underlyings: number }[];
  constituents: { indices: number; rows: number; updated: string | null };
  indicesTracked: number;
  foContracts: { days: number; last: string | null };
  foFutures: { days: number; last: string | null };
  fundamentals: { companies: number; last: string | null };
  intradayIndexBars: number;
  brokers: BrokerFact[];
};

export type AssetRow = {
  id: string;
  label: string;
  provider: string;
  entitlement: string;
  connection: string;
  instruments: string;
  freshness: "live" | "delayed" | "end-of-day" | "theoretical" | "none";
  history: string;
  lastRetrieval: string | null;
  missing: string[];
  ownerAction: string | null;
  status: ActivationStatus;
};

const n = (x: number) => x.toLocaleString("en-IN");
const sessions = (x: number) => `${n(x)} session${x === 1 ? "" : "s"}`;
const eodOf = (f: DataFacts, kind: string) => f.eod.find((e) => e.kind === kind) ?? { kind, last: null, days: 0 };
const deriv = (f: DataFacts, exchange: string, type: string) => f.derivatives.find((d) => d.exchange === exchange && d.type === type) ?? { exchange, type, contracts: 0, underlyings: 0 };

/** Whether a broker session can serve data now (connected and not past its expiry). */
export function brokerLive(b: BrokerFact | undefined, now: string): boolean {
  return Boolean(b && b.status === "connected" && (!b.expiresAt || Date.parse(b.expiresAt) > Date.parse(now)));
}

export function brokerState(b: BrokerFact | undefined, now: string): string {
  if (!b) return "Not connected";
  if (brokerLive(b, now)) return `Connected${b.expiresAt ? ` until ${b.expiresAt}` : ""}`;
  if (b.status === "connected") return `Session expired at ${b.expiresAt}`;
  return `${b.status[0].toUpperCase()}${b.status.slice(1)}${b.lastError ? `: ${b.lastError}` : ""}`;
}

const eodStatus = (last: string | null, expected: string): ActivationStatus => (!last ? "not-configured" : last >= expected ? "operational" : "stale");

/**
 * Why the owner logs in to Dhan every day, and what the platform now does about it. Dhan access tokens last 24 hours.
 * Dhan's own SDK offers RenewToken, which extends an ACTIVE token without a new login; the platform did not call it
 * before XI.25A.06. It is called now by both daily crons and the minute monitor. A lapsed token, or one Dhan refuses to
 * renew, still needs the owner's own Dhan login with its MFA: the platform never stores a PIN, password or TOTP.
 */
export const DHAN_RENEWAL_EXPLANATION = [
  "Dhan access tokens expire 24 hours after they are issued.",
  "Before XI.25A.06 the platform never renewed them, so every expiry needed a new browser login (Dhan's consent page, with its MFA).",
  "The platform now calls Dhan's own RenewToken endpoint (the method in Dhan's official SDK) while the token is still active: from the instruments and end-of-day crons when less than 23 hours are left, and from the minute monitor when less than 3 hours are left.",
  "Renewal sends only the current token and client ID. No password, PIN or TOTP is stored or sent, and Dhan's MFA is never bypassed.",
  "If a token lapses (for example, no cron ran for a day) or Dhan refuses renewal, the connections page shows why and the owner logs in once more.",
];

export function assetRows(f: DataFacts): AssetRow[] {
  const dhan = f.brokers.find((b) => b.broker === "dhan");
  const icici = f.brokers.find((b) => b.broker === "icici");
  const angel = f.brokers.find((b) => b.broker === "angel");
  const dhanLive = brokerLive(dhan, f.now);
  const iciciLive = brokerLive(icici, f.now);
  const chainBroker = [dhan, angel, icici].find((b) => brokerLive(b, f.now));
  const eq = eodOf(f, "equity");
  const idx = eodOf(f, "index");
  const fo = eodOf(f, "fo");
  const nse = f.instruments.find((i) => i.exchange === "NSE")?.count ?? 0;
  const bse = f.instruments.find((i) => i.exchange === "BSE")?.count ?? 0;
  const futIdx = deriv(f, "NFO", "FUTIDX"), futStk = deriv(f, "NFO", "FUTSTK"), optIdx = deriv(f, "NFO", "OPTIDX"), optStk = deriv(f, "NFO", "OPTSTK");
  const bfoOpt = deriv(f, "BFO", "OPTIDX");
  const rows: AssetRow[] = [
    {
      id: "dhan", label: "Dhan (broker)", provider: "DhanHQ v2, the owner's own API key", entitlement: "The owner's Dhan account and its Data API plan",
      connection: brokerState(dhan, f.now), instruments: "Every NSE/BSE/NFO/BFO instrument in the master", freshness: dhanLive ? "live" : "none",
      history: "Intraday and daily candles per instrument, including each option contract (broker history)", lastRetrieval: dhan?.connectedAt ?? null,
      missing: dhanLive ? [] : ["an active Dhan session"],
      ownerAction: dhanLive ? null : "Connect Dhan on Broker connections. Renewal then keeps the token alive (see the explanation below).",
      status: dhanLive ? "operational" : dhan ? "stale" : "not-configured",
    },
    {
      id: "icici", label: "ICICI Direct Breeze (broker)", provider: "ICICI Breeze API, the owner's own app key", entitlement: "The owner's ICICI account",
      connection: brokerState(icici, f.now), instruments: `Security master: ${n(nse)} NSE and ${n(bse)} BSE instruments`, freshness: iciciLive ? "live" : "none",
      history: "Intraday and daily candles (broker history); security master daily", lastRetrieval: f.lastInstrumentSync,
      missing: iciciLive ? [] : ["an active ICICI session (Breeze sessions end daily and have no renewal API)"],
      ownerAction: iciciLive ? null : "Log in to ICICI on Broker connections when broker history or quotes are needed. ICICI offers no token renewal.",
      status: iciciLive ? "operational" : f.lastInstrumentSync ? "partial" : "not-configured",
    },
    {
      id: "nse-equity", label: "NSE equity", provider: "NSE official end-of-day files (bhavcopy)", entitlement: "Public end-of-day files; no redistribution right assumed",
      connection: eq.last ? "Loaded by the daily end-of-day cron" : "No file loaded", instruments: `${n(nse)} NSE instruments`, freshness: dhanLive || iciciLive ? "live" : eq.last ? "end-of-day" : "none",
      history: `${sessions(eq.days)} stored`, lastRetrieval: eq.last,
      missing: eq.last && eq.last < f.expectedSession ? [`the ${f.expectedSession} session file`] : eq.last ? [] : ["end-of-day files"],
      ownerAction: eq.last && eq.last >= f.expectedSession ? null : "Check the daily /api/cron/eod run in the Vercel cron logs.",
      status: eodStatus(eq.last, f.expectedSession),
    },
    {
      id: "nifty-indices", label: "NIFTY indices and constituents", provider: "NSE index end-of-day files and NSE constituent lists", entitlement: "Public files",
      connection: `${n(f.indicesTracked)} indices tracked; constituents for ${n(f.constituents.indices)} indices`, instruments: `${n(f.constituents.rows)} constituent rows`,
      freshness: idx.last ? "end-of-day" : "none", history: `${n(idx.days)} index session${idx.days === 1 ? "" : "s"}; ${n(f.intradayIndexBars)} intraday index bars`, lastRetrieval: idx.last,
      missing: [...(f.constituents.indices < 2 ? ["constituent lists for most indices"] : []), ...(idx.last && idx.last < f.expectedSession ? [`the ${f.expectedSession} index file`] : [])],
      ownerAction: f.constituents.indices < 2 ? "Open the Indices page or run a scan: constituent lists download from NSE on first use." : null,
      status: !idx.last ? "not-configured" : idx.last < f.expectedSession ? "stale" : f.constituents.indices < 2 ? "partial" : "operational",
    },
    {
      id: "futures", label: "Index and stock futures", provider: "Contract master (ICICI); prices from the NSE F&O bhavcopy, live from a broker", entitlement: "Public end-of-day files; broker for live",
      connection: `${n(futIdx.contracts + futStk.contracts)} NFO futures contracts`, instruments: `${futIdx.underlyings} index and ${futStk.underlyings} stock underlyings`,
      freshness: chainBroker ? "live" : fo.last ? "end-of-day" : "none", history: `${sessions(f.foFutures.days)} of futures settlement and OI`, lastRetrieval: f.foFutures.last,
      missing: fo.last && fo.last < f.expectedSession ? [`the ${f.expectedSession} F&O file`] : [], ownerAction: null, status: eodStatus(f.foFutures.last, f.expectedSession),
    },
    {
      id: "option-chains", label: "Option chains", provider: "Dhan, Angel One or ICICI option chain with the owner's session; EOD from the F&O bhavcopy", entitlement: "The owner's broker plan",
      connection: chainBroker ? `Live chain through ${chainBroker.broker}` : "No broker session: chains are end-of-day only", instruments: `${optIdx.underlyings} index and ${optStk.underlyings} stock underlyings (${n(optIdx.contracts + optStk.contracts)} NFO contracts); BSE ${bfoOpt.underlyings} index underlyings`,
      freshness: chainBroker ? "live" : fo.last ? "end-of-day" : "none", history: `${sessions(f.foContracts.days)} of per-contract close and OI`, lastRetrieval: chainBroker?.connectedAt ?? f.foContracts.last,
      missing: chainBroker ? [] : ["bid/ask", "live LTP", "broker IV and Greeks"], ownerAction: chainBroker ? null : "Connect Dhan (or Angel One) for live chains with broker Greeks.",
      status: chainBroker ? "operational" : f.foContracts.last ? "partial" : "not-configured",
    },
    {
      id: "option-premium-history", label: "Exact option premium history", provider: "Broker candles for the exact contract (Dhan first); NSE F&O bhavcopy daily OHLC per contract (migration 021)", entitlement: "The owner's broker plan",
      connection: dhanLive || iciciLive ? "Broker history available" : "Daily close only (no broker session)", instruments: "Each listed option contract by token",
      freshness: dhanLive || iciciLive ? "live" : f.foContracts.last ? "end-of-day" : "none", history: `${sessions(f.foContracts.days)} of daily premium bars stored; intraday only from the broker`, lastRetrieval: f.foContracts.last,
      missing: dhanLive || iciciLive ? [] : ["intraday premium candles"], ownerAction: dhanLive || iciciLive ? null : "Connect Dhan for intraday premium charts of the exact contract.",
      status: dhanLive || iciciLive ? "operational" : f.foContracts.last ? "partial" : "not-configured",
    },
    {
      id: "historical-oi", label: "Historical open interest", provider: "NSE F&O bhavcopy (per contract, per day)", entitlement: "Public files",
      connection: f.foContracts.days ? "Stored daily" : "None stored", instruments: "Every NFO contract in the file", freshness: f.foContracts.last ? "end-of-day" : "none",
      history: sessions(f.foContracts.days), lastRetrieval: f.foContracts.last, missing: ["intraday OI history (no stored source)"],
      ownerAction: f.foContracts.days < 20 ? "Let the end-of-day cron accumulate sessions; backfill loads the missing days." : null, status: f.foContracts.last ? (f.foContracts.days < 20 ? "partial" : eodStatus(f.foContracts.last, f.expectedSession)) : "not-configured",
    },
    {
      id: "historical-iv", label: "Historical implied volatility", provider: "Derived on read from stored per-contract closes (Black-Scholes, labelled) or read live from the broker chain", entitlement: "—",
      connection: "Derived from stored premiums (no recorded broker IV)", instruments: "Each stored option contract", freshness: "theoretical", history: `${sessions(f.foContracts.days)} recomputed on request from stored daily closes`, lastRetrieval: null,
      missing: ["a recorded broker IV history"], ownerAction: "No action needed for research. A recorded IV history would need a licensed vendor (owner approval for any subscription).", status: "partial",
    },
    {
      id: "greeks", label: "Greeks", provider: "Broker Greeks from the live chain (Dhan, Angel One); otherwise TradestXPro's model (labelled theoretical)", entitlement: "The owner's broker plan",
      connection: chainBroker ? `Broker Greeks through ${chainBroker.broker}` : "Model Greeks only", instruments: "Option contracts", freshness: chainBroker ? "live" : "theoretical",
      history: "Not stored (recomputed)", lastRetrieval: null, missing: chainBroker ? [] : ["broker Greeks"], ownerAction: null, status: chainBroker ? "operational" : "partial",
    },
    {
      id: "fundamentals", label: "Fundamentals", provider: "Owner-imported statements (XI.07 import)", entitlement: "The owner's own licensed source",
      connection: f.fundamentals.companies ? `${n(f.fundamentals.companies)} companies imported` : "Nothing imported", instruments: `${n(f.fundamentals.companies)} companies`,
      freshness: f.fundamentals.companies ? "delayed" : "none", history: "As imported", lastRetrieval: f.fundamentals.last,
      missing: f.fundamentals.companies ? [] : ["company statements"], ownerAction: f.fundamentals.companies ? null : "Owner decision: licence a fundamentals provider, then run scripts/import-fundamentals.ts (no purchase without your approval).",
      status: f.fundamentals.companies ? "partial" : "not-configured",
    },
    {
      id: "commodity", label: "Commodity (MCX)", provider: "None integrated. Brokers that offer MCX data: Dhan (MCX segment), Angel One, Zerodha, Upstox, ICICI", entitlement: "Needs the MCX segment on the owner's broker account; MCX market data is licensed separately",
      connection: "Not configured", instruments: "None", freshness: "none", history: "None", lastRetrieval: null,
      missing: ["MCX contract master", "MCX quotes and candles", "MCX option chain"],
      ownerAction: "Decide whether to activate MCX: enable the MCX segment on your Dhan account (no new platform subscription), then approve the MCX integration package. No purchase is made without your approval.",
      status: "unsupported",
    },
    {
      id: "currency", label: "Currency derivatives (NSE CDS)", provider: "None integrated. NSE publishes CDS end-of-day files; Dhan and ICICI offer the currency segment", entitlement: "Public CDS end-of-day files; currency segment on the broker account for live",
      connection: "Not configured", instruments: "None", freshness: "none", history: "None", lastRetrieval: null,
      missing: ["CDS contract master", "CDS end-of-day files", "live currency quotes"],
      ownerAction: "Approve the CDS integration package (NSE CDS bhavcopy for history, the broker's currency segment for live).",
      status: "unsupported",
    },
    {
      id: "crypto", label: "Crypto", provider: "Delta Exchange India public market data", entitlement: "Public endpoints; no key; no redistribution right assumed",
      connection: "Fetched on request (no stored session)", instruments: "Delta perpetual and dated futures (BTC, ETH, SOL, XRP researched)", freshness: "live",
      history: "Candles fetched from Delta on request", lastRetrieval: null, missing: [], ownerAction: "Crypto trade levels need the CRYPTO_RECOMMENDATIONS flag (see owner permissions).", status: "operational",
    },
  ];
  return rows;
}

// ---- A.07 AI and quant ------------------------------------------------------------------------------------------

export type AiFacts = {
  providers: { id: string; configured: boolean; model: string | null; reason?: string }[];
  aiDisabled: boolean;
  quant: { configured: boolean; mode: string; tokenSet: boolean };
  shadow: { observations: number; mismatches: number } | null;
};

export type AiRow = { id: string; label: string; status: ActivationStatus; detail: string; action: string | null };

export function aiRows(a: AiFacts): AiRow[] {
  const rows: AiRow[] = a.providers.map((p) => ({
    id: `ai-${p.id}`, label: `AI provider: ${p.id}`, status: p.configured ? "operational" : "not-configured",
    detail: p.configured ? `Configured, model ${p.model}. Used for narrative review and verification only; prices, Greeks, targets and probabilities always come from the engines.` : `Not configured (${p.reason}).`,
    action: p.configured ? null : p.id === "anthropic" ? "Set ANTHROPIC_API_KEY in Vercel (paid; owner approval)." : `Optional second reviewer: set the key and model for ${p.id} (paid; owner approval).`,
  }));
  rows.push({
    id: "ai-fallback", label: "Deterministic fallback", status: "operational",
    detail: a.aiDisabled ? "AI_DISABLED=1: every AI call returns its deterministic fallback." : "When no provider answers, research continues with the deterministic engines and says so.",
    action: null,
  });
  rows.push({
    id: "quant-engine", label: "Python quant engine", status: a.quant.configured && a.quant.mode !== "off" ? "operational" : "not-configured",
    detail: a.quant.configured ? `QUANT_ENGINE_URL set, token ${a.quant.tokenSet ? "set" : "missing"}, mode ${a.quant.mode}.` : "QUANT_ENGINE_URL not set: the TypeScript engines answer every calculation (the supported fallback).",
    action: a.quant.configured ? (a.quant.mode === "shadow" ? "Keep shadow mode until the observation period meets its criteria." : null) : "Optional: deploy the Python engine (needs a host, e.g. Cloud Run; paid; owner approval), then set QUANT_ENGINE_URL, QUANT_ENGINE_TOKEN and QUANT_ENGINE_MODE=shadow.",
  });
  rows.push({
    id: "ts-fallback", label: "TypeScript calculation engines", status: "operational",
    detail: "Indicators, Black-Scholes pricing and Greeks, risk and backtests run in TypeScript; validated by the repository's numerical tests.", action: null,
  });
  if (a.shadow) rows.push({
    id: "shadow", label: "Mathematical validation (shadow comparisons)", status: a.shadow.mismatches ? "partial" : a.shadow.observations ? "operational" : "not-configured",
    detail: `${a.shadow.observations} comparisons recorded, ${a.shadow.mismatches} mismatches.`, action: a.shadow.mismatches ? "Investigate mismatches before any primary mode." : null,
  });
  return rows;
}

// ---- A.08 owner research permissions ---------------------------------------------------------------------------

export type FlagFact = { flag: string; enabled: boolean };
export type PermissionRow = { flag: string; enabled: boolean; blocksOwner: string; publicEffect: string; recommendation: string };

export const PERMISSION_NOTES: Record<string, Omit<PermissionRow, "flag" | "enabled">> = {
  RESEARCH: { blocksOwner: "Research scanners and conditional setups everywhere on the platform.", publicEffect: "Shows research output (no trade levels) to every signed-in user.", recommendation: "Leave as is until the public research review is done." },
  ACTIONABLE_RECOMMENDATIONS: { blocksOwner: "Every private agent (Options, Equity, XIntelligence, discovery, monitoring, archive) and its crons return 403 while off.", publicEffect: "The same flag also releases entry, stop and targets to every user on public pages (present.ts).", recommendation: "Keep off: it would publish actionable levels. Use TXP_OWNER_PRIVATE_RESEARCH=1 (owner-only) instead." },
  PERSONALIZED_RECOMMENDATIONS: { blocksOwner: "Position sizes from capital in the owner's own XRisk view.", publicEffect: "Capital-based sizes for every user.", recommendation: "Keep off publicly; include in the owner-only permission." },
  CRYPTO_RECOMMENDATIONS: { blocksOwner: "Crypto levels in the private Crypto agent and crypto discovery.", publicEffect: "Crypto levels for every user (together with ACTIONABLE_RECOMMENDATIONS).", recommendation: "Keep off publicly; include crypto in the owner-only permission only if the owner wants crypto levels." },
  PAPER_TRADING: { blocksOwner: "Paper orders from recommendations and XAlgo paper mode.", publicEffect: "Paper trading for every user.", recommendation: "Can stay off; the owner-only permission covers the owner's paper account." },
  LIVE_EXECUTION: { blocksOwner: "Nothing to unblock: there is no order route.", publicEffect: "None.", recommendation: "Hard-disabled in code (isEnabled always returns false). Stays disabled." },
};

export function permissionRows(flags: FlagFact[]): PermissionRow[] {
  return Object.keys(PERMISSION_NOTES).map((flag) => ({ flag, enabled: flag === "LIVE_EXECUTION" ? false : Boolean(flags.find((f) => f.flag === flag)?.enabled), ...PERMISSION_NOTES[flag] }));
}

/** The plan put to the owner for approval. Nothing in it is active until approved and implemented. */
export const OWNER_PERMISSION_PLAN = [
  "Built: the server-only switch TXP_OWNER_PRIVATE_RESEARCH=1 unlocks the private agents for exactly one account, the configured owner (AGENT_OWNER_EMAIL, else the first ADMIN_EMAILS entry), and for no other administrator. Only 1 or true turn it on.",
  "Every agent page and agent API checks the signed-in user against the owner's user ID on the server; any other user, administrators included, gets 404, and a refused administrator is written to the audit log (agent.owner_only.denied).",
  "It never changes the public presentation gate: public pages keep withholding entry, stop, targets and capital-based sizes while ACTIONABLE_RECOMMENDATIONS and PERSONALIZED_RECOMMENDATIONS are off. The agents' own pages and schedulers use a separate gate that carries levels.",
  "Recommended production setting: TXP_OWNER_PRIVATE_RESEARCH=1, TXP_FLAG_ACTIONABLE_RECOMMENDATIONS=0, TXP_FLAG_PERSONALIZED_RECOMMENDATIONS=0. With ACTIONABLE_RECOMMENDATIONS on, the platform-wide behaviour returns (every administrator, and public levels).",
  "Crypto levels stay behind CRYPTO_RECOMMENDATIONS.",
  "LIVE_EXECUTION stays hard-disabled. XAlgo stays paper or owner-approval only. No broker order API is called.",
  "Registration or certification entries in the compliance panel do not unlock this switch; only the deployment environment does.",
];
