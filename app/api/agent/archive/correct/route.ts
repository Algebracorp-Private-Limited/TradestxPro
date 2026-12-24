import { json, fail } from "@/lib/api";
import { db } from "@/lib/db";
import { adminHandler, numOrNull, str } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { appendEvent, archiveReady, chronology } from "@/lib/agent/archive/store";
import { correctionConflict, type Outcome } from "@/lib/agent/archive/model";

// XI.20 archive rule 13: corrections only through new CORRECTION events. The corrected event and the original
// recommendation are never changed; the archive shows both, with the correction applied to the latest view.

const OUTCOMES: readonly Outcome[] = ["profit", "loss", "breakeven", "not_triggered", "expired", "cancelled", "failed"];

export const POST = adminHandler(async ({ user, body }) => {
  const sql = await db();
  if (!(await archiveReady(sql))) return fail("The recommendation archive is not set up (migration 017 is not applied).", 409);
  const b = (body ?? {}) as Record<string, unknown>;
  const recId = Number(b.recId);
  const reason = str(b.reason).slice(0, 1000);
  if (!Number.isInteger(recId) || recId <= 0) return fail("recId is required.");
  if (reason.length < 5) return fail("Give the reason for the correction (at least 5 characters).");
  const correctsEventId = b.eventId === undefined || b.eventId === null || b.eventId === "" ? null : Number(b.eventId);
  const exitPrice = numOrNull(b.exitPrice);
  // Zero is a real exit: an option that expired worthless.
  if (exitPrice !== null && !(Number.isFinite(exitPrice) && exitPrice >= 0)) return fail("Exit price must be zero or more.");
  const outcome = b.outcome ? (OUTCOMES.includes(b.outcome as Outcome) ? (b.outcome as Outcome) : null) : null;
  if (b.outcome && !outcome) return fail("Unknown outcome.");
  const owner = await ownerUserId();
  const acct = owner?.id ?? user.id;
  const c = await chronology(sql, acct, recId);
  if (!c) return fail("No such recommendation.", 404);
  if (correctsEventId !== null && !c.events.some((e) => e.id === correctsEventId)) return fail("That event does not belong to this recommendation.");
  const conflict = correctionConflict(outcome, exitPrice, { logged: c.events.some((e) => e.kind === "POSITION_LOGGED"), closed: c.events.some((e) => e.kind === "POSITION_CLOSED") });
  if (conflict) return fail(conflict);
  const ev = await appendEvent(sql, acct, recId, {
    kind: "CORRECTION", reason, correctsEventId, outcome,
    details: { ...(exitPrice !== null ? { exitPrice } : {}), correctedByUserId: user.id },
  });
  if (!ev) return fail("The correction was not recorded.");
  return json({ ok: true, event: { id: ev.id, version: ev.version } });
});
