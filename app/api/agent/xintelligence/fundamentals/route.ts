import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { fundamentalResearch } from "@/lib/intelligence/xi/valuation-server";

// XI.07 fundamental and valuation research (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user, req }) => {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9&.-]{1,30}$/.test(symbol)) return fail("symbol must be an NSE equity symbol.");
  const owner = await ownerUserId();
  const r = await fundamentalResearch(owner?.id ?? user.id, symbol);
  return "error" in r ? fail(r.error, 404) : json(r);
});
