import type { Metadata } from "next";
import Link from "next/link";
import { RefreshMonitor } from "@/components/intelligence/refresh-monitor";
import { agentGate } from "@/lib/agent/owner-gate";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { lastEodCloses } from "@/lib/intelligence/market-data/data";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { getSettings, ownerUserId } from "@/lib/agent/store";
import { archiveReady, listArchive, type ArchiveEntry } from "@/lib/agent/archive/store";
import { istDay, parseFilter, performance } from "@/lib/agent/archive/model";
import { listConnections } from "@/lib/brokers/store";
import { sessionStatus } from "@/lib/market/overview";
import { providerStatus } from "@/lib/intelligence/ai-providers/config";
import { listWatch } from "@/lib/intelligence/monitoring/alerts";
import { monitorState } from "@/lib/intelligence/xi/monitor-server";
import { workerHealth } from "@/lib/intelligence/xi/monitor-schedule";
import { sanitizeOverlayPrefs } from "@/lib/xchart-pro/xintel-overlays";
import { XChartAgentToggle } from "@/components/agent/xchart-agent-toggle";
import {
  ASSET_TABS, filterRows, HORIZONS, parseFilters, RESEARCH_LINKS, rowLinks, SECTIONS, summary, SUMMARY_LABEL, toRow, type Filters, type Row, type Summary,
} from "@/lib/intelligence/xi/opportunity-centre";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "XIntelligence — Opportunity Centre", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const num = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const ist = (s: string | number | null | undefined) => (s === null || s === undefined ? "—" : new Date(typeof s === "number" ? s * 1000 : s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }));
const DIR = { bullish: "text-up", bearish: "text-down", neutral: "text-soft" };
const CARD_TONE: Record<keyof Summary, string> = {
  new: "border-sky-500/40 bg-sky-500/5 text-sky-700", bullish: "border-emerald-500/40 bg-emerald-500/5 text-up", bearish: "border-rose-500/40 bg-rose-500/5 text-down",
  monitoring: "border-sky-500/40 bg-sky-500/5 text-sky-700", awaiting: "border-amber-500/40 bg-amber-500/5 text-amber-700", hold: "border-teal-500/40 bg-teal-500/5 text-teal-700",
  add: "border-emerald-500/40 bg-emerald-500/5 text-up", partial: "border-amber-500/40 bg-amber-500/5 text-amber-700", exit: "border-rose-500/40 bg-rose-500/5 text-down",
  invalidated: "border-slate-400/40 bg-slate-500/5 text-soft",
};
const ACTION_TONE = (a: string) => (/EXIT|REVERSAL CONFIRMED|FAILED/.test(a) ? "text-down" : /WARNING|REDUCE|PARTIAL|AWAITING|WAIT/.test(a) ? "text-amber-700" : /ADD|ENTER/.test(a) ? "text-up" : /HEDGE/.test(a) ? "text-purple-700" : /HOLD|TRAIL/.test(a) ? "text-teal-700" : "text-soft");

function href(f: Filters, patch: Partial<Filters>) {
  const n = { ...f, ...patch };
  const q = new URLSearchParams();
  if (n.section !== "overview") q.set("section", n.section);
  if (n.asset !== "all") q.set("asset", n.asset);
  if (n.horizon) q.set("horizon", n.horizon);
  return `/agent/xintelligence/centre${q.size ? `?${q}` : ""}`;
}

