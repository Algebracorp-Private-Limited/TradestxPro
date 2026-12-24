/**
 * The specialist XIntelligence agents (XI.04). Each one reads the shared research context and reports one finding.
 * None of them computes anything an existing engine already computes: regime, equity setups, futures analysis,
 * chain analytics and strategy ranking come from the engines through the context, once per run.
 *
 * Stances come from the engines' own directional outputs with one stated threshold (`STANCE_THRESHOLD`). Options
 * positioning, quantitative figures, strategy choice and risk are descriptive: they carry no stance, because open
 * interest does not reveal who is long or short and a strategy rank is not a view.
 */
import { isInsufficient, type Provenance } from "../core/types.ts";
import { analyzeInvestment, quality } from "../fundamentals/analysis.ts";
import { datasetProvenance, usablePeers, valuation } from "./valuation.ts";
import { verify } from "./master.ts";
import { contractRows, rollover } from "./futures-positioning.ts";
import { agentDef } from "./registry.ts";
import { sourceGap } from "./asset-core.ts";
import { profileResearch } from "./mtf-research.ts";
import { classifyMarket } from "./market.ts";
import { MARKET_SERIES, VIX_SERIES, type ResearchContext } from "./context.ts";
import type { AgentFinding, AgentId, EvidenceLine, Stance } from "./types.ts";

/** A regime direction (−1…1) beyond ±0.25 is a directional structure; inside it, neutral. */
export const STANCE_THRESHOLD = 0.25;

export const stanceOf = (direction: number | null | undefined): Stance | null =>
  direction === null || direction === undefined || !Number.isFinite(direction) ? null : direction > STANCE_THRESHOLD ? "bullish" : direction < -STANCE_THRESHOLD ? "bearish" : "neutral";

type Partial_ = Omit<Partial<AgentFinding>, "agent" | "durationMs"> & { status: AgentFinding["status"]; summary: string };
const finding = (agent: AgentId, f: Partial_): Omit<AgentFinding, "durationMs"> => ({
  agent, stance: null, evidence: [], warnings: [], blocking: [], missing: [], provenance: [], ...f,
});

const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? null : `${v.toFixed(d)}%`);
const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(d)));

export type AgentRun = (ctx: ResearchContext, prior: Map<AgentId, AgentFinding>) => Promise<Omit<AgentFinding, "durationMs">>;

/** Agents that do not apply to the requested asset class say so, instead of being silently skipped. */
async function applies(agent: AgentId, ctx: ResearchContext): Promise<Omit<AgentFinding, "durationMs"> | null> {
  const def = agentDef(agent);
  if (!def.appliesTo.includes(ctx.request.assetClass)) {
    return finding(agent, { status: "not_applicable", summary: `Applies to ${def.appliesTo.join(", ")}; this request is ${ctx.request.assetClass}.` });
  }
  if (def.wiring === "not_built") {
    return finding(agent, { status: "unavailable", summary: `Not built yet (${def.deepenedIn}).`, missing: def.gaps });
  }
  return null;
}

