import { after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { isDbConfigured } from "@/lib/db";
import { HELP, SLOW, handleCommand, isQuickScan } from "@/lib/agent/bot";
import { ownerUserId } from "@/lib/agent/store";
import { sendTelegram } from "@/lib/agent/telegram";
import { AGENTS_OFF, agentsEnabled } from "@/lib/agent/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ok = () => new Response("ok");

function secretMatches(got: string | null) {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Telegram webhook for the Options Agent bot. Telegram signs every call with the secret set at
 * registration (X-Telegram-Bot-Api-Secret-Token). Only TELEGRAM_CHAT_ID is answered; the webhook is
 * registered with max_connections=1, so commands are handled one at a time, in order.
 */
export async function POST(req: Request) {
  if (!secretMatches(req.headers.get("x-telegram-bot-api-secret-token"))) return new Response("forbidden", { status: 403 });
  if (!isDbConfigured()) return ok();
  const update = (await req.json().catch(() => null)) as { message?: { chat?: { id?: number }; text?: string } } | null;
  const chatId = update?.message?.chat?.id;
  const text = update?.message?.text?.trim();
  if (!chatId || !text) return ok();

  const allowed = process.env.TELEGRAM_CHAT_ID;
  if (!allowed) {
    // Setup helper: tells the sender their own chat id, nothing else.
    await sendTelegram(`Your chat ID is <code>${chatId}</code>. Add TELEGRAM_CHAT_ID=${chatId} to the site's environment variables and redeploy.`, String(chatId));
    return ok();
  }
  if (String(chatId) !== String(allowed)) return ok(); // ignore everyone else
  if (!agentsEnabled()) {
    await sendTelegram(AGENTS_OFF);
    return ok();
  }

  const owner = await ownerUserId();
  if (!owner) {
    await sendTelegram("The agent has no owner account: set AGENT_OWNER_EMAIL (or ADMIN_EMAILS) to your TradeStxPro login email.");
    return ok();
  }
  const cmd = text.startsWith("/") ? text.slice(1).split(/[\s@]/)[0].toLowerCase() : "";
  const run = async () => {
    const reply = await handleCommand(owner.id, text);
    if (reply) await sendTelegram(reply);
  };
  if (SLOW.has(cmd) && !((cmd === "scan" || cmd === "stockscan") && isQuickScan(text.trim().split(/\s+/).slice(1)))) {
    await sendTelegram(cmd === "scan" || cmd === "stockscan" ? "⏳ Scanning…" : cmd === "ask" ? "⏳ Asking Claude…" : cmd === "stock" ? "⏳ Researching (Claude reads the latest results; up to 2 min)…" : "⏳ Analysing…");
    after(run); // answer Telegram now; finish (Claude can take 30-60 s) after the response
  } else if (cmd === "help" || cmd === "start") {
    await sendTelegram(HELP);
  } else {
    await run();
  }
  return ok();
}
