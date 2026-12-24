import { db } from "@/lib/db";
import { isAdmin } from "@/lib/admin";
import { audit } from "@/lib/auth";
import { fail, json, userHandler } from "@/lib/api";
import { ownerUserId } from "@/lib/agent/store";
import { verifyPassword } from "@/lib/crypto";
import { FEATURE_GATES, type GateId } from "@/lib/compliance/register";
import { activationRequest, loadRegister, recordEntry, removeEntry, verifyEntry } from "@/lib/compliance/server";

// XI.24 compliance register (admins only). Recording, verifying or requesting activation never changes a feature
// gate: gates are fixed in code (lib/compliance/register.ts effectiveGate) and change only through a reviewed release.
const owner = async (fallback: number) => (await ownerUserId().catch(() => null))?.id ?? fallback;

export const GET = userHandler(async ({ user }) => {
  if (!isAdmin(user)) return fail("Not found.", 404);
  return json(await loadRegister(await owner(user.id)));
});

type Body = { action?: string; entry?: unknown; id?: string; verifier?: string; evidence?: string; gate?: string; reason?: string; password?: string };

export const POST = userHandler(async ({ user, req }) => {
  if (!isAdmin(user)) return fail("Not found.", 404);
  const b = ((await req.json().catch(() => null)) ?? {}) as Body;
  const ownerId = await owner(user.id);
  try {
    if (b.action === "record") return json({ entry: await recordEntry(ownerId, user.id, b.entry) });
    if (b.action === "remove") return json({ ok: await removeEntry(ownerId, user.id, String(b.id ?? "")).then(() => true) });
    if (b.action === "verify" || b.action === "activate") {
      // Verification and activation requests are re-authenticated with the password.
      const sql = await db();
      const [u] = await sql<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${user.id}`;
      if (!b.password || !u || !(await verifyPassword(b.password, u.password_hash))) {
        await audit(user.id, `compliance.${b.action}.denied`, { id: b.id ?? b.gate });
        return fail("Password check failed.", 403);
      }
      if (b.action === "verify") return json({ entry: await verifyEntry(ownerId, user.id, String(b.id ?? ""), String(b.verifier ?? ""), String(b.evidence ?? "")) });
      if (!FEATURE_GATES.some((g) => g.id === b.gate)) return fail("Unknown feature gate.");
      return json({ activation: await activationRequest(ownerId, user.id, b.gate as GateId, String(b.reason ?? "")) });
    }
    return fail("Unknown action.");
  } catch (e) {
    return fail((e as Error).message, 400);
  }
});