const market: AgentRun = async (ctx) => {
  const skip = await applies("market", ctx);
  if (skip) return skip;
  const [reg, breadth, vixBars, bars] = await Promise.all([ctx.regime(MARKET_SERIES), ctx.breadth(), ctx.bars(VIX_SERIES), ctx.bars(MARKET_SERIES)]);
  const prov: Provenance[] = [bars.provenance, vixBars.provenance];
  const warnings: string[] = [...agentDef("market").gaps];
  if (isInsufficient(reg)) return finding("market", { status: "insufficient_data", summary: "NIFTY 50 regime could not be classified.", missing: reg.missing, warnings: reg.reasons, provenance: prov });
  const mc = classifyMarket(reg);
  const ev: EvidenceLine[] = [
    { label: "Market regime", value: mc.regime, detail: `${mc.basis}; engine label ${reg.primary}, confidence ${reg.confidence}${mc.also.length > 1 ? `; also ${mc.also.slice(1).join(", ")}` : ""}` },
    { label: "NIFTY 50 ADX", value: fmt(reg.metrics.adx, 1) },
  ];
  const vix = vixBars.value.at(-1)?.c ?? null;
  if (vix !== null) {
    const hist = vixBars.value.slice(-252).map((b) => b.c);
    const rank = hist.length >= 30 ? (hist.filter((x) => x < vix).length / hist.length) * 100 : null;
    ev.push({ label: "India VIX", value: fmt(vix), detail: rank === null ? "less than 30 sessions of history" : `${rank.toFixed(0)}th percentile of the last ${hist.length} sessions` });
  } else warnings.push("India VIX bars are unavailable.");
  if (breadth?.asOf) {
    const c = breadth.counts;
    const compared = c.advances + c.declines + c.unchanged;
    ev.push({ label: "Advances / declines", value: `${c.advances} / ${c.declines}`, detail: `session ${breadth.asOf}, ${compared} stocks compared` });
    ev.push({ label: "Above EMA 50", value: pct(c.above.ema50.pct), detail: `${c.above.ema50.above} of ${c.above.ema50.eligible}` });
    const advShare = compared ? c.advances / compared : null;
    const s = stanceOf(reg.direction);
    if (advShare !== null && ((s === "bullish" && advShare < 0.4) || (s === "bearish" && advShare > 0.6))) {
      warnings.push(`Breadth disagrees with the index trend: ${(advShare * 100).toFixed(0)}% of stocks advanced while NIFTY 50 is ${s}.`);
    }
  } else warnings.push("Market breadth is unavailable for the latest session.");
  return finding("market", { status: "ok", stance: stanceOf(reg.direction), summary: `NIFTY 50: ${mc.regime} market.`, evidence: ev, warnings, provenance: prov });
};

const sector: AgentRun = async (ctx) => {
  const skip = await applies("sector", ctx);
  if (skip) return skip;
  const [inst, breadth, perf] = await Promise.all([ctx.instrument(), ctx.breadth(), ctx.sectorPerformance()]);
  const ev: EvidenceLine[] = [];
  const warnings: string[] = [];
  if (perf?.rows.length) {
    const bench = perf.rows.find((r) => r.key === perf.benchmark)?.perf["1m"] ?? null;
    const rel = perf.rows.filter((r) => r.key !== perf.benchmark && r.perf["1m"] !== null)
      .map((r) => ({ key: r.key, rs: bench === null ? null : (r.perf["1m"] as number) - bench, m: r.perf["1m"] as number }))
      .sort((a, b) => b.m - a.m);
    if (rel.length) {
      ev.push({ label: "Strongest sector indices (1 month)", value: rel.slice(0, 3).map((r) => `${r.key} ${r.m.toFixed(1)}%`).join(", ") });
      ev.push({ label: "Weakest sector indices (1 month)", value: rel.slice(-3).reverse().map((r) => `${r.key} ${r.m.toFixed(1)}%`).join(", "), detail: bench === null ? undefined : `${perf.benchmark} ${bench.toFixed(1)}% over the same month` });
    }
  } else warnings.push("Sector index performance is unavailable.");
  let stance: Stance | null = null;
  let summary = "Sector rotation across NSE sector indices.";
  if (inst?.assetClass === "equity") {
    const sectors = breadth?.sectors ?? [];
    const i = inst.industry ? sectors.findIndex((s) => s.sector === inst.industry) : -1;
    if (i >= 0) {
      const s = sectors[i];
      const third = Math.max(1, Math.floor(sectors.length / 3));
      stance = i < third && (s.avgChangePct ?? 0) > 0 ? "bullish" : i >= sectors.length - third && (s.avgChangePct ?? 0) < 0 ? "bearish" : "neutral";
      summary = `${inst.industry}: ${i + 1} of ${sectors.length} sectors by advance share on ${breadth!.asOf}.`;
      ev.unshift({ label: `${inst.industry} advance share`, value: pct(s.advancePct), detail: `average change ${pct(s.avgChangePct, 2) ?? "—"}, ${s.members} stocks` });
    } else warnings.push(inst.industry ? `No session breadth for the ${inst.industry} sector (fewer than 3 classified stocks).` : `${inst.symbol} has no sector classification.`);
  }
  if (!ev.length) return finding("sector", { status: "insufficient_data", summary: "No sector data.", warnings });
  return finding("sector", { status: "ok", stance, summary, evidence: ev, warnings });
};

