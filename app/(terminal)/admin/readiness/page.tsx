import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db, isDbConfigured } from "@/lib/db";
import { CONSTITUENT_FILES } from "@/lib/constituents";
import { runReadiness, summarise, STATUS_ORDER, type ReadinessCheck, type ReadinessStatus } from "@/lib/readiness";
import { quantConfigFromEnv } from "@/lib/quant/client";
import { EngineVerify } from "@/components/admin/engine-verify";

/** Title only for administrators, so other users get no hint that the page exists. */
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Production readiness (admin)" } : {};
}
export const dynamic = "force-dynamic";

const LABEL: Record<ReadinessStatus, string> = { operational: "Operational", degraded: "Degraded", unavailable: "Unavailable", "not-configured": "Not configured", blocked: "Blocked" };
const TONE: Record<ReadinessStatus, string> = {
  operational: "border-up/40 bg-up/10 text-up",
  degraded: "border-accent/60 bg-accent/10 text-accent",
  unavailable: "border-down/40 bg-down/10 text-down",
  "not-configured": "border-line bg-white/5 text-muted",
  blocked: "border-down/40 bg-down/10 text-down",
};
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" : "—");

export default async function Readiness() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  if (!isDbConfigured()) return <p className="text-sm text-muted">Database not configured.</p>;
  const checkedAt = new Date().toISOString();
  const checks = await runReadiness(await db(), { constituentIndexCount: Object.keys(CONSTITUENT_FILES).length + 1 });
  const summary = summarise(checks);
  const groups = [...new Set(checks.map((c) => c.group))];

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Production readiness</h1>
        <p className="mt-1 text-sm text-muted">Admin only. Checked live at {fmt(checkedAt)}. Secret values are never shown, only whether they are set. See docs/project/PRODUCTION_READINESS.md for owner actions.</p>
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Summary">
        {STATUS_ORDER.map((s) => (
          <div key={s} className={`rounded-2xl border p-4 ${TONE[s]}`}>
            <p className="font-mono text-3xl font-semibold">{summary[s]}</p>
            <p className="text-xs">{LABEL[s]}</p>
          </div>
        ))}
      </section>

      <EngineVerify configured={quantConfigFromEnv() !== null} />

      {groups.map((g) => (
        <section key={g} className="overflow-hidden rounded-2xl border border-line bg-panel">
          <h2 className="border-b border-line px-4 py-3 text-sm font-medium text-soft">{g}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>{["Check", "Status", "Detail", "Last verified", "Freshness", "Corrective action"].map((h) => <th key={h} scope="col" className="px-4 py-2 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line align-top">
                {checks.filter((c) => c.group === g).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)).map((c: ReadinessCheck) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-medium">{c.name}</td>
                    <td className="px-4 py-2"><span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${TONE[c.status]}`}>{LABEL[c.status]}</span></td>
                    <td className="min-w-[18rem] px-4 py-2 text-muted">{c.detail}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-muted">{fmt(c.lastVerified)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-muted">{c.freshness ?? "—"}</td>
                    <td className="min-w-[14rem] px-4 py-2 text-muted">{c.action ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}
