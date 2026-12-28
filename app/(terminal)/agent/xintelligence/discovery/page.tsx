import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { isEnabled } from "@/lib/flags";
import { LANE_IDS, LANES } from "@/lib/intelligence/xi/discovery";
import { discoveryReady, heartbeats, itemsFor, runsFor, type RunRow } from "@/lib/intelligence/xi/discovery-store";
import { RunDiscovery } from "@/components/agent/discovery-actions";
import { schedulerStatus } from "@/lib/intelligence/xi/scheduler-status";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Autonomous discovery", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const IST_DAY = (d: Date) => new Date(d.getTime() + 19_800_000).toISOString().slice(0, 10);
const ist = (s: string | Date | null) => (s ? new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—");
const RUN_TONE: Record<string, string> = { running: "text-sky-700", completed: "text-up", blocked: "text-amber-700", failed: "text-down", cancelled: "text-muted" };
const ITEM_TONE: Record<string, string> = { qualified: "text-up", watch: "text-amber-700", rejected: "text-muted", failed: "text-down", queued: "text-muted", scanning: "text-sky-700", skipped: "text-muted" };

/** XI.25A.03 autonomous discovery (owner only): per-lane coverage of the day's universe, outcomes and reasons. */
export default async function DiscoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const q = await searchParams;
  const sql = await db();
  const owner = await ownerUserId().catch(() => null);
  const acct = owner?.id ?? user!.id;
  const ready = await discoveryReady(sql);
  const runs: RunRow[] = ready.jobs ? await runsFor(sql, acct, 80) : [];
  const today = IST_DAY(new Date());
  const latest = new Map<string, RunRow>();
  for (const r of runs) if (!latest.has(r.lane)) latest.set(r.lane, r);
  const runId = Number(q.run);
  const sel = runs.find((r) => r.id === runId) ?? null;
  const items = sel ? await itemsFor(sql, sel.id) : [];
  const beats = ready.jobs ? await heartbeats(sql) : [];
  const crypto = isEnabled("CRYPTO_RECOMMENDATIONS");
  const st = await schedulerStatus(acct);
  const tone = (l: string) => (l === "ok" ? "text-up" : l === "warn" ? "text-amber-700" : "text-down");
  const COV: Record<string, string> = { complete: "text-up", partial: "text-sky-700", "not started": "text-muted", blocked: "text-amber-700", closed: "text-muted" };
  return (
    <div className="space-y-4" data-testid="xi-discovery">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3"><h1 className="text-xl font-semibold">Autonomous discovery</h1><Link href="/agent/xintelligence" className="text-xs text-indigo-700">← XIntelligence</Link></div>
        <p className="text-sm text-muted">The agents scan their whole universe without anyone choosing instruments. For every instrument the existing specialist agent researches it. Only qualified setups with complete levels (entry, stop or invalidation, and targets), and no blocking data issue, are archived, so the Opportunity Centre, the agent pages and the monitor all read the same records. Research only: no order is placed.</p>
      </header>

      {ready.missing.length > 0 && <p className={`${card} border-amber-500/50 text-amber-700`} data-testid="discovery-not-ready">Discovery is waiting for migrations {ready.missing.join(", ")}. Review and apply the plan on <Link href="/admin/database" className="underline">Admin → Database</Link>. Until then nothing is scanned or archived by this pipeline.</p>}
      <p className={`${card} text-muted`}><b>How levels are gated.</b> Each specialist keeps its own gate. While a gate is off, that agent&apos;s levels are withheld: such setups count as <i>withheld</i> (shown with watch) and are not archived, because a recommendation without levels is not actionable. Crypto levels also need the crypto flag ({crypto ? <span className="text-up">on</span> : <span className="text-amber-700">off</span>}).</p>

      <section className={card} data-testid="scheduler-status">
        <h2 className="text-sm font-semibold">Scheduler</h2>
        <p className="text-muted">What the database shows about the workers that call the scheduler endpoints. Nothing here is assumed: a worker that never called reads as not running.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div><div className="text-muted">CRON_SECRET</div>{st.cronSecret ? <b className="text-up">set on this deployment</b> : <b className="text-down">not set: every scheduler endpoint refuses to run</b>}</div>
          <div><div className="text-muted">Discovery worker (/api/cron/xi-discovery)</div><b className={tone(st.discovery.health.level)}>{st.discovery.health.label}</b>{st.discovery.lease && <div className="text-muted">Running now: {st.discovery.lease.holder}</div>}</div>
          <div><div className="text-muted">Monitor worker (/api/cron/xi-monitor)</div><b className={tone(st.monitor.health.level)}>{st.monitor.health.label}</b>{st.monitor.lock && <div className="text-muted">Locked by {st.monitor.lock}</div>}</div>
          <div><div className="text-muted">Legacy agent cron (/api/cron/agent)</div>{st.legacy.at ? <b>{ist(st.legacy.at)}: {st.legacy.note}</b> : <b className="text-down">never called</b>}<div className="text-muted">Options and Equity Agent scans; discovery skips ideas they already recorded today.</div></div>
        </div>
        <p className="mt-2"><b>Coverage today:</b> {st.discovery.complete} of {st.discovery.lanes.length} lanes have analysed their whole universe{st.discovery.complete < st.discovery.lanes.length ? "; the others are partial, closed or blocked, as listed below. This is not a full-market scan until every open lane reads complete." : "."}</p>
        <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[720px]">
          <thead className="text-left text-muted"><tr><th className="py-1 pr-2">Lane</th><th className="pr-2">Coverage</th><th className="pr-2">Queued</th><th className="pr-2">Scanned</th><th className="pr-2">Qualified</th><th className="pr-2">Rejected</th><th className="pr-2">Failed</th><th className="pr-2">Last complete scan</th><th>Next scan</th></tr></thead>
          <tbody>{st.discovery.lanes.map((l) => (
            <tr key={l.lane} className="border-t border-line align-top">
              <td className="py-1 pr-2">{l.label}</td>
              <td className={`pr-2 ${COV[l.coverage]}`}>{l.coverage}</td>
              <td className="pr-2">{l.run ? l.run.queued : "—"}</td>
              <td className="pr-2">{l.run ? l.run.scanned : "—"}</td>
              <td className="pr-2">{l.run ? l.run.qualified : "—"}</td>
              <td className="pr-2">{l.run ? l.run.rejected : "—"}</td>
              <td className="pr-2">{l.run ? l.run.failed : "—"}</td>
              <td className="pr-2">{ist(l.lastCompleted)}</td>
              <td>{l.next.replace(/\(about ([^)]+)\)/, (_m, t: string) => `(about ${ist(t)})`)}</td>
            </tr>))}</tbody>
        </table></div>
        <details className="mt-2"><summary className="cursor-pointer text-muted">Monitor tasks: last and next run</summary>
          <div className="overflow-x-auto"><table className="mt-1 w-full min-w-[640px]">
            <thead className="text-left text-muted"><tr><th className="py-1 pr-2">Task</th><th className="pr-2">Schedule</th><th className="pr-2">Last run</th><th className="pr-2">Result</th><th>Next due</th></tr></thead>
            <tbody>{st.monitor.tasks.map((t) => (
              <tr key={t.id} className="border-t border-line align-top"><td className="py-1 pr-2">{t.label}</td><td className="pr-2 text-muted">{t.every}</td><td className="pr-2">{ist(t.last)}</td>
                <td className={`pr-2 ${t.lastOk === false ? "text-down" : ""}`}>{t.lastOk === null ? "—" : `${t.lastOk ? "ok" : "failed"}${t.failures ? ` (${t.failures} in a row)` : ""}: ${t.lastNote ?? ""}`}</td><td>{ist(t.next)}</td></tr>))}</tbody>
          </table></div>
        </details>
      </section>

      <section className={card} data-testid="discovery-lanes">
        <h2 className="text-sm font-semibold">Coverage by asset class (session {today})</h2>
        <p className="text-muted">Scanned is counted per instrument, out of the lane&apos;s whole universe. A lane is complete only when every instrument was analysed; partial coverage is shown as such.</p>
        <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[720px]">
          <thead className="text-left text-muted"><tr><th className="py-1 pr-2">Lane</th><th className="pr-2">Universe</th><th className="pr-2">Status</th><th className="pr-2">Scanned</th><th className="pr-2">Qualified</th><th className="pr-2">Watch / withheld</th><th className="pr-2">Rejected</th><th className="pr-2">Failed</th><th>Run</th></tr></thead>
          <tbody>{LANE_IDS.map((id) => {
            const r = latest.get(id), cur = r && r.sessionDate === today ? r : null;
            const pct = cur && cur.queued ? Math.round((cur.scanned / cur.queued) * 100) : null;
            return <tr key={id} className="border-t border-line align-top">
              <td className="py-1 pr-2 font-medium">{LANES[id].label}</td>
              <td className="pr-2 text-muted">{LANES[id].universe}</td>
              <td className={`pr-2 ${cur ? RUN_TONE[cur.status] ?? "" : "text-muted"}`}>{cur ? cur.status : "not started today"}{cur?.blockedReason && <span className="block text-amber-700">{cur.blockedReason}</span>}{cur?.note && <span className="block text-muted">{cur.note}</span>}</td>
              <td className="pr-2">{cur ? <>{cur.scanned}/{cur.queued}{pct !== null && <span className="text-muted"> ({pct}%)</span>}</> : "—"}</td>
              <td className="pr-2 text-up">{cur?.qualified ?? "—"}</td>
              <td className="pr-2 text-amber-700">{cur?.watch ?? "—"}</td>
              <td className="pr-2 text-muted">{cur?.rejected ?? "—"}</td>
              <td className={`pr-2 ${cur?.failed ? "text-down" : "text-muted"}`}>{cur?.failed ?? "—"}</td>
              <td>{cur ? <Link className="text-indigo-700" href={`?run=${cur.id}`}>details</Link> : "—"}</td>
            </tr>;
          })}</tbody>
        </table></div>
      </section>

      {sel && <section className={card} data-testid="discovery-items">
        <h2 className="text-sm font-semibold">{LANES[sel.lane]?.label ?? sel.lane}: {sel.sessionDate} ({sel.scanned}/{sel.queued} scanned)</h2>
        <div className="mt-2 max-h-[480px] overflow-auto"><table className="w-full min-w-[560px]">
          <thead className="text-left text-muted"><tr><th className="py-1 pr-2">Instrument</th><th className="pr-2">Outcome</th><th className="pr-2">Attempts</th><th>Reason</th></tr></thead>
          <tbody>{[...items].sort((a, b) => a.instrument.localeCompare(b.instrument)).map((i) => <tr key={i.instrument} className="border-t border-line align-top">
            <td className="py-1 pr-2 font-mono">{i.instrument}</td>
            <td className={`pr-2 ${ITEM_TONE[i.status] ?? ""}`}>{i.status}{i.rec_id && <Link href={`/agent/archive?instrument=${encodeURIComponent(i.instrument)}`} className="ml-1 text-indigo-700">#{i.rec_id}</Link>}</td>
            <td className="pr-2">{i.attempts}</td>
            <td className="break-words text-muted">{i.reason ?? "—"}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}

      <section className={card} data-testid="discovery-history">
        <h2 className="text-sm font-semibold">Recent runs</h2>
        {runs.length ? <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[560px]"><thead className="text-left text-muted"><tr><th className="py-1 pr-2">Session</th><th className="pr-2">Lane</th><th className="pr-2">Status</th><th className="pr-2">Scanned</th><th className="pr-2">Qualified</th><th>Finished</th></tr></thead>
          <tbody>{runs.slice(0, 30).map((r) => <tr key={r.id} className="border-t border-line"><td className="py-1 pr-2">{r.sessionDate}</td><td className="pr-2"><Link href={`?run=${r.id}`} className="text-indigo-700">{LANES[r.lane]?.label ?? r.lane}</Link></td><td className={`pr-2 ${RUN_TONE[r.status] ?? ""}`}>{r.status}</td><td className="pr-2">{r.scanned}/{r.queued}</td><td className="pr-2">{r.qualified}</td><td>{ist(r.finishedAt)}</td></tr>)}</tbody></table></div>
          : <p className="mt-1 text-muted">No discovery run yet.</p>}
        <p className="mt-2 text-muted">Workers: {beats.length ? beats.map((b) => `${b.worker} at ${ist(b.at)}`).join("; ") : "no heartbeat yet (the scheduler is configured in XI.25A.05)"}.</p>
      </section>

      {owner?.id === user!.id && ready.missing.length === 0 && <section className={card}><h2 className="mb-1 text-sm font-semibold">Run a batch now</h2><RunDiscovery lanes={LANE_IDS.map((id) => ({ id, label: LANES[id].label }))} /></section>}
    </div>
  );
}
