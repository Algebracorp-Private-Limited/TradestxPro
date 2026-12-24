import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { contractLevelsConsistent } from "./contract.ts";

// Claude review layer for the Options Agent: the rule engine computes the numbers, Claude
// sanity-checks the plan and explains it. Same call shape as lib/intelligence/ai-providers.

const NUM_OR_NULL = { anyOf: [{ type: "number" }, { type: "null" }] };

const RECO_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["TAKE", "WAIT", "AVOID"] },
    option_type: { type: "string", enum: ["CE", "PE", "NONE"] },
    strike: NUM_OR_NULL, entry_low: NUM_OR_NULL, entry_high: NUM_OR_NULL, stop_loss: NUM_OR_NULL,
    target1: NUM_OR_NULL, target2: NUM_OR_NULL, underlying_stop: NUM_OR_NULL,
    confidence: { type: "integer" },
    headline: { type: "string" },
    rationale: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "string" } },
    invalidation: { type: "string" },
    greeks_view: { type: "array", items: { type: "string" } },
  },
  required: ["verdict", "option_type", "strike", "entry_low", "entry_high", "stop_loss", "target1", "target2", "underlying_stop", "confidence", "headline", "rationale", "risks", "invalidation", "greeks_view"],
  additionalProperties: false,
};

const MONITOR_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["HOLD", "TRAIL_SL", "BOOK_PARTIAL", "EXIT"] },
    new_stop_loss: NUM_OR_NULL,
    urgency: { type: "string", enum: ["low", "medium", "high"] },
    headline: { type: "string" },
    rationale: { type: "array", items: { type: "string" } },
  },
  required: ["action", "new_stop_loss", "urgency", "headline", "rationale"],
  additionalProperties: false,
};

const RECO_SYSTEM = `You are an experienced Indian F&O options trader reviewing a trade plan for a single retail OPTION BUYER (no selling, no spreads) on NSE/BSE. You receive option-chain analytics (OI, change in OI, PCR, max pain, IV, Greeks), spot technicals, a rule-engine draft plan, and plan.tradeMath (breakevens, theta to exit, vega exposure, P&L attribution).

Your job:
- Decide TAKE / WAIT / AVOID. Prefer WAIT when signals conflict, IV is very high relative to the expected move, the premium is mostly time value close to expiry, or spot sits right under/over a large OI wall.
- If TAKE, you may adjust strike, entry zone, stop loss and targets, but keep stop_loss < entry_low < target1 < target2, keep the entry zone close to the strike's current premium, and only use strikes that exist in chain_near_atm. Respect the style: intraday exits the same day; positional holds 1-5 trading days.
- greeks_view: 3-5 short sentences for a retail trader on how delta, gamma, theta and vega will help or hurt THIS trade. Say which Greek is the main risk and what must happen (how far, how fast) for the trade to beat theta.
- Be concrete and brief: each rationale/risk item is one short sentence with numbers.
- Never invent data that is not in the input. If something is missing, say so in risks.
Premiums are in rupees per unit; underlying levels are index/stock points.`;

const MONITOR_SYSTEM = `You are monitoring an OPEN long option position (the user bought it) for a retail trader in India. You receive the position, live premium and spot, P&L, rule-based alerts, and current chain/technical context. Recommend HOLD, TRAIL_SL (give new_stop_loss, never below the current stop), BOOK_PARTIAL or EXIT. Protecting capital beats squeezing the last rupee: if the original thesis is invalidated, say EXIT. Be brief and concrete; each rationale item is one short sentence with numbers. Do not invent data.`;

const STRATEGY_SCHEMA = {
  type: "object",
  properties: {
    reviews: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          verdict: { type: "string", enum: ["TAKE", "WAIT", "AVOID"] },
          confidence: { type: "integer" },
          analysis: { type: "array", items: { type: "string" } },
          greeks_pnl: { type: "array", items: { type: "string" } },
          risks: { type: "array", items: { type: "string" } },
          exit_plan: { type: "string" },
        },
        required: ["id", "verdict", "confidence", "analysis", "greeks_pnl", "risks", "exit_plan"],
        additionalProperties: false,
      },
    },
  },
  required: ["reviews"],
  additionalProperties: false,
};

