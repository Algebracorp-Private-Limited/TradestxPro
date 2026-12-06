// Options Agent opportunities: after a scan, the contracts to buy on each side (calls when bullish, puts
// when bearish) and defined-risk bullish / bearish strategies, kept only when conviction reaches the
// threshold, each with its Greeks translated into rupee profit and loss. Pure functions; unit tested in
// tests/agent-opportunities.test.ts.
//
// Conviction (0–100) measures how strong and agreed-upon a setup is. It is NOT a probability of profit:
// that is shown separately as the model's odds of finishing beyond breakeven.

import { filterStrategies, getStrategy, type View } from "../intelligence/strategy/registry.ts";
import { rankStrategies, type BuiltLeg, type Evaluation } from "../intelligence/strategy/evaluate.ts";
import type { ChainInput, LegIn } from "../intelligence/options/contract.ts";
import type { Provenance } from "../intelligence/core/types.ts";
import type { AgentChain, AgentLeg, Right, Style } from "./engine.ts";
import type { TradeMath } from "./payoff.ts";

import { IDEA_MIN_CONVICTION } from "./scanplan.ts";
import { RISK_FREE_RATE } from "../options/conventions.ts";

export { IDEA_MIN_CONVICTION };

const r0 = (v: number) => Math.round(v);
const r2 = (v: number) => Math.round(v * 100) / 100;
const inr = (v: number) => `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const signed = (v: number) => `${v >= 0 ? "+" : "−"}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;

// ------------------------------------------------------------------ Greeks → rupees
export type GreekLine = { greek: "delta" | "gamma" | "theta" | "vega"; value: number; rupees: string; meaning: string };
export type GreekPnl = {
  basis: string; // "per lot of 75" or "per unit"
  spot: number;
  movePts: number; // 1% of spot, in points
  lines: GreekLine[];
  /** Model P&L for common situations today, from the Greeks (Taylor approximation; a guide, not exact). */
  situations: { label: string; pnl: number }[];
};

/**
 * Translates net Greeks (already multiplied by quantity: per lot, or per unit when the lot size is
 * unknown) into rupee figures for a 1% move in the underlying, one day of time, and a 1-point IV change.
 * theta is per calendar day; vega per 1 IV point (the app's convention).
 */
export function greekPnl(g: { delta: number; gamma: number; theta: number; vega: number }, spot: number, basis: string, holdDays = 1): GreekPnl {
  const m = spot * 0.01;
  const up = g.delta * m + 0.5 * g.gamma * m * m;
  const down = -g.delta * m + 0.5 * g.gamma * m * m;
  const lines: GreekLine[] = [
    {
      greek: "delta", value: r2(g.delta), rupees: `${signed(g.delta * m)} for a 1% (${r2(m)}-point) rise; ${signed(-g.delta * m)} for a 1% fall`,
      meaning: g.delta > 0 ? "Gains when the underlying rises: a bullish position." : g.delta < 0 ? "Gains when the underlying falls: a bearish position." : "Roughly direction-neutral.",
    },
    {
      greek: "gamma", value: Math.round(g.gamma * 1e6) / 1e6, rupees: `${signed(0.5 * g.gamma * m * m)} extra on a 1% move either way; delta shifts by ${r2(g.gamma * m)} per 1%`,
      meaning: g.gamma > 0 ? "Long gamma: big moves help, profits accelerate in your favour and losses slow against you." : g.gamma < 0 ? "Short gamma: big moves hurt; losses accelerate if the underlying runs against you." : "Little gamma exposure.",
    },
    {
      greek: "theta", value: r2(g.theta), rupees: `${signed(g.theta)} per day${holdDays > 1 ? `, about ${signed(g.theta * holdDays)} over ${holdDays} days` : ""} if nothing else changes`,
      meaning: g.theta < 0 ? "Time decay costs you every day: the move has to come soon." : g.theta > 0 ? "Time decay pays you every day the underlying stays put." : "Little time decay.",
    },
    {
      greek: "vega", value: r2(g.vega), rupees: `${signed(g.vega)} if implied volatility rises 1 point; ${signed(-g.vega)} if it falls 1 point`,
      meaning: g.vega > 0 ? "Long volatility: an IV drop (for example after results or an event) hurts even if the price is unchanged." : g.vega < 0 ? "Short volatility: an IV spike hurts." : "Little volatility exposure.",
    },
  ];
  const situations = [
    { label: "Underlying +1% today", pnl: r0(up) },
    { label: "Underlying −1% today", pnl: r0(down) },
    { label: `Underlying flat for ${holdDays} day${holdDays > 1 ? "s" : ""}`, pnl: r0(g.theta * holdDays) },
    { label: "IV −2 points, price flat", pnl: r0(-2 * g.vega) },
  ];
  return { basis, spot: r2(spot), movePts: r2(m), lines, situations };
}

