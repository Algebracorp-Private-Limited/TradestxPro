import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { commodityIntelligence } from "@/lib/intelligence/xi/commodity-server";

// XI.11 commodity intelligence (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ req }) => {
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,20}$/.test(symbol)) return fail("symbol must be a commodity such as GOLD or CRUDEOIL.");
  const r = await commodityIntelligence(symbol);
  return "error" in r ? fail(r.error, 404) : json(r);
});
