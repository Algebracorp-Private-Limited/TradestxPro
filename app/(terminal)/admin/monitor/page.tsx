import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { flagStates } from "@/lib/flags";
import { FEATURE_GATES, effectiveGate } from "@/lib/compliance/register";
import { adminMonitor } from "@/lib/compliance/server";
import { runReadiness, summarise } from "@/lib/readiness";
import { CONSTITUENT_FILES } from "@/lib/constituents";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Administrator monitor", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const stat = (k: string, v: string | number | null, tone = "text-indigo-700") => <p key={k} className={`${card} py-2`}><span className="block text-[10px] uppercase tracking-wide text-muted">{k}</span><span className={`text-lg font-semibold ${tone}`}>{v ?? "—"}</span></p>;
const mask = (email: string) => email.replace(/^(.{2}).*(@.*)$/, "$1•••$2");

/** XI.24 administrator monitoring panel. */
export default async function MonitorPage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const m = await adminMonitor();
  const health = await runReadiness(await db(), { constituentIndexCount: Object.keys(CONSTITUENT_FILES).length + 1 }).then(summarise).catch(() => null);
  return (
    <div className="space-y-4" data-testid="admin-monitor">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Administrator monitor</h1>
        <p className="text-sm text-muted">Users, subscriptions and their validity, feature permissions, usage, AI consumption, chart entitlements, broker access, system health, security incidents and audit logs. Subscriptions change ordinary features only; owner-only and regulated features are not part of any plan.</p>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stat("Users", m.users.total, "text-sky-700")}{stat("Email verified", m.users.verified, "text-up")}{stat("New (30 days)", m.users.new30, "text-purple-700")}{stat("Locked now", m.users.locked, m.users.locked ? "text-down" : "text-indigo-700")}
        {stat("AI calls (30 days)", m.ai?.calls30 ?? null, "text-purple-700")}{stat("AI tokens (30 days)", m.ai ? m.ai.tokens30.toLocaleString("en-IN") : null)}{stat("AI cost (30 days)", m.ai?.cost30 !== null && m.ai?.cost30 !== undefined ? `$${m.ai.cost30.toFixed(2)}` : null, "text-amber-700")}{stat("AI errors (30 days)", m.ai?.errors30 ?? null, m.ai?.errors30 ? "text-down" : "text-indigo-700")}
      </div>

      <section className={card}>
        <h2 className="mb-1 font-semibold">Subscriptions, validity and entitlements</h2>
        <p className="mb-1 text-soft">By plan: {m.users.byPlan.map((p) => `${p.plan} ${p.n}`).join(" · ")}. Payments are not integrated: plans are set on the account. An expired trial falls back to Essential features.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[900px]"><thead className="text-muted"><tr>{["User", "Plan", "Valid", "Trial ends", "Indicators", "Layouts", "Screener", "Options screener", "Strategy Lab", "XScript", "AI reports", "Portfolio risk"].map((h) => <th key={h} className="pr-2 text-left font-medium">{h}</th>)}</tr></thead>
          <tbody>{m.subscriptions.map((s) => <tr key={s.id} className="border-t border-line"><td className="py-0.5 pr-2">{mask(s.email)}</td><td className="pr-2 capitalize text-purple-700">{s.plan}</td><td className={`pr-2 ${s.valid ? "text-up" : "text-down"}`}>{s.valid ? "yes" : "expired"}</td><td className="pr-2">{s.trialEndsAt?.slice(0, 10) ?? "—"}</td><td className="pr-2">{s.features.indicators ?? "unlimited"}</td><td className="pr-2">{s.features.layouts}</td><td className="pr-2">{s.features.screener}</td><td className="pr-2">{s.features.optionsScreener}</td><td className="pr-2">{s.features.strategyLab ? "yes" : "no"}</td><td className="pr-2">{s.features.xscript}</td><td className="pr-2">{s.features.aiReports}</td><td>{s.features.portfolioRisk ? "yes" : "no"}</td></tr>)}</tbody></table></div>
      </section>

      <section className={card}>
        <h2 className="mb-1 font-semibold">Feature permissions</h2>
        <div className="flex flex-wrap gap-1">{FEATURE_GATES.map((g) => <span key={g.id} className={`rounded border px-1.5 py-0.5 ${effectiveGate(g.id) === "RETAINED" ? "border-emerald-500/40 text-emerald-800" : effectiveGate(g.id) === "OWNER ONLY" ? "border-purple-500/40 text-purple-800" : "border-red-500/40 text-red-700"}`}>{g.label}: {effectiveGate(g.id)}</span>)}</div>
        <p className="mt-1 text-muted">Flags: {flagStates().map((f) => `${f.flag} ${f.enabled ? "on" : "off"}`).join(" · ")}. <Link className="text-sky-700 underline" href="/admin/compliance">Compliance panel</Link></p>
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        <section className={card}>
          <h2 className="mb-1 font-semibold">Usage</h2>
          <ul>{m.usage.map((u) => <li key={u.label} className="flex justify-between border-t border-line py-0.5"><span>{u.label}</span><span className="font-medium text-sky-700">{u.n ?? "not set up"}</span></li>)}</ul>
        </section>
        <section className={card}>
          <h2 className="mb-1 font-semibold">AI consumption by provider (30 days)</h2>
          {m.ai?.byProvider.length ? <ul>{m.ai.byProvider.map((p) => <li key={p.provider} className="flex justify-between border-t border-line py-0.5"><span>{p.provider}</span><span>{p.calls} calls{p.cost !== null ? ` · $${p.cost.toFixed(2)}` : ""}</span></li>)}</ul> : <p className="text-muted">{m.ai ? "No AI calls in the last 30 days." : "AI usage table (migration 002) is not set up."}</p>}
        </section>
        <section className={card}>
          <h2 className="mb-1 font-semibold">Broker access</h2>
          {m.brokers.length ? <ul>{m.brokers.map((b) => <li key={b.broker} className="flex justify-between border-t border-line py-0.5"><span className="capitalize">{b.broker}</span><span><span className="text-up">{b.connected} connected</span> / {b.total}{b.errors ? <span className="text-down"> · {b.errors} with errors</span> : null}</span></li>)}</ul> : <p className="text-muted">No broker connections.</p>}
          <p className="mt-1 text-muted">Read-only market data and login only; no account can place orders through the platform.</p>
        </section>
        <section className={card}>
          <h2 className="mb-1 font-semibold">System health</h2>
          {health ? <ul>{Object.entries(health).map(([k, v]) => <li key={k} className="flex justify-between border-t border-line py-0.5"><span>{k}</span><span className={k === "operational" ? "text-up" : v ? "text-amber-700" : ""}>{v}</span></li>)}</ul> : <p className="text-muted">Readiness checks could not run.</p>}
          <p className="mt-1"><Link className="text-sky-700 underline" href="/admin/readiness">Full readiness report</Link></p>
        </section>
      </div>

      <section className={card}>
        <h2 className="mb-1 font-semibold text-red-700">Security incidents</h2>
        {m.security.length ? <div className="overflow-x-auto"><table className="w-full min-w-[600px]"><tbody>{m.security.map((s, i) => <tr key={i} className="border-t border-line"><td className="py-0.5 pr-2 whitespace-nowrap text-muted">{s.at.slice(0, 19).replace("T", " ")}</td><td className="pr-2 font-medium text-red-700">{s.action}</td><td className="pr-2">{s.user ?? "—"}</td><td className="font-mono text-[10px] text-soft">{JSON.stringify(s.detail ?? {}).slice(0, 160)}</td></tr>)}</tbody></table></div> : <p className="text-muted">No failed logins, lockouts or refused actions recorded.</p>}
      </section>

      <section className={card}>
        <h2 className="mb-1 font-semibold">Audit log (latest 100)</h2>
        <div className="max-h-96 overflow-auto"><table className="w-full"><tbody>{m.audit.map((a, i) => <tr key={i} className="border-t border-line"><td className="py-0.5 pr-2 whitespace-nowrap text-muted">{a.at.slice(0, 19).replace("T", " ")}</td><td className="pr-2">{a.action}</td><td>{a.user ?? "—"}</td></tr>)}</tbody></table></div>
      </section>
    </div>
  );
}
