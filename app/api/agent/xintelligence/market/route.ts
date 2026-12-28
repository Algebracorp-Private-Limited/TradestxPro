import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { marketBrief } from "@/lib/intelligence/xi/market-server";

// XI.05 market brief (owner only). Research only: no order path. ?index= picks any catalogue index; ?all=1 adds
// the regime of every index.
export const maxDuration = 300;

export const GET = adminHandler(async ({ user, req }) => {
  const owner = await ownerUserId();
  const q = new URL(req.url).searchParams;
  const index = q.get("index")?.trim().toUpperCase() || undefined;
  return json(await marketBrief(owner?.id ?? user.id, new Date(), { index, maxStocks: index ? 1000 : 60, allIndices: q.get("all") === "1" }));
});
