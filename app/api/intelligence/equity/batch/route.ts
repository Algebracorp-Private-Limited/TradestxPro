import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { dailyBars, resolveInstrument } from "@/lib/intelligence/market-data/data";
import { analyzeEquity, type Horizon } from "@/lib/intelligence/equity/setup";
import { HORIZONS } from "@/lib/intelligence/market-scan/config";
import { requireFlag, symbolParam, rateLimit } from "@/lib/intelligence/http";
import { gate, present } from "@/lib/intelligence/present";
import { applyEquityValidation } from "@/lib/intelligence/validation/plans";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH_MAX = 50;
const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/**
 * Equity setups for up to 50 NSE stocks at once ("All stocks" of an index), deterministic engine only:
 * no AI explanation. The page calls it in chunks and ranks the results; a single stock's full analysis
 * (with explanation and the audit record) still goes through /api/intelligence/equity/analyze.
 */
export const POST = userHandler(async ({ user, body }) => {
  const limited = await rateLimit("equity", user.id);
  if (limited) return limited;
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const b = (body ?? {}) as Record<string, unknown>;
  const symbols = [...new Set((Array.isArray(b.symbols) ? b.symbols : []).map((s) => symbolParam(String(s))).filter((s): s is string => Boolean(s)))];
  if (!symbols.length) return fail("symbols is required");
  if (symbols.length > BATCH_MAX) return fail(`At most ${BATCH_MAX} symbols per request.`);
  const horizon = (HORIZONS as string[]).includes(String(b.horizon)) ? (b.horizon as Horizon) : "swing";
  const capital = num(b.capital, 500_000, 1_000, 1e10);
  const constraints = {
    capital, maxRiskPerTrade: num(b.maxRisk, 5_000, 1, capital), maxCapitalPerTrade: num(b.maxCapital, 100_000, 100, capital),
    minRewardRisk: num(b.minRR, 1.5, 0.5, 10), minLiquidity: num(b.minLiquidity, 5e7, 0, 1e11),
  };
  const sql = await db();
  const g = gate();
  const results: { symbol: string; setup: Record<string, unknown> }[] = [];
  const errors: { symbol: string; error: string }[] = [];
  const one = async (symbol: string) => {
    try {
      const inst = await resolveInstrument(sql, `NSE:${symbol}`);
      if (!inst) return void errors.push({ symbol, error: "Unknown NSE equity." });
      const bars = await dailyBars(sql, `NSE:${symbol}`, 400);
      const setup = applyEquityValidation(analyzeEquity({ symbol, name: inst.name, sector: inst.industry, bars: bars.value, provenance: bars.provenance, horizon, constraints }), bars.provenance);
      results.push({ symbol, setup: present({ ...setup, explanation: null } as unknown as Record<string, unknown>, g) });
    } catch (e) {
      errors.push({ symbol, error: (e as Error).message.slice(0, 200) });
    }
  };
  for (let i = 0; i < symbols.length; i += 8) await Promise.all(symbols.slice(i, i + 8).map(one));
  return json({ ok: true, horizon, results, errors });
});
