import Link from "next/link";
import { ownerUserId } from "@/lib/agent/store";
import { agentDashboard, type DashRec } from "@/lib/intelligence/xi/agent-dashboard-server";
import { itemLinks, type DashboardAgent } from "@/lib/intelligence/xi/agent-dashboard";

// XI.25A.09: the autonomous side of each private agent page. Server component; the page around it is already
// admin-only and behind ACTIONABLE_RECOMMENDATIONS. Records belong to the platform owner (the scheduler's account).

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const num = (x: number | null) => (x === null || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const ist = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—");
const OUTCOME_CLS: Record<string, string> = { qualified: "text-up", watch: "text-amber-700", withheld: "text-amber-700", rejected: "text-down", insufficient: "text-muted", failed: "text-down", queued: "text-muted", claimed: "text-muted" };

function exitsText(x: unknown): string | null {
  if (!x) return null;
  if (Array.isArray(x)) return x.map((e) => (typeof e === "string" ? e : (e as { label?: string; rule?: string }).label ?? (e as { rule?: string }).rule ?? "")).filter(Boolean).join("; ") || null;
  if (typeof x === "object") return Object.entries(x as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("; ") || null;
  return String(x);
}

function Rec({ r }: { r: DashRec }) {
  const exits = exitsText(r.exits);
  return (
    <li className="rounded-lg border border-line p-2" data-testid="agent-rec">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-mono font-semibold">{r.instrument}</span>
        <span className={r.action.startsWith("SELL") ? "text-down" : "text-up"}>{r.action}</span>
        <span className="text-muted">{r.horizon}</span>
        {r.replay && <span className="rounded-full border border-accent/60 px-1.5 text-[10px] text-accent">REPLAY (test environment)</span>}
        <span className="ml-auto text-muted">#{r.id} · {r.researchDate}</span>
      </div>
      <p className="mt-1">Entry {num(r.entry)} · Stop-loss {num(r.stopLoss)} · Targets {r.targets.length ? r.targets.map(num).join(" / ") : "—"}{r.underlyingStop !== null ? ` · Underlying stop ${num(r.underlyingStop)}` : ""}</p>
      {r.reason && <p className="mt-1"><span className="font-medium">Setup:</span> {r.reason}{r.rewardRisk !== null ? ` · reward to risk ${num(r.rewardRisk)}` : ""}</p>}
      {r.entryTrigger && <p className="mt-0.5 text-soft"><span className="font-medium">Entry trigger:</span> {r.entryTrigger}</p>}
      {(r.supporting.length > 0 || r.contradicting.length > 0 || r.invalidation.length > 0) && (
        <details className="mt-1" data-testid="agent-rec-details">
          <summary className="cursor-pointer text-sky-600">Details: why the agent recommends it</summary>
          {r.supporting.length > 0 && <div className="mt-1"><p className="font-medium text-up">Evidence for</p><ul className="ml-4 list-disc">{r.supporting.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {r.contradicting.length > 0 && <div className="mt-1"><p className="font-medium text-down">Evidence against</p><ul className="ml-4 list-disc">{r.contradicting.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {r.invalidation.length > 0 && <div className="mt-1"><p className="font-medium">Invalidated if</p><ul className="ml-4 list-disc">{r.invalidation.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        </details>
      )}
      {exits && <p className="mt-0.5 text-soft">Exits: {exits}</p>}
      <p className="mt-0.5 text-soft">Monitoring: {r.lastKind ?? "ORIGINAL"} at {ist(r.lastAt)} ({r.events} event{r.events === 1 ? "" : "s"}){r.closed ? " · closed" : " · followed by the live monitor"}</p>
      <p className="mt-1 flex flex-wrap gap-3">
        {r.chart.href ? <Link href={r.chart.href} className="text-sky-600 hover:underline">{r.chart.label} →</Link> : <span className="text-muted">{r.chart.label}: no chart</span>}
        {r.underlyingChart && r.assetClass !== "equity" && <Link href={r.underlyingChart} className="text-muted hover:underline">Underlying {r.underlying} (separate chart)</Link>}
        <Link href={`/agent/archive?instrument=${encodeURIComponent(r.instrument)}`} className="text-muted hover:underline">History in the archive</Link>
      </p>
      {r.chart.note && <p className="mt-0.5 text-[11px] text-muted">{r.chart.note}</p>}
    </li>
  );
}

export async function AgentDiscoveryPanel({ agent }: { agent: DashboardAgent }) {
  const owner = await ownerUserId().catch(() => null);
  if (!owner) return <section className={card}>No platform owner is configured (AGENT_OWNER_EMAIL), so there is no autonomous research to show.</section>;
  const d = await agentDashboard(owner.id, agent).catch((e) => ({ missing: [`could not read discovery data (${(e as Error).message.slice(0, 120)})`], lanes: [], active: [], history: [] }));
  if (d.missing.length) return <section className={card} data-testid="agent-discovery">Autonomous discovery is not available yet: {d.missing.join("; ")}.</section>;
  return (
    <section className="space-y-3" data-testid="agent-discovery" aria-labelledby={`auto-${agent}`}>
      <h2 id={`auto-${agent}`} className="text-sm font-semibold">Autonomous research (scheduler, no manual selection)</h2>
      <div className="grid gap-3">
        {d.lanes.map((l) => (
          <div key={l.lane} className={card} data-lane={l.lane}>
            <p className="font-semibold">{l.label}</p>
            <p className="text-muted">Universe: {l.universe}{l.run ? ` · ${l.run.queued} instruments in session ${l.run.sessionDate}` : ""}</p>
            {l.run ? (
              <>
                <p className="mt-1">Scanned {l.run.scanned}/{l.run.queued} · qualified {l.summary.counts.qualified ?? 0} · watch {l.summary.counts.watch ?? 0} · withheld {l.summary.counts.withheld ?? 0} · rejected {l.summary.counts.rejected ?? 0} · insufficient {l.summary.counts.insufficient ?? 0} · failed {l.summary.counts.failed ?? 0}{l.summary.queued ? ` · ${l.summary.queued} still queued` : ""}</p>
                {l.run.status === "blocked" && <p className="mt-1 text-down">Blocked: {l.run.blockedReason}</p>}
                <details className="mt-2">
                  <summary className="cursor-pointer">Market watch: every instrument scanned, with its outcome and reason</summary>
                  <ul className="mt-1 max-h-[32rem] overflow-y-auto">
                    {[...l.items].sort((a, b) => a.instrument.localeCompare(b.instrument)).map((i) => {
                      const lk = itemLinks(l.lane, i.instrument);
                      return (
                        <li key={i.instrument} className="flex flex-wrap gap-x-2 border-t border-line/50 py-0.5 sm:flex-nowrap" data-testid="market-watch-row">
                          <span className="w-28 shrink-0 font-mono">{i.instrument}</span>
                          <span className={`w-36 shrink-0 ${OUTCOME_CLS[i.status] ?? ""}`} title={i.status === "watch" ? "A setup was found but a confirmation condition is still unmet: the reason names it" : undefined}>{i.status === "watch" ? "awaiting confirmation" : i.status}</span>
                          <span className="order-last basis-full text-soft sm:order-none sm:min-w-0 sm:flex-1 sm:basis-auto">{i.reason ?? "—"}</span>
                          <span className="ml-auto flex shrink-0 gap-2 sm:ml-0">
                            {lk.chart && <Link href={lk.chart} className="text-sky-600 hover:underline">Chart</Link>}
                            {lk.research && <Link href={lk.research} className="text-sky-600 hover:underline">Details</Link>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </>
            ) : <p className="mt-1 text-muted">Not scanned yet: the scheduler has not reached this lane.</p>}
          </div>
        ))}
      </div>
      <div className={card}>
        <p className="font-semibold">Recommendations the agent found itself ({d.active.length} open)</p>
        {d.active.length ? <ul className="mt-2 space-y-2">{[...d.active].sort((a, b) => a.instrument.localeCompare(b.instrument)).map((r) => <Rec key={r.id} r={r} />)}</ul> : <p className="mt-1 text-muted">None open. Watch and rejected candidates, with their reasons, are in the market watch above.</p>}
      </div>
      <details className={card}>
        <summary className="cursor-pointer font-semibold">History: closed recommendations ({d.history.length})</summary>
        {d.history.length ? <ul className="mt-2 space-y-2">{d.history.map((r) => <Rec key={r.id} r={r} />)}</ul> : <p className="mt-1 text-muted">No closed records yet.</p>}
      </details>
    </section>
  );
}