function Table({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p className="text-muted" data-testid="oc-empty">No recorded recommendations match. The table lists what the agents recorded in the archive; nothing is generated here.</p>;
  const H = ["ID", "Instrument", "Asset", "Exchange", "Contract", "Original time", "Horizon", "Strategy", "Original action", "Current action", "Entry / trigger", "Current price", "SL", "T1", "T2", "R:R", "Conviction / evidence", "Last update", "Monitoring", ""];
  return (
    <div className="overflow-x-auto" data-testid="oc-table">
      <table className="w-full min-w-[1400px]"><thead className="text-muted"><tr>{H.map((h) => <th key={h} className="px-1 text-left font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} className="border-t border-line align-top" data-testid="oc-row">
            <td className="px-1 py-1 font-mono">{r.code}</td><td className={`px-1 font-medium ${DIR[r.direction]}`}>{r.underlying}</td><td className="px-1">{r.asset}</td><td className="px-1 text-teal-700">{r.exchange}</td>
            <td className="px-1 text-soft">{r.contract ?? "—"}</td><td className="px-1">{ist(r.originalTime)}</td><td className="px-1">{r.horizon}</td><td className="px-1 text-purple-700">{r.strategy}</td>
            <td className={`px-1 font-semibold ${DIR[r.direction]}`}>{r.originalAction}</td>
            <td className={`px-1 font-semibold ${ACTION_TONE(r.currentAction)}`}>{r.currentAction}{r.severity ? <span className="ml-1 rounded bg-rose-500/10 px-1 text-rose-600">{r.severity}</span> : null}</td>
            <td className="px-1">{num(r.entry)}</td><td className="px-1 text-sky-700">{num(r.currentPrice)}</td><td className="px-1 text-down">{num(r.stop)}</td><td className="px-1 text-up">{num(r.t1)}</td><td className="px-1 text-up">{num(r.t2)}</td>
            <td className="px-1">{num(r.rewardRisk)}</td><td className="px-1 text-purple-700" title={r.conviction === null && r.evidence ? "Autonomous research records its evidence groups, not a conviction score" : undefined}>{r.conviction ?? (r.evidence ? <span><span className="text-up">{r.evidence.for} for</span> · <span className="text-down">{r.evidence.against} against</span></span> : "—")}</td><td className="px-1">{ist(r.lastUpdate)}</td><td className="px-1 text-sky-700">{r.monitoring}</td>
            <td className="px-1"><details><summary className="cursor-pointer text-sky-600">Actions</summary><ul className="mt-1 space-y-0.5">{rowLinks(r).map((l) => <li key={l.id}><Link href={l.href} className="text-sky-600 underline">{l.label}</Link></li>)}</ul></details></td>
          </tr>
        ))}</tbody></table>
    </div>
  );
}