// ------------------------------------------------------------------ contract ideas (calls and puts)
export type ContractIdea = {
  symbol: string; style: Style; side: "bullish" | "bearish"; right: Right; strike: number; expiry: string; lotSize: number | null;
  premium: number; stopLoss: number | null; target1: number | null; target2: number | null; underlyingStop: number | null;
  conviction: number; source: "Claude + rules" | "rules";
  breakevenExpiry: number | null; maxLossPerLot: number | null; modelOdds: number | null;
  greekPnl: GreekPnl;
  analysis: string[]; greeksView: string[]; risks: string[]; invalidation: string | null; summary: string[];
  /** Spot and IV (percent) the idea was priced at: inputs for the engine's advanced Greeks. */
  spot?: number | null; ivPct?: number | null;
  /** Second-order Greeks from the Python quant engine, when it is enabled (lib/agent/advanced-greeks.ts). */
  advancedGreeks?: AdvancedGreeks | null;
};

/** Second-order Greeks for one lot (or one unit when the lot size is unknown), engine conventions:
 *  vanna, volga, zomma per IV point; charm, color, veta per day passing; speed per point of the underlying. */
export type AdvancedGreeks = { per: string; vanna: number; volga: number; charm: number; speed: number; zomma: number; color: number; veta: number; source: "python-quant-engine" };

export function contractIdea(inp: {
  symbol: string; style: Style; right: Right; strike: number; expiry: string; lotSize: number | null; premium: number;
  stopLoss: number | null; target1: number | null; target2: number | null; underlyingStop: number | null;
  conviction: number; tradeMath: TradeMath | null | undefined;
  claude?: { rationale: string[]; greeks_view: string[]; risks: string[]; invalidation: string } | null;
}): ContractIdea {
  const tm = inp.tradeMath ?? null;
  const lot = inp.lotSize ?? 1;
  const basis = inp.lotSize ? `per lot of ${inp.lotSize}` : "per unit";
  const g = tm?.greeks ?? { delta: 0, gamma: 0, theta: 0, vega: 0 };
  const hold = inp.style === "intraday" ? 1 : Math.max(1, Math.round(tm?.daysToExit ?? 3));
  return {
    symbol: inp.symbol, style: inp.style, side: inp.right === "CE" ? "bullish" : "bearish", right: inp.right, strike: inp.strike, expiry: inp.expiry, lotSize: inp.lotSize,
    premium: r2(inp.premium), stopLoss: inp.stopLoss, target1: inp.target1, target2: inp.target2, underlyingStop: inp.underlyingStop,
    conviction: inp.conviction, source: inp.claude ? "Claude + rules" : "rules",
    breakevenExpiry: tm?.breakevenExpiry ?? null, maxLossPerLot: tm ? tm.maxLoss : null, modelOdds: tm?.probProfitExpiry ?? null,
    greekPnl: greekPnl({ delta: g.delta * lot, gamma: g.gamma * lot, theta: g.theta * lot, vega: g.vega * lot }, tm?.spot ?? 0, basis, hold),
    analysis: inp.claude?.rationale ?? [], greeksView: inp.claude?.greeks_view ?? (tm ? Object.values(tm.explain).map((e) => e.here) : []),
    risks: inp.claude?.risks ?? [], invalidation: inp.claude?.invalidation ?? null, summary: tm?.summary ?? [],
    spot: tm?.spot ?? null, ivPct: tm?.iv ?? null,
  };
}