const STRATEGY_SYSTEM = `You are an experienced Indian F&O options trader reviewing DEFINED-RISK option strategies (spreads, butterflies and similar; no naked selling) for one underlying on NSE/BSE, for a retail trader who wants to understand them. You receive the underlying's chain analytics and technicals, the rule engine's bias, and for each strategy: legs, net premium, maximum profit and loss, breakevens, reward:risk, a rank score and the net Greeks already translated into rupees (greekPnl).

For each strategy, return:
- verdict TAKE / WAIT / AVOID and confidence 0-100. Prefer WAIT when signals conflict, a breakeven is far beyond the expected move, a leg is illiquid, or the reward does not justify the maximum loss.
- analysis: 3-5 short sentences: why this structure fits (or not) the current view, what has to happen for it to reach maximum profit, and how it compares with simply buying the call/put.
- greeks_pnl: 4 short sentences, one each for delta, gamma, theta and vega, each stating its rupee effect from greekPnl (use those numbers, do not recompute differently) and whether it helps or hurts this position.
- risks: 2-4 short sentences with numbers (maximum loss, margin for short legs, early assignment is not possible on European index options but stock options settle physically, liquidity).
- exit_plan: one sentence: when to book profit and when to exit at a loss, in rupees per lot or underlying levels.
Use only the numbers in the input; if something is missing, say so in risks. Rupees per lot unless the input says per unit.`;

export type ClaudeStrategyReview = { id: string; verdict: "TAKE" | "WAIT" | "AVOID"; confidence: number; analysis: string[]; greeks_pnl: string[]; risks: string[]; exit_plan: string };

export function reviewStrategies(context: unknown) {
  return safe(async () => (await ask<{ reviews: ClaudeStrategyReview[] }>(STRATEGY_SYSTEM, { task: "Review these option strategies", ...(context as object) }, STRATEGY_SCHEMA)).reviews);
}

export type ClaudeReco = {
  verdict: "TAKE" | "WAIT" | "AVOID"; option_type: "CE" | "PE" | "NONE"; strike: number | null; entry_low: number | null; entry_high: number | null;
  stop_loss: number | null; target1: number | null; target2: number | null; underlying_stop: number | null; confidence: number;
  headline: string; rationale: string[]; risks: string[]; invalidation: string; greeks_view: string[]; model?: string;
};
export type ClaudeMonitor = { action: "HOLD" | "TRAIL_SL" | "BOOK_PARTIAL" | "EXIT"; new_stop_loss: number | null; urgency: string; headline: string; rationale: string[]; model?: string; at?: string };
export type LlmError = { error: string };

const CONTRACT_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["TAKE", "WAIT", "AVOID"] },
    confidence: { type: "integer" },
    headline: { type: "string" },
    entry_low: NUM_OR_NULL, entry_high: NUM_OR_NULL, stop_loss: NUM_OR_NULL, target1: NUM_OR_NULL, target2: NUM_OR_NULL, underlying_stop: NUM_OR_NULL,
    rationale: { type: "array", items: { type: "string" } },
    greeks_view: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "string" } },
    invalidation: { type: "string" },
    better_alternative: { type: "string" },
  },
  required: ["verdict", "confidence", "headline", "entry_low", "entry_high", "stop_loss", "target1", "target2", "underlying_stop", "rationale", "greeks_view", "risks", "invalidation", "better_alternative"],
  additionalProperties: false,
};

const CONTRACT_SYSTEM = `You are an experienced Indian F&O options trader reviewing ONE option position a retail trader has chosen on NSE/BSE: either BUYING (long) or SELLING (short, writing) a single call or put. You receive the contract, the side, the rule engine's levels (entry, stop loss, targets in premium rupees per unit; underlying stop in points), its direction verdict and bias score, option-chain analytics (OI walls, PCR, max pain, IV), spot technicals, and the trade maths for the chosen side (Greeks already signed for the side, breakevens, model probability of profit, P&L scenarios).

Decide TAKE / WAIT / AVOID for THIS side of THIS contract:
- For a BUY: prefer WAIT/AVOID when IV is high relative to the expected move, the premium is mostly time value near expiry, or spot sits right at an OI wall against the trade.
- For a SELL: prefer WAIT/AVOID before events, when the strike is inside the expected move, when the trend runs toward the strike, or when the premium is too small for the risk. Remember a sold call has unlimited risk and selling needs margin.
- If TAKE, you may adjust the levels. For a BUY keep stop_loss < entry_low <= entry_high < target1 <= target2. For a SELL the stop is ABOVE the entry and targets are BELOW it: target2 <= target1 < entry_low <= entry_high < stop_loss. Keep the entry close to the current premium.
- greeks_view: 3-5 short sentences on how delta, gamma, theta and vega help or hurt this side, in rupees per lot where the input allows.
- better_alternative: one sentence naming a better side or strike from the input if there is one, else "".
- Be concrete and brief, one short sentence per item, with numbers. Never invent data that is not in the input.`;

