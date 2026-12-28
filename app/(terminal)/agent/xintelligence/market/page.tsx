import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { equityIndexKeys, marketBrief, MAJOR_INDICES, SCAN_UNIVERSE, type IndexRegimeRow } from "@/lib/intelligence/xi/market-server";
import { MARKET_REGIMES, type Candidate, type OpportunityBoard, type Quadrant, type StrategyBoard } from "@/lib/intelligence/xi/market";

export const maxDuration = 300;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Market intelligence", robots: { index: false, follow: false } } : {};
}

const signed = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v === null || v === undefined ? "text-muted" : v > 0 ? "text-up" : v < 0 ? "text-down" : "text-soft");
const REGIME_TONE: Record<string, string> = {
  "Strong bullish": "bg-emerald-500/10 text-up border-emerald-500/40", "Moderate bullish": "bg-emerald-500/5 text-up border-emerald-500/30",
  "Strong bearish": "bg-rose-500/10 text-down border-rose-500/40", "Moderate bearish": "bg-rose-500/5 text-down border-rose-500/30",
  "Range-bound": "bg-sky-500/5 text-sky-700 border-sky-500/30", Consolidation: "bg-sky-500/5 text-sky-700 border-sky-500/30",
  "Volatility expansion": "bg-purple-500/10 text-purple-700 border-purple-500/30", "Volatility contraction": "bg-purple-500/5 text-purple-700 border-purple-500/30",
  "Event-driven": "bg-amber-500/10 text-amber-700 border-amber-500/40", Uncertain: "bg-amber-500/10 text-amber-700 border-amber-500/40",
};
const QUAD: Record<Quadrant, string> = { "Strong, gaining": "text-up", "Strong, fading": "text-amber-600", "Weak, gaining": "text-sky-600", "Weak, fading": "text-down" };
const card = "rounded-xl border border-line bg-panel p-3 text-xs";

