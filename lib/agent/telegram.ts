import "server-only";

// Telegram Bot API (sending only). Configure TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID.
// Never throws: a Telegram outage must not break monitoring.

export const telegramConfigured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function tgApi<T = { ok: boolean; description?: string; result?: unknown; parameters?: { retry_after?: number } }>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, description: "TELEGRAM_BOT_TOKEN is not set" } as T;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return (await r.json()) as T;
  } catch (e) {
    return { ok: false, description: `Telegram unreachable: ${(e as Error).message}` } as T;
  }
}

export async function sendTelegram(text: string, chatId = process.env.TELEGRAM_CHAT_ID): Promise<{ ok: boolean; description?: string }> {
  if (!process.env.TELEGRAM_BOT_TOKEN || !chatId) return { ok: false, description: "Telegram is not configured" };
  const body = { chat_id: chatId, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true };
  let r = await tgApi("sendMessage", body);
  if (!r.ok && r.parameters?.retry_after && r.parameters.retry_after <= 5) {
    await new Promise((res) => setTimeout(res, r.parameters!.retry_after! * 1000));
    r = await tgApi("sendMessage", body);
  }
  if (!r.ok) console.error("telegram send failed:", r.description);
  return r;
}

export const LEVEL_RANK = { info: 0, warn: 1, exit: 2 } as const;
export const LEVEL_ICON = { info: "ℹ️", warn: "⚠️", exit: "🚨" } as const;
