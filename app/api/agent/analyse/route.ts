import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { analyse } from "@/lib/agent/service";
import { claudeConfigured } from "@/lib/agent/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Options Agent analysis: live chain + rule-engine plan + (optional) Claude review and trade math. Admin only. */
export const GET = adminHandler(async ({ user, req }) => {
  const q = new URL(req.url).searchParams;
  const symbol = (q.get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9&-]{1,20}$/.test(symbol)) throw new Error("Enter an F&O symbol, e.g. NIFTY or RELIANCE.");
  const style = q.get("style") === "positional" ? "positional" : "intraday";
  const expiry = q.get("expiry") || undefined;
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw new Error("Bad expiry date.");
  const useLlm = q.get("llm") !== "0" && claudeConfigured();
  const notify = q.get("notify") === "1";
  return json({ ok: true, ...(await analyse(user.id, symbol, style, { expiry, useLlm, notify })) });
});
