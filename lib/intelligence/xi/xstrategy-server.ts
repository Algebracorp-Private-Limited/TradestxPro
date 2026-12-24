import "server-only";
/**
 * XI.16 XStrategy on the server (owner only). Loads completed bars for the instrument and timeframe through the
 * shared XI sources (the same bars XChart uses, with provenance) and evaluates up to four registry strategies.
 */
import { STRATEGY_BY_ID } from "../../xchart-pro/strategy/registry.ts";
import type { Provenance } from "../core/types.ts";
import { isIntraday, type Timeframe } from "./mtf.ts";
import { serverSources } from "./sources.ts";
import { evaluateStrategy, MAX_WORKSPACE_STRATEGIES, type StrategyEvaluation } from "./xstrategy.ts";

export const WORKSPACE_TIMEFRAMES: Timeframe[] = ["5m", "15m", "30m", "1h", "4h", "1D", "1W"];

export type Workspace = {
  series: string; timeframe: Timeframe; bars: number; from: string | null; to: string | null;
  provenance: Provenance | null; unavailable: string | null; results: StrategyEvaluation[]; generatedAt: string;
};

export async function xstrategyWorkspace(userId: number, series: string, tf: Timeframe, ids: string[], opts: { costPct?: number; slippagePct?: number; oosFraction?: number } = {}, now = new Date()): Promise<Workspace> {
  const src = serverSources(userId, now);
  const fb = await src.frameBars!(series, tf);
  const base = { series, timeframe: tf, bars: fb.bars.length, from: fb.bars[0] ? new Date(fb.bars[0].t * 1000).toISOString() : null, to: fb.bars.at(-1) ? new Date(fb.bars.at(-1)!.t * 1000).toISOString() : null, provenance: fb.provenance, generatedAt: now.toISOString() };
  if (!fb.bars.length) return { ...base, unavailable: fb.unavailable ?? "no bars", results: [] };
  const crypto = series.startsWith("DELTA:");
  const benchmark = !crypto && series !== "NSEIDX:NIFTY 50" && tf === "1D" ? await src.dailyBars("NSEIDX:NIFTY 50").then((r) => ({ name: "NIFTY 50", bars: r.value ?? [] })).catch(() => null) : null;
  const results = ids.slice(0, MAX_WORKSPACE_STRATEGIES).map((id) => {
    const spec = STRATEGY_BY_ID[id];
    if (!spec) return { status: "unavailable" as const, id, name: id, reason: "not in the strategy registry", missing: [] };
    return evaluateStrategy(spec, fb.bars, { intraday: isIntraday(tf), costPct: opts.costPct, slippagePct: opts.slippagePct, oosFraction: opts.oosFraction, periodsPerYear: crypto ? 365 : 252, benchmark });
  });
  return { ...base, unavailable: null, results };
}