/** XI.19 Opportunity Centre (owner only). Independent of XChart; reads the archive and the monitor. */
export default async function OpportunityCentre({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const f = parseFilters(sp);
  const now = new Date(), today = istDay(now);
  const acct = (await ownerUserId().catch(() => null))?.id ?? user!.id;
  const sql = await db();
  const ready = await archiveReady(sql).catch(() => false);
  const from = new Date(now.getTime() - 60 * 86_400_000).toISOString().slice(0, 10);
  const [entries, mon, settings, mine, brokers, watch, fresh] = await Promise.all([
    ready ? listArchive(sql, acct, { ...parseFilter({}, today), from, to: today, month: today.slice(0, 7) }, 500).catch((): ArchiveEntry[] => []) : Promise.resolve([] as ArchiveEntry[]),
    monitorState(acct).catch(() => null),
    getSettings(acct),
    getSettings(user!.id),
    listConnections(acct).catch(() => []),
    listWatch(sql, acct).catch(() => []),
    sql<{ d: string | null }[]>`SELECT max(d)::text AS d FROM candles WHERE series = 'NSEIDX:NIFTY 50'`.then((r) => r[0]?.d ?? null).catch(() => null),
  ]);
  // The live monitor keys positions by store and id, and autonomous recommendations by archive id (XI.25A.03).
  const decisionFor = (ref: string | null, recId: number) => {
    if (!mon) return null;
    const [agent, id] = (ref ?? "").split(":");
    const d = (ref ? mon.decisions[`${agent === "equity" ? "equity" : "options"}:${id}`] : undefined) ?? mon.decisions[`rec:${recId}`];
    return d ? { action: d.action, severity: d.severity, at: d.at, reasons: d.reasons } : null;
  };
  // The latest completed bar the monitor read for the instrument itself (stocks and crypto). Option premiums and futures
  // prices are not read by the monitor, so those rows show none rather than the underlying's price.
  // Current price: the monitor's last read, else the last stored end-of-day close (stocks). Options and futures show
  // none: neither the monitor nor the EOD store reads contract premiums here, and nothing is substituted.
  const lastClose = await lastEodCloses(sql, entries.filter((e) => e.rec.assetClass === "equity").map((e) => e.rec.underlying)).catch(() => new Map<string, number>());
  const priceFor = (rec: ArchiveEntry["rec"]) => {
    const key = rec.assetClass === "equity" ? rec.underlying : rec.assetClass === "crypto" ? `DELTA:${rec.instrument.replace(/^DELTA:/, "")}` : null;
    if (!key) return null;
    return mon?.evidence[key]?.price?.value ?? (rec.assetClass === "equity" ? lastClose.get(key) ?? null : null);
  };
  const rows = entries.map((e) => {
    const ref = [...e.events].reverse().find((x) => x.positionRef)?.positionRef ?? null;
    return toRow(e, decisionFor(ref, e.rec.id), priceFor(e.rec));
  });
  const shown = filterRows(rows, f, today);
  const sum = summary(rows, today);
  const session = sessionStatus(now);
  const health = workerHealth(mon?.beat ?? null, now);
  const ai = providerStatus();
  const g = agentGate();
  const lastScan = settings.state.lastScanResult?.at ?? null;
  const perf = performance(entries.map((e) => e.d));
  const prefs = sanitizeOverlayPrefs(mine.state.chartOverlays?.charts);
  const status = [
    ["Research date", today, "text-sky-700"],
    ["Market status", `${session.label} · ${session.localTime}`, session.state === "regular" ? "text-up" : "text-amber-700"],
    ["Scanner status", `${lastScan ? `last scan ${ist(lastScan)}` : "no scan recorded"} · monitor ${health.level}`, health.level === "ok" ? "text-up" : health.level === "warn" ? "text-amber-700" : "text-down"],
    ["Last refresh", ist(now.toISOString()), "text-soft"],
    ["AI provider status", ai.map((p) => `${p.id} ${p.configured ? "on" : "off"}`).join(", "), ai.some((p) => p.configured) ? "text-purple-700" : "text-amber-700"],
    ["Broker connectivity", brokers.length ? brokers.map((b) => `${b.broker} ${b.status}`).join(", ") : "none connected", brokers.some((b) => b.status === "connected") ? "text-up" : "text-amber-700"],
    ["Data freshness", fresh ? `EOD ${fresh}` : "no EOD data", "text-sky-700"],
    ["Research mode", `${g.actionable ? "actionable research" : "research only"}${g.personalized ? ", personalised" : ""} · live execution off`, "text-purple-700"],
  ] as const;
  const sectionLabel = SECTIONS.find(([id]) => id === f.section)![1];
  return (
    <div className="space-y-4" data-testid="xi-centre">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-wide">XINTELLIGENCE — OPPORTUNITY CENTRE</h1>
        <p className="text-sm text-muted">Every recommendation the agents recorded, with its original action (never overwritten) and its current action from later events and the live monitor. This page is independent of XChart and owner-only. Research only: no order is placed from here.</p>
        <RefreshMonitor />
      </header>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" data-testid="oc-status">
        {status.map(([k, v, tone]) => <p key={k} className={`${card} py-2`}><span className="block text-[10px] uppercase tracking-wide text-muted">{k}</span><span className={`font-medium ${tone}`}>{v}</span></p>)}
      </div>
      <div className="flex flex-col gap-4 lg:flex-row">
        <nav className="flex shrink-0 flex-row flex-wrap gap-1 lg:w-56 lg:flex-col" data-testid="oc-nav">
          {SECTIONS.map(([id, label]) => <Link key={id} href={href(f, { section: id })} className={`rounded px-2 py-1 text-xs ${f.section === id ? "bg-purple-600 font-semibold text-white" : "text-soft hover:bg-purple-500/10"}`}>{label}</Link>)}
        </nav>
        <main className="min-w-0 flex-1 space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="oc-cards">
            {(Object.keys(SUMMARY_LABEL) as (keyof Summary)[]).map((k) => <p key={k} className={`rounded-xl border p-2 ${CARD_TONE[k]}`}><span className="block text-2xl font-semibold">{sum[k]}</span><span className="text-[11px]">{SUMMARY_LABEL[k]}</span></p>)}
          </div>
          <div className="flex flex-wrap gap-1" data-testid="oc-assets">{ASSET_TABS.map(([id, label]) => <Link key={id} href={href(f, { asset: id })} className={`rounded-full border px-3 py-1 text-xs ${f.asset === id ? "border-sky-600 bg-sky-600 text-white" : "border-line text-soft"}`}>{label}</Link>)}</div>
          <div className="flex flex-wrap gap-1" data-testid="oc-horizons">
            <Link href={href(f, { horizon: null })} className={`rounded border px-2 py-0.5 text-xs ${!f.horizon ? "border-teal-600 bg-teal-600 text-white" : "border-line text-soft"}`}>Any horizon</Link>
            {HORIZONS.map(([id, label]) => <Link key={id} href={href(f, { horizon: id })} className={`rounded border px-2 py-0.5 text-xs ${f.horizon === id ? "border-teal-600 bg-teal-600 text-white" : "border-line text-soft"}`}>{label}</Link>)}
          </div>
          <section className={card} data-testid={`oc-section-${f.section}`}>
            <div className="mb-2 flex flex-wrap items-baseline gap-3"><h2 className="text-sm font-semibold">{sectionLabel}</h2>
              {RESEARCH_LINKS[f.section] && <Link href={RESEARCH_LINKS[f.section]!} className="text-sky-600 underline">Run live {sectionLabel.split(" ")[0].toLowerCase()} research →</Link>}</div>
            {!ready && <p className="mb-2 text-amber-700">The recommendation archive (migration 017) is not set up on this database, so no recorded recommendations can be listed. Review and apply the migration plan on Admin → Database.</p>}
            {f.section === "watchlist" ? (
              watch.length ? <table className="w-full"><tbody>{watch.map((w) => <tr key={w.id} className="border-t border-line"><td className="py-0.5 pr-2 font-medium">{w.symbol}</td><td className="pr-2">{w.horizon}</td><td className="pr-2 text-amber-700">{w.status ?? "—"}</td><td className="pr-2 text-purple-700">{w.score ?? "—"}</td><td className="text-muted">{w.evaluatedOn ?? "—"}</td></tr>)}</tbody></table>
                : <p className="text-muted">The watchlist is empty. <Link href="/ai-intelligence/monitor" className="text-sky-600 underline">Add instruments</Link>.</p>
            ) : f.section === "performance" ? (
              <div data-testid="oc-performance">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Recorded", perf.total], ["Triggered", perf.triggered], ["Not triggered / expired", perf.untriggered], ["Closed", perf.closed], ["Wins", perf.wins], ["Losses", perf.losses], ["Win rate (closed)", perf.winRate === null ? "—" : `${perf.winRate}%`], ["Average P&L (closed)", perf.avgPnlPct === null ? "—" : `${perf.avgPnlPct}%`]].map(([k, v]) => <p key={String(k)} className="rounded border border-line p-2"><span className="block text-muted">{k}</span><span className="text-base font-semibold">{v}</span></p>)}</div>
                <p className="mt-2 text-[11px] text-muted">Last 60 days, over every recorded recommendation. Untriggered ideas are counted as such, never as trades. These are recorded outcomes, not validated performance, and they stay private.</p>
              </div>
            ) : f.section === "health" ? (
              <ul className="space-y-1" data-testid="oc-health"><li><span className="text-soft">Monitor worker:</span> {health.label} <Link href="/agent/xintelligence/monitor" className="text-sky-600 underline">details</Link></li><li><span className="text-soft">Agents:</span> <Link href="/agent" className="text-sky-600 underline">Agent Health</Link> (Options Agent, Health tab)</li><li><span className="text-soft">Last agent cron:</span> {settings.state.lastCron ? `${ist(settings.state.lastCron.at)} · ${settings.state.lastCron.note}` : "none recorded"}</li></ul>
            ) : f.section === "settings" ? (
              <div className="space-y-2" data-testid="oc-settings"><XChartAgentToggle prefs={prefs} /><p className="text-muted">The toggle is off by default. It changes only what XChart draws: monitoring and research keep running either way. Each overlay is chosen on XChart.</p><p><Link href="/agent/xintelligence/xrisk" className="text-sky-600 underline">Risk budget</Link> · <Link href="/agent" className="text-sky-600 underline">Agent scan settings</Link></p></div>
            ) : f.section === "archive" ? (
              <div className="space-y-2"><p>The immutable archive has calendar, date-range and full filters, plus daily summaries (including failed scans and no-opportunity days), the expandable chronology and chart replay.</p><Link href="/agent/archive" className="text-sky-600 underline">Open the Recommendation Archive →</Link><Table rows={shown.slice(0, 100)} /></div>
            ) : (
              <Table rows={f.section === "overview" ? shown.slice(0, 25) : shown} />
            )}
          </section>
          {f.section === "live" && mon && (
            <section className={card} data-testid="oc-live">
              <h2 className="mb-1 text-sm font-semibold">Monitor decisions</h2>
              {Object.values(mon.decisions).length ? <ul>{Object.values(mon.decisions).map((d) => <li key={d.key}><span className="font-medium">{d.label}</span>: <span className={ACTION_TONE(d.action)}>{d.action}</span>{d.severity ? ` (${d.severity})` : ""}. {d.reasons[0]}</li>)}</ul> : <p className="text-muted">No open positions are monitored right now.</p>}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
