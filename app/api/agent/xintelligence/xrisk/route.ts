import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { loadRiskConfig, saveRiskConfig, scoredFutures } from "@/lib/intelligence/xi/xrisk-server";

// XI.17 scoring and XRisk (owner only). GET ?symbol= scores and risk-checks the futures opportunities of an F&O
// underlying; GET without a symbol returns the risk budget; POST saves the risk budget. Nothing is ever traded.
export const maxDuration = 60;

const owner = async (fallback: number) => (await ownerUserId())?.id ?? fallback;

export const GET = adminHandler(async ({ user, req }) => {
  const sym = (new URL(req.url).searchParams.get("symbol") ?? "").trim().toUpperCase();
  const uid = await owner(user.id);
  if (!sym) return json(await loadRiskConfig(uid));
  if (!/^[A-Z0-9&-]{1,20}$/.test(sym)) return fail("symbol must be an F&O underlying such as NIFTY or RELIANCE.");
  const v = await scoredFutures(uid, sym);
  return "error" in v ? fail(v.error, 404) : json(v);
});

export const POST = adminHandler(async ({ user, req }) => {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("Send the risk budget as a JSON object.");
  return json({ config: await saveRiskConfig(await owner(user.id), body) });
});
