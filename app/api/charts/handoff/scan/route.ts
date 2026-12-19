import { db, isDbConfigured } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit, requireFlag } from "@/lib/intelligence/http";
import { getConstituents, hasConstituents } from "@/lib/constituents";
import { HandoffError, MAX_SCAN_SYMBOLS, checkSource, scanSource } from "@/lib/xchart-pro/handoff/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * MarketScan for a chart source (S.06): `{ source, universe?: "NIFTY 50", symbols?: string[], within?: 1–20 }`.
 * Evaluates the declarative source on the stored end-of-day bars of each symbol (at most 200) with the chart's consensus
 * evaluator and returns the outcomes on the last `within` sessions. Read-only; nothing is stored or executed.
 */
export const POST = userHandler(async ({ user, body }) => {
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const limited = await rateLimit("handoffScan", user.id);
  if (limited) return limited;
  if (!isDbConfigured()) return fail("Market data storage is not configured.", 503);
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (!b) return fail("JSON body required");
  if (JSON.stringify(b).length > 60_000) return fail("Request too large.", 413);
  try {
    const source = checkSource(b.source);
    let symbols: string[] = [];
    if (typeof b.universe === "string" && b.universe.trim()) {
      const key = b.universe.trim().toUpperCase();
      if (!hasConstituents(key)) return fail("Unknown universe.", 400);
      symbols = (await getConstituents(key)).map((c) => c.symbol);
    } else if (Array.isArray(b.symbols)) symbols = b.symbols.filter((s): s is string => typeof s === "string").slice(0, MAX_SCAN_SYMBOLS);
    if (!symbols.length) return fail("Choose a universe or list symbols to scan.");
    const result = await scanSource(await db(), source, symbols, Number(b.within ?? 1));
    return json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof HandoffError) return fail(e.message, e.status);
    throw e;
  }
});
