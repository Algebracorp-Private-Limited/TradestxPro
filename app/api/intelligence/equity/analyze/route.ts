import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { dailyBars, resolveInstrument } from "@/lib/intelligence/market-data/data";
import { analyzeEquity, type Horizon } from "@/lib/intelligence/equity/setup";
import { EQUITY_EXPLAIN, explainEquity } from "@/lib/intelligence/equity/explain";
import { HORIZONS } from "@/lib/intelligence/market-scan/config";
import { recordAnalysis } from "@/lib/intelligence/audit/store";
import { requireFlag, symbolParam, rateLimit } from "@/lib/intelligence/http";
import { intelligenceAI } from "@/lib/intelligence/server";
import { gate, present, presentQuant } from "@/lib/intelligence/present";
import { applyEquityValidation } from "@/lib/intelligence/validation/plans";
import { equityQuantEvidence } from "@/lib/intelligence/equity/quant-evidence";
import { router } from "@/lib/quant/router";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const num = (v: string | null, d: number, lo: number, hi: number) => {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/** Equity setup for one NSE stock: deterministic plan + (optional) grounded AI explanation. */
export const GET = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("equity", user.id);
  if (limited) return limited;
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const p = new URL(req.url).searchParams;
  const symbol = symbolParam(p.get("symbol"));
  if (!symbol) return fail("symbol is required");
  const horizon = (HORIZONS as string[]).includes(p.get("horizon") ?? "") ? (p.get("horizon") as Horizon) : "swing";
  const sql = await db();
  const inst = await resolveInstrument(sql, `NSE:${symbol}`);
  if (!inst) return fail("Unknown NSE equity.", 404);
  const bars = await dailyBars(sql, `NSE:${symbol}`, 400);
  const capital = num(p.get("capital"), 500_000, 1_000, 1e10);
  // Engine evidence (4.1A.4.5): additive and bounded in time. The regime classifier uses the statistical part only
  // when the owner has approved "regime.statistical" for primary use; otherwise every figure is computed as before.
  const rt = router();
  const bench = await dailyBars(sql, "NSEIDX:NIFTY 50", 400).catch(() => null);
  const quant = await equityQuantEvidence(rt, `NSE:${symbol}`, bars.value, bench?.value ?? []);
  const v = quant.volatility;
  const statistical = rt.decide("regime.statistical").engine === "python" && v.available
    ? { turbulentProbability: v.markovState === "turbulent" ? v.markovProbability : v.markovProbability === null ? null : 1 - v.markovProbability, garchRatioToLongRun: v.garchNextAnnualPct && v.garchLongRunAnnualPct ? v.garchNextAnnualPct / v.garchLongRunAnnualPct : null, periodsSinceChangePoint: v.periodsSinceChangePoint }
    : null;
  const setup = applyEquityValidation(analyzeEquity({
    symbol, name: inst.name, sector: inst.industry, bars: bars.value, provenance: bars.provenance, horizon, statistical,
    constraints: { capital, maxRiskPerTrade: num(p.get("maxRisk"), 5_000, 1, capital), maxCapitalPerTrade: num(p.get("maxCapital"), 100_000, 100, capital), minRewardRisk: num(p.get("minRR"), 1.5, 0.5, 10), minLiquidity: num(p.get("minLiquidity"), 5e7, 0, 1e11) },
  }), bars.provenance);
  const g = gate();
  // Pattern levels in the engine evidence are plan levels: gated like the setup's own (presentQuant).
  const shownQuant = presentQuant(quant, g);
  let explanation = null;
  if (p.get("explain") === "1" && g.actionable) {
    const r = await explainEquity(intelligenceAI(), setup, user.id, p.get("fresh") === "1", quant);
    explanation = { ...r.value, source: r.source, model: r.model, prompt: `${r.promptId}@${r.promptVersion}`, fallbackReason: r.fallbackReason ?? null };
  }
  const analysisId = await recordAnalysis(sql, { userId: user.id, kind: "equity", target: `NSE:${symbol}`, versions: { engine: "equity.setup", engineVersion: "1", dataVersion: bars.provenance.exchangeTime ?? "none", promptId: explanation ? "equity.explain" : undefined, promptVersion: explanation ? EQUITY_EXPLAIN.version : undefined }, input: { horizon, provenance: bars.provenance }, output: { setup, explanation, quant: shownQuant } }).catch(() => null);
  return json({ ok: true, analysisId, provenance: bars.provenance, quant: shownQuant, setup: present({ ...setup, explanation } as unknown as Record<string, unknown>, g) });
});
