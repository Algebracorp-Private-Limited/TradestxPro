import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { monitorState } from "@/lib/intelligence/xi/monitor-server";
import { archiveReady, calendarDays, listArchive, reaffirmedBetween, runsBetween, type ArchiveEntry } from "@/lib/agent/archive/store";
import {
  ASSET_CLASSES, EVENT_LABEL, HORIZONS, STATUSES, STATUS_LABEL, archiveScope, daySummaries, istDay, modeOf, parseFilter, performance, recCode,
  type ArchiveFilter, type EventKind, type Levels, type RecStatus, type StoredEvent,
} from "@/lib/agent/archive/model";
import { chartHref, underlyingChartSymbol } from "@/lib/options/chart-links";
import { ArchiveCorrection } from "@/components/agent/archive-correction";

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Recommendation archive", robots: { index: false, follow: false } } : {};
}
export const dynamic = "force-dynamic";
const SHOWN = 300;
const STATS_CAP = 20_000;

// Colour system: green profit/bullish, red loss/exit, amber warnings and pending, blue data, purple AI, teal volume.
const STATUS_STYLE: Record<RecStatus, string> = {
  open: "border-gold/40 bg-gold/10 text-gold", triggered: "border-sky-500/40 bg-sky-500/10 text-sky-500", closed: "border-line bg-panel text-soft",
  not_triggered: "border-line bg-panel text-muted", expired: "border-line bg-panel text-muted", cancelled: "border-line bg-panel text-muted",
  failed: "border-down/40 bg-down/10 text-down", superseded: "border-violet-500/40 bg-violet-500/10 text-violet-500",
};
const KIND_STYLE: Partial<Record<EventKind, string>> = {
  ORIGINAL: "text-sky-500", REAFFIRMED: "text-sky-500", HOLD: "text-up", TRAIL_SL: "text-gold", PARTIAL_EXIT: "text-up", EXIT: "text-down",
  AI_REVIEW: "text-violet-500", POSITION_LOGGED: "text-teal-500", POSITION_RETRACTED: "text-amber-500", POSITION_CLOSED: "text-soft", CORRECTION: "text-gold", SUPERSEDED: "text-violet-500",
};
const OUTCOME_STYLE: Record<string, string> = { profit: "text-up", loss: "text-down", breakeven: "text-muted" };

const fmt = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—");
const ist = (iso: string) => new Date(Date.parse(iso) + 19_800_000).toISOString().slice(11, 16);
function levelsText(l: Levels | null): string {
  if (!l) return "";
  const parts = [l.entry != null ? `entry ${fmt(l.entry)}` : "", l.stopLoss != null ? `SL ${fmt(l.stopLoss)}` : "", l.targets?.length ? `T ${l.targets.map(fmt).join(" / ")}` : "", l.underlyingStop != null ? `underlying SL ${fmt(l.underlyingStop)}` : ""];
  return parts.filter(Boolean).join(" · ");
}

function qs(f: ArchiveFilter, over: Record<string, string | null>) {
  const q = new URLSearchParams();
  const base: Record<string, string | null> = { from: f.from, to: f.to, date: f.date, asset: f.assetClass, instrument: f.instrument, strategy: f.strategy, horizon: f.horizon, original: f.original, status: f.status, result: f.result, mode: f.mode, month: f.month };
  for (const [k, v] of Object.entries({ ...base, ...over })) if (v) q.set(k, v);
  return `/agent/archive?${q}`;
}

function evidenceHref(e: ArchiveEntry) {
  const sym = e.rec.assetClass === "equity" ? `NSE:${e.rec.underlying}` : underlyingChartSymbol(e.rec.underlying);
  return `${chartHref(sym, e.rec.horizon === "intraday" ? "15m" : "1D", "archive")}&rec=${e.rec.id}&replayAt=${Math.floor(Date.parse(e.rec.createdAt) / 1000)}`;
}