const equity: AgentRun = async (ctx) => {
  const skip = await applies("equity", ctx);
  if (skip) return skip;
  const [s, co] = await Promise.all([ctx.equitySetup(), ctx.fundamentals()]);
  if (!s) return finding("equity", { status: "insufficient_data", summary: "No equity setup." });
  const ev: EvidenceLine[] = [
    { label: "Setup status", value: s.status, detail: `${s.setup} · ${s.horizon}` },
    { label: "Rank score", value: s.score?.total ?? null, detail: "0–100 rank of the evidence; not a probability of profit" },
    { label: "Reward : risk", value: fmt(s.rewardRisk) },
    { label: "Evidence quality", value: s.evidenceQuality },
  ];
  const missing = [...s.missing];
  const warnings = [...s.reasonsToAvoid];
  const prov: Provenance[] = [];
  const asOfDay = ctx.now.toISOString().slice(0, 10);
  // The subject's statements are screened like the fundamentals page does: synthetic or stale statements give no
  // quality or valuation evidence, and their provenance goes to the orchestrator's verification.
  const ds = co ? datasetProvenance(co, asOfDay, ctx.now) : null;
  if (ds) prov.push(ds);
  const dsBlock = ds ? verify([], [ds]).blocking : [];
  if (co && dsBlock.length) missing.push(...dsBlock.map((x) => `fundamentals withheld: ${x}`));
  if (co && !dsBlock.length) {
    const q = quality(co.company.periods);
    if (isInsufficient(q)) missing.push(...q.missing);
    else {
      ev.push({ label: "ROE", value: pct(q.returns.roe === null ? null : q.returns.roe * 100), detail: `${q.period} (${co.provider.name})` });
      ev.push({ label: "Revenue growth (YoY)", value: pct(q.growth.revenueYoY === null ? null : q.growth.revenueYoY * 100) });
      ev.push({ label: "Debt / equity", value: fmt(q.balance.debtToEquity) });
    }
    // XI.07 valuation scenarios: context for the thesis; the stance stays the equity setup's.
    const inst = await ctx.instrument();
    const price = inst?.series ? (await ctx.bars(inst.series).catch(() => null))?.value.at(-1)?.c ?? null : null;
    const asOf = asOfDay;
    if (price !== null) {
      const peers = usablePeers(await ctx.peers().catch(() => []), asOf, ctx.now).usable;
      const a = analyzeInvestment({ symbol: co.symbol, company: co.company, price, priceDate: null, asOf, peers, historicalPrices: {} });
      if (a.status === "ANALYSED") {
        const v = valuation({ company: co.company, asOf, price, analysis: a, peers, historicalPrices: {} });
        ev.push({ label: "Valuation (XI.07)", value: v.scenarios?.base ?? null, detail: v.scenarios ? `bear ${fmt(v.scenarios.bear)} / base ${fmt(v.scenarios.base)} / bull ${fmt(v.scenarios.bull)} per share; ${v.verdict.label}` : v.insufficientReason ?? undefined });
        if (v.verdict.label === "above base value") warnings.push(v.verdict.note);
      }
    }
  } else if (!co) missing.push("fundamentals dataset (import-only; no licensed feed)");
  if (s.status === "INSUFFICIENT DATA") return finding("equity", { status: "insufficient_data", summary: `${s.symbol}: insufficient data.`, evidence: ev, missing, warnings, provenance: prov });
  const tradeable = s.status === "ENTER IF CONFIRMED" || s.status === "WAIT FOR CONFIRMATION" || s.status === "WATCHLIST";
  const stance: Stance = tradeable && s.direction === "long" ? "bullish" : tradeable && s.direction === "short" ? "bearish" : "neutral";
  return finding("equity", { status: "ok", stance, summary: `${s.symbol}: ${s.status} — ${s.setup}.`, evidence: ev, missing, warnings, provenance: prov });
};

