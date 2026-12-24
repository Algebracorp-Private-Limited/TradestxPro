import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { crossAssetIntelligence } from "@/lib/intelligence/xi/cross-asset-server";

// XI.14 cross-asset intelligence (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user, req }) => {
  const u = new URL(req.url);
  const focus = (u.searchParams.get("focus") ?? "NIFTY").trim().toUpperCase();
  const basket = (u.searchParams.get("basket") ?? "").toUpperCase().split(/[\s,]+/).filter(Boolean);
  if (!/^[A-Z0-9&.-]{1,30}$/.test(focus) || basket.length > 12 || basket.some((s) => !/^[A-Z0-9&.-]{1,30}$/.test(s))) return fail("focus must be an NSE symbol; basket is up to 12 NSE symbols.");
  const owner = await ownerUserId();
  return json(await crossAssetIntelligence(owner?.id ?? user.id, focus, basket));
});
