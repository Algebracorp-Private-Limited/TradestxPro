/**
 * XI.08 equity intelligence: research opportunities for one NSE equity across six horizons, on the shared XI.04
 * research context. Nothing is recomputed here:
 *  - trading plans (entry, stop, targets, sizing, costs) come from the equity engine (`equity/setup.ts`) per horizon;
 *  - the directional confirmation comes from the XI.06 multi-timeframe profile of the horizon (at least five
 *    independent evidence groups);
 *  - long-term opportunities come from the XI.07 valuation and its fundamental thesis;
 *  - sector leadership comes from the XI.04 Sector agent.
 * A trading opportunity qualifies only when the engine has a plan and the profile qualifies the same direction.
 * A long-term opportunity qualifies on fundamentals; technicals there only set timing (XI.07 rule).
 */
import { analyzeInvestment } from "../fundamentals/analysis.ts";
import { closeOn } from "../fundamentals/load.ts";
import { TIME_EXIT_SESSIONS, type EquitySetup, type Horizon as EngineHorizon, type Level } from "../equity/setup.ts";
import type { Provenance } from "../core/types.ts";
import { verify } from "./master.ts";
import { redactAll, redactLevels } from "./redact.ts";
import { MARKET_SERIES, type ResearchContext } from "./context.ts";
import { SPECIALISTS } from "./agents.ts";
import { contractRows, rollover } from "./futures-positioning.ts";
import { profileResearch, type TechnicalBrief } from "./mtf-research.ts";
import type { Horizon as MtfHorizon, Reading } from "./mtf.ts";
import { combineWithTechnical, datasetProvenance, usablePeers, valuation, type Combined, type ValuationResult } from "./valuation.ts";

export const EQUITY_HORIZONS = ["long-term", "medium-term", "swing", "positional", "intraday", "scalping"] as const;
export type EquityHorizon = (typeof EQUITY_HORIZONS)[number];

export const HORIZON_MAP: Record<EquityHorizon, { label: string; engine: EngineHorizon | null; mtf: MtfHorizon; holding: string }> = {
  "long-term": { label: "Long-term investment", engine: null, mtf: "investment", holding: "3–5 years" },
  "medium-term": { label: "Medium-term investment", engine: "short-term-investment", mtf: "investment", holding: `up to ${TIME_EXIT_SESSIONS["short-term-investment"]} sessions (about 3 months)` },
  swing: { label: "Swing trading", engine: "swing", mtf: "swing", holding: `up to ${TIME_EXIT_SESSIONS.swing} sessions` },
  positional: { label: "Positional trading", engine: "positional", mtf: "positional", holding: `up to ${TIME_EXIT_SESSIONS.positional} sessions` },
  intraday: { label: "Intraday trading", engine: "intraday", mtf: "intraday", holding: "same session; square off before the close" },
  scalping: { label: "Scalping", engine: "scalping", mtf: "scalping", holding: "minutes, same session" },
};

export type OpportunityStatus = "qualified" | "watch" | "not-qualified" | "insufficient";

export type Opportunity = {
  horizon: EquityHorizon;
  label: string;
  status: OpportunityStatus;
  direction: "long" | null;
  thesisKind: "fundamental" | "technical";
  thesis: string;
  entryTrigger: string | null;
  entryZone: { low: number; high: number } | null;
  stop: number | null;
  invalidation: string[];
  targets: Level[];
  valuationScenarios: { bear: number | null; base: number | null; bull: number | null } | null;
  holding: string;
  risk: { riskPerShare: number | null; rewardRisk: number | null; quantity: number | null; capital: number | null; maxLoss: number | null; costs: number | null; trailing: string | null; timeExit: string | null } | null;
  supporting: string[];
  contradicting: string[];
  unmet: string[];
  engineStatus: string | null;
  mtf: { status: string; direction: string | null; summary: string } | null;
  /** The research verdict in one line: bullish, bearish or no trade, and why. Never a bare "wait". */
  outcome: string;
  /** The evidence lean behind the verdict. */
  lean: "bullish" | "bearish" | "neutral" | null;
  /** For a setup awaiting confirmation: each condition still to be met, specifically (level, frame, evidence). */
  pending: string[];
};

