import { json } from "@/lib/api";
import { adminHandler, agentsEnabled } from "@/lib/agent/http";
import { agentMode } from "@/lib/agent/owner-gate";
import { getSettings, listPositions, ownerUserId } from "@/lib/agent/store";
import { nextSlotLabel } from "@/lib/agent/service";
import { getUniverse } from "@/lib/agent/universe";
import { resolveSelection, scanRunState } from "@/lib/agent/scanplan";
import { istDate } from "@/lib/agent/payoff";
import { claudeConfigured } from "@/lib/agent/llm";
import { buildHealth } from "@/lib/agent/health";
import type { ResearchRowInput } from "@/lib/agent/research";
import { listConnections } from "@/lib/brokers/store";
import { sessionStatus } from "@/lib/market/overview";

export const dynamic = "force-dynamic";

/**
 * XI.01 Agent Health. Same gate as every agent API: admins only (everyone else gets 404) and only while
 * ACTIONABLE_RECOMMENDATIONS is on (otherwise 403 with the "agents are switched off" message, which the page shows).
 */
export const GET = adminHandler(async ({ user }) => {
  const now = new Date();
  const flagOn = agentsEnabled();
  // Scheduled scans and monitoring run for the agent owner (cronRun), so the whole report describes the owner's
  // account: heartbeat, settings, scans, broker connections and positions. Without an owner it falls back to you.
  const owner = await ownerUserId().catch(() => null);
  const acct = owner?.id ?? user.id;
  const [s, brokers, open] = await Promise.all([
    getSettings(acct),
    listConnections(acct).catch(() => []),
    listPositions(acct, "OPEN").catch(() => []),
  ]);
  const universe = await getUniverse().catch(() => ({ indices: [], sectors: [] }));
  const job = s.state.scanJob;
  const last = s.state.lastScanResult;
  const checks = open.map((p) => p.lastUpdate).filter((t): t is string => Boolean(t)).sort();
  // Observed Claude failures: the last scan's reviews, then the newest failed position review.
  const scanLlm = ((last?.rows ?? []) as { llmError?: string }[]).find((r) => r.llmError)?.llmError ?? null;
  const posLlm = open
    .filter((p) => p.lastLlm && "error" in p.lastLlm)
    .sort((a, b) => (b.lastLlmAt ?? "").localeCompare(a.lastLlmAt ?? ""))[0]?.lastLlm as { error: string } | undefined;
  const report = buildHealth({
    now, flagOn, mode: agentMode(),
    claudeKey: claudeConfigured(),
    model: process.env.AGENT_MODEL || process.env.AI_MODEL_ANTHROPIC || "claude-opus-5-5",
    owner: owner ? { email: owner.email } : null,
    cronSecret: Boolean(process.env.CRON_SECRET),
    lastCron: s.state.lastCron ?? null,
    lastScan: flagOn && last ? { at: last.at, scheduled: last.scheduled, total: last.total, rows: last.rows as ResearchRowInput[] } : null,
    job: job ? { total: job.total, done: job.total - job.queue.length, startedAt: job.startedAt } : null,
    run: scanRunState(s.scan, istDate(now)),
    nextScan: nextSlotLabel(s.scan),
    selection: resolveSelection(s.scan, universe).length,
    styles: s.scan.styles.length,
    session: sessionStatus(now),
    brokers: brokers.map((b) => ({ broker: b.broker, status: b.status, expiresAt: b.expiresAt, lastError: b.lastError })),
    positions: { open: open.length, lastUpdate: checks.at(-1) ?? null, oldestCheck: checks[0] ?? null, unchecked: open.length - checks.length },
    lastLlmError: scanLlm ?? posLlm?.error ?? null,
  });
  return json({ ok: true, account: owner ? (owner.id === user.id ? "you (agent owner)" : `agent owner ${owner.email}`) : "you (no agent owner configured)", ...report });
});