function Calendar({ f, days }: { f: ArchiveFilter; days: Map<string, { runs: number; recs: number; failed: number; reaffirmed: number }> }) {
  const [y, m] = f.month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${f.month}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <div className="rounded-xl border border-line bg-panel p-3" data-testid="archive-calendar">
      <div className="mb-2 flex items-center justify-between text-sm">
        <Link href={qs(f, { month: prev, date: null })} className="text-sky-500">← {prev}</Link>
        <span className="font-medium">{first.toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
        <Link href={qs(f, { month: next, date: null })} className="text-sky-500">{next} →</Link>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="text-muted">{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={`x${i}`} />;
          const c = days.get(d);
          const tone = !c ? "border-line text-muted" : c.recs || c.reaffirmed ? "border-up/50 bg-up/10 text-up" : c.failed && c.failed === c.runs ? "border-down/40 bg-down/10 text-down" : "border-sky-500/40 bg-sky-500/10 text-sky-500";
          return (
            <Link key={d} href={qs(f, { date: d, from: null, to: null })} title={c ? `${c.runs} run(s), ${c.recs} new recommendation(s), ${c.reaffirmed} re-affirmed, ${c.failed} failed` : "No archived research"}
              className={`rounded border px-1 py-1 ${tone} ${f.date === d ? "ring-2 ring-sky-500" : ""}`}>
              {Number(d.slice(8))}{c?.recs ? <span className="block text-[9px]">{c.recs} rec</span> : c?.reaffirmed ? <span className="block text-[9px]">{c.reaffirmed} re-aff.</span> : c ? <span className="block text-[9px]">{c.runs} run</span> : null}
            </Link>
          );
        })}
      </div>
      <p className="mt-2 text-[10px] text-muted"><span className="text-up">Green</span>: new or re-affirmed recommendations · <span className="text-sky-500">blue</span>: research with no opportunity · <span className="text-down">red</span>: failed runs only.</p>
    </div>
  );
}

