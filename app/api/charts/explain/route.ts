import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { analyzeEquity, type Horizon } from "@/lib/intelligence/equity/setup";
import { requireFlag, rateLimit } from "@/lib/intelligence/http";
import { dailyBars, resolveInstrument } from "@/lib/intelligence/market-data/data";
import { HORIZONS } from "@/lib/intelligence/market-scan/config";
import { gate, RESTRICTED_NOTICE } from "@/lib/intelligence/present";
import { intelligenceAI } from "@/lib/intelligence/server";
import { deterministicExplain, explainChart, type ExplainInput } from "@/lib/intelligence/equity/chart-explain";
import { movement, priceRanges, RANGE_NOTE } from "@/lib/xchart-pro/explain";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ID = /^(NSE:[A-Z0-9&.-]{1,30}|NSEIDX:[A-Z0-9 &.-]{2,40})$/;

/**
 * The explanation under the XChart for an NSE stock or index (stored end-of-day bars, completed sessions only):
 * movement, trend, the equity setup engine's entry, stop and targets (withheld when actionable output is off) and
 * historical-volatility ranges with their observed coverage. `ai=1` asks the AI to word the same facts, once per
 * explicit click (rate-limited and cached); otherwise, or when the AI is unavailable, the text is deterministic.
 */
export const GET = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("tradevision", user.id);
  if (limited) return limited;
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const p = new URL(req.url).searchParams;
  const id = (p.get("symbol") ?? "").toUpperCase();
  if (!ID.test(id)) return fail("An NSE stock (NSE:SYMBOL) or index (NSEIDX:NAME) is required.");
  const horizon = (HORIZONS as string[]).includes(p.get("horizon") ?? "") ? (p.get("horizon") as Horizon) : "swing";
  const sql = await db();
  const inst = await resolveInstrument(sql, id);
  if (!inst) return fail("Unknown NSE stock or index.", 404);
  const raw = await dailyBars(sql, id, 1000);
  // Completed sessions only, with the chart's cutoff: a session's candle counts from the next UTC day.
  const b = raw.value.slice(0, completedCount(raw.value.map((x) => x.t), "1D", Math.floor(Date.now() / 1000)));
  if (b.length < 60) return json({ ok: true, symbol: id, insufficient: ["at least 60 completed daily bars"], provenance: raw.provenance });
  const g = gate();
  const setup = analyzeEquity({ symbol: inst.symbol, name: inst.name, sector: inst.industry, bars: b, provenance: raw.provenance, horizon, constraints: { capital: 500_000, maxRiskPerTrade: 5_000, maxCapitalPerTrade: 100_000, minRewardRisk: 1.5, minLiquidity: 0 } });
  const input: ExplainInput = {
    instrument: id, name: inst.name, kind: inst.kind === "index" ? "index" : "equity",
    asOf: raw.provenance.exchangeTime ?? null, freshness: raw.provenance.freshness ?? null, source: raw.provenance.source,
    movement: movement(b)!, ranges: priceRanges(b), setup, actionable: g.actionable,
  };
  let text = deterministicExplain(input), source: "deterministic" | "ai" | "cache" | "fallback" = "deterministic", model: string | null = null, fallbackReason: string | null = null;
  if (p.get("ai") === "1" && g.research) {
    const lim = await rateLimit("annotate", user.id);
    if (lim) return lim;
    const r = await explainChart(intelligenceAI(), input, user.id);
    text = r.value; source = r.source; model = r.model; fallbackReason = r.fallbackReason ?? null;
  }
  const plan = setup.entry && g.actionable ? { entry: setup.entry, stop: setup.stop, targets: setup.targets, confirmation: setup.confirmation, invalidation: setup.invalidation, rewardRisk: setup.rewardRisk } : null;
  return json({
    ok: true, symbol: id, name: inst.name, kind: input.kind, horizon,
    movement: input.movement, ranges: input.ranges, rangeNote: RANGE_NOTE,
    trend: setup.regime ? { reading: setup.regime.primary, confidence: setup.regime.confidence, flags: setup.regime.flags, evidence: setup.regime.evidence.slice(0, 6) } : null,
    setup: { status: setup.status, setup: setup.setup, direction: setup.direction, reasonsToAvoid: setup.reasonsToAvoid, missing: setup.missing },
    plan, notices: setup.entry && !g.actionable ? [RESTRICTED_NOTICE] : [],
    text, source, model, fallbackReason, aiAllowed: g.research,
    provenance: raw.provenance,
  });
});
