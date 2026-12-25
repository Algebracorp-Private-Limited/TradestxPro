/**
 * Production readiness checks for the administrator dashboard (/admin/readiness, Phase 4.1A).
 *
 * Every check is computed live from the database and the server environment. Environment values are
 * never returned, only whether a variable is set. Statuses:
 *   operational     working and verified now
 *   degraded        working with a defect or a gap the owner should fix
 *   unavailable     a capability the platform does not have (no data source)
 *   not-configured  supported by the code, but its configuration or data is absent
 *   blocked         needs an external decision, licence, account or regulatory review
 *
 * `lastVerified` is the most recent evidence of success that the database records (e.g. the last
 * loaded end-of-day file), or the time of this check for live probes; null when there is none.
 */
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { MIGRATIONS } from "./migrations/index.ts";
import { providerStatus } from "./intelligence/ai-providers/config.ts";
import { lastCompletedSession } from "./intelligence/core/freshness.ts";
import { TradingCalendar } from "./xchart-sdk/calendar/index.ts";
import { FLAGS, isEnabled, type Flag } from "./flags.ts";
import { enginePatternCounts, engineChecks, inventoryCheck, routingCheck, validationChecks } from "./readiness-quant.ts";
import { summarize as summarizeAi, verdict as aiVerdict } from "./intelligence/ai-providers/acceptance.ts";
import type { UsageRecord } from "./intelligence/ai-providers/types.ts";
import { evaluateShadow, shadowStats } from "./quant/shadow-report.ts";
import { quantMode } from "./quant/router.ts";

type Sql = postgres.Sql;
type Env = Record<string, string | undefined>;

export type ReadinessStatus = "operational" | "degraded" | "unavailable" | "not-configured" | "blocked";
export type ReadinessCheck = {
  id: string;
  group: "Platform" | "Scheduling" | "Market data" | "AI" | "Intelligence" | "Analytics engines" | "Security and compliance";
  name: string;
  status: ReadinessStatus;
  detail: string;
  lastVerified: string | null;
  freshness: string | null;
  action: string | null;
};

/** Scheduled jobs declared in vercel.json (a test keeps this list in step with the file). */
export const SCHEDULED_CRONS = [
  { path: "/api/cron/instruments", schedule: "15 3 * * *", purpose: "Instrument master sync (08:45 IST)" },
  { path: "/api/cron/eod", schedule: "45 14 * * *", purpose: "NSE end-of-day load, screener snapshot and EOD monitoring (20:15 IST)" },
] as const;

const NSE = new TradingCalendar("NSE");
/** The evening by which a session's end-of-day files should have been loaded (22:00 IST). */
const EOD_DUE_AFTER_CLOSE_S = 6.5 * 3600;

/** Latest NSE session whose end-of-day files should already be loaded at `now`. */
export function expectedEodSession(now: Date): string {
  const last = lastCompletedSession(now);
  const close = NSE.regularBounds(last)?.close;
  if (close !== undefined && now.getTime() / 1000 < close + EOD_DUE_AFTER_CLOSE_S) return lastCompletedSession(new Date((close - 1) * 1000));
  return last;
}

/** Trading sessions strictly after `from` up to and including `to` (weekdays; holidays unverified). */
function sessionsBetween(from: string, to: string): number {
  let n = 0;
  for (let d = new Date(`${from}T12:00:00Z`); ; ) {
    d = new Date(d.getTime() + 86_400_000);
    const s = d.toISOString().slice(0, 10);
    if (s > to || n > 400) return n;
    if (NSE.isTradingDay(s)) n++;
  }
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : null);

