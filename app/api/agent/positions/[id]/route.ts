import { json } from "@/lib/api";
import { adminHandler, numOrNull } from "@/lib/agent/http";
import { deletePosition, getPosition, getSettings, updatePosition } from "@/lib/agent/store";
import { askClaude, closePosition, newTickCtx, tick } from "@/lib/agent/service";
import { archivePositionEdit } from "@/lib/agent/archive/hooks";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type P = { id: string };
const idOf = (p: P) => {
  const id = Number(p.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error("Bad position id.");
  return id;
};

/** Edit stop loss / targets / quantity. */
export const PATCH = adminHandler<P>(async ({ user, body, params }) => {
  const id = idOf(params);
  const b = (body ?? {}) as Record<string, unknown>;
  const fields: Record<string, number> = {};
  for (const k of ["stopLoss", "target1", "target2", "underlyingStop", "qty"] as const) {
    const v = numOrNull(b[k]);
    if (v !== null) fields[k] = k === "qty" ? Math.round(v) : v;
  }
  const before = await getPosition(user.id, id);
  await updatePosition(user.id, id, fields);
  const after = await getPosition(user.id, id);
  if (before && after) await archivePositionEdit(user.id, before, after);
  return json({ ok: true, position: after });
});

/** Actions: close (log exit), refresh (live check now), ask (Claude's view). */
export const POST = adminHandler<P>(async ({ user, body, params }) => {
  const id = idOf(params);
  const b = (body ?? {}) as { action?: string; exitPrice?: unknown };
  if (b.action === "close") return json({ ok: true, position: await closePosition(user.id, id, numOrNull(b.exitPrice)) });
  if (b.action === "ask") return json({ ok: true, ...(await askClaude(user.id, id)) });
  if (b.action === "refresh") {
    const pos = await getPosition(user.id, id);
    if (!pos) throw new Error(`No position #${id}`);
    return json({ ok: true, position: await tick(user.id, pos, newTickCtx(await getSettings(user.id), 0)) });
  }
  throw new Error("Unknown action.");
});

export const DELETE = adminHandler<P>(async ({ user, params }) => {
  await deletePosition(user.id, idOf(params));
  return json({ ok: true });
});
