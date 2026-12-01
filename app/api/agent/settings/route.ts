import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { getSettings, saveConfig, ownerUserId, type AgentSettings } from "@/lib/agent/store";
import { nextSlotLabel } from "@/lib/agent/service";
import { claudeConfigured } from "@/lib/agent/llm";
import { telegramConfigured } from "@/lib/agent/telegram";

export const dynamic = "force-dynamic";

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

async function view(userId: number, email: string) {
  const s = await getSettings(userId);
  const owner = await ownerUserId();
  return {
    ok: true,
    scan: s.scan, telegram: s.telegram, monitor: s.monitor,
    status: {
      claude: claudeConfigured(),
      model: process.env.AGENT_MODEL || process.env.AI_MODEL_ANTHROPIC || "claude-opus-5-5",
      telegram: telegramConfigured(),
      telegramBotOnly: Boolean(process.env.TELEGRAM_BOT_TOKEN) && !process.env.TELEGRAM_CHAT_ID,
      webhookSecret: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET),
      cronSecret: Boolean(process.env.CRON_SECRET),
      isOwner: owner?.id === userId,
      ownerEmail: owner?.email ?? null,
      youEmail: email,
      lastCron: s.state.lastCron ?? null,
      lastScanAt: s.state.lastScanAt ?? null,
      nextScan: s.scan.enabled ? nextSlotLabel(s.scan) : null,
    },
  };
}

export const GET = adminHandler(async ({ user }) => json(await view(user.id, user.email)));

/** Update scanner / Telegram / monitor settings (validated). */
export const POST = adminHandler(async ({ user, body }) => {
  const cur = await getSettings(user.id);
  const b = (body ?? {}) as Partial<AgentSettings>;
  const scan = { ...cur.scan };
  if (b.scan) {
    const s = b.scan;
    if (typeof s.enabled === "boolean") scan.enabled = s.enabled;
    if (Array.isArray(s.symbols)) {
      const syms = s.symbols.map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z0-9&-]{1,20}$/.test(x));
      if (!syms.length || syms.length > 10) throw new Error("Watchlist needs 1–10 F&O symbols.");
      scan.symbols = [...new Set(syms)];
    }
    if (Array.isArray(s.styles)) {
      const st = s.styles.filter((x) => x === "intraday" || x === "positional");
      scan.styles = st.length ? [...new Set(st)] : ["intraday"];
    }
    if (s.interval !== undefined) scan.interval = Math.min(120, Math.max(5, Math.round(Number(s.interval)) || 15));
    if (typeof s.quiet === "boolean") scan.quiet = s.quiet;
    if (s.llm && ["on_signal", "always", "never"].includes(s.llm)) scan.llm = s.llm;
    for (const k of ["start", "end", "intradayCutoff"] as const) if (s[k] !== undefined) {
      if (!HM.test(String(s[k]))) throw new Error(`${k} must be HH:MM`);
      scan[k] = String(s[k]);
    }
  }
  const telegram = { ...cur.telegram };
  if (b.telegram) {
    if (b.telegram.minLevel && ["info", "warn", "exit"].includes(b.telegram.minLevel)) telegram.minLevel = b.telegram.minLevel;
    if (typeof b.telegram.sendRecos === "boolean") telegram.sendRecos = b.telegram.sendRecos;
  }
  const monitor = { ...cur.monitor, ...(typeof b.monitor?.autoClaude === "boolean" ? { autoClaude: b.monitor.autoClaude } : {}) };
  await saveConfig(user.id, { scan, telegram, monitor });
  return json(await view(user.id, user.email));
});