export type AnalysisItem = { id: string; label: string; value: string; lean: "bullish" | "bearish" | "neutral" | null; source: string };

/** Turns one engine plan and one profile result into a trading opportunity (pure). */
export function tradingOpportunity(h: EquityHorizon, s: EquitySetup | null, t: TechnicalBrief | null, fundamentals: Combined | null): Opportunity {
  const m = HORIZON_MAP[h];
  const q = t?.qualification ?? null;
  const unmet: string[] = [];
  const supporting: string[] = [], contradicting: string[] = [];
  const planned = !!s && (s.status === "ENTER IF CONFIRMED" || s.status === "WAIT FOR CONFIRMATION") && s.direction === "long" && s.entry !== null;
  if (!s) unmet.push("The equity engine did not run.");
  else if (!planned) unmet.push(`Equity engine: ${s.status} — ${s.reasonsToAvoid[0] ?? s.setup}.`);
  else supporting.push(`Equity engine: ${s.setup} (${s.status}).`);
  if (!q) unmet.push("The multi-timeframe research did not run.");
  else if (q.status === "qualified" && q.direction === "bullish") supporting.push(q.summary);
  else if (q.status === "qualified" && q.direction === "bearish") { contradicting.push(q.summary); unmet.push("The multi-timeframe evidence qualifies the opposite direction."); }
  else unmet.push(`Multi-timeframe: ${q.summary}`);
  if (q && t) for (const v of t.votes) {
    if (!v.directional || v.lean === null || v.lean === "neutral") continue;
    (v.lean === "bullish" ? supporting : contradicting).push(`${v.label}${v.tf ? ` (${v.tf})` : ""}: ${v.lean}`);
  }
  if (fundamentals && fundamentals.thesis === "unsupportive") contradicting.push(`Fundamentals: ${fundamentals.thesisReason}`);
  // Reasons to avoid an existing plan are contradicting evidence; without a plan they are already the unmet condition.
  if (s && planned) for (const r of s.reasonsToAvoid) if (!/^end-of-day data/.test(r)) contradicting.push(r);
  const insufficient = !s || s.status === "INSUFFICIENT DATA" || !q || q.status === "insufficient";
  const status: OpportunityStatus = planned && q?.status === "qualified" && q.direction === "bullish" ? "qualified"
    : insufficient && !planned ? "insufficient"
      : planned && q?.direction !== "bearish" ? "watch" : "not-qualified";
  // What exactly is still to happen before a planned setup qualifies, and the verdict in plain words.
  const pending: string[] = [];
  if (planned && status === "watch") {
    if (s!.status === "WAIT FOR CONFIRMATION" && s!.entry && s!.price !== null) pending.push(`Price ₹${s!.price} to come into the entry zone ₹${s!.entry.low}–₹${s!.entry.high}.`);
    if (s!.confirmation) pending.push(`Entry trigger: ${s!.confirmation}.`);
    if (q && !(q.status === "qualified" && q.direction === "bullish")) pending.push(`Multi-timeframe confirmation (${t?.frames.map((f) => f.tf).join(" / ") ?? "swing frames"}): ${q.unmet[0] ?? q.summary}`);
  }
  const bearish = q?.status === "qualified" && q.direction === "bearish";
  const lean: Opportunity["lean"] = status === "qualified" || (planned && !bearish) ? "bullish" : bearish ? "bearish" : q?.direction === "bullish" ? "bullish" : q ? "neutral" : null;
  const outcome = status === "qualified" ? `Bullish: ${s!.setup} qualified on the engine and the multi-timeframe evidence. Enter only on the trigger: ${s!.confirmation}.`
    : status === "watch" ? `Bullish setup (${s!.setup}), not yet confirmed. Waiting for: ${pending.map((x) => x.replace(/\.$/, "")).join("; ")}.`
      : bearish ? `Bearish: ${q!.summary} No long entry. Cash equity is researched long-only here; Futures intelligence covers short positioning.`
        : status === "insufficient" ? `Insufficient data: ${unmet[0] ?? "the research could not run"}`
          : `No trade on this horizon: ${unmet[0] ?? "no setup"}`;
  return {
    outcome, lean, pending,
    horizon: h, label: m.label, status, direction: planned ? "long" : null, thesisKind: "technical",
    thesis: planned ? `${s!.setup}: ${s!.confirmation}` : s && s.setup !== "—" ? s.setup : `No plan (${s?.status ?? "engine did not run"})`,
    entryTrigger: planned ? s!.confirmation : null, entryZone: planned ? s!.entry : null, stop: planned ? s!.stop : null,
    invalidation: planned && s!.invalidation ? [s!.invalidation] : [], targets: planned ? s!.targets : [], valuationScenarios: null, holding: m.holding,
    risk: planned ? {
      riskPerShare: s!.riskPerShare, rewardRisk: s!.rewardRisk, quantity: s!.sizing?.quantity ?? null, capital: s!.sizing?.capitalUsed ?? null,
      maxLoss: s!.sizing ? s!.sizing.plannedRisk : null, costs: s!.costs?.total ?? null, trailing: s!.trailing, timeExit: s!.timeExit,
    } : null,
    supporting, contradicting, unmet, engineStatus: s?.status ?? null, mtf: q ? { status: q.status, direction: q.direction, summary: q.summary } : null,
  };
}

