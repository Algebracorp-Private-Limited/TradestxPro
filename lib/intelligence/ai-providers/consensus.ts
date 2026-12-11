/**
 * Shared multi-AI consensus engine (Phase 4.1B B.29, the shared layer planned for 4.1G-O).
 *
 * The regular AIClient tries providers as a fallback chain: the first valid answer wins. Consensus needs the
 * opposite. Each configured provider answers on its own, through its own single-provider client:
 *   - every member receives the IDENTICAL rendered prompt (one validated snapshot, hashed and reported);
 *   - each answer passes the same schema validation and the same grounding check;
 *   - a member that fails, is rate-limited or is not configured ABSTAINS. The deterministic fallback is never
 *     counted as an AI opinion;
 *   - answers are compared, never merged: every member's answer is kept, disagreement is reported as such,
 *     and no averaged score, confidence or probability is produced.
 *
 * Only providers already configured by the server environment take part. Nothing here activates a provider;
 * the roster lists the spec's candidate providers with the reason each is or is not available.
 */
import { createHash } from "node:crypto";
import type { AIClient, AIResult } from "./client.ts";
import type { PromptTemplate } from "./prompts.ts";
import type { ProviderId } from "./types.ts";

export type ConsensusMember = { provider: ProviderId; model: string; client: AIClient };

export type MemberOutcome<T> = {
  provider: ProviderId;
  model: string | null;
  /** "answered" = a fresh or cached valid answer; "abstained" = no valid answer (the reason says why). */
  status: "answered" | "abstained";
  cached: boolean;
  value: T | null;
  reason: string | null;
  attempts: AIResult<T>["attempts"];
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
};

export type IndependentRun<T> = {
  promptId: string;
  promptVersion: string;
  /** SHA-256 of the rendered user message every member received. */
  snapshotHash: string;
  members: MemberOutcome<T>[];
};

export const snapshotHashOf = (prompt: PromptTemplate, vars: Record<string, unknown>) => createHash("sha256").update(prompt.render(vars)).digest("hex");

/**
 * Runs the same prompt on the same variables through every member, in parallel and independently. A member's
 * answer never sees another member's answer.
 */
export async function runIndependent<T>(members: readonly ConsensusMember[], args: {
  prompt: PromptTemplate; vars: Record<string, unknown>; userId: number | null; check?: (v: T) => string[]; fresh?: boolean;
}): Promise<IndependentRun<T>> {
  const snapshotHash = snapshotHashOf(args.prompt, args.vars);
  const ABSTAIN = Symbol("abstain");
  const outcomes = await Promise.all(members.map(async (m): Promise<MemberOutcome<T>> => {
    try {
      const r = await m.client.generate<T | typeof ABSTAIN>({
        prompt: args.prompt, vars: args.vars, userId: args.userId, fresh: args.fresh,
        fallback: () => ABSTAIN,
        check: args.check ? (v) => (v === ABSTAIN ? [] : args.check!(v as T)) : undefined,
      });
      const answered = r.source !== "fallback" && r.value !== ABSTAIN;
      return {
        provider: m.provider, model: r.model ?? m.model, status: answered ? "answered" : "abstained", cached: r.source === "cache",
        value: answered ? (r.value as T) : null, reason: answered ? null : r.fallbackReason ?? "no valid answer",
        attempts: r.attempts, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd,
      };
    } catch (e) {
      return { provider: m.provider, model: m.model, status: "abstained", cached: false, value: null, reason: e instanceof Error ? e.message : String(e), attempts: [], inputTokens: 0, outputTokens: 0, costUsd: null };
    }
  }));
  return { promptId: args.prompt.id, promptVersion: args.prompt.version, snapshotHash, members: outcomes };
}

export type Agreement = "unanimous" | "majority" | "split" | "single" | "none";

/**
 * Compares one categorical field across answering members. Counts only: no weighting, no averaging. One answer
 * is "single" (there is nothing to agree with), zero is "none".
 */
export function compareCategorical<T>(members: readonly MemberOutcome<T>[], pick: (v: T) => string) {
  const answered = members.filter((m) => m.status === "answered" && m.value !== null);
  const counts: Record<string, string[]> = {};
  for (const m of answered) (counts[pick(m.value as T)] ??= []).push(m.provider);
  const ranked = Object.entries(counts).sort((a, b) => b[1].length - a[1].length);
  const n = answered.length;
  const agreement: Agreement = n === 0 ? "none" : n === 1 ? "single" : ranked.length === 1 ? "unanimous" : ranked[0][1].length > n / 2 ? "majority" : "split";
  return { answered: n, abstained: members.length - n, agreement, counts: Object.fromEntries(ranked), dissent: agreement === "majority" ? ranked.slice(1).flatMap(([, p]) => p) : [] };
}

/** The spec's candidate providers (B.29 §3.4) and whether this server can use each. */
export const CONSENSUS_CANDIDATES = [
  { id: "anthropic", label: "Claude", adapter: true },
  { id: "openai", label: "OpenAI", adapter: true },
  { id: "gemini", label: "Gemini", adapter: true },
  { id: "deepseek", label: "DeepSeek", adapter: false },
  { id: "grok", label: "Grok", adapter: false },
  { id: "mistral", label: "Mistral", adapter: false },
] as const;

export type RosterEntry = { id: string; label: string; status: "configured" | "not-configured" | "no-adapter"; model: string | null; reason: string | null };

export function consensusRoster(status: readonly { id: string; configured: boolean; model: string | null; reason?: string }[]): RosterEntry[] {
  return CONSENSUS_CANDIDATES.map((c) => {
    if (!c.adapter) return { id: c.id, label: c.label, status: "no-adapter", model: null, reason: "no adapter built; activating a paid provider needs authorisation" };
    const s = status.find((x) => x.id === c.id);
    if (s?.configured) return { id: c.id, label: c.label, status: "configured", model: s.model, reason: null };
    return { id: c.id, label: c.label, status: "not-configured", model: null, reason: s?.reason ?? `not listed in AI_PROVIDERS` };
  });
}
