/**
 * The XIntelligence master orchestrator (XI.04). Runs the specialist agents level by level (an agent runs after the
 * agents it depends on; agents in one level run concurrently), each with its own time limit so one slow or failing
 * agent never stops the others, then Verification and Master. All agents share one ResearchContext, so the shared
 * inputs are loaded or computed once per run; the result reports how often each was requested and computed.
 */
import { SPECIALISTS } from "./agents.ts";
import { ResearchContext, type ContextSources } from "./context.ts";
import { consolidate, masterFinding, verify } from "./master.ts";
import { runLevels } from "./registry.ts";
import { XI_ORCHESTRATOR_VERSION, type AgentFinding, type AgentId, type ResearchRequest, type ResearchResult } from "./types.ts";

export const AGENT_TIMEOUT_MS = 20_000;

function timed<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`timed out after ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(t));
}

export async function runResearch(req: ResearchRequest, sources: ContextSources, opts: { now?: Date; timeoutMs?: number } = {}): Promise<ResearchResult> {
  const started = Date.now();
  const ctx = new ResearchContext(req, sources, opts.now);
  const instrument = await ctx.instrument().catch(() => null);
  const results = new Map<AgentId, AgentFinding>();
  for (const level of runLevels()) {
    const specialists = level.filter((id) => SPECIALISTS[id]);
    await Promise.all(specialists.map(async (id) => {
      const t0 = Date.now();
      let f: Omit<AgentFinding, "durationMs">;
      if (!instrument) f = { agent: id, status: "insufficient_data", stance: null, summary: `Unknown instrument "${req.symbol}".`, evidence: [], warnings: [], blocking: [], missing: ["instrument"], provenance: [] };
      else {
        try {
          f = await timed(SPECIALISTS[id]!(ctx, results), opts.timeoutMs ?? AGENT_TIMEOUT_MS);
        } catch (e) {
          f = { agent: id, status: "error", stance: null, summary: (e as Error).message || "failed", evidence: [], warnings: [], blocking: [], missing: [], provenance: [] };
        }
      }
      results.set(id, { ...f, durationMs: Date.now() - t0 });
    }));
    if (level.includes("verification")) {
      const t0 = Date.now();
      results.set("verification", { ...verify([...results.values()], ctx.provenance()), durationMs: Date.now() - t0 });
    }
  }
  const findings = [...results.values()];
  const master = consolidate(findings);
  findings.push({ ...masterFinding(master), durationMs: 0 });
  const order = runLevels().flat();
  findings.sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent));
  return { request: req, instrument, findings, master, shared: ctx.stats(), startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, version: XI_ORCHESTRATOR_VERSION };
}