// ------------------------------------------------------------------ strategy ideas
export type StrategyIdea = {
  symbol: string; style: Style; side: "bullish" | "bearish"; id: string; name: string; view: View; expiry: string; lotSize: number | null;
  legs: { side: "BUY" | "SELL"; right: "CE" | "PE"; strike: number; premium: number; ratio: number }[];
  netPremium: number | null; // per lot; positive = debit paid
  maxProfit: number | null; maxLoss: number | null; breakevens: number[]; rewardRisk: number | null;
  rankScore: number; directional: number; conviction: number; source: "Claude + rules" | "rules";
  greekPnl: GreekPnl | null; costs: number | null; disclosures: string[];
  analysis: string[]; greeksView: string[]; risks: string[]; exitPlan: string | null;
};

const BULL: View[] = ["Bullish", "Mildly bullish"];
const BEAR: View[] = ["Bearish", "Mildly bearish"];

function toLegIn(l: AgentLeg | null): LegIn | null {
  if (!l) return null;
  const has = l.delta !== null && l.gamma !== null && l.theta !== null && l.vega !== null;
  return { ltp: l.ltp, bid: l.bid, ask: l.ask, oi: l.oi, oiChange: l.oiChange, volume: l.volume, iv: l.iv, delta: l.delta, gamma: l.gamma, theta: l.theta, vega: l.vega, greeksSource: has ? "broker" : null };
}

/** The agent's live chain in the strategy engine's format. */
export function toChainInput(ch: AgentChain, kind: "index" | "stock", prov: Provenance, now: Date): ChainInput {
  return { underlying: ch.underlying, kind, spot: ch.spot, expiry: ch.expiry, lotSize: ch.lotSize, rows: ch.rows.map((r) => ({ strike: r.strike, ce: toLegIn(r.ce), pe: toLegIn(r.pe) })), provenance: prov, now, r: RISK_FREE_RATE, q: 0 };
}

/** Strategy conviction: 60% the directional conviction of the underlying, 40% the strategy's own rank score
 * (view fit, reward:risk, liquidity, breakeven reach, volatility fit). */
export const strategyConviction = (directional: number, rankScore: number) => r0(0.6 * directional + 0.4 * rankScore);

/**
 * Defined-risk, multi-leg, single-expiry strategies for the side the underlying favours (bullish when the
 * bias score is positive, bearish when negative), ranked by the app's strategy engine. Returns the best
 * `top` with their rule-based conviction; the caller keeps those at or above the threshold and may have
 * Claude review them.
 */
export function strategyIdeas(ch: AgentChain, opts: { kind: "index" | "stock"; prov: Provenance; now: Date; score: number; directional: number; style: Style; maxRiskPerTrade: number; capital: number; top?: number }): StrategyIdea[] {
  if (opts.score === 0 || opts.directional <= 0) return [];
  const bullish = opts.score > 0;
  const views = bullish ? BULL : BEAR;
  const defs = filterStrategies({ definedRiskOnly: true, allowFutures: false, allowMultiExpiry: false }).filter((d) => d.legCount > 1 && views.includes(d.view));
  if (!defs.length) return [];
  const direction = Math.max(-1, Math.min(1, opts.score / 50));
  const ctx = { direction, regime: bullish ? "uptrend" : "downtrend", atr: null, flags: [] as string[] };
  const ranked = rankStrategies(defs, { near: toChainInput(ch, opts.kind, opts.prov, opts.now) }, ctx, { maxRiskPerTrade: opts.maxRiskPerTrade, capital: opts.capital }, { top: 40 });
  // Width/anchor presets of one structure are not different strategies: keep the best-scoring one of each.
  const seen = new Set<string>();
  const out: StrategyIdea[] = [];
  for (const e of ranked.ranked) {
    const structure = getStrategy(e.id)?.structure ?? e.name;
    if (seen.has(structure) || e.maxLoss === null || e.unlimitedLoss) continue;
    seen.add(structure);
    out.push(fromEvaluation(e, ch, bullish, opts));
    if (out.length >= (opts.top ?? 3)) break;
  }
  return out.sort((a, b) => b.conviction - a.conviction);
}

