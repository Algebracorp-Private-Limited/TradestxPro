// AI production acceptance (4.1A.4.10). Two modes; neither runs in CI and neither uses mocks.
//
//   report  Read-only summary of real usage in `ai_usage` (what production users actually triggered):
//           node --experimental-strip-types scripts/ai/acceptance.ts report --database-url <url> [--days 14] [--out file.json]
//
//   run     A paid sample: grounded equity explanations for the listed NSE symbols, built from the database's
//           end-of-day bars exactly as the Equity AI page builds them, one provider, no retries, under a hard cap.
//           Refuses to start without --max-usd and --confirm-paid. A call is skipped (not made) when its worst-case
//           cost would cross the cap.
//           node --experimental-strip-types scripts/ai/acceptance.ts run --database-url <url> --symbols TCS,INFY \
//             --max-usd 2 --confirm-paid [--out file.json]
//
// The database URL is passed explicitly (never read from the environment). The provider key comes from the usual
// ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY variables and is never printed.
import postgres from "postgres";
import { writeFileSync } from "node:fs";
import { inputTokenUpperBound, summarize, SpendCap, verdict, THRESHOLDS } from "../../lib/intelligence/ai-providers/acceptance.ts";
import { wireSchema } from "../../lib/intelligence/core/schema.ts";
import type { UsageRecord } from "../../lib/intelligence/ai-providers/types.ts";
import { AIClient } from "../../lib/intelligence/ai-providers/client.ts";
import { buildProviders, pricingFrom } from "../../lib/intelligence/ai-providers/config.ts";
import { dailyBars, resolveInstrument } from "../../lib/intelligence/market-data/data.ts";
import { analyzeEquity } from "../../lib/intelligence/equity/setup.ts";
import { applyEquityValidation } from "../../lib/intelligence/validation/plans.ts";
import { EQUITY_EXPLAIN, equityFacts, explainEquity } from "../../lib/intelligence/equity/explain.ts";

const args = process.argv.slice(2);
const mode = args[0];
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const url = opt("database-url");
if ((mode !== "report" && mode !== "run") || !url) {
  console.error("Usage: acceptance.ts report|run --database-url <url> [...]  (see the header of this file)");
  process.exit(2);
}
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const sql = postgres(url, { max: 1, ssl: local ? false : "require", prepare: false, onnotice: () => {} });
const out = opt("out");
const emit = (o: unknown) => { const s = JSON.stringify(o, null, 1); if (out) writeFileSync(out, s + "\n"); console.log(s); };

try {
  if (mode === "report") {
    const days = Math.min(400, Math.max(1, Number(opt("days") ?? 14)));
    const rows = await sql<{ at: Date; provider: string; model: string | null; prompt_id: string; prompt_version: string; input_tokens: number; output_tokens: number; cost_usd: number | null; latency_ms: number; outcome: string; error: string | null }[]>`
      SELECT at, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd::float AS cost_usd, latency_ms, outcome, error
        FROM ai_usage WHERE at >= now() - make_interval(days => ${days}) ORDER BY at`;
    const recs: UsageRecord[] = rows.map((r) => ({ at: r.at.toISOString(), userId: null, provider: r.provider as UsageRecord["provider"], model: r.model, promptId: r.prompt_id, promptVersion: r.prompt_version, inputTokens: r.input_tokens, outputTokens: r.output_tokens, costUsd: r.cost_usd, latencyMs: r.latency_ms, outcome: r.outcome as UsageRecord["outcome"], ...(r.error ? { error: r.error } : {}) }));
    const s = summarize(recs);
    emit({ mode, days, thresholds: THRESHOLDS, summary: s, verdict: verdict(s), note: "Measured from ai_usage; acceptance needs paid attempts on the current prompt versions." });
  } else {
    const maxUsd = Number(opt("max-usd"));
    if (!args.includes("--confirm-paid") || !(maxUsd > 0)) {
      console.error("A paid run needs --max-usd <agreed cap> and --confirm-paid. Agree the sample and the cap with the owner first.");
      process.exit(2);
    }
    const symbols = (opt("symbols") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9&-]{1,20}$/.test(s));
    if (!symbols.length || symbols.length > 200) { console.error("--symbols: 1 to 200 NSE symbols"); process.exit(2); }
    const provider = buildProviders()[0];
    if (!provider) { console.error("No AI provider key is configured."); process.exit(2); }
    const pricing = pricingFrom();
    const cap = new SpendCap(maxUsd);
    const usage: UsageRecord[] = [];
    const client = new AIClient({ providers: [provider], pricing, retries: 0, timeoutMs: 60_000, userPerMinute: 1000, globalPerMinute: 30, cacheTtlMs: 0, onUsage: (u) => usage.push(u) });
    const skipped: { symbol: string; reason: string }[] = [];
    for (const symbol of symbols) {
      const inst = await resolveInstrument(sql, `NSE:${symbol}`);
      if (!inst) { skipped.push({ symbol, reason: "unknown instrument" }); continue; }
      const bars = await dailyBars(sql, `NSE:${symbol}`, 400);
      const setup = applyEquityValidation(analyzeEquity({ symbol, name: inst.name, sector: inst.industry, bars: bars.value, provenance: bars.provenance, horizon: "swing", constraints: { capital: 500_000, maxRiskPerTrade: 5_000, maxCapitalPerTrade: 100_000, minRewardRisk: 1.5, minLiquidity: 5e7 } }), bars.provenance);
      // The exact request the client sends (one provider, retries: 0, so one paid call per symbol), bounded from above.
      const inTok = inputTokenUpperBound({ system: EQUITY_EXPLAIN.system, user: EQUITY_EXPLAIN.render(equityFacts(setup)), schema: wireSchema(EQUITY_EXPLAIN.schema) });
      const worst = SpendCap.worstCase(pricing, provider.model, inTok, EQUITY_EXPLAIN.maxTokens);
      if (!cap.reserve(worst)) { skipped.push({ symbol, reason: worst === null ? `no price for ${provider.model}` : "spending cap reached" }); continue; }
      const before = usage.length;
      await explainEquity(client, setup, null, true);
      const actual = usage.slice(before).reduce((a, u) => a + (u.costUsd ?? 0), 0);
      cap.settle(worst!, usage.slice(before).some((u) => u.costUsd === null && u.provider !== "fallback") ? null : actual);
    }
    const s = summarize(usage);
    emit({ mode, provider: provider.id, model: provider.model, prompt: `${EQUITY_EXPLAIN.id}@${EQUITY_EXPLAIN.version}`, sample: symbols, skipped, spend: cap.status, thresholds: THRESHOLDS, summary: s, verdict: verdict(s) });
  }
} finally {
  await sql.end();
}
