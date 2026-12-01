import { json } from "@/lib/api";
import { adminHandler, numOrNull, str } from "@/lib/agent/http";
import { deleteHolding, sellStock, updateHolding } from "@/lib/agent/equity/service";

export const dynamic = "force-dynamic";

type P = { id: string };
const idOf = (p: P) => {
  const id = Number(p.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error("Bad holding id.");
  return id;
};

/** Edit stop-loss / targets / notes. */
export const PATCH = adminHandler<P>(async ({ user, body, params }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  const holding = await updateHolding(user.id, idOf(params), {
    stopLoss: numOrNull(b.stopLoss), target1: numOrNull(b.target1), target2: numOrNull(b.target2),
    notes: typeof b.notes === "string" ? str(b.notes) : null,
  });
  return json({ ok: true, holding });
});

/** action "sell": log the exit (price optional = last price). */
export const POST = adminHandler<P>(async ({ user, body, params }) => {
  const b = (body ?? {}) as { action?: string; exitPrice?: unknown };
  if (b.action === "sell") return json({ ok: true, holding: await sellStock(user.id, idOf(params), numOrNull(b.exitPrice)) });
  throw new Error("Unknown action.");
});

export const DELETE = adminHandler<P>(async ({ user, params }) => {
  await deleteHolding(user.id, idOf(params));
  return json({ ok: true });
});
