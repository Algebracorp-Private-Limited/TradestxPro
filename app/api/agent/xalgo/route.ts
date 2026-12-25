import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { audit } from "@/lib/auth";
import { db } from "@/lib/db";
import { ownerUserId } from "@/lib/agent/store";
import { verifyPassword } from "@/lib/crypto";
import { CONTROL_ACTIONS, type ControlAction, type ModeKey, type Signal } from "@/lib/xalgo/core";
import { authorise, auditTrail, cancelPending, listOrders, loadState, reconcilePaper, runAlgorithm, saveAlgorithm, saveConfig, setControl, submitSignal } from "@/lib/xalgo/server";
import { dhanSync } from "@/lib/xalgo/dhan-readonly";

// XI.23 XAlgo (owner only). Simulation and paper only: nothing here can place, modify or cancel a live broker order.
export const maxDuration = 60;
const owner = async (fallback: number) => (await ownerUserId())?.id ?? fallback;

export const GET = adminHandler(async ({ user, req }) => {
  const id = await owner(user.id);
  const what = new URL(req.url).searchParams.get("what");
  if (what === "broker") return json(await dhanSync(id));
  if (what === "audit") return json({ audit: await auditTrail() });
  return json({ state: await loadState(id), orders: await listOrders(id) });
});

type Body = { action?: string; config?: unknown; control?: string; reason?: string; password?: string; algorithm?: Record<string, unknown>; algoId?: string; orderId?: number; signal?: Partial<Signal>; mode?: string };

export const POST = adminHandler(async ({ user, req }) => {
  const b = ((await req.json().catch(() => null)) ?? {}) as Body;
  const id = await owner(user.id);
  switch (b.action) {
    case "config": return json({ config: await saveConfig(id, user.id, b.config) });
    case "control": {
      const action = b.control as ControlAction;
      if (!(action in CONTROL_ACTIONS)) return fail("Unknown control.");
      if (!CONTROL_ACTIONS[action].safe) {
        // Releasing a control resumes activity: re-check the owner's password (independent authentication).
        const sql = await db();
        const [u] = await sql<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${user.id}`;
        if (!b.password || !u || !(await verifyPassword(b.password, u.password_hash))) {
          await audit(user.id, "xalgo.control.release_denied", { action });
          return fail("Password check failed: releasing an emergency control needs your password.", 403);
        }
      }
      return json({ controls: await setControl(id, user.id, `user:${user.id}`, action, String(b.reason ?? "")) });
    }
    case "cancel_pending": return json(await cancelPending(id, user.id));
    case "reconcile": return json(await reconcilePaper(id, `user:${user.id}`));
    case "algorithm": return json({ algorithms: await saveAlgorithm(id, user.id, (b.algorithm ?? {}) as never) });
    case "run": return json(await runAlgorithm(id, user.id, String(b.algoId ?? "")));
    case "authorise": return json({ order: await authorise(id, user.id, Number(b.orderId)) });
    case "signal": {
      const s = b.signal ?? {};
      const mode = (b.mode === "assisted" ? "assisted" : "paper") as ModeKey;
      const qty = Math.floor(Number(s.qty));
      if (typeof s.instrument !== "string" || !/^NSE:[A-Z0-9&.-]{1,30}$/.test(s.instrument)) return fail("Manual signals: NSE:SYMBOL cash equities only.");
      if (s.side !== "BUY" && s.side !== "SELL") return fail("side must be BUY or SELL.");
      if (!(qty > 0)) return fail("Quantity must be positive.");
      const sig: Signal = {
        id: `manual:${user.id}:${String(s.id ?? Date.now()).slice(0, 40)}`, source: "manual", strategy: String(s.strategy ?? "manual").toLowerCase().slice(0, 60), instrument: s.instrument, assetClass: "equity", side: s.side, qty,
        orderType: s.orderType === "LIMIT" ? "LIMIT" : "MARKET", limit: s.orderType === "LIMIT" ? Number(s.limit) || null : null, stop: Number(s.stop) || null, target: Number(s.target) || null,
        price: Number(s.price) || null, priceAt: typeof s.priceAt === "string" ? s.priceAt : null, addsExposure: s.side === "BUY", validated: s.validated === true, reason: String(s.reason ?? "owner signal").slice(0, 200),
      };
      return json(await submitSignal(id, user.id, sig, mode));
    }
    default: return fail("Unknown action.");
  }
});