const futures: AgentRun = async (ctx) => {
  const skip = await applies("futures", ctx);
  if (skip) return skip;
  const inst = await ctx.instrument();
  if (!inst?.underlying) return finding("futures", { status: "not_applicable", summary: `${inst?.symbol ?? "This instrument"} has no NSE futures.` });
  const [f, a] = await Promise.all([ctx.futures(), ctx.futuresAnalysis()]);
  if (!a) return finding("futures", { status: "insufficient_data", summary: `No futures rows for ${inst.underlying}.`, missing: f?.provenance.missing.length ? f.provenance.missing : ["end-of-day futures (migration 004)"], provenance: f ? [f.provenance] : [] });
  const ev: EvidenceLine[] = [
    { label: "Near future", value: a.near ? fmt(a.near.price) : null, detail: a.near ? `${a.near.expiry}, ${a.near.daysToExpiry} days` : undefined },
    { label: "Basis", value: pct(a.basisPct, 2), detail: a.annualisedCarryPct === null ? undefined : `annualised carry ${a.annualisedCarryPct.toFixed(2)}%` },
    { label: "Open interest change", value: a.near?.oiChange ?? null, detail: a.pattern?.label },
    ...(() => {
      // XI.09 positioning matrix per expiry and the rollover share, from the same futures rows.
      const rows = contractRows(inst.underlying!, f?.value ?? [], a.spot, ctx.now.toISOString().slice(0, 10));
      const ro = rollover(rows);
      return [
        { label: "Positioning (inference)", value: rows[0]?.positioning?.label ?? null, detail: rows.slice(1).map((r) => `${r.expiry}: ${r.positioning?.label ?? "—"}`).join("; ") || undefined },
        { label: "Rollover", value: ro.pct === null ? null : `${ro.pct}%`, detail: "share of futures OI beyond the near month" },
      ];
    })(),
    { label: "Rank score", value: a.score, detail: a.scoreNote },
  ];
  const stance: Stance | null = a.status === "INSUFFICIENT DATA" ? null : a.plan.side === "LONG" ? "bullish" : a.plan.side === "SHORT" ? "bearish" : "neutral";
  return finding("futures", {
    status: a.status === "INSUFFICIENT DATA" ? "insufficient_data" : "ok", stance, summary: `${inst.underlying} futures: ${a.status}.`, evidence: ev,
    warnings: [...(a.pattern ? [a.pattern.note] : []), ...a.disclosures.slice(0, 1)], missing: a.missing, provenance: [a.provenance],
  });
};

const options: AgentRun = async (ctx) => {
  const skip = await applies("options", ctx);
  if (skip) return skip;
  const inst = await ctx.instrument();
  if (!inst?.underlying) return finding("options", { status: "not_applicable", summary: `${inst?.symbol ?? "This instrument"} has no NSE options.` });
  const [src, a] = await Promise.all([ctx.chain(), ctx.chainAnalytics()]);
  if (!src || !a) return finding("options", { status: "insufficient_data", summary: `No option chain for ${inst.underlying}.`, missing: ["option chain (broker session or NSE bhavcopy)"] });
  const ev: EvidenceLine[] = [
    { label: "Chain", value: `${a.expiry}`, detail: src.source === "broker" ? "owner's broker session (live)" : "NSE bhavcopy (end of day; IV and Greeks are model values)" },
    { label: "Put-call OI ratio", value: a.totals.pcrOi },
    { label: "ATM IV", value: pct(a.expectedMove.atmIv === null ? null : a.expectedMove.atmIv * 100), detail: a.expectedMove.atmStrike === null ? undefined : `strike ${a.expectedMove.atmStrike}` },
    { label: "Expected move (±1σ)", value: fmt(a.expectedMove.ivMove), detail: a.expectedMove.assumption },
    { label: "Skew (OTM put − call IV)", value: a.skew.skewPts === null ? null : `${a.skew.skewPts} pts` },
    { label: "Largest call / put OI", value: `${a.concentration.calls[0]?.strike ?? "—"} / ${a.concentration.puts[0]?.strike ?? "—"}` },
  ];
  // XI.09: the futures read of the same underlying (shared, computed once) sits beside the chain.
  const [fr, fa] = await Promise.all([ctx.futures().catch(() => null), ctx.futuresAnalysis().catch(() => null)]);
  if (fa?.near) {
    const near = contractRows(inst.underlying, fr?.value ?? [], fa.spot, ctx.now.toISOString().slice(0, 10))[0];
    ev.push({ label: "Futures basis and positioning", value: pct(fa.basisPct, 2), detail: `${fa.near.expiry} future; ${near?.positioning?.label ?? "no positioning"} (inference)` });
  }
  return finding("options", {
    status: "ok", stance: null, summary: `${inst.underlying} ${a.expiry} chain, PCR ${a.totals.pcrOi ?? "—"}.`, evidence: ev,
    warnings: ["Open interest does not reveal who holds long or short positions, so no stance is taken from positioning."], provenance: [a.provenance],
  });
};

