import { json } from "@/lib/api";
import { adminHandler, numOrNull, str } from "@/lib/agent/http";
import { listPositions } from "@/lib/agent/store";
import { openPosition } from "@/lib/agent/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = adminHandler(async ({ user }) => json({ ok: true, positions: await listPositions(user.id) }));

/** "I bought this": start monitoring a long option position. */
export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  const symbol = str(b.symbol).toUpperCase();
  const expiry = str(b.expiry);
  const right = str(b.right).toUpperCase();
  const strike = numOrNull(b.strike);
  const qty = numOrNull(b.qty);
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || (right !== "CE" && right !== "PE") || !strike || !qty || qty <= 0) {
    throw new Error("Symbol, expiry, strike, CE/PE and quantity are required.");
  }
  const r = await openPosition(user.id, {
    symbol, expiry, strike, right, qty: Math.round(qty), style: b.style === "positional" ? "positional" : "intraday",
    entryPrice: numOrNull(b.entryPrice), stopLoss: numOrNull(b.stopLoss), target1: numOrNull(b.target1), target2: numOrNull(b.target2),
    underlyingStop: numOrNull(b.underlyingStop), notes: str(b.notes).slice(0, 300),
  });
  return json({ ok: true, ...r });
});