/** The long-term opportunity from the XI.07 valuation (pure). */
export function longTermOpportunity(v: ValuationResult | null, combined: Combined, entryRange: { low: number; high: number } | null, invalidation: string[], flags: string[]): Opportunity {
  const status: OpportunityStatus = combined.thesis === "supportive" ? "qualified" : combined.thesis === "mixed" ? "watch" : combined.thesis === "unsupportive" ? "not-qualified" : "insufficient";
  const q = v?.scenarios ?? null;
  return {
    horizon: "long-term", label: HORIZON_MAP["long-term"].label, status, direction: status === "qualified" || status === "watch" ? "long" : null, thesisKind: "fundamental",
    thesis: combined.thesisReason,
    entryTrigger: status === "qualified" ? `Accumulate within the range; technical timing is ${combined.timing}${combined.timing === "unfavourable" ? " (stagger entries)" : ""}.` : null,
    entryZone: status === "qualified" ? entryRange : null, stop: null, invalidation: status === "insufficient" ? [] : invalidation,
    targets: q ? [{ price: q.base!, label: "Base-case value" }, ...(q.bull !== null ? [{ price: q.bull, label: "Bull-case value" }] : [])] : [],
    valuationScenarios: q, holding: HORIZON_MAP["long-term"].holding, risk: null,
    supporting: [...(v?.verdict.label === "below base value" ? [v.verdict.note] : []), ...(combined.timing === "favourable" ? [`Technical timing: ${combined.timingReason}`] : [])],
    contradicting: [...flags, ...(v?.verdict.label === "above base value" ? [v.verdict.note] : []), ...(combined.timing === "unfavourable" ? [`Technical timing: ${combined.timingReason}`] : [])],
    unmet: status === "insufficient" ? [combined.thesisReason] : [], engineStatus: null, mtf: null,
    lean: status === "qualified" ? "bullish" : status === "not-qualified" ? "bearish" : status === "watch" ? "neutral" : null,
    pending: status === "watch" ? [`A supportive fundamental thesis: ${combined.thesisReason}`] : [],
    outcome: status === "qualified" ? `Bullish (long-term): ${combined.thesisReason}`
      : status === "watch" ? `Mixed fundamentals, no long-term entry yet: ${combined.thesisReason}`
        : status === "not-qualified" ? `Not supportive (long-term): ${combined.thesisReason}` : `Insufficient data: ${combined.thesisReason}`,
  };
}

const pick = (b: TechnicalBrief | null, id: string): Reading | null => b?.frames.find((f) => f.role === "execution")?.analysis?.readings.find((r) => r.id === id) ?? null;
const fromReading = (id: string, label: string, b: TechnicalBrief | null, rid: string): AnalysisItem => {
  const r = pick(b, rid);
  return { id, label, value: r ? `${r.value} — ${r.note}` : "not evaluated", lean: r?.lean ?? null, source: r ? `${r.name}, ${r.tf}` : "XI.06 swing profile" };
};