export type ClaudeContractReview = {
  verdict: "TAKE" | "WAIT" | "AVOID"; confidence: number; headline: string;
  entry_low: number | null; entry_high: number | null; stop_loss: number | null; target1: number | null; target2: number | null; underlying_stop: number | null;
  rationale: string[]; greeks_view: string[]; risks: string[]; invalidation: string; better_alternative: string; model: string;
};

/** Claude's review of one contract and side (on request). Inconsistent levels downgrade a TAKE to WAIT. */
export function reviewContract(context: { side: "BUY" | "SELL" } & Record<string, unknown>) {
  return safe(async () => {
    const out = await ask<ClaudeContractReview>(CONTRACT_SYSTEM, { task: `Review this ${context.side === "BUY" ? "option purchase" : "option sale (short)"}`, ...context }, CONTRACT_SCHEMA);
    out.confidence = Math.max(0, Math.min(100, Math.round(out.confidence)));
    if (out.verdict === "TAKE" && !contractLevelsConsistent(out, context.side)) {
      out.verdict = "WAIT";
      out.risks.unshift("Claude's levels were inconsistent for this side, so the agent downgraded this to WAIT. Use the rule-engine levels as the reference.");
    }
    return out;
  });
}

export const claudeConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);
const model = () => process.env.AGENT_MODEL || process.env.AI_MODEL_ANTHROPIC || "claude-opus-5-5";
/** The model the agent asks (recorded with archived recommendations, XI.20). */
export const agentModel = model;

let client: Anthropic | null = null;

async function ask<T>(system: string, payload: unknown, schema: Record<string, unknown>): Promise<T & { model: string }> {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const r = await client.beta.messages.create(
    {
      model: model(),
      max_tokens: 16000,
      system,
      messages: [{ role: "user", content: JSON.stringify(payload) }],
      output_config: { format: { type: "json_schema", schema }, effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    },
    { timeout: 50_000 },
  );
  if (r.stop_reason === "refusal") throw new Error("Claude declined this request");
  if (r.stop_reason === "max_tokens") throw new Error("Claude's response was truncated");
  const text = r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return { ...(JSON.parse(text) as T), model: r.model };
}

async function safe<T>(fn: () => Promise<T>): Promise<T | LlmError> {
  if (!claudeConfigured()) return { error: "ANTHROPIC_API_KEY is not set: showing the rule engine only." };
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { error: "Invalid ANTHROPIC_API_KEY." };
    if (e instanceof Anthropic.RateLimitError) return { error: "Claude is rate limited; try again in a minute." };
    if (e instanceof Anthropic.APIConnectionError) return { error: "Could not reach Claude (network or timeout)." };
    if (e instanceof Anthropic.APIError) return { error: `Claude API error ${e.status ?? ""}: ${e.message}`.trim() };
    return { error: `Claude review failed: ${(e as Error).message}` };
  }
}

export function reviewPlan(plan: unknown, chainNearAtm: unknown) {
  return safe(async () => {
    const out = await ask<ClaudeReco>(RECO_SYSTEM, { task: "Review this option-buying plan", plan, chain_near_atm: chainNearAtm }, RECO_SCHEMA);
    if (out.verdict === "TAKE") {
      const v = [out.stop_loss, out.entry_low, out.target1, out.target2];
      if (v.some((x) => x === null) || !(v[0]! < v[1]! && v[1]! < v[2]! && v[2]! <= v[3]!)) {
        out.verdict = "WAIT";
        out.risks.unshift("Claude's levels were inconsistent, so the agent downgraded this to WAIT. Use the rule-engine plan only as a reference.");
      }
    }
    return out;
  });
}

export function reviewPosition(context: { position: { stopLoss: number } & Record<string, unknown> } & Record<string, unknown>) {
  return safe(async () => {
    const out = await ask<ClaudeMonitor>(MONITOR_SYSTEM, context, MONITOR_SCHEMA);
    if (out.action === "TRAIL_SL" && out.new_stop_loss !== null) out.new_stop_loss = Math.max(out.new_stop_loss, context.position.stopLoss);
    out.at = new Date().toISOString();
    return out;
  });
}

export const isLlmError = (x: unknown): x is LlmError => Boolean(x && typeof x === "object" && "error" in x);
