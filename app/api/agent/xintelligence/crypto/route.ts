import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { cryptoIntelligence } from "@/lib/intelligence/xi/crypto-server";

// XI.13 crypto intelligence (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ req }) => {
  const asset = (new URL(req.url).searchParams.get("asset") ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2,10}$/.test(asset)) return fail("asset must be a crypto asset such as BTC or ETH.");
  const r = await cryptoIntelligence(asset);
  return "error" in r ? fail(r.error, 404) : json(r);
});
