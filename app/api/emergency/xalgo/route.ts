import { timingSafeEqual } from "node:crypto";
import { fail, json } from "@/lib/api";
import { ownerUserId } from "@/lib/agent/store";
import { setControl } from "@/lib/xalgo/server";

// XI.23 out-of-band emergency stop (independently authenticated). With XALGO_EMERGENCY_SECRET set, a POST with
// `Authorization: Bearer <secret>` applies "stop_all" (pause algorithms, block new orders, block exposure). It can
// only STOP activity: releasing needs the owner's session and password. Without the secret it is disabled (503).
export async function POST(req: Request) {
  const secret = process.env.XALGO_EMERGENCY_SECRET;
  if (!secret || secret.length < 24) return fail("The emergency endpoint is not configured (XALGO_EMERGENCY_SECRET).", 503);
  const a = Buffer.from(req.headers.get("authorization") ?? ""), b = Buffer.from(`Bearer ${secret}`);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return fail("Unauthorized", 401);
  const owner = await ownerUserId();
  if (!owner) return fail("No owner account.", 503);
  const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const controls = await setControl(owner.id, null, "emergency-endpoint", "stop_all", typeof body.reason === "string" ? body.reason : "out-of-band emergency stop");
  return json({ controls });
}
