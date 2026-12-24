import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { WORKSPACE_TIMEFRAMES, xstrategyWorkspace } from "@/lib/intelligence/xi/xstrategy-server";
import { MAX_WORKSPACE_STRATEGIES, strategyBases } from "@/lib/intelligence/xi/xstrategy";
import type { Timeframe } from "@/lib/intelligence/xi/mtf";

// XI.16 XStrategy (owner only). GET without `series` lists strategy coverage; with it, backtests up to four registry
// strategies on completed bars. Research only: nothing is traded, and results are private.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user, req }) => {
  const u = new URL(req.url);
  const series = (u.searchParams.get("series") ?? "").trim();
  if (!series) return json({ bases: strategyBases() });
  const tf = (u.searchParams.get("tf") ?? "1D") as Timeframe;
  const ids = (u.searchParams.get("strategies") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!/^(NSE|NSEIDX|DELTA):[A-Z0-9&. -]{1,40}$/.test(series)) return fail("series must be NSE:SYMBOL, NSEIDX:INDEX NAME or DELTA:PRODUCT.");
  if (!WORKSPACE_TIMEFRAMES.includes(tf)) return fail(`tf must be one of ${WORKSPACE_TIMEFRAMES.join(", ")}.`);
  if (!ids.length || ids.length > MAX_WORKSPACE_STRATEGIES) return fail(`choose 1–${MAX_WORKSPACE_STRATEGIES} strategies.`);
  const num = (k: string) => { const v = Number(u.searchParams.get(k)); return Number.isFinite(v) && v >= 0 && v <= 2 ? v : undefined; };
  const owner = await ownerUserId();
  return json(await xstrategyWorkspace(owner?.id ?? user.id, series, tf, ids, { costPct: num("cost"), slippagePct: num("slippage") }));
});
