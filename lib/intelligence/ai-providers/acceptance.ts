// AI production acceptance (4.1A.4.10): measured figures from real usage records, never from mocks.
//
// Input is the `ai_usage` rows (one per provider attempt, plus cache and fallback rows). Output is what the
// acceptance document needs per provider/model/prompt version: calls, accepted, rejected and why, tokens, cost,
// latency and how often users got the fallback text. A paid run is bounded by a hard cap: a call is not made unless
// its worst-case cost still fits under the cap (a budget alert would only warn after the money is spent).
import type { Pricing, UsageRecord } from "./types.ts";

export type RejectionClass = "schema" | "grounding:numbers" | "grounding:certainty" | "grounding:status" | "grounding:topic" | "unparseable" | "provider-error" | "other";

/** Which check rejected an attempt, from the error text the client records. */
export function classifyRejection(u: Pick<UsageRecord, "outcome" | "error">): RejectionClass[] {
  if (u.outcome === "error") return ["provider-error"];
  if (u.outcome !== "invalid-output") return [];
  const e = u.error ?? "";
  const out = new Set<RejectionClass>();
  if (/numbers not in the verified facts/.test(e)) out.add("grounding:numbers");
  if (/forbidden certainty/.test(e)) out.add("grounding:certainty");
  if (/status upgraded/.test(e)) out.add("grounding:status");
  if (/unsupported claims/.test(e)) out.add("grounding:topic");
  if (/(^|; )\$[\w.[\]]*: /.test(e)) out.add("schema");
  if (/JSON|Unexpected token|no JSON|unparseable/i.test(e) && !out.size) out.add("unparseable");
  if (!out.size) out.add("other");
  return [...out];
}

export type Group = {
  provider: string; model: string | null; promptId: string; promptVersion: string;
  attempts: number; accepted: number; repaired: number; rejected: number; errors: number;
  rejections: Partial<Record<RejectionClass, number>>; sampleReasons: string[];
  inputTokens: number; outputTokens: number; costUsd: number; costUnknown: number; wastedUsd: number;
  latencyMs: { p50: number | null; p95: number | null; max: number | null };
  acceptanceRate: number | null;
};
export type AcceptanceSummary = {
  from: string | null; to: string | null; records: number;
  groups: Group[];
  /** Requests served by the deterministic fallback or the cache, per prompt. */
  fallback: Record<string, { count: number; reasons: Record<string, number> }>;
  cache: Record<string, number>;
  /** The version each prompt used most recently in the period: the cohort the verdict judges. */
  current: Record<string, string>;
  totals: { attempts: number; accepted: number; rejected: number; errors: number; costUsd: number; wastedUsd: number; acceptanceRate: number | null };
};

const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

