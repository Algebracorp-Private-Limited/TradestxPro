import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { rateLimit } from "@/lib/intelligence/http";
import { contractDepth, equityDepth } from "@/lib/options/chain";
import { depthTarget, toDepthSnapshot } from "@/lib/xchart-pro/liquidity/broker-depth";

/**
 * Market depth for the chart's instrument (Phase 4.1B.39 XLiquidity DOM).
 * GET ?symbol=<chart symbol> → { status: "ok", snapshot } | { status: "unavailable", reason }
 * One read-only quote call to the user's own connected broker (Dhan or Angel One, 5 levels). Nothing is stored,
 * shared or used to place orders. The browser polls this only while the DOM panel is open.
 */
export const GET = userHandler(async ({ req, user }) => {
  const limited = await rateLimit("depth", user.id);
  if (limited) return limited;
  const symbol = new URL(req.url).searchParams.get("symbol") ?? "";
  if (!symbol || symbol.length > 64) return fail("Invalid symbol.");
  const target = depthTarget(symbol);
  if ("unavailable" in target) return json({ ok: true, status: "unavailable", reason: target.unavailable });
  try {
    let d = null;
    if (target.exchange === "NSE") {
      const sql = await db();
      const [i] = await sql<{ token: string }[]>`SELECT token FROM instruments WHERE exchange = 'NSE' AND symbol = ${target.code} AND active LIMIT 1`;
      if (!i) return json({ ok: true, status: "unavailable", reason: "Unknown NSE symbol." });
      d = await equityDepth(user.id, i.token);
    } else d = await contractDepth(user.id, target.code, target.exchange);
    if (!d || (!d.bids.length && !d.asks.length) || !/5 levels/.test(d.source)) {
      return json({ ok: true, status: "unavailable", reason: "No market depth from a connected broker. Connect Dhan or Angel One on the Brokers page (five-level depth)." });
    }
    return json({ ok: true, status: "ok", snapshot: toDepthSnapshot(d, symbol, target.exchange, Date.now() / 1000) });
  } catch (e) {
    console.error("depth failed", (e as Error).message);
    return fail("Market depth is unavailable right now.", 502);
  }
});