function Chronology({ events }: { events: StoredEvent[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-left text-xs">
        <thead className="text-muted"><tr><th className="p-1">v</th><th className="p-1">Date / IST</th><th className="p-1">Decision</th><th className="min-w-[220px] p-1">Levels (previous → revised)</th><th className="p-1">Conviction</th><th className="min-w-[220px] p-1">Reason</th><th className="p-1">Source</th><th className="p-1">Execution</th></tr></thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id} className="border-t border-line align-top">
              <td className="p-1 font-mono">{e.version}</td>
              <td className="whitespace-nowrap p-1 font-mono">{e.eventDate} {ist(e.at)}</td>
              <td className={`whitespace-nowrap p-1 font-medium ${KIND_STYLE[e.kind] ?? ""}`}>{EVENT_LABEL[e.kind]}{e.correctsEventId ? <span className="text-muted"> (corrects event {e.correctsEventId})</span> : null}</td>
              <td className="p-1">{e.prevLevels ? <span className="text-muted">{levelsText(e.prevLevels)} → </span> : null}{levelsText(e.newLevels)}{typeof (e.details as { exitPrice?: unknown } | null)?.exitPrice === "number" ? ` exit ${fmt((e.details as { exitPrice: number }).exitPrice)}` : ""}</td>
              <td className="whitespace-nowrap p-1">{e.prevConviction != null && e.newConviction != null && e.prevConviction !== e.newConviction ? `${e.prevConviction} → ${e.newConviction}` : e.newConviction ?? ""}</td>
              <td className="p-1">{e.reason}{e.outcome ? <span className={`ml-1 font-medium ${OUTCOME_STYLE[e.outcome] ?? "text-muted"}`}>[{e.outcome.replace("_", " ")}]</span> : null}</td>
              <td className="whitespace-nowrap p-1">{e.aiModel ? <span className="text-violet-500">{e.aiProvider}: {e.aiModel}</span> : "rules"}{e.notification ? <span className="block text-muted">Telegram: {e.notification.replace("_", " ")}</span> : null}</td>
              <td className="whitespace-nowrap p-1">{e.execution === "none" ? "—" : e.execution === "owner_recorded" ? <span className="text-teal-500">owner-recorded (unverified)</span> : e.execution}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Snapshot({ title, value }: { title: string; value: unknown }) {
  if (value === null || value === undefined) return null;
  return (
    <details className="rounded border border-line p-2">
      <summary className="cursor-pointer text-xs text-sky-500">{title}</summary>
      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[10px] text-muted">{JSON.stringify(value, null, 1)}</pre>
    </details>
  );
}

/** XI.20 Immutable recommendation archive (owner only). */
export default async function ArchivePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sql = await db();
  const intro = (
    <header className="space-y-1">
      <h1 className="text-xl font-semibold">Recommendation archive</h1>
      <p className="text-sm text-muted">Every recommendation the agents made, exactly as first recorded, with an append-only history of every later decision. The original is never overwritten; corrections are new entries. Conviction is the strength of the setup, not a probability of profit.</p>
    </header>
  );
  if (!(await archiveReady(sql).catch(() => false))) {
    return (
      <div className="space-y-4">
        {intro}
        <p className="rounded-xl border border-gold/40 bg-gold/10 p-4 text-sm text-gold" data-testid="archive-not-ready">
          The archive is not set up on this database: migration 017 (recommendation archive) has not been applied. It needs the owner&apos;s approval; until then the agents work as before but nothing is archived.
        </p>
      </div>
    );
  }
  const today = istDay();
  const sp = await searchParams;
  const f = parseFilter(sp, today);
  // ?rec=<id> (from the chat and the Opportunity Centre) opens that recommendation's full explanation.
  const openRec = Number(Array.isArray(sp.rec) ? sp.rec[0] : sp.rec) || null;
  const owner = await ownerUserId().catch(() => null);
  const acct = owner?.id ?? user!.id;
  // One date scope for recommendations, runs and re-affirmations alike. Statistics cover every matching
  // recommendation (up to STATS_CAP); the list shows the newest SHOWN.
  const { scoped, from: rangeFrom, to: rangeTo } = archiveScope(f, today);
  const [all, days, runs, reaff, mon] = await Promise.all([
    listArchive(sql, acct, scoped, STATS_CAP + 1),
    calendarDays(sql, acct, f.month),
    runsBetween(sql, acct, rangeFrom, rangeTo),
    reaffirmedBetween(sql, acct, rangeFrom, rangeTo),
    monitorState(acct).catch(() => null),
  ]);
  // XI.18 monitor days in range (kept in the monitor state, 60 days): monitored positions, alerts and failed runs.
  const monDays = Object.entries(mon?.days ?? {}).filter(([d]) => d >= rangeFrom && d <= rangeTo).sort((a, b) => b[0].localeCompare(a[0]));
  const capped = all.length > STATS_CAP;
  const scope = capped ? all.slice(0, STATS_CAP) : all;
  const entries = scope.slice(0, SHOWN);
  const perf = performance(scope.map((e) => e.d));
  const summaries = daySummaries(runs, scope.map((e) => ({ researchDate: e.rec.researchDate, d: e.d })), reaff);
  const card = (label: string, value: string | number, tone = "text-soft") => (
    <div className="rounded-lg border border-line bg-panel p-3"><div className="text-[11px] text-muted">{label}</div><div className={`text-lg font-semibold ${tone}`}>{value}</div></div>
  );
  const sel = "rounded border border-line bg-panel px-2 py-1 text-xs";
  return (
    <div className="space-y-4" data-testid="recommendation-archive">
      {intro}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <form method="get" action="/agent/archive" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="archive-filters">
          <input type="hidden" name="month" value={f.month} />
          <label className="flex flex-col gap-1">From<input type="date" name="from" defaultValue={f.from ?? ""} className={sel} /></label>
          <label className="flex flex-col gap-1">To<input type="date" name="to" defaultValue={f.to ?? ""} className={sel} /></label>
          <label className="flex flex-col gap-1">Asset class<select name="asset" defaultValue={f.assetClass ?? ""} className={sel}><option value="">All</option>{ASSET_CLASSES.map((a) => <option key={a} value={a}>{a.replace("_", " ")}</option>)}</select></label>
          <label className="flex flex-col gap-1">Instrument<input name="instrument" defaultValue={f.instrument ?? ""} placeholder="NIFTY, RELIANCE…" className={`${sel} w-32`} /></label>
          <label className="flex flex-col gap-1">Strategy<input name="strategy" defaultValue={f.strategy ?? ""} placeholder="long_call…" className={`${sel} w-28`} /></label>
          <label className="flex flex-col gap-1">Horizon<select name="horizon" defaultValue={f.horizon ?? ""} className={sel}><option value="">All</option>{HORIZONS.map((h) => <option key={h} value={h}>{h}</option>)}</select></label>
          <label className="flex flex-col gap-1">Original<select name="original" defaultValue={f.original ?? ""} className={sel}><option value="">All</option>{["BUY", "BULLISH", "MILDLY_BULLISH", "BEARISH", "MILDLY_BEARISH", "NEUTRAL"].map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}</select></label>
          <label className="flex flex-col gap-1">Final status<select name="status" defaultValue={f.status ?? ""} className={sel}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
          <label className="flex flex-col gap-1">Outcome<select name="result" defaultValue={f.result ?? ""} className={sel}><option value="">All</option><option value="successful">Successful (profit)</option><option value="unsuccessful">Unsuccessful (loss)</option></select></label>
          <label className="flex flex-col gap-1">Mode<select name="mode" defaultValue={f.mode ?? ""} className={sel}><option value="">All</option><option value="research">Research only</option><option value="recorded">Owner-recorded trade</option><option value="paper">Paper</option><option value="live">Live (verified)</option></select></label>
          <button className="rounded bg-sky-500 px-3 py-1.5 font-medium text-white">Apply</button>
          <Link href="/agent/archive" className="rounded border border-line px-3 py-1.5">Reset</Link>
          <p className="basis-full text-[10px] text-muted">
            Showing {f.date ? `research of ${f.date}` : `${scoped.from ?? "start"} to ${scoped.to ?? "today"}`}. Live mode stays empty while live execution is disabled; owner-recorded trades are positions you logged, not broker-verified fills.
          </p>
        </form>
        <Calendar f={f} days={days} />
      </div>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8" data-testid="archive-performance">
        {card("Recommendations", perf.total, "text-sky-500")}
        {card("Triggered (logged)", perf.triggered, "text-teal-500")}
        {card("Not triggered / expired", perf.untriggered, "text-muted")}
        {card("Still open", perf.open, "text-gold")}
        {card("Closed", perf.closed)}
        {card("Profit / loss", `${perf.wins} / ${perf.losses}`, perf.wins >= perf.losses ? "text-up" : "text-down")}
        {card("Win rate (closed only)", perf.winRate === null ? "—" : `${perf.winRate}%`)}
        {card("Average P&L (closed)", perf.avgPnlPct === null ? "—" : `${perf.avgPnlPct}%`, (perf.avgPnlPct ?? 0) >= 0 ? "text-up" : "text-down")}
      </section>
      {capped && <p className="rounded border border-gold/40 bg-gold/10 p-2 text-xs text-gold">More than {STATS_CAP.toLocaleString("en-IN")} recommendations match: statistics cover the newest {STATS_CAP.toLocaleString("en-IN")}. Narrow the date range for complete figures.</p>}
      <p className="text-[11px] text-muted">Every recommendation in scope is counted, including ideas that never triggered; untriggered ideas are never counted as trades, and P&amp;L uses only recorded exits.</p>

      <section className="rounded-xl border border-line bg-panel p-3">
        <h2 className="mb-2 text-sm font-semibold">Daily research summary</h2>
        {summaries.length === 0 ? <p className="text-xs text-muted">No archived research in this range.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs" data-testid="archive-daily">
              <thead className="text-muted"><tr><th className="p-1">Date</th><th className="p-1">Runs</th><th className="p-1">Failed</th><th className="p-1">Analysed</th><th className="p-1">Signals</th><th className="p-1">New recommendations</th><th className="p-1">Re-affirmed</th><th className="p-1">Triggered</th><th className="p-1">Not triggered</th><th className="p-1">Profit / loss</th><th className="p-1" /></tr></thead>
              <tbody>
                {summaries.map((s) => (
                  <tr key={s.date} className="border-t border-line">
                    <td className="p-1 font-mono"><Link className="text-sky-500" href={qs(f, { date: s.date, from: null, to: null })}>{s.date}</Link></td>
                    <td className="p-1">{s.runs}</td><td className={`p-1 ${s.failedRuns ? "text-down" : ""}`}>{s.failedRuns}</td><td className="p-1">{s.analysed}</td>
                    <td className="p-1">{s.signals}</td><td className="p-1 text-sky-500">{s.recommendations}</td><td className="p-1 text-sky-500">{s.reaffirmed}</td><td className="p-1 text-teal-500">{s.triggered}</td>
                    <td className="p-1 text-muted">{s.notTriggered}</td><td className="p-1"><span className="text-up">{s.profit}</span> / <span className="text-down">{s.loss}</span></td>
                    <td className="p-1">{s.noOpportunity ? <span className="rounded border border-sky-500/40 px-1 text-sky-500">no opportunity</span> : s.failedRuns && s.failedRuns === s.runs ? <span className="rounded border border-down/40 px-1 text-down">failed</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {monDays.length > 0 && (
        <section className="rounded-xl border border-line bg-panel p-3" data-testid="archive-monitor-days">
          <h2 className="mb-2 text-sm font-semibold">Monitoring days (XI.18)</h2>
          <table className="w-full text-left text-xs"><thead className="text-muted"><tr><th className="p-1">Date</th><th className="p-1">Summary</th><th className="p-1">Alerts</th><th className="p-1">Failed monitor runs</th></tr></thead>
            <tbody>{monDays.map(([d, x]) => <tr key={d} className="border-t border-line"><td className="p-1 font-mono">{d}</td><td className="p-1">{x.note}</td><td className="p-1 text-amber-500">{x.alerts}</td><td className={`p-1 ${x.failures ? "text-down" : ""}`}>{x.failures}</td></tr>)}</tbody></table>
          <p className="mt-1 text-[11px] text-muted">Monitor actions beyond hold, trail, partial exit and exit are shown here and in notifications. Adding them as archive events needs a migration (owner approval).</p>
        </section>
      )}

      <section className="space-y-2" data-testid="archive-list">
        <h2 className="text-sm font-semibold">Recommendations ({scope.length}{scope.length > SHOWN ? `, newest ${SHOWN} shown — narrow the filters to see others` : ""})</h2>
        {entries.length === 0 && <p className="rounded-xl border border-line bg-panel p-4 text-xs text-muted">No recommendations match these filters.</p>}
        {entries.map((e) => (
          <details key={e.rec.id} open={openRec === e.rec.id} id={`rec-${e.rec.id}`} className="rounded-xl border border-line bg-panel" data-testid="archive-entry">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 p-3 text-xs">
              <span className="font-mono text-sky-500">{recCode(e.rec.id, e.rec.researchDate)}</span>
              <span className="font-medium">{e.rec.instrument}</span>
              <span className={e.rec.action.includes("BEAR") ? "text-down" : "text-up"}>{e.rec.action.replace("_", " ")}</span>
              <span className="text-muted">{e.rec.horizon} · {e.rec.strategy}</span>
              <span>Original: {levelsText({ entry: e.rec.entry, stopLoss: e.rec.stopLoss, targets: e.rec.targets }) || "no levels"}</span>
              {e.rec.conviction !== null && <span className="text-violet-500">conviction {e.rec.conviction}{e.d.conviction !== e.rec.conviction ? ` → ${e.d.conviction}` : ""}</span>}
              <span className={`rounded border px-1.5 py-0.5 ${STATUS_STYLE[e.d.status]}`}>{STATUS_LABEL[e.d.status]}</span>
              <span className="text-muted">latest: v{e.d.version} {EVENT_LABEL[e.d.latestKind]}</span>
              {e.d.outcome && ["profit", "loss", "breakeven"].includes(e.d.outcome) && <span className={`font-medium ${OUTCOME_STYLE[e.d.outcome]}`}>{e.d.outcome}{e.d.pnlPct !== null ? ` ${e.d.pnlPct}%` : ""}</span>}
              {e.d.corrected && <span className="text-gold">corrected</span>}
              <span className="text-muted">{modeOf(e.d)}</span>
            </summary>
            <div className="space-y-2 border-t border-line p-3">
              <p className="text-xs"><span className="text-muted">Original reason:</span> {e.rec.reason}</p>
              <p className="text-[11px] text-muted">
                Researched {e.rec.researchDate} at {ist(e.rec.createdAt)} IST · market data {e.rec.marketDataAt ? `${e.rec.marketDataAt.slice(0, 10)} ${ist(e.rec.marketDataAt)} IST` : "time not recorded"} ·
                {" "}{e.rec.aiModel ? <span className="text-violet-500">{e.rec.aiProvider}: {e.rec.aiModel}</span> : "rules only"} · {e.rec.strategyVersion} · source {e.rec.source.replace("_", " ")}
                {e.rec.parentId ? <> · follows <span className="font-mono">#{e.rec.parentId}</span></> : null}
              </p>
              <Chronology events={e.events} />
              <div className="flex flex-wrap gap-2">
                <Link href={evidenceHref(e)} className="rounded border border-sky-500/40 px-2 py-1 text-xs text-sky-500 hover:bg-sky-500/10" data-testid="archive-evidence">Open XChart evidence (replay from {e.rec.researchDate}) →</Link>
                <ArchiveCorrection recId={e.rec.id} events={e.events.map((x) => ({ id: x.id, version: x.version, label: EVENT_LABEL[x.kind] }))} />
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <Snapshot title="Original recommendation (as recorded)" value={e.rec.original} />
                <Snapshot title="Data snapshot" value={e.rec.dataSnapshot} />
                <Snapshot title="Indicator snapshot" value={e.rec.indicatorSnapshot} />
                <Snapshot title="Risk assessment" value={e.rec.risk} />
                <Snapshot title="Chart annotations" value={e.rec.chartSnapshot} />
              </div>
            </div>
          </details>
        ))}
      </section>
    </div>
  );
}
