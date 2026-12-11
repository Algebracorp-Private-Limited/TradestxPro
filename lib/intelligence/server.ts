import "server-only";
import { db, isDbConfigured } from "../db";
import { aiClient, consensusMembers } from "./ai-providers/config.ts";
import { recordUsage } from "./audit/store.ts";
import type { UsageRecord } from "./ai-providers/types.ts";

/** Usage is persisted to `ai_usage` (when migration 002 is applied; otherwise usage is not stored and nothing fails). */
const persistUsage = (u: UsageRecord) => {
  if (!isDbConfigured()) return;
  db()
    .then((sql) => recordUsage(sql, u))
    .catch((e) => console.error("ai usage record failed", e instanceof Error ? e.message : e));
};

/** Server entry for the intelligence engines: the shared AI client. */
export function intelligenceAI() {
  return aiClient(persistUsage);
}

/** Independent single-provider clients for multi-AI consensus (B.29); usage is persisted the same way. */
export function intelligenceConsensus() {
  return consensusMembers(persistUsage);
}