/** XI.11: the commodity engine is built; without an integrated MCX source it reports the register's gaps. */
const commodity: AgentRun = async (ctx) => (await applies("commodity", ctx)) ?? (() => {
  const g = sourceGap("commodities");
  return finding("commodity", { status: "unavailable", summary: g.integrated.length ? `Commodity source: ${g.integrated.join(", ")}.` : "Commodity research engine built (XI.11); no MCX market-data source is integrated.", missing: g.gaps });
})();

/** XI.12: the forex engine is built; without an integrated CDS source it reports the register's gaps. */
const forex: AgentRun = async (ctx) => (await applies("forex", ctx)) ?? (() => {
  const g = sourceGap("forex");
  return finding("forex", { status: "unavailable", summary: g.integrated.length ? `Forex source: ${g.integrated.join(", ")}.` : "Forex research engine built (XI.12); no currency-derivatives source is integrated.", missing: g.gaps });
})();

/** XI.13: crypto research runs on its own page (Delta public data); the orchestrator does not load it yet. */
const crypto: AgentRun = async (ctx) => (await applies("crypto", ctx)) ?? finding("crypto", {
  status: "unavailable", summary: "Crypto research runs on the Crypto intelligence page (XI.13); the orchestrator does not load crypto data yet.",
  missing: ["crypto data in the orchestrator's shared context"],
});

const technical: AgentRun = async (ctx) => {
  const skip = await applies("technical", ctx);
  if (skip) return skip;
  const inst = await ctx.instrument();
  if (!inst) return finding("technical", { status: "insufficient_data", summary: "Unknown instrument." });
  if (!inst.series) return finding("technical", { status: "unavailable", summary: `No daily-bar source is wired for ${inst.assetClass} research yet.`, missing: [`${inst.assetClass} daily bars`] });
  const [reg, bars] = await Promise.all([ctx.regime(inst.series), ctx.bars(inst.series)]);
  if (isInsufficient(reg)) return finding("technical", { status: "insufficient_data", summary: `${inst.symbol}: regime could not be classified.`, missing: reg.missing, warnings: reg.reasons, provenance: [bars.provenance] });
  const m = reg.metrics;
  const ev: EvidenceLine[] = [
    { label: "Regime", value: reg.primary, detail: `direction ${reg.direction.toFixed(2)}, confidence ${reg.confidence}, ${reg.stability.agreeing}/${reg.stability.checks} re-checks agree` },
    { label: "Close vs EMA 20 / 50 / 200", value: [m.close, m.ema20, m.ema50, m.ema200].map((x) => x ?? "—").join(" / ") },
    { label: "ADX (+DI / −DI)", value: `${m.adx ?? "—"} (${m.plusDI ?? "—"} / ${m.minusDI ?? "—"})` },
    { label: "RSI 14", value: m.rsi },
    { label: "Flags", value: reg.flags.join(", ") || "none" },
  ];
  // XI.06: the swing profile (daily execution, weekly confirmation, monthly higher frame) over independent groups.
  const mtf = await profileResearch(ctx, "swing", ctx.now);
  const q = mtf.qualification;
  ev.push({ label: "Multi-timeframe (swing profile)", value: q.status === "qualified" ? `qualified ${q.direction}` : q.status === "insufficient" ? "insufficient evidence" : "not qualified", detail: q.summary });
  const warn: string[] = [];
  if (q.status === "qualified" && stanceOf(reg.direction) !== "neutral" && q.direction !== stanceOf(reg.direction)) warn.push(`The swing-profile groups qualify ${q.direction}, against the regime's direction.`);
  return finding("technical", {
    status: "ok", stance: stanceOf(reg.direction), summary: `${inst.symbol}: ${reg.primary}.`, evidence: ev,
    warnings: [...warn, ...reg.limitations, ...agentDef("technical").gaps], missing: reg.missingInputs, provenance: [bars.provenance],
  });
};

