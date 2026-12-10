import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { readOiData } from "@/lib/xchart-pro/oi-store";

/**
 * Open-interest data for the chart's underlying (Phase 4.1B.24 XInterest).
 * GET ?symbol=<chart symbol> → { status: "ok", underlying, days, chains, source } | { status: "unavailable", reason }
 * End-of-day NSE F&O bhavcopy only: per-underlying daily totals and the latest session's strike-level chain.
 */
export const GET = userHandler(async ({ req, user }) => {
  const limited = await rateLimit("oi", user.id);
  if (limited) return limited;
  const symbol = new URL(req.url).searchParams.get("symbol") ?? "";
  if (!symbol || symbol.length > 64) return fail("Invalid symbol.");
  try {
    return json({ ok: true, ...(await readOiData(await db(), symbol)) });
  } catch (e) {
    console.error("oi failed", e);
    return fail("Open-interest data is unavailable right now.", 502);
  }
});
