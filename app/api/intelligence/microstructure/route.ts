import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { recordAnalysis } from "@/lib/intelligence/audit/store";
import { requireFlag, rateLimit } from "@/lib/intelligence/http";
import { gate } from "@/lib/intelligence/present";
import { intelligenceConsensus } from "@/lib/intelligence/server";
import { consensusRoster } from "@/lib/intelligence/ai-providers/consensus";
import { providerStatus } from "@/lib/intelligence/ai-providers/config";
import { MICRO_FACTS_VERSION, microstructureConsensus, microstructureFacts, validateMicroInput } from "@/lib/intelligence/microstructure/consensus";
import { BOOK_FACTS_VERSION, bookFacts, orderBookConsensus, validateBookInput } from "@/lib/intelligence/microstructure/orderbook-consensus";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Largest accepted body: 240 footprint bars (~60 kB), or 600 twenty-level depth snapshots with 1,200 quotes and 3,000 quotes (~520 kB worst case). */
const MAX_BODY_CHARS = 600_000;

/**
 * Multi-AI microstructure analysis (B.49). POST { input, fresh? } where input is the compact per-bar aggregates of a
 * footprint the user built in the browser from their own file (never raw trades). The server validates the bars,
 * recomputes the order-flow facts itself and asks every configured provider for an independent reading of the same
 * facts. One request per explicit user click; readings are compared, never merged; there is no confidence field.
 * B.50: `kind: "orderbook"` sends depth snapshots (prices and displayed sizes) and quote snapshots instead; the server
 * recomputes the B.41 order-book analysis and the B.48 event study and asks for a reading of displayed liquidity.
 */
export const POST = userHandler(async ({ user, body }) => {
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const limited = await rateLimit("consensus", user.id);
  if (limited) return limited;
  if (JSON.stringify(body ?? null).length > MAX_BODY_CHARS) return fail("The summary is too large.", 413);
  const g = gate();
  const roster = consensusRoster(providerStatus());
  const fresh = (body as { fresh?: unknown } | null)?.fresh === true;
  if ((body as { kind?: unknown } | null)?.kind === "orderbook") {
    const v = validateBookInput((body as { input?: unknown }).input);
    if ("error" in v) return fail(`Invalid order-book summary: ${v.error}`);
    const f = bookFacts(v.input);
    if ("insufficient" in f) return json({ ok: true, consensus: null, insufficient: f.insufficient, roster, consensusAllowed: true });
    if (!g.research) return json({ ok: true, consensus: null, roster, consensusAllowed: false });
    const c = await orderBookConsensus(intelligenceConsensus(), f, user.id, fresh);
    await recordAnalysis(await db(), {
      userId: user.id, kind: "orderbook-ai", target: `file:${f.instrument}`,
      versions: { engine: "xchart.orderbook.facts", engineVersion: BOOK_FACTS_VERSION, dataVersion: c.snapshotHash.slice(0, 16), promptId: c.promptId, promptVersion: c.promptVersion },
      input: { snapshots: f.summary.snapshots, levels: f.summary.levels, tradeBasis: f.summary.tradeBasis, from: f.summary.from, to: f.summary.to },
      output: { snapshotHash: c.snapshotHash, reading: c.reading, rule: c.rule.reading, members: c.members.map((m) => ({ provider: m.provider, model: m.model, status: m.status, reading: m.reading, reason: m.reason })) },
    }).catch(() => null);
    return json({ ok: true, consensus: { ...c, roster }, consensusAllowed: true });
  }
  const v = validateMicroInput((body as { input?: unknown } | null)?.input);
  if ("error" in v) return fail(`Invalid order-flow summary: ${v.error}`);
  const f = microstructureFacts(v.input);
  if ("insufficient" in f) return json({ ok: true, consensus: null, insufficient: f.insufficient, roster, consensusAllowed: true });
  if (!g.research) return json({ ok: true, consensus: null, roster, consensusAllowed: false });
  const c = await microstructureConsensus(intelligenceConsensus(), f, user.id, fresh);
  const sql = await db();
  await recordAnalysis(sql, {
    userId: user.id, kind: "microstructure", target: `file:${f.instrument}`,
    versions: { engine: "xchart.microstructure.facts", engineVersion: MICRO_FACTS_VERSION, dataVersion: c.snapshotHash.slice(0, 16), promptId: c.promptId, promptVersion: c.promptVersion },
    input: { basis: f.basis, timeframeS: f.timeframeS, finalBars: f.summary.finalBars, sessions: f.sessions.map((s) => s.date) },
    output: { snapshotHash: c.snapshotHash, reading: c.reading, rule: c.rule.reading, members: c.members.map((m) => ({ provider: m.provider, model: m.model, status: m.status, reading: m.reading, reason: m.reason })) },
  }).catch(() => null);
  return json({ ok: true, consensus: { ...c, roster }, consensusAllowed: true });
});
