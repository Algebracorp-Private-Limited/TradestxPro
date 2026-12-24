import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { optionsIntelligence } from "@/lib/intelligence/xi/options-server";

// XI.10 options intelligence (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user, req }) => {
  const q = new URL(req.url).searchParams;
  const symbol = (q.get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9&.-]{1,30}$/.test(symbol)) return fail("symbol must be an NSE F&O underlying.");
  const horizon = q.get("horizon") === "intraday" ? "intraday" : "positional";
  const owner = await ownerUserId();
  const r = await optionsIntelligence(owner?.id ?? user.id, symbol, horizon);
  return "error" in r ? fail(r.error, 404) : json(r);
});
