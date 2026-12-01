import { json } from "@/lib/api";
import { adminHandler, numOrNull, str } from "@/lib/agent/http";
import { buyStock, listHoldings, runStockMonitor } from "@/lib/agent/equity/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = adminHandler(async ({ user }) => json({ ok: true, holdings: await listHoldings(user.id) }));

/** Log a stock you bought (action omitted), or re-check all holdings now (action "refresh"). */
export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.action === "refresh") {
    await runStockMonitor(user.id);
    return json({ ok: true, holdings: await listHoldings(user.id) });
  }
  const r = await buyStock(user.id, {
    symbol: str(b.symbol), qty: Math.round(Number(b.qty)), entryPrice: numOrNull(b.entryPrice), entryDate: str(b.entryDate) || null,
    horizon: b.horizon === "12m" ? "12m" : "3m", stopLoss: numOrNull(b.stopLoss), target1: numOrNull(b.target1), target2: numOrNull(b.target2), notes: str(b.notes),
  });
  return json({ ok: true, ...r });
});