function fromEvaluation(e: Evaluation, ch: AgentChain, bullish: boolean, opts: { directional: number; style: Style; score: number }): StrategyIdea {
  const basis = ch.lotSize ? `per lot of ${ch.lotSize}` : "per unit";
  const hold = opts.style === "intraday" ? 1 : 3;
  const legs = e.legs.filter((l): l is BuiltLeg & { right: "CE" | "PE"; strike: number } => l.right !== "FUT" && l.strike !== null).map((l) => ({ side: l.side, right: l.right, strike: l.strike, premium: r2(l.premium), ratio: l.ratio }));
  const rank = e.score ?? 0;
  return {
    symbol: ch.underlying, style: opts.style, side: bullish ? "bullish" : "bearish", id: e.id, name: e.name, view: e.view, expiry: ch.expiry, lotSize: ch.lotSize, legs,
    netPremium: e.netPremium, maxProfit: e.maxProfit, maxLoss: e.maxLoss, breakevens: e.breakevens, rewardRisk: e.rewardRisk,
    rankScore: rank, directional: opts.directional, conviction: strategyConviction(opts.directional, rank), source: "rules",
    // netGreeks are already per lot (the strategy engine multiplies by the lot size).
    greekPnl: e.netGreeks ? greekPnl(e.netGreeks, ch.spot, basis, hold) : null,
    costs: e.costs?.total ?? null, disclosures: e.disclosures,
    analysis: e.reasons, greeksView: [], risks: [], exitPlan: null,
  };
}

/** Applies Claude's review to a strategy idea: a TAKE averages the rule conviction with Claude's confidence;
 * WAIT or AVOID removes the idea (conviction 0). */
export function withClaude(s: StrategyIdea, r: { verdict: "TAKE" | "WAIT" | "AVOID"; confidence: number; analysis: string[]; greeks_pnl: string[]; risks: string[]; exit_plan: string }): StrategyIdea {
  if (r.verdict !== "TAKE") return { ...s, conviction: 0, source: "Claude + rules", analysis: r.analysis, risks: r.risks };
  return { ...s, conviction: r0(0.5 * s.conviction + 0.5 * Math.max(0, Math.min(100, r.confidence))), source: "Claude + rules", analysis: r.analysis, greeksView: r.greeks_pnl, risks: r.risks, exitPlan: r.exit_plan };
}

export const fmtInr = inr;

// ------------------------------------------------------------------ Telegram text
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const f2 = (v: number | null | undefined) => (v === null || v === undefined ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: 2 }));

/** Joins lines into messages of at most `max` characters without splitting a line. */
export function chunkLines(lines: string[], max = 3900): string[] {
  const out: string[] = [];
  let cur = "";
  for (const raw of lines) {
    const line = raw.length > max ? raw.slice(0, max) : raw;
    if (cur && cur.length + 1 + line.length > max) {
      out.push(cur);
      cur = line;
    } else cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) out.push(cur);
  return out;
}

/** Digest section: calls, puts and strategies at or above the conviction threshold, with Greeks in rupees. */
/** At most this many contracts and strategies per side go into the Telegram digest. */
const DIGEST_PER_GROUP = 6;
/** The ideas the digest shows: per side, the top contracts and the top strategies by conviction. */
function digestSelection(rows: { ideas?: { contract: ContractIdea | null; strategies: StrategyIdea[] } }[]) {
  const contracts = rows.flatMap((r) => (r.ideas?.contract ? [r.ideas.contract] : [])).sort((a, b) => b.conviction - a.conviction);
  const strategies = rows.flatMap((r) => r.ideas?.strategies ?? []).sort((a, b) => b.conviction - a.conviction);
  const pick = <T extends { side: "bullish" | "bearish" }>(xs: T[], side: "bullish" | "bearish") => xs.filter((x) => x.side === side).slice(0, DIGEST_PER_GROUP);
  return {
    contracts: [...pick(contracts, "bullish"), ...pick(contracts, "bearish")],
    strategies: [...pick(strategies, "bullish"), ...pick(strategies, "bearish")],
  };
}
/** Identities of the ideas the digest actually shows (only those count as sent). */
export function digestIdeaKeys(rows: { ideas?: { contract: ContractIdea | null; strategies: StrategyIdea[] } }[]): string[] {
  const sel = digestSelection(rows);
  return [...sel.contracts.map(contractKey), ...sel.strategies.map(strategyKey)];
}

