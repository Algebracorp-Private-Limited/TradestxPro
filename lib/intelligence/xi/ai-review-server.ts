import "server-only";
/**
 * XI.15 server entry: runs the selective multi-AI review on the configured providers (credentials stay in the
 * server environment). XI_REVIEW_MAX_PROVIDERS (default 2) and XI_REVIEW_CAP_USD (default 0.5) bound cost.
 */
import { consensusRoster } from "../ai-providers/consensus.ts";
import { pricingFrom, providerStatus } from "../ai-providers/config.ts";
import { intelligenceConsensus } from "../server.ts";
import { reviewResearch, type XiReview } from "./ai-review.ts";
import type { ResearchResult } from "./types.ts";

export type { XiReview };

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export async function xiReview(r: ResearchResult, userId: number | null): Promise<XiReview & { roster: ReturnType<typeof consensusRoster> }> {
  const roster = consensusRoster(providerStatus());
  const rev = await reviewResearch(r, intelligenceConsensus(), {
    userId, maxProviders: num(process.env.XI_REVIEW_MAX_PROVIDERS, 2), capUsd: num(process.env.XI_REVIEW_CAP_USD, 0.5), pricing: pricingFrom(),
  });
  return { ...rev, roster };
}
