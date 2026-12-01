import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "../../db";
import { LONG_HOLD_MIN_CONFIDENCE } from "./engine.ts";

// Claude research for the Equity Agent, in two steps:
//  1. research(): web search for the latest results, valuation, shareholding and news -> a short brief
//     with sources (cached 24 h per stock). Web search returns cited text, which structured output rejects,
//     so this step is free text.
//  2. reviewStock(): turns the brief + price analysis + draft plan into a structured verdict (no tools).

const model = () => process.env.AGENT_MODEL || process.env.AI_MODEL_ANTHROPIC || "claude-opus-5-5";
let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 }));
export const claudeConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

export type Source = { title: string; url: string };
export type Research = { symbol: string; at: string; brief: string; sources: Source[]; model: string; cached: boolean };

const RESEARCH_SYSTEM = `You are an equity research assistant for a retail investor in India considering BUYING an NSE-listed stock to hold for about 3 months (rarely up to 12 months).
Use web search to find CURRENT, verifiable information. Prefer exchange filings (NSE/BSE), the company's investor presentations, and reputable financial media.
Write a compact brief (under 350 words) with these headings:
Latest results: revenue and net profit for the latest quarter vs a year ago (growth %), margin trend, management guidance.
Balance sheet: debt level / debt-to-equity, cash flow comments.
Valuation: P/E (and P/B for banks/NBFCs) vs the sector and the stock's own history.
Ownership: promoter holding and pledging, notable FII/DII changes.
News & catalysts: recent orders, approvals, regulatory or management events; upcoming results date.
Risks: the 2–4 most important.
State the date/period of each figure. If something cannot be found, say "not found" rather than guessing. Do not give a buy/sell recommendation in this brief.`;

async function cached(symbol: string): Promise<Research | null> {
  const sql = await db();
  const [r] = await sql<{ at: Date; brief: string; sources: Source[]; model: string }[]>`
    SELECT at, brief, sources, model FROM agent_stock_research WHERE symbol = ${symbol} AND at > now() - interval '24 hours'`;
  return r ? { symbol, at: r.at.toISOString(), brief: r.brief, sources: r.sources ?? [], model: r.model, cached: true } : null;
}

/** Web research brief for one stock (cached 24 hours). Throws on API errors. */
export async function research(symbol: string, name: string, sector: string | null, fresh = false): Promise<Research> {
  if (!fresh) {
    const hit = await cached(symbol);
    if (hit) return hit;
  }
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: `Research ${name} (NSE: ${symbol})${sector ? `, sector: ${sector}` : ""}. Today is ${new Date().toISOString().slice(0, 10)}.` }];
  let text = "";
  const sources = new Map<string, Source>();
  let served = model();
  for (let turn = 0; turn < 3; turn++) {
    const r = await anthropic().beta.messages.create(
      {
        model: model(),
        max_tokens: 8000,
        system: RESEARCH_SYSTEM,
        messages,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { timeout: 110_000 },
    );
    served = r.model;
    for (const b of r.content) {
      if (b.type === "text") {
        text += b.text;
        for (const c of b.citations ?? []) if ("url" in c && c.url) sources.set(c.url, { url: c.url, title: ("title" in c && c.title) || c.url });
      } else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const x of b.content) if (x.type === "web_search_result" && !sources.has(x.url)) sources.set(x.url, { url: x.url, title: x.title });
      }
    }
    if (r.stop_reason === "refusal") throw new Error("Claude declined to research this stock");
    if (r.stop_reason !== "pause_turn") break;
    // Server-side search loop paused: send the turn back and let it resume.
    messages.push({ role: "assistant", content: r.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });
  }
  const brief = text.trim() || "No research text returned.";
  const list = [...sources.values()].slice(0, 12);
  const sql = await db();
  await sql`INSERT INTO agent_stock_research (symbol, at, brief, sources, model) VALUES (${symbol}, now(), ${brief}, ${sql.json(list as never)}, ${served})
            ON CONFLICT (symbol) DO UPDATE SET at = now(), brief = EXCLUDED.brief, sources = EXCLUDED.sources, model = EXCLUDED.model`;
  return { symbol, at: new Date().toISOString(), brief, sources: list, model: served, cached: false };
}

