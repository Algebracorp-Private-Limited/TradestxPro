import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { marketBrief } from "@/lib/intelligence/xi/market-server";

// XI.05 market brief (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user }) => {
  const owner = await ownerUserId();
  return json(await marketBrief(owner?.id ?? user.id));
});
