import { json } from "@/lib/api";
import { siteOrigin } from "@/lib/brokers/store";
import { adminHandler } from "@/lib/agent/http";
import { registerWebhook } from "@/lib/agent/bot";
import { sendTelegram } from "@/lib/agent/telegram";

export const dynamic = "force-dynamic";

/** action "webhook": point the bot at this site; action "test": send a test message. */
export const POST = adminHandler(async ({ body, req }) => {
  const action = (body as { action?: string } | null)?.action;
  if (action === "webhook") return json(await registerWebhook(siteOrigin(req)));
  if (action === "test") return json(await sendTelegram("✅ <b>TradeStxPro Options Agent</b> connected. Alerts will arrive here."));
  throw new Error("Unknown action.");
});