export function ideasDigest(rows: { ideas?: { contract: ContractIdea | null; strategies: StrategyIdea[] } }[]): string[] {
  const { contracts, strategies } = digestSelection(rows);
  if (!contracts.length && !strategies.length) return [`🎯 <i>No call, put or strategy reached conviction ${IDEA_MIN_CONVICTION} in this scan.</i>`];
  const out = [`🎯 <b>Conviction ${IDEA_MIN_CONVICTION}+ ideas</b> <i>(strength of the setup, not a win probability)</i>`];
  const greekLine = (g: { situations: { label: string; pnl: number }[] } | null) =>
    g ? `   ${g.situations.map((x) => `${esc(x.label)}: ${x.pnl >= 0 ? "+" : "−"}₹${Math.abs(x.pnl).toLocaleString("en-IN")}`).join(" · ")}` : "";
  for (const side of ["bullish", "bearish"] as const) {
    const cs = contracts.filter((c) => c.side === side);
    if (cs.length) {
      out.push(side === "bullish" ? "🟢 <b>Calls to buy</b>" : "🔴 <b>Puts to buy</b>");
      for (const c of cs) {
        out.push(`• <b>${esc(c.symbol)} ${c.strike} ${c.right}</b> ${esc(c.expiry)} · ${c.conviction} · ₹${f2(c.premium)} SL ${f2(c.stopLoss)} T1 ${f2(c.target1)}${c.maxLossPerLot ? ` · max loss ₹${c.maxLossPerLot.toLocaleString("en-IN")}/lot` : ""}`);
        const gl = greekLine(c.greekPnl);
        if (gl) out.push(gl);
      }
    }
    const ss = strategies.filter((x) => x.side === side);
    if (ss.length) {
      out.push(side === "bullish" ? "🟢 <b>Bullish strategies</b>" : "🔴 <b>Bearish strategies</b>");
      for (const x of ss) {
        const legs = x.legs.map((l) => `${l.side === "BUY" ? "+" : "−"}${l.ratio > 1 ? `${l.ratio}×` : ""}${l.strike}${l.right}`).join(" ");
        out.push(`• <b>${esc(x.symbol)} ${esc(x.name)}</b> ${esc(x.expiry)} · ${x.conviction} · ${esc(legs)} · max profit ${x.maxProfit !== null ? `₹${x.maxProfit.toLocaleString("en-IN")}` : "unlimited"}, max loss ₹${Math.abs(x.maxLoss ?? 0).toLocaleString("en-IN")}${x.breakevens.length ? ` · BE ${x.breakevens.map(f2).join(", ")}` : ""}`);
        const gl = greekLine(x.greekPnl);
        if (gl) out.push(gl);
      }
    }
  }
  out.push("<i>Details, Claude's analysis and every Greek in rupees: Options Agent page → Last scan.</i>");
  return out;
}


/** Rows whose ideas may still be sent: intraday ideas are dropped once the intraday cutoff has passed
 *  (a multi-batch scan can cross it after its early rows were analysed). */
export function sendableIdeas<T extends { error?: string | null; ideas?: unknown; style: Style }>(rows: T[], pastCutoff: boolean): T[] {
  return rows.filter((r) => !r.error && r.ideas && !(pastCutoff && r.style === "intraday"));
}

type IdeaRow = { ideas?: { contract: ContractIdea | null; strategies: StrategyIdea[] } };
/** Stable identities of a row's ideas: the contract (right, strike, expiry) and each strategy's structure and strikes. */
export function ideaKeys(r: IdeaRow): string[] {
  const c = r.ideas?.contract;
  return [...(c ? [contractKey(c)] : []), ...(r.ideas?.strategies ?? []).map(strategyKey)];
}
const contractKey = (c: ContractIdea) => `${c.symbol}|${c.style}|${c.right}${c.strike}@${c.expiry}`;
const strategyKey = (x: StrategyIdea) => `${x.symbol}|${x.style}|${x.id}@${x.expiry}:${x.legs.map((l) => `${l.side}${l.right}${l.strike}`).join(",")}`;
/** Rows with at least one idea not already sent within the repeat window (the same cooldown as signals). */
export function newIdeaRows<T extends IdeaRow>(rows: T[], sentIdeas: Record<string, number>, nowMs: number, repeatMs: number): T[] {
  return rows.filter((r) => ideaKeys(r).some((k) => !(nowMs - (sentIdeas[k] ?? -Infinity) < repeatMs)));
}
