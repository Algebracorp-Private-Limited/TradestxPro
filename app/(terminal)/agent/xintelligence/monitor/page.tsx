import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { monitorState } from "@/lib/intelligence/xi/monitor-server";
import { dueTasks, TASKS, workerHealth } from "@/lib/intelligence/xi/monitor-schedule";
import { ACTIONS, SEVERITY_LABEL, type MonitorAction, type Severity } from "@/lib/intelligence/xi/monitor-decision";

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Continuous monitoring", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const SEV: Record<Severity, string> = { L1: "bg-amber-500/10 text-amber-700", L2: "bg-orange-500/15 text-orange-700", L3: "bg-rose-500/15 text-rose-600", L4: "bg-rose-600 text-white" };
const ACT: Partial<Record<MonitorAction, string>> = { ENTER: "text-up", ADD: "text-up", HOLD: "text-sky-700", "TRAIL SL": "text-teal-700", "PARTIAL EXIT": "text-amber-700", REDUCE: "text-amber-700", HEDGE: "text-purple-700", EXIT: "text-down", "REVERSAL WARNING": "text-amber-700", "REVERSAL CONFIRMED": "text-down", "DATA INTERRUPTED": "text-down" };
const HEALTH = { ok: "border-emerald-500/40 bg-emerald-500/5 text-up", warn: "border-amber-500/40 bg-amber-500/5 text-amber-700", error: "border-rose-500/40 bg-rose-500/5 text-rose-600" };
const ist = (s: number | string | undefined) => (s === undefined ? "—" : new Date(typeof s === "number" ? s * 1000 : s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }));

/** XI.18 continuous monitoring (owner only): worker health, the schedule, and the current decision per position. */
export default async function MonitorPage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const s = await monitorState((await ownerUserId())?.id ?? user!.id);
  const now = new Date(), h = workerHealth(s.beat, now), plan = dueTasks(now, s.last);
  const decisions = Object.values(s.decisions).sort((a, b) => (b.severity ?? "L0").localeCompare(a.severity ?? "L0"));
  return (
    <div className="space-y-4" data-testid="xi-monitor">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3"><h1 className="text-xl font-semibold">Continuous monitoring</h1><Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link></div>
        <p className="text-sm text-muted">A server-side worker monitors open positions, priority instruments, the market and crypto on the NSE calendar. It does not need a browser. Each position gets one of 14 actions with a severity. Hard risk rules (stops, loss limits, exposure) act at once and never wait for indicator or AI confirmation. Nothing is traded, and an opposite trade is never opened automatically.</p>
      </header>
      <p className={`${card} ${HEALTH[h.level]}`} data-testid="xm-health"><span className="font-semibold">Worker:</span> {h.label} · session {plan.session}{plan.tradingDay ? "" : " (not a trading day)"}{plan.dayNote ? ` · ${plan.dayNote}` : ""}{s.lock ? ` · tick running (${s.lock.by})` : ""}</p>
      <section className={card} data-testid="xm-decisions">
        <h2 className="mb-1 text-sm font-semibold">Positions</h2>
        {decisions.length ? (
          <table className="w-full"><thead className="text-muted"><tr><th className="text-left">Position</th><th className="text-left">Action</th><th className="text-left">Severity</th><th className="text-right">P&amp;L</th><th className="text-left">Reasons</th><th className="text-left">Since</th></tr></thead>
            <tbody>{decisions.map((d) => (
              <tr key={d.key} className="border-t border-line align-top"><td className="py-1 pr-2 font-medium">{d.label}</td><td className={`pr-2 font-semibold ${ACT[d.action] ?? ""}`}>{d.action}</td>
                <td className="pr-2">{d.severity ? <span className={`rounded px-1.5 py-0.5 ${SEV[d.severity]}`}>{d.severity}</span> : "—"}</td>
                <td className={`pr-2 text-right ${d.pnlPct === null ? "" : d.pnlPct >= 0 ? "text-up" : "text-down"}`}>{d.pnlPct === null ? "—" : `${d.pnlPct}%`}</td>
                <td className="pr-2">{d.reasons.join(" ")}{d.deteriorating.length > 0 && <span className="block text-muted">Against: {d.deteriorating.map((x) => x.label).join("; ")}</span>}</td><td className="text-muted">{ist(d.changedAt)}</td></tr>
            ))}</tbody></table>
        ) : <p className="text-muted">No open positions are being monitored. The worker records a decision for each open stock holding and options position.</p>}
      </section>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className={card} data-testid="xm-schedule">
          <h2 className="mb-1 text-sm font-semibold">Schedule</h2>
          <table className="w-full"><tbody>{TASKS.map((t) => (
            <tr key={t.id} className="border-t border-line"><td className="py-0.5 pr-2">{t.label}</td><td className="pr-2 text-muted">{t.every}</td><td className="pr-2">{ist(s.last[t.id])}</td>
              <td className={(s.failures[t.id] ?? 0) > 0 ? "text-down" : plan.due.some((d) => d.id === t.id) ? "text-sky-700" : "text-soft"}>{(s.failures[t.id] ?? 0) > 0 ? `${s.failures[t.id]} failure(s), retry ${ist(s.retryAt[t.id])}` : plan.due.some((d) => d.id === t.id) ? "due" : "—"}</td></tr>
          ))}</tbody></table>
          {s.market && <p className="mt-2"><span className="text-soft">Market:</span> {s.market.regime ?? "unclassified"} ({ist(s.market.at)})</p>}
        </section>
        <section className={card} data-testid="xm-runs">
          <h2 className="mb-1 text-sm font-semibold">Recent runs</h2>
          {s.runs.length ? <ul className="space-y-0.5">{s.runs.slice(0, 15).map((r, i) => <li key={i} className={r.ok ? "" : "text-down"}>{ist(r.at)} · {r.task} · {r.ok ? "ok" : "failed"} · {r.note} <span className="text-muted">({r.ms} ms)</span></li>)}</ul> : <p className="text-muted">No runs recorded yet.</p>}
          {Object.keys(s.days).length > 0 && <><h3 className="mt-2 font-semibold">Daily summaries</h3><ul>{Object.entries(s.days).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7).map(([d, x]) => <li key={d}>{d}: {x.note}; {x.alerts} alert{x.alerts === 1 ? "" : "s"}; {x.failures} failed run{x.failures === 1 ? "" : "s"}</li>)}</ul></>}
        </section>
      </div>
      <section className={card} data-testid="xm-actions">
        <h2 className="mb-1 text-sm font-semibold">Actions and severity</h2>
        <p>{ACTIONS.map((a) => <span key={a} className={`mr-2 inline-block font-medium ${ACT[a] ?? "text-soft"}`}>{a}</span>)}</p>
        <p className="mt-1">{(Object.keys(SEVERITY_LABEL) as Severity[]).map((k) => <span key={k} className={`mr-2 rounded px-1.5 py-0.5 ${SEV[k]}`}>{k} {SEVERITY_LABEL[k]}</span>)}</p>
        <p className="mt-2 text-[11px] text-muted">Hosting: run <code>scripts/xi-monitor-worker.mjs</code> on an always-on host, with XI_MONITOR_URL and CRON_SECRET. An external scheduler can call <code>/api/cron/xi-monitor</code> every minute as a fallback. Ticks are locked, bounded and resumable.</p>
      </section>
    </div>
  );
}
