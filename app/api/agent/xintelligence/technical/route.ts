import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { technicalResearch } from "@/lib/intelligence/xi/mtf-server";
import { HORIZONS, type Horizon } from "@/lib/intelligence/xi/mtf";
import type { AssetClass } from "@/lib/intelligence/xi/types";

// XI.06 multi-timeframe technical research (owner only). Research only: no order path.
export const maxDuration = 60;

export const GET = adminHandler(async ({ user, req }) => {
  const u = new URL(req.url);
  const symbol = (u.searchParams.get("symbol") ?? "").trim().slice(0, 40);
  if (!symbol) return fail("symbol is required.");
  const asset = u.searchParams.get("asset") === "index" ? "index" : "equity";
  const h = u.searchParams.get("horizon") ?? "swing";
  if (!(HORIZONS as string[]).includes(h)) return fail(`horizon must be one of ${HORIZONS.join(", ")}.`);
  const owner = await ownerUserId();
  return json(await technicalResearch(owner?.id ?? user.id, { symbol, assetClass: asset as AssetClass }, h as Horizon));
});
