import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { STRATEGIES } from "@/lib/xchart-pro/strategy/registry";
import { WORKSPACE_TIMEFRAMES, xstrategyWorkspace, type Workspace } from "@/lib/intelligence/xi/xstrategy-server";
import { MAX_WORKSPACE_STRATEGIES, strategyBases, XSTRATEGY_NOTE, type StrategyEvaluation } from "@/lib/intelligence/xi/xstrategy";
import type { Timeframe } from "@/lib/intelligence/xi/mtf";

import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { parsePicked } from "@/lib/intelligence/xi/multi";
export const maxDuration = 60;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "XStrategy", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v}%`);
const tone = (v: number | null | undefined) => (v === null || v === undefined ? "" : v > 0 ? "text-up" : v < 0 ? "text-down" : "");
const BASE: Record<string, string> = { backtestable: "text-up", "live-evaluation": "text-purple-700", "needs-data": "text-amber-700" };
const SUIT: Record<string, string> = { favourable: "text-up", unfavourable: "text-down", neutral: "text-soft", "too few trades": "text-muted" };

type Stats = Extract<StrategyEvaluation, { status: "ok" }>["full"];
function StatRow({ label, s }: { label: string; s: Stats }) {
  return (
    <tr className="border-t border-line">
      <td className="py-0.5 pr-2 font-medium">{label}</td><td className="text-right">{s.trades}</td>
      <td className={`text-right ${tone(s.totalReturnPct)}`}>{pct(s.totalReturnPct)}</td><td className="text-right text-down">{s.maxDrawdownPct === null ? "—" : `${s.maxDrawdownPct}%`}</td>
      <td className="text-right">{s.profitFactor ?? "—"}</td><td className={`text-right ${tone(s.avgNetPct)}`}>{pct(s.avgNetPct)}</td>
      <td className="text-right">{s.winRatePct === null ? "—" : `${s.winRatePct}%`}</td><td className="text-right">{s.exposurePct === null ? "—" : `${s.exposurePct}%`}</td>
    </tr>
  );
}

function Result({ r, w }: { r: StrategyEvaluation; w: Workspace }) {
  if (r.status !== "ok") return <section className={`${card} border-amber-500/30`} data-testid={`xs-${r.id}`}><h3 className="font-semibold">{r.name}</h3><p className="text-amber-700">Unavailable: {r.reason}{r.missing.length ? ` (needs ${r.missing.join(", ")})` : ""}</p></section>;
  const wf = r.walkForward?.stats as Stats | undefined;
  return (
    <section className={`${card} space-y-2`} data-testid={`xs-${r.id}`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold text-purple-700">{r.name}</h3><span className="text-muted">{r.category}</span>
        <code className="text-[10px] text-soft" data-testid={`xs-${r.id}-version`}>{r.version}</code>
      </div>
      <p className="text-[11px] text-muted">Parameters: {Object.entries(r.params).map(([k, v]) => `${k} ${v}`).join(", ") || "none"} · costs {r.costPct}% and slippage {r.slippagePct}% per side</p>
      <table className="w-full"><thead className="text-muted"><tr><th className="text-left">Sample</th><th className="text-right">Trades</th><th className="text-right">Net return</th><th className="text-right">Max DD</th><th className="text-right">Profit factor</th><th className="text-right">Expectancy</th><th className="text-right">Win rate</th><th className="text-right">Exposure</th></tr></thead>
        <tbody>
          <StatRow label="Full sample" s={r.full} />
          <StatRow label={`In-sample (to ${new Date(r.split.time * 1000).toISOString().slice(0, 10)})`} s={r.inSample} />
          <StatRow label={`Out-of-sample (last ${Math.round(r.split.oosFraction * 100)}%)`} s={r.outOfSample} />
          {wf && <StatRow label={`Walk-forward OOS (${r.walkForward!.combos} combos)`} s={wf} />}
        </tbody></table>
      <p><span className="text-soft">Benchmark:</span> buy and hold <span className={tone(r.benchmark.buyHoldPct)}>{pct(r.benchmark.buyHoldPct)}</span>{r.benchmark.index && <> · {r.benchmark.index.name} <span className={tone(r.benchmark.index.returnPct)}>{pct(r.benchmark.index.returnPct)}</span> · excess <span className={tone(r.benchmark.excessPct)}>{pct(r.benchmark.excessPct)}</span></>}</p>
      {r.walkForward && <p><span className="text-soft">Overfitting (PBO):</span> <span className={(r.walkForward.pbo ?? 0) >= 50 ? "text-amber-700" : "text-up"}>{r.walkForward.pbo === null ? "—" : `${r.walkForward.pbo}%`}</span> of CSCV splits ranked the in-sample best in the bottom half out of sample (a frequency over splits, not a probability).</p>}
      <div data-testid={`xs-${r.id}-regimes`}><p className="text-soft">Suitability by market regime (classified on bars before each entry):</p>
        {r.regimes.length ? <ul className="ml-4 list-disc">{r.regimes.map((g) => <li key={g.regime}>{g.regime}: {g.trades} trades, average <span className={tone(g.avgNetPct)}>{pct(g.avgNetPct)}</span>, win rate {g.winRatePct ?? "—"}% · <span className={SUIT[g.suitability]}>{g.suitability}</span></li>)}</ul> : <p className="text-muted">No trades.</p>}</div>
      <p className={r.repaint.ok ? "text-up" : "text-down"} data-testid={`xs-${r.id}-repaint`}>{r.repaint.note}</p>
      {r.warnings.length > 0 && <ul className="ml-4 list-disc text-amber-700">{r.warnings.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <p className="flex flex-wrap gap-3">
        <Link className="text-sky-600 underline" href={`/charts?symbol=${encodeURIComponent(w.series)}&tf=${w.timeframe}`}>Open in XChart (strategy tester and replay)</Link>
        <Link className="text-sky-600 underline" href="/ai-intelligence/paper">Evaluate in paper trading</Link>
      </p>
      <details><summary className="cursor-pointer text-[11px] text-muted">Engine assumptions</summary><ul className="ml-4 list-disc text-[11px] text-muted">{r.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></details>
    </section>
  );
}

/** XI.16 XStrategy workspace (owner only). Research only. */
export default async function XStrategyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  // The picker sends a stock symbol or IDX:<index key>; links may still pass a full series (NSE:, NSEIDX:, DELTA:).
  const pick = parsePicked(sp.pick, 1)[0];
  const series = pick ? (pick.isIndex ? `NSEIDX:${pick.symbol}` : `NSE:${pick.symbol}`)
    : typeof sp.series === "string" && /^(NSE|NSEIDX|DELTA):[A-Z0-9&. -]{1,40}$/i.test(sp.series.trim()) ? sp.series.trim().toUpperCase() : "NSEIDX:NIFTY 50";
  const pickValue = series.startsWith("NSEIDX:") ? `IDX:${series.slice(7)}` : series.startsWith("NSE:") ? series.slice(4) : "";
  const tf = (WORKSPACE_TIMEFRAMES as string[]).includes(String(sp.tf)) ? (sp.tf as Timeframe) : "1D";
  const picked = (Array.isArray(sp.s) ? sp.s : typeof sp.s === "string" ? [sp.s] : []).filter((id) => STRATEGIES.some((x) => x.id === id)).slice(0, MAX_WORKSPACE_STRATEGIES);
  const num = (v: unknown, d: number) => (typeof v === "string" && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 2 ? Number(v) : d);
  const cost = num(sp.cost, 0.03), slip = num(sp.slippage, 0.02);
  let w: Workspace | null = null, error: string | null = null;
  if (picked.length) {
    try {
      const owner = await ownerUserId();
      w = await xstrategyWorkspace(owner?.id ?? user!.id, series, tf, picked, { costPct: cost, slippagePct: slip });
    } catch (e) { error = (e as Error).message || "Backtest failed."; }
  }
  const groups = new Map<string, typeof STRATEGIES>();
  for (const s of STRATEGIES) (groups.get(s.category) ?? groups.set(s.category, []).get(s.category)!).push(s);
  const bases = strategyBases();
  const sel = "rounded border border-line bg-panel px-2 py-1 text-xs";
  return (
    <div className="space-y-4" data-testid="xi-xstrategy">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3"><h1 className="text-xl font-semibold">XStrategy</h1><Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link></div>
        <p className="text-sm text-muted">Backtest and compare strategies from the XChart strategy registry on any instrument and timeframe the platform has bars for. Every trade comes from the same causal engine as the XChart strategy tester. Each run reports full-sample, out-of-sample and walk-forward results with costs and slippage, a benchmark, suitability by market regime and a repaint check. Every run carries a version id. Results are private and research only.</p>
      </header>
      <form method="get" action="/agent/xintelligence/strategy" className={`${card} flex flex-wrap items-end gap-2`} data-testid="xs-form">
        <div className="flex flex-col gap-1">Index or stock<InstrumentPicker name="pick" mode="equity" indexSelectable multiple={false} defaultValue={pickValue ? [pickValue] : []} testId="xs-picker" /></div>
        <label className="flex flex-col gap-1">Timeframe<select name="tf" defaultValue={tf} className={sel}>{WORKSPACE_TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className="flex flex-col gap-1">Strategies (up to {MAX_WORKSPACE_STRATEGIES}; Ctrl/⌘-click)
          <select name="s" multiple defaultValue={picked} size={6} className={`${sel} w-72`}>
            {[...groups].map(([cat, ss]) => <optgroup key={cat} label={cat}>{ss.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}
          </select></label>
        <label className="flex flex-col gap-1">Costs % per side<input name="cost" defaultValue={cost} className={`${sel} w-20`} /></label>
        <label className="flex flex-col gap-1">Slippage % per side<input name="slippage" defaultValue={slip} className={`${sel} w-20`} /></label>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Backtest</button>
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {w && (
        <div className="space-y-3">
          <p className={`${card} border-sky-500/30 bg-sky-500/5`} data-testid="xs-data">{w.series} · {w.timeframe} · {w.bars} completed bars {w.from?.slice(0, 10)} → {w.to?.slice(0, 10)} · {w.provenance ? `${w.provenance.source} (${w.provenance.freshness})` : "no source"}{w.unavailable && <span className="text-amber-700"> · {w.unavailable}</span>}</p>
          <div className="grid gap-3 xl:grid-cols-2">{w.results.map((r) => <Result key={r.id} r={r} w={w!} />)}</div>
        </div>
      )}
      <section className={card} data-testid="xs-bases">
        <h2 className="mb-1 text-sm font-semibold">Strategy coverage</h2>
        <table className="w-full"><thead className="text-muted"><tr><th className="text-left">Basis</th><th className="text-left">Status</th><th className="text-left">Registry strategies</th><th className="text-left">Note</th></tr></thead>
          <tbody>{bases.map((b) => <tr key={b.id} className="border-t border-line align-top"><td className="py-0.5 pr-2 font-medium">{b.label}</td><td className={`pr-2 ${BASE[b.status]}`}>{b.status.replace("-", " ")}</td><td className="pr-2 text-soft">{b.strategies.length ? `${b.strategies.length}: ${b.strategies.slice(0, 4).join(", ")}${b.strategies.length > 4 ? "…" : ""}` : "—"}</td><td className="text-muted">{b.note}</td></tr>)}</tbody></table>
        <p className="mt-2 text-[11px] text-muted">Custom strategies: the no-code builder and XScript Lab run on the XChart page, in its sandbox. Scripts have no access to the network, broker credentials or order APIs.</p>
      </section>
      <p className="text-[10px] text-muted">{XSTRATEGY_NOTE}</p>
    </div>
  );
}
