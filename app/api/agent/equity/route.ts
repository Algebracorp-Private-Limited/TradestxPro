import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { claudeConfigured } from "@/lib/agent/equity/research";
import { telegramConfigured } from "@/lib/agent/telegram";
import { istDate } from "@/lib/agent/payoff";
import {
  DEFAULT_EQUITY, equityRunState, equityUniverse, getEquity, listHoldings, listStockAlerts, saveEquity, type EquitySettings,
} from "@/lib/agent/equity/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Everything the Equity Agent page needs: settings, scan state, holdings, alerts and the index/sector lists. */
export const GET = adminHandler(async ({ user }) => {
  const [{ cfg, state }, holdings, alerts, universe] = await Promise.all([
    getEquity(user.id), listHoldings(user.id), listStockAlerts(user.id, 60), equityUniverse().catch(() => ({ indices: [], sectors: [] })),
  ]);
  return json({
    ok: true, settings: cfg, run: equityRunState(cfg.scan, istDate(new Date())),
    job: state.job ? { total: state.job.total, rows: state.job.rows.length, left: state.job.queue.length, claudeUsed: state.job.claudeUsed, startedAt: state.job.startedAt } : null,
    lastScan: state.lastScan ?? null, lastCron: state.lastCron ?? null,
    holdings, alerts, universe, claude: claudeConfigured(), telegram: telegramConfigured(),
  });
});

const clamp = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
const strs = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 600) : []);

/** Saves settings (validated). */
export const PUT = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as Partial<EquitySettings>;
  const { cfg } = await getEquity(user.id);
  const sc = { ...cfg.scan, ...(b.scan ?? {}) };
  const next: EquitySettings = {
    scan: {
      enabled: Boolean(sc.enabled),
      pausedUntil: typeof sc.pausedUntil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sc.pausedUntil) ? sc.pausedUntil : null,
      indices: strs(sc.indices), sectors: strs(sc.sectors), stocks: strs(sc.stocks).map((s) => s.toUpperCase()),
      time: typeof sc.time === "string" && /^(09:(1[5-9]|[2-5]\d)|1[0-4]:[0-5]\d|15:[0-2]\d)$/.test(sc.time) ? sc.time : DEFAULT_EQUITY.scan.time,
      claude: Boolean(sc.claude), maxClaude: Math.round(clamp(sc.maxClaude, 0, 10, 3)),
    },
    sizing: {
      capital: clamp(b.sizing?.capital ?? cfg.sizing.capital, 10_000, 1e9, cfg.sizing.capital),
      riskPct: clamp(b.sizing?.riskPct ?? cfg.sizing.riskPct, 0.25, 5, cfg.sizing.riskPct),
      maxPositionPct: clamp(b.sizing?.maxPositionPct ?? cfg.sizing.maxPositionPct, 2, 50, cfg.sizing.maxPositionPct),
    },
    telegram: {
      ideas: Boolean(b.telegram?.ideas ?? cfg.telegram.ideas), digest: Boolean(b.telegram?.digest ?? cfg.telegram.digest),
      exits: Boolean(b.telegram?.exits ?? cfg.telegram.exits), warnings: Boolean(b.telegram?.warnings ?? cfg.telegram.warnings),
      minConviction: Math.round(clamp(b.telegram?.minConviction ?? cfg.telegram.minConviction, 0, 100, 80)),
    },
  };
  await saveEquity(user.id, next);
  return json({ ok: true, settings: next, run: equityRunState(next.scan, istDate(new Date())) });
});