function Movers({ title, rows, rule, color }: { title: string; rows: { symbol: string; name: string; changePct: number | null; relVol: number | null; close: number }[]; rule: string; color: string }) {
  return (
    <section className={card}>
      <h3 className={`text-sm font-semibold ${color}`}>{title}</h3>
      <p className="mb-1 text-[10px] text-muted">{rule}</p>
      {rows.length === 0 ? <p className="text-muted">No stocks for the latest session.</p> : (
        <table className="w-full">
          <tbody>
            {rows.map((r) => (
              <tr key={r.symbol} className="border-t border-line">
                <td className="py-0.5 font-medium">{r.symbol}</td>
                <td className="text-right">{r.close.toFixed(2)}</td>
                <td className={`text-right ${tone(r.changePct)}`}>{signed(r.changePct)}</td>
                <td className="text-right text-teal-600">{r.relVol === null ? "—" : `${r.relVol.toFixed(1)}×`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function CandidateRow({ c }: { c: Candidate }) {
  return (
    <li className="border-t border-line py-1">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-medium">{c.symbol}</span>
        <span className="text-muted">{c.setup}</span>
        <span className={c.status === "WATCHLIST" ? "text-amber-600" : "text-sky-600"}>{c.status}</span>
        <span className="ml-auto text-muted">rank {c.score ?? "—"} · R:R {c.rewardRisk ?? "—"}</span>
      </div>
      {c.unmet.length > 0 && <ul className="mt-0.5 list-disc pl-4 text-[11px] text-soft">{c.unmet.map((u, i) => <li key={i}>{u}</li>)}</ul>}
    </li>
  );
}

function Board({ b, index }: { b: OpportunityBoard | StrategyBoard; index: string }) {
  const isStrategy = "ideas" in b;
  return (
    <section className={`${card} border-l-4 ${isStrategy ? "border-l-purple-500" : "border-l-emerald-500"}`} data-testid={`xi-board-${b.id}`}>
      <h3 className="text-sm font-semibold">{b.label}</h3>
      <p className={`mt-0.5 ${b.unavailable ? "text-amber-600" : "text-soft"}`}>{b.note}</p>
      {isStrategy ? (
        b.ideas.length > 0 && (
          <ul className="mt-1">
            {b.ideas.map((x) => (
              <li key={x.name} className="border-t border-line py-1">
                <span className="font-medium">{x.name}</span> <span className="text-muted">{x.view}</span>
                <span className="float-right text-muted">rank {x.score ?? "—"} · max loss {x.maxLoss === null ? "—" : `₹${Math.abs(Math.round(x.maxLoss)).toLocaleString("en-IN")}`}/lot</span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          {b.qualified.length > 0 && <><p className="mt-2 font-medium text-up">Qualifying (still need confirmation)</p><ul>{b.qualified.map((c) => <CandidateRow key={c.symbol} c={c} />)}</ul></>}
          {b.watchlist.length > 0 && <><p className="mt-2 font-medium text-amber-600">Watchlist candidates and unmet conditions</p><ul>{b.watchlist.map((c) => <CandidateRow key={c.symbol} c={c} />)}</ul></>}
          {!b.unavailable && <p className="mt-1 text-[10px] text-muted">{b.scanned} {index} stocks scanned.</p>}
        </>
      )}
    </section>
  );
}

/** XI.05 Autonomous Market Intelligence (owner only). Research only. */
function AllIndices({ rows, current }: { rows: IndexRegimeRow[]; current: string }) {
  const sorted = [...rows].sort((a, b) => a.key.localeCompare(b.key));
  return (
    <details className={card} data-testid="xi-market-all-indices">
      <summary className="cursor-pointer text-sm font-semibold text-sky-700">Every index: regime ({rows.length} indices)</summary>
      <p className="mt-1 text-[11px] text-muted">The same deterministic classification as above, from each index&apos;s own end-of-day bars. A classification is not a forecast. Open an index for its full brief and its constituents&apos; opportunities.</p>
      <div className="mt-2 max-h-[480px] overflow-auto">
        <table className="w-full min-w-[520px]">
          <thead className="sticky top-0 bg-panel text-muted"><tr><th className="text-left">Index</th><th className="text-left">Regime</th><th className="text-right">1-day</th><th className="text-left">Session</th><th /></tr></thead>
          <tbody>{sorted.map((r) => (
            <tr key={r.key} className={`border-t border-line ${r.key === current ? "bg-sky-500/5" : ""}`}>
              <td className="py-0.5 pr-2 font-medium">{r.key}</td>
              <td className={`pr-2 ${r.regime ? (REGIME_TONE[r.regime] ?? "").split(" ").find((c) => c.startsWith("text-")) ?? "" : "text-muted"}`}>{r.regime ?? `not classified (${r.missing})`}</td>
              <td className={`pr-2 text-right ${tone(r.change1d)}`}>{signed(r.change1d)}</td>
              <td className="pr-2 text-muted">{r.asOf ?? "—"}</td>
              <td><Link href={`/agent/xintelligence/market?index=${encodeURIComponent(r.key)}`} className="text-sky-600 underline">Open</Link></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </details>
  );
}

export default async function MarketIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const owner = await ownerUserId();
  const sp = await searchParams;
  const asked = String(Array.isArray(sp.index) ? sp.index[0] : sp.index ?? "").trim().toUpperCase();
  const keys = await equityIndexKeys();
  // The owner's page researches every constituent of the chosen index (no 60-stock budget).
  const b = await marketBrief(owner?.id ?? user!.id, new Date(), { index: asked || SCAN_UNIVERSE, maxStocks: 1000, allIndices: true });
  const mc = b.classification;
  return (
    <div className="space-y-4" data-testid="xi-market">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Market intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">Instrument research →</Link>
          <span className="ml-auto text-[11px] text-muted">Session {b.asOf ?? "—"} · {b.durationMs} ms</span>
        </div>
        <p className="text-sm text-muted">The market environment researched before any instrument: regime, indices, breadth, sectors, movers and volatility, then opportunities by horizon. Ranks order evidence and are not probabilities. Research only: no order is placed.</p>
        <form method="get" className="flex flex-wrap items-end gap-2 text-xs" data-testid="xi-market-index-form">
          <label className="flex flex-col gap-1">Index (type to search {keys.length} indices)
            <input name="index" list="xi-market-indices" defaultValue={b.index} aria-label="Index" className="w-72 rounded border border-line bg-panel px-2 py-1" />
          </label>
          <datalist id="xi-market-indices">{keys.map((k) => <option key={k} value={k} />)}</datalist>
          <button className="rounded bg-sky-600 px-3 py-1 font-medium text-white">Research index</button>
          {asked && asked !== b.index && <span className="text-amber-700">“{asked}” is not in the index catalogue; showing {b.index}.</span>}
          <span className="text-muted">{b.universe.constituents ? `${b.universe.researched} of ${b.universe.constituents} constituents researched.` : ""} {b.universe.note ?? ""}</span>
        </form>
      </header>

      {(b.verification.blocking.length > 0 || b.verification.warnings.length > 0) && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid="xi-market-verification">
          {b.verification.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
          {b.verification.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
        </section>
      )}

      <section className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className={`rounded-xl border p-4 ${mc ? REGIME_TONE[mc.regime] : "border-line bg-panel"}`} data-testid="xi-market-regime">
          <p className="text-[11px] uppercase tracking-wide text-muted">Market regime ({b.index})</p>
          <p className="text-2xl font-semibold">{mc?.regime ?? "Not classified"}</p>
          <p className="mt-1 text-xs text-soft">{mc ? `${mc.basis}. Engine label: ${mc.engineLabel}.` : `Missing: ${b.classificationMissing.join(", ")}`}</p>
          {mc && mc.also.length > 1 && <p className="text-xs text-soft">Also: {mc.also.slice(1).join(", ")}</p>}
          <div className="mt-2 flex flex-wrap gap-1">
            {MARKET_REGIMES.map((r) => <span key={r} className={`rounded px-1.5 py-0.5 text-[10px] ${mc?.also.includes(r) ? "bg-slate-700 font-semibold text-white" : "text-muted"}`}>{r}</span>)}
          </div>
          <p className="mt-2 text-[10px] text-muted">Event-driven needs a known scheduled event; with no events calendar it is never assigned.</p>
        </div>
        <div className={card} data-testid="xi-market-volatility">
          <h3 className="text-sm font-semibold text-purple-600">Volatility</h3>
          <dl className="mt-1 grid grid-cols-2 gap-1">
            <dt className="text-muted">India VIX</dt><dd>{b.volatility.vix?.toFixed(2) ?? "—"} <span className={tone(b.volatility.vixChangePct === null ? null : -b.volatility.vixChangePct)}>{signed(b.volatility.vixChangePct)}</span></dd>
            <dt className="text-muted">VIX percentile (1 year)</dt><dd>{b.volatility.vixPercentile ?? "—"}</dd>
            <dt className="text-muted">NIFTY realised vol (20-day)</dt><dd>{b.volatility.realisedVol === null ? "—" : `${b.volatility.realisedVol.toFixed(1)}%`}</dd>
            <dt className="text-muted">NIFTY ATR % of price</dt><dd>{b.volatility.atrPct === null ? "—" : `${b.volatility.atrPct.toFixed(2)}%`}</dd>
          </dl>
          <h3 className="mt-3 text-sm font-semibold text-sky-600">Breadth {b.breadth ? `(${b.breadth.asOf})` : ""}</h3>
          {b.breadth ? (
            <dl className="mt-1 grid grid-cols-2 gap-1">
              <dt className="text-muted">Advances / declines</dt><dd><span className="text-up">{b.breadth.advances}</span> / <span className="text-down">{b.breadth.declines}</span></dd>
              <dt className="text-muted">A/D ratio</dt><dd>{b.breadth.adRatio ?? "—"}</dd>
              <dt className="text-muted">Above EMA 50 / 200</dt><dd>{b.breadth.aboveEma50Pct ?? "—"}% / {b.breadth.aboveEma200Pct ?? "—"}%</dd>
            </dl>
          ) : <p className="text-muted">Breadth is unavailable for the latest session.</p>}
        </div>
      </section>

      <section className={card} data-testid="xi-market-indices">
        <h3 className="text-sm font-semibold text-sky-600">Major indices</h3>
        <table className="mt-1 w-full">
          <thead><tr className="text-left text-muted"><th>Index</th>{["1d", "1w", "1m", "3m", "1y"].map((p) => <th key={p} className="text-right">{p}</th>)}</tr></thead>
          <tbody>
            {b.indices.map((x) => (
              <tr key={x.key} className="border-t border-line">
                <td className="py-0.5 font-medium">{x.key}</td>
                {(["1d", "1w", "1m", "3m", "1y"] as const).map((p) => <td key={p} className={`text-right ${tone(x.perf?.[p])}`}>{signed(x.perf?.[p])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {b.indices.every((x) => !x.perf) && <p className="text-muted">No index history for {MAJOR_INDICES.join(", ")}.</p>}
      </section>

      {b.indexRegimes && <AllIndices rows={b.indexRegimes} current={b.index} />}

      <section className="grid gap-3 lg:grid-cols-2">
        <div className={card} data-testid="xi-market-rotation">
          <h3 className="text-sm font-semibold text-teal-600">Sector rotation vs {b.rotation?.benchmark ?? "NIFTY 50"}</h3>
          <p className="text-[10px] text-muted">Relative performance: 1 month above the benchmark and 1 week above = Strong, gaining; 1 month above, 1 week below = Strong, fading; 1 month below, 1 week above = Weak, gaining; both below = Weak, fading. A reading, not a forecast.</p>
          {b.rotation?.rows.length ? (
            <table className="mt-1 w-full">
              <thead><tr className="text-left text-muted"><th>Sector index</th><th className="text-right">RS 1w</th><th className="text-right">RS 1m</th><th className="text-right">State</th></tr></thead>
              <tbody>
                {b.rotation.rows.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <td className="py-0.5">{r.key}</td>
                    <td className={`text-right ${tone(r.rs1w)}`}>{r.rs1w === null ? "—" : `${r.rs1w > 0 ? "+" : ""}${r.rs1w.toFixed(2)}`}</td>
                    <td className={`text-right ${tone(r.rs1m)}`}>{r.rs1m === null ? "—" : `${r.rs1m > 0 ? "+" : ""}${r.rs1m.toFixed(2)}`}</td>
                    <td className={`text-right font-medium ${r.quadrant ? QUAD[r.quadrant] : "text-muted"}`}>{r.quadrant ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-muted">Sector index performance is unavailable.</p>}
        </div>
        <div className={card} data-testid="xi-market-sectors">
          <h3 className="text-sm font-semibold text-up">Leading sectors (session breadth)</h3>
          {b.sectors.strongest.map((s) => <p key={s.sector}>{s.sector}: <span className="text-up">{s.advancePct ?? "—"}% advanced</span>, average {signed(s.avgChangePct)}</p>)}
          <h3 className="mt-2 text-sm font-semibold text-down">Weak sectors</h3>
          {b.sectors.weakest.map((s) => <p key={s.sector}>{s.sector}: <span className="text-down">{s.advancePct ?? "—"}% advanced</span>, average {signed(s.avgChangePct)}</p>)}
          {!b.sectors.strongest.length && <p className="text-muted">No sector breadth for the latest session.</p>}
        </div>
      </section>

      <section className="grid gap-3 md:grid-cols-3" data-testid="xi-market-movers">
        <Movers title="Top 10 gainers" rows={b.movers.gainers} rule={b.movers.rules.gainers ?? ""} color="text-up" />
        <Movers title="Top 10 losers" rows={b.movers.losers} rule={b.movers.rules.losers ?? ""} color="text-down" />
        <Movers title="Unusual volume" rows={b.movers.unusualVolume} rule={b.movers.rules.unusual_volume ?? ""} color="text-teal-600" />
      </section>

      <section className="space-y-2" data-testid="xi-market-opportunities">
        <h2 className="text-base font-semibold">Opportunities by horizon</h2>
        <p className="text-xs text-muted">Research is shown even when nothing qualifies: watchlist candidates list the conditions still unmet. No entry, stop or target is shown here; plans stay with the engines behind ACTIONABLE_RECOMMENDATIONS.</p>
        <div className="grid gap-3 lg:grid-cols-2">{b.opportunities.map((x) => <Board key={x.id} b={x} index={b.index} />)}</div>
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        <div className={card} data-testid="xi-market-unavailable">
          <h3 className="text-sm font-semibold text-amber-600">Not available (no licensed source)</h3>
          <ul className="mt-1 space-y-1">{b.unavailable.map((u) => <li key={u.id}><span className="font-medium">{u.label}:</span> <span className="text-soft">{u.reason}</span></li>)}</ul>
        </div>
        <div className={card} data-testid="xi-market-coverage">
          <h3 className="text-sm font-semibold">Scan coverage by asset class</h3>
          <ul className="mt-1 space-y-1">{b.coverage.map((c) => <li key={c.assetClass}><span className={c.scanned ? "text-up" : "text-muted"}>{c.scanned ? "✓" : "—"}</span> <span className="font-medium">{c.assetClass}</span>: <span className="text-soft">{c.detail}</span></li>)}</ul>
        </div>
      </section>
    </div>
  );
}