async function tableExists(sql: Sql, name: string): Promise<boolean> {
  const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass(${name})::text AS t`;
  return Boolean(r?.t);
}

export type ReadinessOptions = {
  env?: Env;
  now?: Date;
  /** Number of NSE indices whose constituent files the app knows (CONSTITUENT_FILES). */
  constituentIndexCount?: number;
  /** Injected fetch for the quant-engine probe (tests). */
  fetch?: typeof fetch;
  /** Most ai_usage records the acceptance row reads (tests lower it). Beyond it the verdict is withheld. */
  aiAcceptanceMaxRecords?: number;
};

/** Runs every check. Individual failures become an "unavailable" check instead of failing the dashboard. */
export async function runReadiness(sql: Sql, o: ReadinessOptions = {}): Promise<ReadinessCheck[]> {
  const env = o.env ?? process.env;
  const now = o.now ?? new Date();
  const nowIso = now.toISOString();
  const out: ReadinessCheck[] = [];
  const add = (c: Omit<ReadinessCheck, "lastVerified" | "freshness" | "action"> & Partial<ReadinessCheck>) =>
    out.push({ lastVerified: null, freshness: null, action: null, ...c });
  const guard = async (id: string, group: ReadinessCheck["group"], name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      add({ id, group, name, status: "unavailable", detail: `Check failed: ${String((e as Error).message ?? e).slice(0, 160)}`, action: "Investigate the error in the server logs." });
    }
  };
  const set = (k: string) => Boolean(env[k]);

  // ---------------- Platform ----------------
  await guard("database", "Platform", "Database connectivity", async () => {
    const t0 = Date.now();
    await sql`SELECT 1`;
    const ms = Date.now() - t0;
    add({ id: "database", group: "Platform", name: "Database connectivity", status: ms < 1500 ? "operational" : "degraded", detail: `Round trip ${ms} ms.`, lastVerified: nowIso, action: ms < 1500 ? null : "Check database region and connection pooling." });
  });

  await guard("migrations", "Platform", "Database migrations", async () => {
    const applied = (await tableExists(sql, "schema_migrations")) ? await sql<{ id: string; checksum: string; applied_at: Date }[]>`SELECT id, checksum, applied_at FROM schema_migrations` : [];
    const byId = new Map(applied.map((r) => [r.id, r]));
    const pending = MIGRATIONS.filter((m) => !byId.has(m.id)).map((m) => m.id);
    const changed = MIGRATIONS.filter((m) => byId.has(m.id) && byId.get(m.id)!.checksum !== createHash("sha256").update(m.sql).digest("hex")).map((m) => m.id);
    const last = applied.reduce<Date | null>((a, r) => (!a || r.applied_at > a ? r.applied_at : a), null);
    add({
      id: "migrations", group: "Platform", name: "Database migrations",
      status: changed.length ? "degraded" : pending.length ? "not-configured" : "operational",
      detail: `${MIGRATIONS.length - pending.length}/${MIGRATIONS.length} applied${pending.length ? `; pending: ${pending.join(", ")}` : ""}${changed.length ? `; checksum differs from code: ${changed.join(", ")}` : ""}.`,
      lastVerified: iso(last),
      action: changed.length ? "An applied migration was edited in code: restore the original or add a new migration." : pending.length ? "Review the plan on /admin/database and apply it there (owner only) or with npm run db:migrate after owner authorization." : null,
    });
  });

  const required = ["DATABASE_URL", "BROKER_ENC_KEY", "ADMIN_EMAILS", "RESEND_API_KEY", "EMAIL_FROM"];
  const missing = required.filter((k) => !set(k));
  add({ id: "core-config", group: "Platform", name: "Core configuration", status: missing.length ? "not-configured" : "operational", detail: missing.length ? `Not set: ${missing.join(", ")}.` : `All ${required.length} required variables are set (values not shown).`, lastVerified: missing.length ? null : nowIso, action: missing.length ? `Set ${missing.join(", ")} in the hosting environment.` : null });

  add({ id: "email", group: "Platform", name: "E-mail delivery (sign-in codes, alerts)", status: set("RESEND_API_KEY") && set("EMAIL_FROM") ? "operational" : "not-configured", detail: set("RESEND_API_KEY") && set("EMAIL_FROM") ? "Resend is configured. Delivery is not probed (that would send mail)." : "RESEND_API_KEY or EMAIL_FROM is missing: sign-up codes and alert e-mails cannot be sent.", action: set("RESEND_API_KEY") && set("EMAIL_FROM") ? null : "Configure Resend and a verified sender address." });

  add({ id: "error-reporting", group: "Platform", name: "Error reporting", status: "not-configured", detail: "Errors go to the hosting provider's function logs only; no error-tracking service is integrated.", action: "Choose an error-tracking service (owner decision; may be paid) or rely on Vercel log drains." });

  // ---------------- Scheduling ----------------
  add({ id: "cron-scheduled", group: "Scheduling", name: "Scheduled daily jobs", status: "operational", detail: SCHEDULED_CRONS.map((c) => `${c.path} (${c.schedule} UTC): ${c.purpose}`).join("; "), lastVerified: null, action: null });
  add({ id: "cron-secret", group: "Scheduling", name: "Background job authentication (CRON_SECRET)", status: set("CRON_SECRET") ? "operational" : "not-configured", detail: set("CRON_SECRET") ? "Set (value not shown)." : "CRON_SECRET is not set: the minute-level intelligence job cannot be authenticated.", action: set("CRON_SECRET") ? null : "Set CRON_SECRET (a long random value) in Production." });
  add({ id: "worker", group: "Scheduling", name: "Market-hours worker (scans, monitoring, alerts)", status: "not-configured", detail: "/api/cron/intelligence is not scheduled: the current hosting plan runs cron jobs daily only. Scans advance while the page is open; monitoring and alerts run once a day after the EOD load.", action: "Approve a minute-level scheduler (see PRODUCTION_READINESS.md: Vercel Pro cron or an external scheduler) and CRON_SECRET." });

  // ---------------- Market data ----------------
  const expected = expectedEodSession(now);
  await guard("eod", "Market data", "NSE end-of-day files", async () => {
    if (!(await tableExists(sql, "eod_days"))) {
      add({ id: "eod", group: "Market data", name: "NSE end-of-day files", status: "not-configured", detail: "eod_days table missing.", action: "Run the end-of-day loader." });
      return;
    }
    const rows = await sql<{ kind: string; d: string; loaded_at: Date }[]>`
      SELECT kind, max(d)::text AS d, max(loaded_at) AS loaded_at FROM eod_days WHERE status = 'ok' GROUP BY kind`;
    const [{ errors }] = await sql<{ errors: number }[]>`SELECT count(*)::int AS errors FROM eod_days WHERE status NOT IN ('ok', 'no_data') AND loaded_at > now() - interval '7 days'`;
    for (const kind of ["equity", "index", "fo"]) {
      const r = rows.find((x) => x.kind === kind);
      const label = { equity: "Equity bhavcopy", index: "Index bhavcopy", fo: "F&O bhavcopy" }[kind]!;
      const behind = r ? sessionsBetween(r.d, expected) : null;
      add({
        id: `eod-${kind}`, group: "Market data", name: `${label} (end of day)`,
        status: !r ? "not-configured" : behind === 0 ? (errors ? "degraded" : "operational") : behind === 1 ? "degraded" : "unavailable",
        detail: !r ? "Never loaded." : `Latest session ${r.d}; expected ${expected}${behind ? ` (${behind} session${behind > 1 ? "s" : ""} behind)` : ""}. Load errors in 7 days: ${errors}.`,
        lastVerified: r ? iso(r.loaded_at) : null, freshness: r ? `EOD ${r.d}` : null,
        action: !r ? "Run /api/cron/eod." : behind ? "Check the daily /api/cron/eod run in the Vercel cron logs." : errors ? "Inspect eod_days rows with errors." : null,
      });
    }
    const [snap] = await sql<{ d: string | null; n: number }[]>`SELECT max(d)::text AS d, count(*)::int AS n FROM screener_snapshot`;
    add({ id: "screener-snapshot", group: "Market data", name: "Screener snapshot", status: snap?.d === expected ? "operational" : snap?.d ? "degraded" : "not-configured", detail: snap?.d ? `${snap.n} symbols as of ${snap.d}.` : "Empty.", freshness: snap?.d ? `EOD ${snap.d}` : null, lastVerified: null, action: snap?.d === expected ? null : "Rebuilt by /api/cron/eod after each load." });
  });

  await guard("instruments", "Market data", "Instrument master", async () => {
    if (!(await tableExists(sql, "instrument_syncs"))) {
      add({ id: "instruments", group: "Market data", name: "Instrument master", status: "not-configured", detail: "instrument_syncs table missing.", action: "Run /api/cron/instruments." });
      return;
    }
    const [r] = await sql<{ finished_at: Date | null; file_date: string | null }[]>`SELECT max(finished_at) AS finished_at, max(file_date)::text AS file_date FROM instrument_syncs WHERE status = 'ok'`;
    const ageH = r?.finished_at ? (now.getTime() - r.finished_at.getTime()) / 3_600_000 : null;
    const [{ active }] = (await tableExists(sql, "derivative_contracts")) ? await sql<{ active: number }[]>`SELECT count(*)::int AS active FROM derivative_contracts WHERE expiry >= ${now.toISOString().slice(0, 10)}` : [{ active: 0 }];
    add({ id: "instruments", group: "Market data", name: "Instrument master (ICICI security master)", status: ageH === null ? "not-configured" : ageH <= 36 ? "operational" : "degraded", detail: `Last successful sync ${r?.finished_at ? `${Math.round(ageH!)} h ago` : "never"}; ${active} active derivative contracts.`, lastVerified: iso(r?.finished_at), freshness: r?.file_date ? `file ${r.file_date}` : null, action: ageH !== null && ageH <= 36 ? null : "Check the daily /api/cron/instruments run." });
  });

  await guard("constituents", "Market data", "Index constituents", async () => {
    const rows = (await tableExists(sql, "index_constituents")) ? await sql<{ index_key: string; updated_at: Date }[]>`SELECT index_key, max(updated_at) AS updated_at FROM index_constituents GROUP BY index_key` : [];
    const total = o.constituentIndexCount ?? rows.length;
    const stale = rows.filter((r) => now.getTime() - r.updated_at.getTime() > 3 * 86_400_000).length;
    add({ id: "constituents", group: "Market data", name: "Index constituents (NSE files)", status: rows.length ? (stale ? "degraded" : "operational") : "not-configured", detail: `${rows.length} of ${total} indices stored (downloaded on first use); ${stale} older than 3 days. Current membership only, not point-in-time.`, lastVerified: iso(rows.reduce<Date | null>((a, r) => (!a || r.updated_at > a ? r.updated_at : a), null)), action: stale ? "Lists refresh on next use; a scan or the Indices page triggers it." : null });
  });

  await guard("live-data", "Market data", "Live quotes and option chains", async () => {
    const appKeys = { Zerodha: set("KITE_API_KEY") && set("KITE_API_SECRET"), Upstox: set("UPSTOX_CLIENT_ID") && set("UPSTOX_CLIENT_SECRET"), Fyers: set("FYERS_APP_ID") && set("FYERS_SECRET"), Angel: set("ANGEL_API_KEY") };
    const rows = (await tableExists(sql, "broker_connections")) ? await sql<{ broker: string; n: number; latest: Date | null }[]>`SELECT broker, count(*)::int AS n, max(updated_at) AS latest FROM broker_connections WHERE status = 'connected' GROUP BY broker` : [];
    const conns = rows.map((r) => `${r.broker} ×${r.n}`).join(", ") || "none";
    add({ id: "live-data", group: "Market data", name: "Live quotes and option chains (user broker sessions)", status: rows.length ? "operational" : "degraded", detail: `Connected broker sessions: ${conns}. Broker apps with platform keys: ${Object.entries(appKeys).filter(([, v]) => v).map(([k]) => k).join(", ") || "none"} (ICICI, Dhan and Kotak use per-user keys). Live data is visible only to the user whose session supplied it; there is no streaming feed.`, lastVerified: iso(rows.reduce<Date | null>((a, r) => (r.latest && (!a || r.latest > a) ? r.latest : a), null)), action: rows.length ? null : "Connect a broker on /brokers to see live data." });
  });
  add({ id: "licensed-feed", group: "Market data", name: "Licensed real-time market-data feed", status: "blocked", detail: "None configured. Without it, users without a broker session get end-of-day data only, and live data cannot be redistributed.", action: "Owner decision: choose an authorised vendor and sign an exchange data-redistribution agreement (paid)." });
  add({ id: "intraday", group: "Market data", name: "Intraday OHLCV store", status: "unavailable", detail: "No intraday bar history is stored; intraday, scalping and BTST setups return INSUFFICIENT DATA.", action: "Needs a licensed intraday source or a broker-session ingestion design (Milestone 4.1D)." });
  add({ id: "derivatives-history", group: "Market data", name: "Option premium, IV and per-contract OI history", status: "unavailable", detail: "Only the latest F&O session is kept per contract, so IV rank/percentile, premium history and option backtests are unavailable.", action: "Milestone 4.1E: persist daily F&O bhavcopies (storage cost estimate in PRODUCTION_READINESS.md)." });
  add({ id: "margin", group: "Market data", name: "Margin data (SPAN, exposure)", status: "blocked", detail: "No margin source. Selling plans are never execution-validated.", action: "Needs a broker margin API per user or NSE SPAN files under licence." });
  add({ id: "calendar", group: "Market data", name: "NSE holiday calendar dataset", status: "not-configured", detail: "No verified holiday dataset is loaded; weekdays are treated as sessions and labelled 'holidays unverified'.", action: "Import NSE's published holiday list as an attributed calendar dataset (Milestone 4.1B)." });
  await guard("fundamentals", "Market data", "Fundamentals dataset", async () => {
    const [r] = (await tableExists(sql, "fundamentals_companies")) ? await sql<{ n: number; at: Date | null }[]>`SELECT count(*)::int AS n, max(imported_at) AS at FROM fundamentals_companies` : [{ n: 0, at: null }];
    add({ id: "fundamentals", group: "Market data", name: "Fundamentals dataset (Investment AI)", status: r.n ? "operational" : "blocked", detail: r.n ? `${r.n} companies imported.` : "No licensed fundamentals dataset imported: Investment AI returns INSUFFICIENT DATA.", lastVerified: iso(r.at), action: r.n ? null : "Owner decision: licence a fundamentals provider, then run scripts/import-fundamentals.ts." });
  });
  add({ id: "corporate-actions", group: "Market data", name: "Corporate actions", status: "unavailable", detail: "Prices are not adjusted for splits, bonuses or dividends.", action: "Needs a corporate-actions source (Milestone 4.1E)." });

  // ---------------- AI ----------------
  const providers = providerStatus(env);
  // A configured key is not proof the provider works: green only after an accepted answer in the last 7 days.
  const accepted7d = new Map<string, Date>();
  if (providers.some((p) => p.configured)) {
    await guard("ai-providers", "AI", "AI providers", async () => {
      if (!(await tableExists(sql, "ai_usage"))) return;
      for (const r of await sql<{ provider: string; last: Date }[]>`SELECT provider, max(at) AS last FROM ai_usage WHERE outcome = 'ok' AND at > ${new Date(now.getTime() - 7 * 86_400_000)} GROUP BY provider`) accepted7d.set(r.provider, r.last);
    });
  }
  for (const p of providers) {
    const last = accepted7d.get(p.id);
    add({
      id: `ai-${p.id}`, group: "AI", name: `AI provider: ${p.id}`,
      status: !p.configured ? "not-configured" : last ? "operational" : "degraded",
      detail: !p.configured ? (p.reason ?? "not configured") : last ? `Configured; model ${p.model}; last accepted answer ${last.toISOString()}.` : `Configured; model ${p.model}. No accepted answer in 7 days, so availability is unverified.`,
      lastVerified: iso(last ?? null),
      action: !p.configured ? `Optional: ${p.reason}.` : last ? null : "Run an explanation, or the agreed AI acceptance sample (AI_PRODUCTION_ACCEPTANCE.md).",
    });
  }
  const maxAi = o.aiAcceptanceMaxRecords ?? 50_000;
  await guard("ai-acceptance", "AI", "AI production acceptance (14 days)", async () => {
    if (!(await tableExists(sql, "ai_usage"))) return;
    const rows = await sql<{ at: Date; provider: string; model: string | null; prompt_id: string; prompt_version: string; input_tokens: number; output_tokens: number; cost_usd: number | null; latency_ms: number; outcome: string; error: string | null }[]>`
      SELECT at, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd::float AS cost_usd, latency_ms, outcome, error FROM ai_usage WHERE at > ${new Date(now.getTime() - 14 * 86_400_000)} ORDER BY at DESC LIMIT ${maxAi + 1}`;
    // Newest first, so a cap never drops the current prompt versions. Over the cap the totals would be partial, so the
    // row reports the window as incomplete instead of judging it.
    if (rows.length > maxAi) {
      add({
        id: "ai-acceptance", group: "AI", name: "AI production acceptance (14 days)", status: "degraded",
        detail: `More than ${maxAi.toLocaleString("en-US")} AI usage records in 14 days; the dashboard does not read them all, so acceptance is not judged here. Use the full report: scripts/ai/acceptance.ts report --days 14.`,
        lastVerified: iso(rows[0].at), action: "Run the acceptance report over the full window.",
      });
      return;
    }
    const s = summarizeAi(rows.map((r): UsageRecord => ({ at: r.at.toISOString(), userId: null, provider: r.provider as UsageRecord["provider"], model: r.model, promptId: r.prompt_id, promptVersion: r.prompt_version, inputTokens: r.input_tokens, outputTokens: r.output_tokens, costUsd: r.cost_usd, latencyMs: r.latency_ms, outcome: r.outcome as UsageRecord["outcome"], ...(r.error ? { error: r.error } : {}) })));
    const v = aiVerdict(s), t = s.totals;
    const reasons: Record<string, number> = {};
    for (const g of s.groups) for (const [k, n] of Object.entries(g.rejections)) reasons[k] = (reasons[k] ?? 0) + (n ?? 0);
    const fb = Object.values(s.fallback).reduce((a, f) => a + f.count, 0);
    const tokens = s.groups.reduce((a, g) => a + g.inputTokens + g.outputTokens, 0);
    const p95 = Math.max(0, ...s.groups.map((g) => g.latencyMs.p95 ?? 0));
    add({
      id: "ai-acceptance", group: "AI", name: "AI production acceptance (14 days)",
      status: v.pass ? "operational" : t.attempts >= 20 ? "degraded" : "blocked",
      detail: t.attempts ? `${t.attempts} paid attempts: ${t.accepted} accepted, ${t.rejected} rejected (${Object.entries(reasons).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}), ${t.errors} provider errors. Fallback served ${fb} times. ${tokens.toLocaleString("en-US")} tokens, $${t.costUsd.toFixed(4)} ($${t.wastedUsd.toFixed(4)} on rejected answers). Worst p95 latency ${p95} ms. ${v.pass ? "Meets the acceptance thresholds." : `Not accepted: ${v.failures.join("; ")}.`}` : "No paid AI attempts in 14 days: acceptance not measured.",
      lastVerified: s.to,
      action: v.pass ? null : t.attempts >= 20 ? "Review the rejection reasons (ai_usage.error) and the prompts." : "Agree the acceptance sample and spending cap (AI_PRODUCTION_ACCEPTANCE.md §3).",
    });
  });
  await guard("ai-health", "AI", "AI output health", async () => {
    if (!(await tableExists(sql, "ai_usage"))) {
      add({ id: "ai-health", group: "AI", name: "AI output health (24 h)", status: "not-configured", detail: "ai_usage table missing (migration 002).", action: "Apply migration 002." });
      return;
    }
    const rows = await sql<{ outcome: string; n: number; cost: number | null; last: Date | null }[]>`
      SELECT outcome, count(*)::int AS n, sum(cost_usd)::float AS cost, max(at) AS last FROM ai_usage WHERE at > ${new Date(now.getTime() - 86_400_000)} AND provider <> 'fallback' GROUP BY outcome`;
    const total = rows.reduce((a, r) => a + r.n, 0);
    const ok = rows.find((r) => r.outcome === "ok");
    const bad = total - (ok?.n ?? 0);
    const cost = rows.reduce((a, r) => a + (r.cost ?? 0), 0);
    const [week] = await sql<{ cost: number | null }[]>`SELECT sum(cost_usd)::float AS cost FROM ai_usage WHERE at > ${new Date(now.getTime() - 7 * 86_400_000)}`;
    add({
      id: "ai-health", group: "AI", name: "AI output health (24 h)",
      status: total === 0 ? (providers.some((p) => p.configured) ? "operational" : "not-configured") : bad / total > 0.2 ? "degraded" : "operational",
      detail: total ? `${total} provider calls: ${ok?.n ?? 0} accepted, ${bad} rejected or failed (${rows.filter((r) => r.outcome !== "ok").map((r) => `${r.outcome} ${r.n}`).join(", ") || "none"}). Spend: $${cost.toFixed(4)} (24 h), $${(week?.cost ?? 0).toFixed(4)} (7 days).` : "No provider calls in 24 h.",
      lastVerified: iso(ok?.last ?? null),
      action: total && bad / total > 0.2 ? "Rejected outputs are paid for and then discarded: review ai_usage.error and the prompt limits." : null,
    });
  });

  // ---------------- Intelligence ----------------
  await guard("scans", "Intelligence", "Scan jobs", async () => {
    if (!(await tableExists(sql, "scan_jobs"))) {
      add({ id: "scans", group: "Intelligence", name: "Scan jobs", status: "not-configured", detail: "Migration 003 not applied.", action: "Apply migration 003." });
      return;
    }
    const [r] = await sql<{ done: number; last: Date | null; stuck: number; failed: number; insufficient: number; scanned: number }[]>`
      SELECT count(*) FILTER (WHERE status = 'completed')::int AS done,
             max(finished_at) FILTER (WHERE status = 'completed') AS last,
             count(*) FILTER (WHERE status IN ('queued', 'running') AND created_at < ${new Date(now.getTime() - 3_600_000)})::int AS stuck,
             count(*) FILTER (WHERE status = 'failed' AND created_at > ${new Date(now.getTime() - 7 * 86_400_000)})::int AS failed,
             coalesce(sum((coverage->>'missingData')::int) FILTER (WHERE created_at > ${new Date(now.getTime() - 7 * 86_400_000)}), 0)::int AS insufficient,
             coalesce(sum((coverage->>'scanned')::int) FILTER (WHERE created_at > ${new Date(now.getTime() - 7 * 86_400_000)}), 0)::int AS scanned
      FROM scan_jobs`;
    const share = r.scanned ? r.insufficient / r.scanned : 0;
    add({ id: "scans", group: "Intelligence", name: "Scan jobs", status: r.stuck || r.failed ? "degraded" : share > 0.5 ? "degraded" : r.done ? "operational" : "not-configured", detail: `${r.done} completed (last ${r.last ? iso(r.last) : "never"}); ${r.stuck} queued/running for over an hour; ${r.failed} failed in 7 days; ${r.insufficient} of ${r.scanned} symbols scanned in 7 days had missing data.`, lastVerified: iso(r.last), action: r.stuck ? "Scans advance only while a browser polls or a scheduler runs: see the worker check." : share > 0.5 ? "Most scanned symbols lacked data: check data freshness rules and EOD loads." : null });
  });
  await guard("monitoring", "Intelligence", "Trade-plan monitoring and alerts", async () => {
    if (!(await tableExists(sql, "trade_plans"))) {
      add({ id: "monitoring", group: "Intelligence", name: "Trade-plan monitoring and alerts", status: "not-configured", detail: "Migration 005 not applied.", action: "Apply migration 005." });
      return;
    }
    const [r] = await sql<{ plans: number; active: number; last: Date | null; alerts: number }[]>`
      SELECT (SELECT count(*)::int FROM trade_plans) AS plans,
             (SELECT count(*)::int FROM trade_plans WHERE status NOT IN ('closed', 'cancelled', 'expired', 'invalidated')) AS active,
             (SELECT max(created_at) FROM trade_plan_events) AS last,
             (SELECT count(*)::int FROM price_alerts WHERE status = 'active') AS alerts`;
    add({ id: "monitoring", group: "Intelligence", name: "Trade-plan monitoring and alerts", status: r.plans || r.alerts ? "operational" : "not-configured", detail: `${r.plans} tracked plans (${r.active} open), ${r.alerts} active alerts. Evaluated once a day on end-of-day bars; no intraday monitoring.`, lastVerified: iso(r.last), action: r.plans || r.alerts ? "Intraday monitoring needs the market-hours worker and intraday data." : "No plans or alerts tracked yet: not verified end to end in production." });
  });
  await guard("notifications", "Intelligence", "Notifications", async () => {
    if (!(await tableExists(sql, "notifications"))) {
      add({ id: "notifications", group: "Intelligence", name: "Notifications", status: "not-configured", detail: "Migration 006 not applied.", action: "Apply migration 006." });
      return;
    }
    const [r] = await sql<{ n: number; emailed: number; last: Date | null }[]>`SELECT count(*)::int AS n, count(emailed_at)::int AS emailed, max(created_at) AS last FROM notifications`;
    add({ id: "notifications", group: "Intelligence", name: "Notifications (in-app and e-mail)", status: r.n ? "operational" : "not-configured", detail: `${r.n} notifications created, ${r.emailed} e-mailed. Delivery failures are not recorded per message.`, lastVerified: iso(r.last), action: r.n ? null : "No notification has been produced in production yet: not verified end to end." });
  });
  await guard("paper", "Intelligence", "Paper trading", async () => {
    if (!(await tableExists(sql, "paper_accounts"))) {
      add({ id: "paper", group: "Intelligence", name: "Paper trading", status: "not-configured", detail: "Migration 007 not applied.", action: "Apply migration 007." });
      return;
    }
    const [r] = await sql<{ accounts: number; orders: number; fills: number; last: Date | null }[]>`SELECT (SELECT count(*)::int FROM paper_accounts) AS accounts, (SELECT count(*)::int FROM paper_orders) AS orders, (SELECT count(*)::int FROM paper_fills) AS fills, (SELECT max(created_at) FROM paper_orders) AS last`;
    add({ id: "paper", group: "Intelligence", name: "Paper trading", status: !isEnabled("PAPER_TRADING", env) ? "not-configured" : r.fills ? "operational" : "degraded", detail: `${r.accounts} accounts, ${r.orders} orders, ${r.fills} fills. Fills are simulated on end-of-day bars.`, lastVerified: iso(r.last), action: r.fills ? null : "No simulated fill has occurred in production yet: not verified end to end." });
  });
  await guard("developer-accounts", "Intelligence", "Developer accounts", async () => {
    const on = isEnabled("DEVELOPER_ACCOUNTS", env);
    const [r] = (await tableExists(sql, "dev_organizations")) ? await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM dev_organizations` : [{ n: 0 }];
    add({ id: "developer-accounts", group: "Intelligence", name: "Developer accounts and API keys", status: on ? "operational" : "not-configured", detail: `Flag ${on ? "on" : "off"}; ${r.n} organisations. Billing and commercial licences are not active.`, action: on ? null : "Set TXP_FLAG_DEVELOPER_ACCOUNTS=1 to open /developers/account (owner decision)." });
  });

  // ---------------- Security and compliance ----------------
  const flags = (Object.keys(FLAGS) as Flag[]).map((f) => `${f} ${isEnabled(f, env) ? "on" : "off"}`).join(", ");
  // ---------------- Analytics engines (4.1A.1.6) ----------------
  for (const c of validationChecks()) add(c);
  await guard("analytics-inventory", "Analytics engines", "Analytics inventory", async () => { add(inventoryCheck(await enginePatternCounts(env, o.fetch ?? fetch), undefined, now)); });
  await guard("quant-engine", "Analytics engines", "Python quant engine", async () => {
    for (const c of await engineChecks(env, o.fetch, now)) add(c);
    add(routingCheck(env, undefined, now));
  });
  await guard("quant-shadow", "Analytics engines", "Shadow validation (TypeScript vs Python, production inputs)", async () => {
    const name = "Shadow validation (TypeScript vs Python, production inputs)";
    const st = await shadowStats(sql);
    const mode = quantMode(env);
    if (!st) {
      add({ id: "quant-shadow", group: "Analytics engines", name, status: "not-configured", detail: `Register table missing (migration 008). Router mode: ${mode}; comparisons, if any, go only to the server logs.`, action: "Apply migration 008, then set QUANT_ENGINE_MODE=shadow (QUANT_ENGINE_SHADOW_VALIDATION.md)." });
      return;
    }
    const v = evaluateShadow(st, now);
    add({
      id: "quant-shadow", group: "Analytics engines", name,
      status: v.status === "criteria-met" ? "operational" : v.status === "discrepancies" ? "degraded" : mode === "shadow" ? "degraded" : "not-configured",
      detail: `${v.summary} Router mode: ${mode}.`,
      lastVerified: iso(st.lastAt),
      action: v.status === "discrepancies" ? "Investigate the mismatched observations (outcome = 'mismatch') before approving any calculation for primary mode." : v.status === "criteria-met" ? null : mode !== "shadow" ? "Set QUANT_ENGINE_MODE=shadow once the engine is deployed." : "Observation period in progress: do not approve primary mode yet.",
    });
  });

  add({ id: "flags", group: "Security and compliance", name: "Feature flags", status: "operational", detail: `${flags}. LIVE_EXECUTION cannot be enabled in this release.`, lastVerified: nowIso });
  const regulated = (["ACTIONABLE_RECOMMENDATIONS", "PERSONALIZED_RECOMMENDATIONS"] as Flag[]).filter((f) => isEnabled(f, env));
  add({ id: "regulatory", group: "Security and compliance", name: "Regulatory review (SEBI RA/IA, data redistribution)", status: "blocked", detail: regulated.length ? `${regulated.join(" and ")} enabled while the regulatory review is outstanding. Acceptable only while the site is private to the owner.` : "Regulated features are off; review outstanding before any public activation.", action: "Qualified legal/compliance review before public access (docs/intelligence/regulatory.md)." });
  await guard("rate-limits", "Security and compliance", "Rate limiting", async () => {
    const shared = await tableExists(sql, "rate_limit_windows");
    add({
      id: "rate-limits", group: "Security and compliance", name: "Rate limiting",
      status: shared ? "operational" : "degraded",
      detail: shared ? "Per-user endpoint limits are enforced per instance and across all instances (rate_limit_windows, migration 009)." : "Per-user limits are kept in server memory per instance only: migration 009 (shared counters) is not applied.",
      action: shared ? null : "Apply migration 009 (scripts/migrate.ts) to share limits across instances.",
    });
  });
  add({ id: "backups", group: "Security and compliance", name: "Backups and disaster recovery", status: "blocked", detail: "Not verifiable from the application. No restore test has been performed.", action: "Owner: confirm Neon point-in-time restore retention on the current plan and authorise a restore test on a branch." });

  // Outstanding owner actions: every check above that asks for something, collected in one place.
  const pending = out.filter((c) => c.action && c.status !== "operational");
  add({ id: "owner-actions", group: "Security and compliance", name: "Outstanding owner actions", status: pending.length ? "blocked" : "operational", detail: pending.length ? `${pending.length} checks need action: ${pending.map((c) => c.id).join(", ")}.` : "None.", lastVerified: nowIso, action: pending.length ? "See each check's action above." : null });

  return out;
}

export const STATUS_ORDER: ReadinessStatus[] = ["unavailable", "blocked", "degraded", "not-configured", "operational"];
export function summarise(checks: ReadinessCheck[]): Record<ReadinessStatus, number> {
  const s = { operational: 0, degraded: 0, unavailable: 0, "not-configured": 0, blocked: 0 } as Record<ReadinessStatus, number>;
  for (const c of checks) s[c.status]++;
  return s;
}
