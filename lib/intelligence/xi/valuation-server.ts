import "server-only";
/**
 * XI.07 fundamental and valuation research on the server (owner-only, research only). Loads the imported statements,
 * closes and peers, runs the existing investment engine, adds the XI.07 valuation layer, and runs the XI.06
 * investment-profile technical research for timing. Verification blocks stale or synthetic inputs.
 */
import { db } from "../../db";
import { agentGate } from "../../agent/owner-gate.ts";
import type { Provenance } from "../core/types.ts";
import { analyzeInvestment, type InvestmentAnalysis } from "../fundamentals/analysis.ts";
import { periodsKnownAt } from "../fundamentals/dataset.ts";
import { loadInvestmentInputs } from "../fundamentals/load.ts";
import { resolveInstrument } from "../market-data/data.ts";
import { verify } from "./master.ts";
import { technicalResearch, type TechnicalBrief } from "./mtf-server.ts";
import {
  announcements, combineWithTechnical, datasetProvenance, governance, usablePeers, industryGrowth, LIMITATIONS, ownership, peerTable, statements, valuation,
  type Combined, type Indicator, type IndustryGrowth, type PeerRow, type StatementRow, type ValuationResult,
} from "./valuation.ts";

export type FundamentalBrief = {
  symbol: string;
  name: string;
  industry: string | null;
  asOf: string;
  generatedAt: string;
  price: number | null;
  priceDate: string | null;
  dataset: { provider: string; source: string; revision: string; importedAt: string; license: string | null } | null;
  analysis: InvestmentAnalysis;
  statements: StatementRow[];
  valuation: ValuationResult | null;
  peers: PeerRow[];
  /** Imported peers left out of the comparison, with the reason. */
  excludedPeers: { symbol: string; reason: string }[];
  industry_: IndustryGrowth | null;
  ownership: { asOf: string | null; indicators: Indicator[] } | null;
  governance: Indicator[];
  announcements: { available: boolean; items: { date: string; category: string; title: string; source: string }[]; note: string };
  technical: TechnicalBrief | null;
  combined: Combined;
  entryRangeShown: boolean;
  verification: { blocking: string[]; warnings: string[] };
  provenance: Provenance[];
  limitations: string[];
  durationMs: number;
};

export async function fundamentalResearch(userId: number, symbol: string, now = new Date()): Promise<FundamentalBrief | { error: string }> {
  const t0 = Date.now();
  const sql = await db();
  const inst = await resolveInstrument(sql, `NSE:${symbol}`);
  if (!inst || inst.kind !== "equity") return { error: `${symbol} is not a known NSE equity.` };
  const asOf = now.toISOString().slice(0, 10);
  const inp = await loadInvestmentInputs(sql, symbol, now);
  const { stored } = inp;
  // Peers with synthetic or stale statements, or a stale or invalid close, never feed the relative valuation.
  const { usable: peers, excluded: excludedPeers } = usablePeers(inp.peers, asOf, now);
  const a = analyzeInvestment({
    symbol, company: stored?.company ?? null, price: inp.price, priceDate: inp.priceDate, asOf, peers, historicalPrices: inp.historicalPrices,
  });
  if (!inp.storage) a.missing.unshift("fundamentals storage (database migration pending)");
  const prov: Provenance[] = [inp.priceProvenance];
  const dataset = stored ? datasetProvenance(stored, asOf, now) : null;
  const periods = stored ? periodsKnownAt(stored.company, asOf) : [];
  const v = stored && a.status === "ANALYSED" && inp.price !== null
    ? valuation({ company: stored.company, asOf, price: inp.price, analysis: a, peers, historicalPrices: inp.historicalPrices })
    : null;
  const technical = await technicalResearch(userId, { symbol, assetClass: "equity" }, "investment", now).catch(() => null);
  // The thesis rests on the statements and the cash close; those are verified on their own (the statements apart from
  // the price, because their publication date is not a trading session). Technical sources (frames, futures, chain)
  // only set timing: their blockers withhold the timing, never the fundamental thesis.
  const fv = verify([], [inp.priceProvenance]), ds = dataset ? verify([], [dataset]) : null;
  const tv = technical ? verify([], technical.provenance) : null;
  const thesisBlock = [...fv.blocking, ...(ds?.blocking ?? [])];
  const timingBlock = (tv?.blocking ?? []).filter((x) => !fv.blocking.includes(x));
  const ver = {
    blocking: thesisBlock,
    warnings: [...fv.warnings, ...(ds?.warnings ?? []), ...timingBlock.map((x) => `Timing only: ${x}`), ...(tv?.warnings ?? []).filter((x) => !fv.warnings.includes(x))],
  };
  if (technical) prov.push(...technical.provenance);
  if (dataset) prov.push(dataset);
  const tq = technical && !timingBlock.length ? { status: technical.qualification.status, direction: technical.qualification.direction, summary: technical.qualification.summary }
    : technical ? { status: "insufficient" as const, direction: null, summary: `Timing withheld: verification blocks the technical data (${timingBlock.length} issue${timingBlock.length === 1 ? "" : "s"}).` } : null;
  let combined = combineWithTechnical({ status: a.status, verdict: v?.verdict ?? { label: "insufficient", deviation: null, note: a.missing[0] ?? "Insufficient data." }, flags: a.quality?.flags ?? [] }, tq);
  if (ver.blocking.length && combined.thesis !== "insufficient") {
    combined = { ...combined, thesis: "insufficient", thesisReason: `Verification blocks the data: ${ver.blocking.join(" ")}`, summary: `Thesis withheld: verification blocks the data (${ver.blocking.length} issue${ver.blocking.length === 1 ? "" : "s"}). The figures stay visible for review.` };
  }
  const g = agentGate();
  return {
    symbol, name: stored?.company.name ?? inst.name ?? symbol, industry: stored?.company.industry ?? inst.industry ?? null, asOf, generatedAt: now.toISOString(),
    price: inp.price, priceDate: inp.priceDate,
    dataset: stored ? { provider: stored.provider.name, source: stored.provider.source.name, revision: stored.revision, importedAt: stored.importedAt, license: stored.provider.license ?? null } : null,
    analysis: g.actionable && !ver.blocking.length ? a : { ...a, entryRange: null },
    statements: statements(periods), valuation: v,
    excludedPeers,
    peers: stored && inp.price !== null ? peerTable({ symbol, company: stored.company, price: inp.price }, peers, asOf) : [],
    industry_: stored ? industryGrowth(stored.company.industry, [stored.company, ...peers.map((x) => x.company)], asOf) : null,
    ownership: stored ? ownership(stored.company, asOf) : null,
    governance: stored ? governance(stored.company, periods) : [],
    announcements: stored ? announcements(stored.company, asOf) : { available: false, items: [], note: "No imported dataset covers this company." },
    technical, combined, entryRangeShown: g.actionable && !ver.blocking.length && a.entryRange !== null,
    verification: { blocking: ver.blocking, warnings: ver.warnings }, provenance: prov, limitations: LIMITATIONS, durationMs: Date.now() - t0,
  };
}
