import { json, fail } from "@/lib/api";
import { adminHandler, str } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { runResearch } from "@/lib/intelligence/xi/orchestrator";
import { AGENTS } from "@/lib/intelligence/xi/registry";
import { serverSources } from "@/lib/intelligence/xi/sources";
import { xiReview } from "@/lib/intelligence/xi/ai-review-server";
import { type AssetClass } from "@/lib/intelligence/xi/types";

// XI.04 XIntelligence orchestrator (owner only). GET lists the agents; POST runs one research request through
// all fifteen. Research only: nothing here places, routes or prepares an order.

const ASSETS: readonly AssetClass[] = ["equity", "index", "commodity", "forex", "crypto"];
export const maxDuration = 60;

export const GET = adminHandler(async () => json({ agents: AGENTS }));

export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  const symbol = str(b.symbol);
  const assetClass = (ASSETS as readonly string[]).includes(String(b.assetClass)) ? (b.assetClass as AssetClass) : null;
  if (!symbol) return fail("symbol is required.");
  if (!assetClass) return fail(`assetClass must be one of ${ASSETS.join(", ")}.`);
  const owner = await ownerUserId();
  const result = await runResearch({ symbol, assetClass }, serverSources(owner?.id ?? user.id));
  // XI.15: optional, selective AI review shown beside (never replacing) the deterministic result.
  return json(b.review === true ? { ...result, review: await xiReview(result, owner?.id ?? user.id) } : result);
});
