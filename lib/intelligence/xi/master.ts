/**
 * Verification and Master agents (XI.04). Verification reads every other finding: it detects contradictions between
 * directional agents, data that is stale, synthetic or from different sessions, and agents that failed. The Master
 * agent consolidates the findings into a research view by counting agreeing agents. A count of agents is reported
 * as a count, never as a probability, and the view is research only.
 */
import type { Provenance } from "../core/types.ts";
import { AGENTS, agentDef } from "./registry.ts";
import type { AgentFinding, AgentId, MasterDecision, MasterView } from "./types.ts";

/** Agents whose stance is about the instrument itself; a contradiction among them blocks a view. */
export const ASSET_LEVEL: AgentId[] = ["technical", "equity", "futures", "commodity", "forex", "crypto"];
/** Agents whose stance is about the backdrop; disagreeing with it is a warning, not a blocker. */
export const BACKDROP: AgentId[] = ["market", "sector"];
/** A view needs at least this many independent directional agents with real data. */
export const MIN_DIRECTIONAL = 2;

const DIRECTIONAL = new Set(AGENTS.filter((a) => a.directional).map((a) => a.id));
const name = (id: AgentId) => agentDef(id).name;
const day = (p: Provenance) => p.exchangeTime?.slice(0, 10) ?? null;

/**
 * `loaded` is every source the shared context loaded during the run, whether or not the agent that asked for it
 * finished: a source is checked even when its agent failed or timed out.
 */
export function verify(findings: AgentFinding[], loaded: Provenance[] = []): Omit<AgentFinding, "durationMs"> {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const directional = findings.filter((f) => f.status === "ok" && f.stance && DIRECTIONAL.has(f.agent));
  const asset = directional.filter((f) => ASSET_LEVEL.includes(f.agent));
  const bull = asset.filter((f) => f.stance === "bullish"), bear = asset.filter((f) => f.stance === "bearish");
  if (bull.length && bear.length) {
    blocking.push(`Agents on the instrument contradict each other: ${bull.map((f) => name(f.agent)).join(", ")} bullish; ${bear.map((f) => name(f.agent)).join(", ")} bearish.`);
  }
  const assetView = bull.length && !bear.length ? "bullish" : bear.length && !bull.length ? "bearish" : null;
  if (assetView) {
    for (const f of directional.filter((x) => BACKDROP.includes(x.agent))) {
      if (f.stance !== "neutral" && f.stance !== assetView) warnings.push(`${name(f.agent)} is ${f.stance} while the instrument reads ${assetView}: the view runs against the backdrop.`);
    }
  }
  // Every source behind the findings, once.
  const sources = new Map<string, Provenance>();
  for (const p of [...loaded, ...findings.flatMap((f) => f.provenance)]) sources.set(`${p.source}|${p.exchangeTime}|${p.validation}|${p.freshness}`, p);
  for (const p of sources.values()) {
    if (p.entitlement === "synthetic" || p.source === "synthetic") blocking.push(`Synthetic data (${p.source}) must not drive research.`);
    else if (p.validation === "invalid") blocking.push(`Data from ${p.source} failed validation${p.missing.length ? ` (${p.missing.join(", ")})` : ""}.`);
    else if (p.freshness === "stale") blocking.push(`Stale data from ${p.source}${p.exchangeTime ? ` (as of ${p.exchangeTime.slice(0, 10)})` : ""}.`);
    else if (p.freshness === "unknown") warnings.push(`The freshness of ${p.source} is unknown${p.notes?.length ? ` (${p.notes.join("; ")})` : ""}.`);
  }
  const days = [...new Set([...sources.values()].map(day).filter((d): d is string => !!d))].sort();
  if (days.length > 1) warnings.push(`The findings use data from different sessions (${days.join(", ")}).`);
  if ([...sources.values()].some((p) => p.freshness === "eod")) warnings.push("End-of-day data: research for the next session, not an intraday entry.");
  for (const f of findings.filter((x) => x.status === "error")) warnings.push(`${name(f.agent)} failed: ${f.summary}`);
  const insufficient = findings.filter((x) => x.status === "insufficient_data").map((x) => name(x.agent));
  if (insufficient.length) warnings.push(`Insufficient data: ${insufficient.join(", ")}.`);
  return {
    agent: "verification", status: "ok", stance: null,
    summary: blocking.length ? `${blocking.length} blocking issue(s) found.` : `${directional.length} directional finding(s) checked; no blocking issue.`,
    evidence: [
      { label: "Directional findings", value: directional.length, detail: directional.map((f) => `${name(f.agent)} ${f.stance}`).join(", ") || undefined },
      { label: "Data sources checked", value: sources.size },
    ],
    warnings, blocking, missing: [], provenance: [],
  };
}

export function consolidate(findings: AgentFinding[]): MasterDecision {
  const ver = findings.find((f) => f.agent === "verification");
  const risk = findings.find((f) => f.agent === "risk");
  const directional = findings.filter((f) => f.status === "ok" && f.stance && DIRECTIONAL.has(f.agent));
  const agreement = {
    bullish: directional.filter((f) => f.stance === "bullish").length,
    bearish: directional.filter((f) => f.stance === "bearish").length,
    neutral: directional.filter((f) => f.stance === "neutral").length,
    directional: directional.length,
  };
  const basis = directional.map((f) => `${name(f.agent)}: ${f.stance} — ${f.summary}`);
  const blockers = ver?.blocking ?? ["Verification did not run."];
  let view: MasterView;
  if (blockers.length) view = "no_decision";
  else if (agreement.directional < MIN_DIRECTIONAL) view = "no_decision";
  else if (agreement.bullish && agreement.bearish) view = "mixed";
  else if (agreement.bullish >= MIN_DIRECTIONAL && agreement.bullish >= agreement.neutral) view = "bullish";
  else if (agreement.bearish >= MIN_DIRECTIONAL && agreement.bearish >= agreement.neutral) view = "bearish";
  else view = "neutral";
  const reason =
    blockers.length ? "Verification found blocking issues, so no view is formed."
    : agreement.directional < MIN_DIRECTIONAL ? `Only ${agreement.directional} directional agent(s) had real data; at least ${MIN_DIRECTIONAL} are needed.`
    : view === "mixed" ? "Directional agents disagree."
    : `${Math.max(agreement.bullish, agreement.bearish, agreement.neutral)} of ${agreement.directional} directional agents agree.`;
  return {
    view, agreement, basis, blockers, riskVetoes: risk?.blocking ?? [], warnings: ver?.warnings ?? [], researchOnly: true,
    note: `${reason} Agreement is a count of agents, not a probability of profit. Research only: no order is placed and actionable plans stay behind ACTIONABLE_RECOMMENDATIONS.`,
  };
}

export function masterFinding(m: MasterDecision): Omit<AgentFinding, "durationMs"> {
  const label = m.view === "no_decision" ? "No decision" : m.view[0].toUpperCase() + m.view.slice(1);
  return {
    agent: "master", status: "ok", stance: m.view === "bullish" || m.view === "bearish" || m.view === "neutral" ? m.view : null,
    summary: `${label}. ${m.note.split(". ")[0]}.`,
    evidence: [{ label: "Agreement (bullish / bearish / neutral)", value: `${m.agreement.bullish} / ${m.agreement.bearish} / ${m.agreement.neutral}`, detail: `of ${m.agreement.directional} directional agents` }],
    warnings: m.riskVetoes.map((r) => `Risk: ${r}`), blocking: m.blockers, missing: [], provenance: [],
  };
}