const quant: AgentRun = async (ctx) => {
  const skip = await applies("quant", ctx);
  if (skip) return skip;
  const inst = await ctx.instrument();
  if (!inst) return finding("quant", { status: "insufficient_data", summary: "Unknown instrument." });
  const [reg, a] = await Promise.all([ctx.regime(inst.series), inst.underlying ? ctx.chainAnalytics() : Promise.resolve(null)]);
  const ev: EvidenceLine[] = [];
  const rv = isInsufficient(reg) ? null : reg.metrics.realisedVol;
  if (!isInsufficient(reg)) {
    ev.push({ label: "Realised volatility (20-day, annualised)", value: pct(rv), detail: reg.metrics.realisedVolPct === null ? undefined : `${reg.metrics.realisedVolPct}th percentile of the last year` });
    ev.push({ label: "ATR % of price", value: pct(reg.metrics.atrPct, 2) });
  }
  const iv = a?.expectedMove.atmIv === null || a?.expectedMove.atmIv === undefined ? null : a.expectedMove.atmIv * 100;
  if (iv !== null) {
    ev.push({ label: "ATM implied volatility", value: pct(iv) });
    if (rv !== null) ev.push({ label: "IV − realised volatility", value: `${(iv - rv).toFixed(1)} pts`, detail: "implied minus realised; a model comparison, not an edge" });
  }
  if (!ev.length) return finding("quant", { status: "insufficient_data", summary: "No volatility inputs.", missing: ["daily bars"] });
  return finding("quant", { status: "ok", stance: null, summary: iv !== null && rv !== null ? `IV ${iv.toFixed(1)}% vs realised ${rv.toFixed(1)}%.` : `Realised volatility ${pct(rv) ?? "—"}.`, evidence: ev, warnings: agentDef("quant").gaps });
};

const strategy: AgentRun = async (ctx) => {
  const skip = await applies("strategy", ctx);
  if (skip) return skip;
  const inst = await ctx.instrument();
  const ev: EvidenceLine[] = [];
  if (inst?.assetClass === "equity") {
    const s = await ctx.equitySetup();
    if (s && s.status !== "INSUFFICIENT DATA") ev.push({ label: "Cash equity", value: s.setup, detail: `${s.horizon} horizon, ${s.status}` });
  }
  const r = inst?.underlying ? await ctx.strategyRanking() : null;
  if (r?.ranked.length) {
    for (const e of r.ranked.slice(0, 3)) ev.push({ label: e.name, value: e.score, detail: `${e.view}, ${e.risk} risk, max loss ${e.maxLoss === null ? "—" : `₹${Math.abs(Math.round(e.maxLoss)).toLocaleString("en-IN")}`} per lot; ${e.scoreNote}` });
  }
  if (!ev.length) return finding("strategy", { status: "insufficient_data", summary: "No strategy could be evaluated.", missing: r ? [`${r.insufficient} of ${r.evaluated} strategies lacked inputs`] : ["option chain"] });
  return finding("strategy", {
    status: "ok", stance: null, summary: r?.ranked.length ? `Top defined-risk structure: ${r.ranked[0].name} (rank ${r.ranked[0].score ?? "—"}).` : "Cash-equity setup only.", evidence: ev,
    warnings: r ? [`${r.evaluated} defined-risk strategies evaluated on the shared chain; scores rank, they are not probabilities.`] : [],
  });
};

