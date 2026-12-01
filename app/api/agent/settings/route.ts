import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { getSettings, patchState, saveConfig, ownerUserId, type ScanSettings, type TelegramSettings } from "@/lib/agent/store";
import { nextSlotLabel } from "@/lib/agent/service";
import { getUniverse } from "@/lib/agent/universe";
import { resolveSelection, scanEstimate, scanRunState } from "@/lib/agent/scanplan";
import { istDate } from "@/lib/agent/payoff";
import { claudeConfigured } from "@/lib/agent/llm";
import { telegramConfigured } from "@/lib/agent/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SYM = /^[A-Z0-9&-]{1,20}$/;
const MAX_SYMBOLS = 120;

async function view(userId: number, email: string) {
  const s = await getSettings(userId);
  const owner = await ownerUserId();
  const universe = await getUniverse().catch(() => ({ indices: [], sectors: [] }));
  const symbols = resolveSelection(s.scan, universe);
  const job = s.state.scanJob;
  return {
    ok: true,
    scan: s.scan, telegram: s.telegram, monitor: s.monitor,
    run: scanRunState(s.scan, istDate(new Date())),
    selection: { count: symbols.length, ...scanEstimate(symbols.length, s.scan.styles.length) },
    job: job ? { total: job.total, done: job.total - job.queue.length, startedAt: job.startedAt, scheduled: job.scheduled } : null,
    lastScan: s.state.lastScanResult ?? null,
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
      nextScan: nextSlotLabel(s.scan),
    },
  };
}

export const GET = adminHandler(async ({ user }) => json(await view(user.id, user.email)));

/**
 * Update settings (validated) or control the scanner:
 *   { control: "start" | "stop" | "resume" } or { control: "pause", until: "YYYY-MM-DD" }
 */
export const POST = adminHandler(async ({ user, body }) => {
  const cur = await getSettings(user.id);
  const b = (body ?? {}) as { control?: string; until?: string; scan?: Partial<ScanSettings>; telegram?: Partial<TelegramSettings>; monitor?: { autoClaude?: boolean } };
  const scan = { ...cur.scan };

  if (b.control) {
    const today = istDate(new Date());
    if (b.control === "start" || b.control === "resume") Object.assign(scan, { enabled: true, pausedUntil: null });
    else if (b.control === "stop") {
      scan.enabled = false;
      await patchState(user.id, { scanJob: null }); // also cancel a scan in progress
    } else if (b.control === "pause") {
      if (!b.until || !DATE.test(b.until) || b.until < today) throw new Error("Pick a pause end date from today onwards.");
      Object.assign(scan, { enabled: true, pausedUntil: b.until });
      await patchState(user.id, { scanJob: null });
    } else throw new Error("Unknown control.");
    await saveConfig(user.id, { scan });
    return json(await view(user.id, user.email));
  }

  if (b.scan) {
    const s = b.scan;
    const clean = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim().toUpperCase()).filter((x) => SYM.test(x)))] : null);
    const idx = clean(s.indices);
    const stocks = clean(s.stocks);
    if (idx) scan.indices = idx;
    if (stocks) scan.stocks = stocks;
    if (Array.isArray(s.sectors)) {
      const known = new Set((await getUniverse()).sectors.map((x) => x.sector));
      scan.sectors = [...new Set(s.sectors.map(String).filter((x) => known.has(x)))];
    }
    const count = resolveSelection(scan, await getUniverse()).length;
    if (count === 0) throw new Error("Select at least one index, sector or stock to scan.");
    if (count > MAX_SYMBOLS) throw new Error(`That selects ${count} symbols; the limit is ${MAX_SYMBOLS} per scan. Pick fewer sectors.`);
    if (Array.isArray(s.styles)) {
      const st = s.styles.filter((x) => x === "intraday" || x === "positional");
      scan.styles = st.length ? [...new Set(st)] : ["intraday"];
    }
    if (s.interval !== undefined) scan.interval = Math.min(120, Math.max(5, Math.round(Number(s.interval)) || 15));
    if (s.maxClaude !== undefined) scan.maxClaude = Math.min(30, Math.max(0, Math.round(Number(s.maxClaude)) || 0));
    if (typeof s.quiet === "boolean") scan.quiet = s.quiet;
    if (s.llm && ["on_signal", "always", "never"].includes(s.llm)) scan.llm = s.llm;
    for (const k of ["start", "end", "intradayCutoff"] as const) if (s[k] !== undefined) {
      if (!HM.test(String(s[k]))) throw new Error(`${k} must be HH:MM`);
      scan[k] = String(s[k]);
    }
  }
  const telegram = { ...cur.telegram };
  if (b.telegram) {
    for (const k of ["newIntraday", "newPositional", "digest", "exits", "warnings", "info"] as const) {
      if (typeof b.telegram[k] === "boolean") telegram[k] = b.telegram[k];
    }
    if (b.telegram.minConviction !== undefined) telegram.minConviction = Math.min(100, Math.max(0, Math.round(Number(b.telegram.minConviction)) || 0));
  }
  const monitor = { ...cur.monitor, ...(typeof b.monitor?.autoClaude === "boolean" ? { autoClaude: b.monitor.autoClaude } : {}) };
  await saveConfig(user.id, { scan, telegram, monitor });
  return json(await view(user.id, user.email));
});
