import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { forexIntelligence } from "@/lib/intelligence/xi/forex-server";

// XI.12 forex intelligence (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ req }) => {
  const pair = (new URL(req.url).searchParams.get("pair") ?? "").trim().toUpperCase().replace("/", "");
  if (!/^[A-Z]{6}$/.test(pair)) return fail("pair must be a currency pair such as USDINR.");
  const r = await forexIntelligence(pair);
  return "error" in r ? fail(r.error, 404) : json(r);
});