const NUM_OR_NULL = { anyOf: [{ type: "number" }, { type: "null" }] };
const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["BUY", "WAIT", "AVOID"] },
    horizon: { type: "string", enum: ["3m", "12m"] },
    confidence: { type: "integer" },
    headline: { type: "string" },
    fundamentals: {
      type: "object",
      properties: {
        growth: { type: "string" }, profitability: { type: "string" }, balance_sheet: { type: "string" },
        valuation: { type: "string" }, ownership: { type: "string" },
      },
      required: ["growth", "profitability", "balance_sheet", "valuation", "ownership"],
      additionalProperties: false,
    },
    rationale: { type: "array", items: { type: "string" } },
    catalysts: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "string" } },
    entry_low: NUM_OR_NULL, entry_high: NUM_OR_NULL, stop_loss: NUM_OR_NULL, target1: NUM_OR_NULL, target2: NUM_OR_NULL,
    invalidation: { type: "string" },
    beginner_notes: { type: "array", items: { type: "string" } },
  },
  required: ["verdict", "horizon", "confidence", "headline", "fundamentals", "rationale", "catalysts", "risks", "entry_low", "entry_high", "stop_loss", "target1", "target2", "invalidation", "beginner_notes"],
  additionalProperties: false,
};

const VERDICT_SYSTEM = `You are an experienced Indian equity investor advising ONE retail investor who buys stocks (delivery, no leverage, no shorting) to hold about 3 months. A 12-month hold is allowed ONLY if your confidence is ${LONG_HOLD_MIN_CONFIDENCE} or more AND the business quality and long-term trend clearly justify it.
You receive: price-based metrics and score, a rule-based draft plan, and a web research brief with sources.
Decide BUY / WAIT / AVOID. Prefer WAIT when the price is stretched, results are due within days, or fundamentals and price disagree. AVOID weak or deteriorating businesses, heavy promoter pledging, governance issues, or long-term downtrends.
If BUY, you may adjust levels but keep stop_loss < entry_low <= entry_high < target1 < target2, with the stop 5–12% below entry for 3 months (up to 18% for 12 months).
confidence: 0–100, honest; most good setups are 60–80; reserve 90+ for exceptional cases.
fundamentals: one short sentence each, with numbers and periods from the brief; say "not found" when missing.
beginner_notes: 3–5 plain sentences teaching a beginner what matters most for THIS stock.
Never invent figures that are not in the inputs.`;

export type StockVerdict = {
  verdict: "BUY" | "WAIT" | "AVOID"; horizon: "3m" | "12m"; confidence: number; headline: string;
  fundamentals: { growth: string; profitability: string; balance_sheet: string; valuation: string; ownership: string };
  rationale: string[]; catalysts: string[]; risks: string[];
  entry_low: number | null; entry_high: number | null; stop_loss: number | null; target1: number | null; target2: number | null;
  invalidation: string; beginner_notes: string[]; model: string;
};

export async function reviewStock(payload: unknown): Promise<StockVerdict> {
  const r = await anthropic().beta.messages.create(
    {
      model: model(),
      max_tokens: 16000,
      system: VERDICT_SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(payload) }],
      output_config: { format: { type: "json_schema", schema: VERDICT_SCHEMA }, effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    },
    { timeout: 90_000 },
  );
  if (r.stop_reason === "refusal") throw new Error("Claude declined this request");
  if (r.stop_reason === "max_tokens") throw new Error("Claude's response was truncated");
  const out = JSON.parse(r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("")) as StockVerdict;
  out.model = r.model;
  // House rules enforced in code, not only in the prompt.
  if (out.horizon === "12m" && (out.verdict !== "BUY" || out.confidence < LONG_HOLD_MIN_CONFIDENCE)) {
    out.horizon = "3m";
    out.risks.unshift(`12-month hold not allowed below confidence ${LONG_HOLD_MIN_CONFIDENCE}: kept to 3 months.`);
  }
  if (out.verdict === "BUY") {
    const v = [out.stop_loss, out.entry_low, out.entry_high, out.target1, out.target2];
    if (v.some((x) => x === null) || !(v[0]! < v[1]! && v[1]! <= v[2]! && v[2]! < v[3]! && v[3]! <= v[4]!)) {
      out.verdict = "WAIT";
      out.risks.unshift("Claude's price levels were inconsistent, so the agent downgraded this to WAIT. Use the rule-based plan as a reference only.");
    }
  }
  return out;
}

export function llmError(e: unknown): string {
  if (!claudeConfigured()) return "ANTHROPIC_API_KEY is not set: showing the price analysis only.";
  if (e instanceof Anthropic.AuthenticationError) return "Invalid ANTHROPIC_API_KEY.";
  if (e instanceof Anthropic.RateLimitError) return "Claude is rate limited; try again in a minute.";
  if (e instanceof Anthropic.APIConnectionError) return "Could not reach Claude (network or timeout).";
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ""}: ${e.message}`.trim();
  return `Claude review failed: ${(e as Error).message}`;
}