const risk: AgentRun = async (ctx) => {
  const skip = await applies("risk", ctx);
  if (skip) return skip;
  const [s, fut] = await Promise.all([ctx.equitySetup(), ctx.futuresAnalysis()]);
  const c = ctx.constraints;
  const ev: EvidenceLine[] = [{ label: "Constraints", value: `₹${c.maxRiskPerTrade} risk, ₹${c.maxCapitalPerTrade} capital per trade`, detail: `minimum reward:risk ${c.minRewardRisk}` }];
  const blocking: string[] = [];
  const warnings: string[] = [...agentDef("risk").gaps];
  // The same checks for every plan an engine produced: the equity setup (shares) and the futures plan (lots).
  const plans: { label: string; unit: string; sizing: import("../risk/sizing.ts").Sizing | null; rr: number | null }[] = [];
  if (s && s.status !== "INSUFFICIENT DATA" && s.sizing) plans.push({ label: "Equity", unit: "shares", sizing: s.sizing, rr: s.rewardRisk });
  if (fut && fut.status !== "INSUFFICIENT DATA" && fut.plan.side) plans.push({ label: "Futures", unit: "lots", sizing: fut.plan.sizing, rr: fut.plan.rewardRisk });
  for (const p of plans) {
    const z = p.sizing;
    if (!z) { blocking.push(`${p.label}: the plan has no position size.`); continue; }
    const qty = p.unit === "lots" ? (z.lots ?? z.quantity) : z.quantity;
    ev.push({ label: `${p.label} planned risk`, value: `₹${Math.round(z.plannedRisk)}`, detail: `${qty} ${p.unit}, ₹${Math.round(z.capitalUsed)} capital, limited by ${z.limitedBy}` });
    if (z.quantity <= 0) blocking.push(`${p.label}: position size rounds to zero within the limits${z.reasons.length ? ` (${z.reasons.join("; ")})` : ""}.`);
    else if (z.plannedRisk > c.maxRiskPerTrade + 1e-6) blocking.push(`${p.label}: planned risk ₹${Math.round(z.plannedRisk)} exceeds the ₹${c.maxRiskPerTrade} limit.`);
    if (p.rr !== null && p.rr < c.minRewardRisk) blocking.push(`${p.label}: reward:risk ${p.rr.toFixed(2)} is below the ${c.minRewardRisk} minimum.`);
  }
  // Only a measured liquidity figure is assessed; a setup without one carries a placeholder, not a measurement.
  if (s && s.liquidity.medianTradedValue !== null && !s.liquidity.ok) blocking.push(`Liquidity: median traded value ₹${Math.round(s.liquidity.medianTradedValue).toLocaleString("en-IN")} is below the ₹${c.minLiquidity.toLocaleString("en-IN")} minimum.`);
  if (s?.volatility.atrPct !== null && s?.volatility.atrPct !== undefined && s.volatility.atrPct > 5) warnings.push(`High volatility: ATR is ${s.volatility.atrPct.toFixed(1)}% of price.`);
  if (fut) warnings.push(fut.disclosures[0]);
  return finding("risk", {
    status: "ok", stance: null,
    summary: blocking.length ? `Not tradeable as planned: ${blocking.length} risk issue(s).`
      : plans.length ? `The ${plans.map((p) => p.label.toLowerCase()).join(" and ")} plan${plans.length > 1 ? "s stay" : " stays"} within the risk limits.`
      : "No tradeable plan to assess: the engines produced no entry and stop.",
    evidence: ev, blocking, warnings,
  });
};

const monitoring: AgentRun = async (ctx) => {
  const skip = await applies("monitoring", ctx);
  if (skip) return skip;
  const r = await ctx.recommendations();
  if (!r.ready) return finding("monitoring", { status: "unavailable", summary: "The recommendation archive is not set up.", missing: ["migration 017 (recommendation archive)"] });
  const open = r.recs.filter((x) => x.status === "open" || x.status === "triggered");
  const ev: EvidenceLine[] = [{ label: "Archived recommendations", value: r.recs.length, detail: `${open.length} open or triggered` }];
  for (const x of open.slice(0, 5)) ev.push({ label: `#${x.id} ${x.action} ${x.instrument}`, value: x.status, detail: `latest ${x.latestKind} at ${x.latestAt.slice(0, 16).replace("T", " ")}` });
  return finding("monitoring", { status: "ok", stance: null, summary: open.length ? `${open.length} open recommendation(s) on this instrument are being monitored.` : "No open recommendation on this instrument.", evidence: ev, warnings: agentDef("monitoring").gaps.slice(1) });
};

export const SPECIALISTS: Partial<Record<AgentId, AgentRun>> = {
  market, sector, equity, futures, options, commodity, forex, crypto,
  technical, quant, strategy, risk, monitoring,
};
