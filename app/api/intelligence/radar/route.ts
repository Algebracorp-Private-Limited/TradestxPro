import { db } from "@/lib/db";
import { getBars } from "@/lib/chart-data";
import { fail, json, userHandler } from "@/lib/api";
import { requireFlag, rateLimit } from "@/lib/intelligence/http";
import { readOiData } from "@/lib/xchart-pro/oi-store";
import { parseSymbols } from "@/lib/xchart-pro/studies/xradar";
import { runRadar } from "@/lib/xchart-pro/studies/xradar-run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TFS = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"]);

/**
 * XMarket Radar (B.54). POST { symbols: string | string[], tf } → the same feature vector for each symbol (at most 25),
 * ranked across the symbols and against each symbol's own history. Bars come from the chart data source and OI from
 * the end-of-day F&O store; nothing is fabricated and missing inputs are reported per symbol.
 */
export const POST = userHandler(async ({ user, body }) => {
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const limited = await rateLimit("radar", user.id);
  if (limited) return limited;
  const b = (body ?? {}) as { symbols?: unknown; tf?: unknown };
  const tf = typeof b.tf === "string" && TFS.has(b.tf) ? b.tf : null;
  if (!tf) return fail("Unsupported timeframe.");
  const text = Array.isArray(b.symbols) ? b.symbols.filter((s) => typeof s === "string").join(",") : typeof b.symbols === "string" ? b.symbols : "";
  if (text.length > 2000) return fail("Symbol list is too long.");
  const p = parseSymbols(text);
  if (p.error) return fail(p.error);
  try {
    const scan = await runRadar(p.symbols, tf, {
      bars: async (s, t) => {
        const r = await getBars(s, t, user.id);
        return r ? { name: r.name, source: r.source, bars: r.bars } : null;
      },
      oi: async (s) => readOiData(await db(), s),
      now: Math.floor(Date.now() / 1000),
    });
    return json({ ok: true, scan });
  } catch (e) {
    console.error("radar failed", e);
    return fail("The radar is unavailable right now.", 502);
  }
});