export function summarize(records: UsageRecord[]): AcceptanceSummary {
  const groups = new Map<string, Group & { lat: number[] }>();
  const fallback: AcceptanceSummary["fallback"] = {};
  const cache: Record<string, number> = {};
  const latest: Record<string, { at: string; version: string }> = {};
  let from: string | null = null, to: string | null = null;
  for (const r of records) {
    if (!from || r.at < from) from = r.at;
    if (!to || r.at > to) to = r.at;
    const l = latest[r.promptId];
    if (!l || r.at >= l.at) latest[r.promptId] = { at: r.at, version: r.promptVersion };
    const pk = `${r.promptId}@${r.promptVersion}`;
    if (r.provider === "fallback") {
      const f = (fallback[pk] ??= { count: 0, reasons: {} });
      f.count++;
      const why = r.outcome === "fallback" ? (r.error ?? "all providers failed").replace(/\d+/g, "N").slice(0, 80) : r.outcome;
      f.reasons[why] = (f.reasons[why] ?? 0) + 1;
      continue;
    }
    if (r.provider === "cache") { cache[pk] = (cache[pk] ?? 0) + 1; continue; }
    const key = `${r.provider}|${r.model}|${pk}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { provider: r.provider, model: r.model, promptId: r.promptId, promptVersion: r.promptVersion, attempts: 0, accepted: 0, repaired: 0, rejected: 0, errors: 0, rejections: {}, sampleReasons: [], inputTokens: 0, outputTokens: 0, costUsd: 0, costUnknown: 0, wastedUsd: 0, latencyMs: { p50: null, p95: null, max: null }, acceptanceRate: null, lat: [] }));
    g.attempts++;
    g.inputTokens += r.inputTokens;
    g.outputTokens += r.outputTokens;
    if (r.costUsd === null) g.costUnknown++; else g.costUsd += r.costUsd;
    g.lat.push(r.latencyMs);
    if (r.outcome === "ok") { g.accepted++; if (r.error?.startsWith("repaired")) g.repaired++; }
    else if (r.outcome === "invalid-output") {
      g.rejected++;
      g.wastedUsd += r.costUsd ?? 0;
      for (const c of classifyRejection(r)) g.rejections[c] = (g.rejections[c] ?? 0) + 1;
      if (g.sampleReasons.length < 5 && r.error) g.sampleReasons.push(r.error.slice(0, 200));
    } else if (r.outcome === "error") { g.errors++; g.rejections["provider-error"] = (g.rejections["provider-error"] ?? 0) + 1; }
  }
  const out = [...groups.values()].map(({ lat, ...g }) => ({ ...g, costUsd: round(g.costUsd), wastedUsd: round(g.wastedUsd), latencyMs: { p50: pct(lat, 50), p95: pct(lat, 95), max: lat.length ? Math.max(...lat) : null }, acceptanceRate: g.attempts ? round(g.accepted / g.attempts, 4) : null }));
  const t = out.reduce((a, g) => ({ attempts: a.attempts + g.attempts, accepted: a.accepted + g.accepted, rejected: a.rejected + g.rejected, errors: a.errors + g.errors, costUsd: a.costUsd + g.costUsd, wastedUsd: a.wastedUsd + g.wastedUsd }), { attempts: 0, accepted: 0, rejected: 0, errors: 0, costUsd: 0, wastedUsd: 0 });
  const current = Object.fromEntries(Object.entries(latest).map(([id, l]) => [id, l.version]));
  return { from, to, records: records.length, groups: out.sort((a, b) => b.attempts - a.attempts), fallback, cache, current, totals: { ...t, costUsd: round(t.costUsd), wastedUsd: round(t.wastedUsd), acceptanceRate: t.attempts ? round(t.accepted / t.attempts, 4) : null } };
}
const round = (x: number, d = 6) => Math.round(x * 10 ** d) / 10 ** d;

/** Acceptance thresholds agreed for production (the run passes only when every one holds). */
export const THRESHOLDS = { minAttempts: 20, minAcceptanceRate: 0.9, maxFallbackShare: 0.1, maxP95LatencyMs: 30_000 } as const;
/**
 * The verdict judges each prompt's current version (the one it used most recently) on its own, so successes on an
 * older version can never approve a new one. Every threshold must hold for every current version.
 */
export function verdict(s: AcceptanceSummary): { pass: boolean; failures: string[] } {
  const failures: string[] = [];
  const cohorts = Object.entries(s.current);
  if (!cohorts.length) failures.push(`only 0 paid attempts; at least ${THRESHOLDS.minAttempts} needed`);
  for (const [promptId, version] of cohorts) {
    const pk = `${promptId}@${version}`;
    const gs = s.groups.filter((g) => g.promptId === promptId && g.promptVersion === version);
    const attempts = gs.reduce((a, g) => a + g.attempts, 0);
    const accepted = gs.reduce((a, g) => a + g.accepted, 0);
    if (attempts < THRESHOLDS.minAttempts) failures.push(`${pk}: only ${attempts} paid attempts; at least ${THRESHOLDS.minAttempts} needed`);
    if (attempts && accepted / attempts < THRESHOLDS.minAcceptanceRate) failures.push(`${pk}: acceptance ${((accepted / attempts) * 100).toFixed(1)}% < ${THRESHOLDS.minAcceptanceRate * 100}%`);
    // Served requests: answers accepted from a provider, answers from the cache (validated when first stored) and
    // the deterministic fallback text.
    const fb = s.fallback[pk]?.count ?? 0;
    const served = accepted + (s.cache[pk] ?? 0) + fb;
    if (served && fb / served > THRESHOLDS.maxFallbackShare) failures.push(`${pk}: fallback served ${fb} of ${served} requests`);
    for (const g of gs) if (g.latencyMs.p95 !== null && g.latencyMs.p95 > THRESHOLDS.maxP95LatencyMs) failures.push(`${pk} ${g.provider}/${g.model}: p95 latency ${g.latencyMs.p95} ms`);
  }
  return { pass: failures.length === 0, failures };
}

/** Allowance for provider-side text that is not in our request: chat templates and structured-output scaffolding. */
export const PROVIDER_OVERHEAD_TOKENS = 2_000;
const utf8 = new TextEncoder();
/**
 * An upper bound on the input tokens of one provider call, from the full request (system prompt, rendered user
 * message and the response schema, which some providers append to the prompt). Byte-level tokenisers never produce
 * more tokens than the text has UTF-8 bytes, so the byte count is a ceiling, not an estimate; the fixed allowance
 * covers provider scaffolding.
 */
export function inputTokenUpperBound(req: { system: string; user: string; schema: unknown }): number {
  const bytes = (x: string) => utf8.encode(x).length;
  return bytes(req.system) + bytes(req.user) + bytes(JSON.stringify(req.schema) ?? "") + PROVIDER_OVERHEAD_TOKENS;
}

/**
 * Hard spending cap for a paid acceptance run. `reserve` is called before each call with that call's worst-case cost
 * (the prompt's input estimate plus its full output allowance at the model's price); it refuses when the cap would be
 * crossed. `settle` replaces the reservation with the measured cost. An unknown price refuses the call.
 */
export class SpendCap {
  private spent = 0;
  private reserved = 0;
  readonly maxUsd: number;
  constructor(maxUsd: number) {
    if (!(maxUsd > 0)) throw new Error("a spending cap above zero is required");
    this.maxUsd = maxUsd;
  }
  static worstCase(pricing: Pricing, model: string, inputTokens: number, maxOutputTokens: number): number | null {
    const p = pricing[model];
    return p ? (inputTokens * p.input + maxOutputTokens * p.output) / 1e6 : null;
  }
  reserve(worstUsd: number | null): boolean {
    if (worstUsd === null || !(worstUsd >= 0)) return false;
    if (this.spent + this.reserved + worstUsd > this.maxUsd) return false;
    this.reserved += worstUsd;
    return true;
  }
  settle(reservedUsd: number, actualUsd: number | null) {
    this.reserved = Math.max(0, this.reserved - reservedUsd);
    this.spent += actualUsd ?? reservedUsd; // an unknown actual is charged at its worst case
  }
  get status() { return { maxUsd: this.maxUsd, spentUsd: round(this.spent), reservedUsd: round(this.reserved), remainingUsd: round(this.maxUsd - this.spent - this.reserved) }; }
}