export type EquityBrief = {
  symbol: string; name: string; exchange: string; industry: string | null;
  price: number | null; priceTime: string | null;
  opportunities: Opportunity[];
  analysis: AnalysisItem[];
  fundamentals: { combined: Combined; valuation: ValuationResult | null; dataset: string | null } | null;
  monitoring: { status: "monitored" | "not monitored" | "archive unavailable"; detail: string; recs: { id: number; action: string; status: string; researchDate: string }[] };
  chartUrl: string;
  /** XI.09 futures read for F&O stocks (positioning is an inference); null when the stock has no futures data. */
  futures: { status: string; expiry: string; basisPct: number | null; carryPct: number | null; positioning: string | null; rolloverPct: number | null; url: string } | null;
  verification: { blocking: string[]; warnings: string[] };
  provenance: Provenance[];
  generatedAt: string;
  durationMs: number;
};

const ret = (bars: { t: number; c: number }[], n: number) => (bars.length > n ? bars[bars.length - 1].c / bars[bars.length - 1 - n].c - 1 : null);

/** Research one NSE equity across every horizon. `actionable` false hides entry, stop and targets. */
/** `actionable` false hides levels; `personalized` false hides sizing (quantity, capital, loss), as `presentEquity` does. */
export async function equityResearch(ctx: ResearchContext, actionable: boolean, personalized = true): Promise<EquityBrief | { error: string }> {
  const t0 = Date.now();
  const inst = await ctx.instrument();
  if (!inst || inst.assetClass !== "equity") return { error: `${ctx.request.symbol} is not a known NSE equity.` };
  const bars = await ctx.bars(inst.series);
  const last = bars.value.at(-1) ?? null;
  const asOf = ctx.now.toISOString().slice(0, 10);

  const soft = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const profiles = new Map<MtfHorizon, TechnicalBrief | null>();
  for (const p of new Set(EQUITY_HORIZONS.map((h) => HORIZON_MAP[h].mtf))) profiles.set(p, await soft(profileResearch(ctx, p, ctx.now)));

  // XI.07 fundamentals and valuation on the same context.
  const co = await soft(ctx.fundamentals());
  let fund: EquityBrief["fundamentals"] = null;
  let entryRange: { low: number; high: number } | null = null, invalidation: string[] = [], flags: string[] = [];
  const extraProv: Provenance[] = [];
  const inv = profiles.get("investment") ?? null;
  const tq = inv ? { status: inv.qualification.status, direction: inv.qualification.direction, summary: inv.qualification.summary } : null;
  if (co && last) {
    const peers = usablePeers((await soft(ctx.peers())) ?? [], asOf, ctx.now).usable;
    const hp: Record<string, number> = {};
    for (const p of co.company.periods) { const c = closeOn(bars.value, p.periodEnd); if (c !== undefined) hp[p.periodEnd] = c; }
    const a = analyzeInvestment({ symbol: inst.symbol, company: co.company, price: last.c, priceDate: null, asOf, peers, historicalPrices: hp });
    const v = a.status === "ANALYSED" ? valuation({ company: co.company, asOf, price: last.c, analysis: a, peers, historicalPrices: hp }) : null;
    let combined = combineWithTechnical({ status: a.status, verdict: v?.verdict ?? { label: "insufficient", deviation: null, note: a.missing[0] ?? "Insufficient data." }, flags: a.quality?.flags ?? [] }, tq);
    const dsProv = datasetProvenance(co, asOf, ctx.now);
    // The thesis rests on the statements and the cash close (as in fundamentalResearch): when either fails
    // verification the verdict is withheld; the raw valuation figures stay for review.
    const thesisBlocked = [...verify([], [bars.provenance]).blocking, ...verify([], [dsProv]).blocking];
    if (thesisBlocked.length && combined.thesis !== "insufficient") {
      combined = { ...combined, thesis: "insufficient", thesisReason: `Verification blocks the data: ${thesisBlocked.join(" ")}`, summary: `Thesis withheld: verification blocks the data (${thesisBlocked.length} issue${thesisBlocked.length === 1 ? "" : "s"}).` };
    }
    fund = { combined, valuation: v, dataset: `${co.provider.name} revision ${co.revision}` };
    entryRange = a.entryRange; invalidation = a.invalidation; flags = a.quality?.flags ?? [];
    extraProv.push(dsProv);
  }
  const noFund: Combined = combineWithTechnical({ status: "INSUFFICIENT DATA", verdict: { label: "insufficient", deviation: null, note: "No imported fundamentals dataset covers this company." }, flags: [] }, tq);

  const opportunities: Opportunity[] = [];
  for (const h of EQUITY_HORIZONS) {
    const m = HORIZON_MAP[h];
    if (m.engine === null) { opportunities.push(longTermOpportunity(fund?.valuation ?? null, fund?.combined ?? noFund, entryRange, invalidation, flags)); continue; }
    const s = await soft(ctx.equitySetupFor(m.engine));
    opportunities.push(tradingOpportunity(h, s, profiles.get(m.mtf) ?? null, fund?.combined ?? null));
  }

  // The analysis the programme lists, each from the engine that computes it.
  const swing = profiles.get("swing") ?? null;
  const sector = await soft(SPECIALISTS.sector!(ctx, new Map()));
  const nifty = await soft(ctx.bars(MARKET_SERIES));
  const rs = nifty ? [21, 63].map((n) => { const a = ret(bars.value, n), b = ret(nifty.value, n); return a === null || b === null ? null : a - b; }) : [null, null];
  const breakout = pick(swing, "breakout");
  const analysis: AnalysisItem[] = [
    { id: "fundamentals", label: "Fundamentals", value: fund ? `${fund.combined.thesis}: ${fund.combined.thesisReason}` : "No imported fundamentals dataset covers this company.", lean: fund?.combined.thesis === "supportive" ? "bullish" : fund?.combined.thesis === "unsupportive" ? "bearish" : null, source: fund?.dataset ?? "XI.07" },
    { id: "valuation", label: "Valuation", value: fund?.valuation?.verdict.note ?? "Not evaluated (no dataset).", lean: fund?.valuation?.verdict.label === "below base value" ? "bullish" : fund?.valuation?.verdict.label === "above base value" ? "bearish" : fund?.valuation ? "neutral" : null, source: "XI.07 valuation scenarios" },
    fromReading("structure", "Technical structure (trend stack)", swing, "ema-stack"),
    { ...fromReading("breakout", "Price breakouts", swing, "breakout"), lean: breakout?.lean === "bullish" ? "bullish" : breakout ? "neutral" : null },
    { ...fromReading("breakdown", "Price breakdowns", swing, "breakout"), lean: breakout?.lean === "bearish" ? "bearish" : breakout ? "neutral" : null },
    fromReading("continuation", "Trend continuation (Supertrend)", swing, "supertrend"),
    fromReading("sr", "Support and resistance", swing, "sr-zones"),
    fromReading("volume", "Volume confirmation", swing, "rel-volume"),
    fromReading("demand-supply", "Demand and supply (volume profile)", swing, "volume-profile"),
    { id: "sector", label: "Sector leadership", value: sector?.summary ?? "not evaluated", lean: sector?.stance ?? null, source: "XI.04 Sector agent" },
    { id: "rs", label: "Relative strength vs NIFTY 50", value: rs[1] === null ? "not evaluated" : `1 month ${rs[0] === null ? "—" : `${(rs[0] * 100).toFixed(1)} pts`}, 3 months ${(rs[1] * 100).toFixed(1)} pts`, lean: rs[1] === null ? null : rs[1] > 0.02 ? "bullish" : rs[1] < -0.02 ? "bearish" : "neutral", source: "daily closes, stock return minus index return" },
    fromReading("accumulation", "Accumulation / distribution (OBV)", swing, "obv"),
    fromReading("money-flow", "Accumulation / distribution (Chaikin money flow)", swing, "cmf"),
    fromReading("bos", "Market structure changes (BOS / CHoCH)", swing, "bos-choch"),
  ];

  // Live monitoring status from the XI.20 recommendation archive.
  const arch = await soft(ctx.recommendations());
  const mine = (arch?.recs ?? []).filter((r) => r.instrument === inst.id || r.instrument === `NSE:${inst.symbol}`);
  // Only the archive's active statuses are open; closed, expired, cancelled, failed, superseded and not-triggered are terminal.
  const open = mine.filter((r) => r.status === "open" || r.status === "triggered");
  const monitoring: EquityBrief["monitoring"] = !arch?.ready
    ? { status: "archive unavailable", detail: "The recommendation archive is not available (migration 017).", recs: [] }
    : open.length ? { status: "monitored", detail: `${open.length} archived recommendation${open.length === 1 ? "" : "s"} still open; the Monitoring agent reassesses them.`, recs: open.map((r) => ({ id: r.id, action: r.action, status: r.status, researchDate: r.researchDate })) }
      : { status: "not monitored", detail: mine.length ? "Earlier recommendations for this stock are closed." : "No archived recommendation for this stock.", recs: [] };

  // XI.09: the futures read of the same stock, from the shared futures rows (computed once).
  let futures: EquityBrief["futures"] = null;
  if (inst.underlying) {
    const [fr, fa] = await Promise.all([soft(ctx.futures()), soft(ctx.futuresAnalysis())]);
    if (fa?.near) {
      const rows = contractRows(inst.underlying, fr?.value ?? [], fa.spot, asOf);
      futures = { status: fa.status, expiry: fa.near.expiry, basisPct: fa.basisPct, carryPct: fa.annualisedCarryPct, positioning: rows[0]?.positioning?.label ?? null, rolloverPct: rollover(rows).pct, url: `/agent/xintelligence/futures?symbol=${encodeURIComponent(inst.underlying)}` };
    }
  }
  const prov = ctx.provenance();
  const mkt = verify([], prov), ds = extraProv.length ? verify([], extraProv) : null;
  const ver = { blocking: [...mkt.blocking, ...(ds?.blocking ?? [])], warnings: [...mkt.warnings, ...(ds?.warnings ?? [])] };
  // The long-term thesis rests on the statements and the cash close only (XI.07 rule): technical-source blockers
  // (frames, futures, chain) withhold the trading horizons, not the fundamental thesis.
  const thesisBlock = [...verify([], [bars.provenance]).blocking, ...(ds?.blocking ?? [])];
  for (const o of opportunities) {
    const block = o.thesisKind === "fundamental" ? thesisBlock : ver.blocking;
    if (block.length && (o.status === "qualified" || o.status === "watch")) {
      o.status = "not-qualified";
      o.unmet.unshift(`Verification blocks the data: ${block.join(" ")}`);
    }
    if (!actionable || block.length) {
      // Withhold every level, including those inside the narratives: the trigger, the confirmation in the thesis,
      // the invalidation levels and the trailing and time-exit instructions.
      o.entryZone = null; o.stop = null; o.targets = []; o.entryTrigger = null;
      if (o.thesisKind !== "fundamental") {
        // Engine reasons can restate levels ("wait for a pullback toward …"): redact them with the plan.
        o.thesis = `${redactLevels(o.thesis.split(": ")[0])} (levels withheld)`; o.invalidation = [];
        o.unmet = redactAll(o.unmet); o.supporting = redactAll(o.supporting); o.contradicting = redactAll(o.contradicting);
      }
      if (o.risk) o.risk = { ...o.risk, quantity: null, capital: null, maxLoss: null, trailing: null, timeExit: null };
    }
    // Sizing-dependent figures (the costs are computed on the sized position) go whenever the personalised gate is off.
    if (!personalized && o.risk) o.risk = { ...o.risk, quantity: null, capital: null, maxLoss: null, costs: null };
  }
  return {
    symbol: inst.symbol, name: inst.name, exchange: "NSE", industry: inst.industry, price: last?.c ?? null, priceTime: bars.provenance.exchangeTime,
    opportunities, analysis, fundamentals: fund, monitoring, chartUrl: `/charts?symbol=NSE:${encodeURIComponent(inst.symbol)}`, futures,
    verification: ver, provenance: [...prov, ...extraProv], generatedAt: ctx.now.toISOString(), durationMs: Date.now() - t0,
  };
}
