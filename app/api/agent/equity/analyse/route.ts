import { json } from "@/lib/api";
import { adminHandler, str } from "@/lib/agent/http";
import { analyseStock } from "@/lib/agent/equity/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Full analysis of one stock: price metrics, plan, explanations and (optionally) Claude research + verdict. */
export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as { symbol?: unknown; useClaude?: unknown; fresh?: unknown };
  const symbol = str(b.symbol);
  if (!symbol) throw new Error("Pick a stock.");
  return json({ ok: true, analysis: await analyseStock(user.id, symbol, { useClaude: b.useClaude !== false, fresh: b.fresh === true }) });
});
