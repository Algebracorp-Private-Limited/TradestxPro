"use client";

import { useEffect, useMemo, useState } from "react";
import type { ConsensusEvent, ConsensusRun } from "@/lib/xchart-pro/consensus/evaluate";
import { OUTCOME_LABEL, OUTCOME_MEANING, type ConsensusSpec } from "@/lib/xchart-pro/consensus/spec";
import { HANDOFF_TARGETS, TARGET_LABEL, patternBias, sourceLabel, sourceSpec, type HandoffSource, type HandoffTarget } from "@/lib/xchart-pro/handoff/source";
import { DEFAULT_COSTS, DEFAULT_EXITS, backtestSource, optimiseSource, type CostSettings, type ExitSettings, type SourceBacktest, type SourceOptimise } from "@/lib/xchart-pro/handoff/backtest";
import { consensusToStrategy } from "@/lib/xchart-pro/handoff/strategy";
import { offChartReason, offChartSettingsReason } from "@/lib/xchart-pro/handoff/series";
import type { AutoSettings } from "@/lib/xchart-pro/patterns/autodraw-run";
import { paperTicket } from "@/lib/xchart-pro/handoff/paper";
import type { StrategySpec } from "@/lib/xchart-pro/strategy/spec";
import type { StrategyBars } from "@/lib/xchart-pro/strategy/indicators";
import { OBJECTIVES, type Objective } from "@/lib/xchart-pro/strategy/tester";

const btn = "rounded border border-line px-2 py-1 text-xs hover:border-white/30 disabled:opacity-40";
const field = "w-full rounded border border-line bg-transparent px-1.5 py-0.5 text-xs";
const UNIVERSES = ["NIFTY 50", "NIFTY NEXT 50", "NIFTY 100", "NIFTY 200", "NIFTY BANK", "NIFTY IT", "NIFTY MIDCAP 100", "NIFTY SMALLCAP 100", "SENSEX"];
const fmtT = (t: number, intraday: boolean) => new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(intraday ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) }) + (intraday ? " IST" : "");
const evLabel = (e: ConsensusEvent) => (e.outcome === "conflict" ? "Conflicting signals" : OUTCOME_LABEL[e.outcome]);

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!r.ok || j.ok === false) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as T;
}

export type SourceChoices = {
  /** chartDiff: null when the signal is not on this chart; otherwise how the chart's configuration differs (empty: same). */
  signals: { ruleId: string; name: string; chartDiff: string[] | null }[];
  patterns: { typeId: string; name: string; selected: boolean }[];
  consensus: ConsensusSpec[];
};

/**
 * Send to (S.06): hands a signal rule, an Auto Patterns detector or an XSignal Consensus rule to XStrategy Builder,
 * XBacktest, XOptimizer, MarketScan, XReplay, Paper Trading, Alert Monitoring or the Research Archive. Every target
 * reads the source's events from the same consensus evaluator, dated at the bar close where they became known. Nothing
 * here places live orders.
 */
export function HandoffPanel(p: {
  source: HandoffSource | null; choices: SourceChoices; customBias: (typeId: string) => "bullish" | "bearish" | "neutral" | undefined;
  autoSettings: AutoSettings; run: ConsensusRun | null; bars: StrategyBars; completed: number; symbol: string; tf: string; intraday: boolean; replaying: boolean; strategyIds: ReadonlySet<string>;
  onSource(s: HandoffSource | null): void; onBuilder(spec: StrategySpec): void; onReplay(index: number): void; onClose(): void;
}) {
  const { source, choices, run, bars, completed, symbol, tf, intraday, replaying, strategyIds, onSource, onBuilder, onReplay, onClose } = p;
  const [target, setTarget] = useState<HandoffTarget>("backtest");
  const { customBias } = p;
  const spec = useMemo(() => (source ? sourceSpec(source, source.kind === "pattern" ? customBias(source.typeId) : undefined) : null), [source, customBias]);
  const events = run?.events ?? [];
  const unavailable = run ? [...run.unavailable.values()] : [];
  // Off the chart (scan, alerts, archive snapshot): chart-only detectors, or analytical settings the server would not apply.
  const settingsReason = spec ? offChartSettingsReason(spec, p.autoSettings) : null;
  const offChart = spec ? offChartReason(spec) ?? settingsReason : null;
  const pick = (v: string) => {
    if (!v) return onSource(null);
    const [k, id] = [v.slice(0, v.indexOf(":")), v.slice(v.indexOf(":") + 1)];
    if (k === "sig") onSource({ kind: "signal", ruleId: id });
    else if (k === "pat") onSource({ kind: "pattern", typeId: id, confirmedOnly: source?.kind === "pattern" ? source.confirmedOnly : true });
    else { const s = choices.consensus.find((c) => c.id === id); if (s) onSource({ kind: "consensus", spec: s }); }
  };
  const sigDiff = source?.kind === "signal" ? choices.signals.find((s) => s.ruleId === source.ruleId)?.chartDiff : null;
  const value = !source ? "" : source.kind === "signal" ? `sig:${source.ruleId}` : source.kind === "pattern" ? `pat:${source.typeId}` : `cs:${source.spec.id}`;

  return (
    <aside role="dialog" aria-label="Send to" className="fixed bottom-2 right-2 top-16 z-40 flex w-[min(480px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-sm shadow-2xl">
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div>
          <h2 className="font-semibold">Send to</h2>
          <p className="text-[11px] leading-snug text-muted">Use a signal, pattern or consensus rule in the strategy, backtest, scan, replay, paper, alert and archive tools. Events are dated at the bar close where they became known, on completed bars only. Analytical readings, never live orders.</p>
        </div>
        <button onClick={onClose} aria-label="Close Send to" className="text-muted hover:text-white">✕</button>
      </div>

      <div className="space-y-1.5 border-b border-line px-3 py-2 text-xs">
        <label className="block">Source
          <select aria-label="Source" value={value} onChange={(e) => pick(e.target.value)} className={`${field} mt-0.5 bg-panel`}>
            <option value="">Choose a signal, pattern or consensus rule…</option>
            {choices.consensus.length > 0 && <optgroup label="XSignal Consensus rules">{choices.consensus.map((c) => <option key={c.id} value={`cs:${c.id}`}>{c.name} (rev {c.revision})</option>)}</optgroup>}
            <optgroup label="Indicator signals">{choices.signals.map((s) => <option key={s.ruleId} value={`sig:${s.ruleId}`}>{s.chartDiff === null ? "" : s.chartDiff.length ? "◐ " : "● "}{s.name}{s.chartDiff?.length ? " (chart settings differ)" : ""}</option>)}</optgroup>
            <optgroup label="Auto Patterns">{choices.patterns.map((t) => <option key={t.typeId} value={`pat:${t.typeId}`}>{t.selected ? "● " : ""}{t.name}</option>)}</optgroup>
          </select>
        </label>
        {source?.kind === "pattern" && <label className="flex items-center gap-1.5"><input type="checkbox" checked={source.confirmedOnly} onChange={(e) => onSource({ ...source, confirmedOnly: e.target.checked })} />Confirmed detections only</label>}
        {sigDiff?.length ? <p className="text-amber-300">On this chart the signal uses {sigDiff.join(", ")}. Send to evaluates the registry rule with its default parameters and every confirmed signal, so its events can differ from the chart&apos;s markers.</p> : null}
        {source && <p className="text-muted">{sourceLabel(source)} · {events.length} event{events.length === 1 ? "" : "s"} on {completed} completed bars{unavailable.length ? <span className="text-amber-300"> · {unavailable[0]}</span> : null}</p>}
        <div role="tablist" aria-label="Destination" className="flex flex-wrap gap-1 pt-0.5">
          {HANDOFF_TARGETS.map((t) => <button key={t} role="tab" aria-selected={target === t} onClick={() => setTarget(t)} className={`${btn} ${target === t ? "border-accent text-white" : "text-muted"}`}>{TARGET_LABEL[t]}</button>)}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-xs">
        {source?.kind === "pattern" && patternBias(source.typeId, customBias(source.typeId)) === "indecision" ? <p>This pattern has no direction (a neutral or indecision pattern), so it makes no BUY or SELL reading on its own. Use it as a condition inside an XSignal Consensus rule and send that rule instead.</p>
          : !source || !spec ? <p className="text-muted">Choose a source above. Signals marked ● are on this chart with the same settings (◐: on the chart with other settings); patterns marked ● are selected in Auto Patterns.</p> : (
          // Keyed on everything a result depends on, so a result never outlives its source, instrument, timeframe or bars.
          <div key={`${JSON.stringify(source)}|${symbol}|${tf}|${completed}|${bars.time[bars.time.length - 1] ?? 0}|${replaying}`}>
            {target === "builder" && <BuilderView spec={spec} taken={strategyIds} onBuilder={onBuilder} />}
            {target === "backtest" && <BacktestView name={sourceLabel(source)} run={run} bars={bars} intraday={intraday} hasShort={!!spec.rules.shortEntry} />}
            {target === "optimizer" && <OptimizerView run={run} bars={bars} intraday={intraday} />}
            {target === "scan" && <ScanView source={source} offChart={offChart} />}
            {target === "replay" && <ReplayView events={events} intraday={intraday} replaying={replaying} onReplay={onReplay} />}
            {target === "paper" && <PaperView events={events} completed={completed} symbol={symbol} tf={tf} replaying={replaying} />}
            {target === "alerts" && <AlertView source={source} symbol={symbol} tf={tf} offChart={offChart} />}
            {target === "archive" && <ArchiveView source={source} symbol={symbol} tf={tf} settingsReason={settingsReason} />}
          </div>
        )}
      </div>
    </aside>
  );
}

function Notes({ items }: { items: string[] }) {
  return <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted">{items.map((n) => <li key={n}>{n}</li>)}</ul>;
}

function BuilderView({ spec, taken, onBuilder }: { spec: ConsensusSpec; taken: ReadonlySet<string>; onBuilder(s: StrategySpec): void }) {
  const t = useMemo(() => consensusToStrategy(spec, taken), [spec, taken]);
  if (!t.ok) return (
    <div className="space-y-2">
      <p>This source has parts with no exact XStrategy Builder equivalent, so it is not translated approximately:</p>
      <Notes items={t.reasons} />
      <p className="text-muted">XBacktest and XOptimizer run it directly on the same strategy engine.</p>
    </div>
  );
  return (
    <div className="space-y-2">
      <p>Translated exactly into a builder strategy (<span className="font-mono">{t.spec.id}</span>, long{t.spec.direction === "both" ? " and short" : ""}). It opens in the builder to review and save; nothing is saved until you do.</p>
      <Notes items={t.notes} />
      <button className={btn} onClick={() => onBuilder(t.spec)}>Open in XStrategy Builder</button>
    </div>
  );
}

function ExitForm({ x, c, setX, setC, hasShort }: { x: ExitSettings; c: CostSettings; setX(v: ExitSettings): void; setC(v: CostSettings): void; hasShort: boolean }) {
  const n = (v: string) => (v === "" ? NaN : Number(v));
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <label>Stop<select value={x.stop.kind} onChange={(e) => setX({ ...x, stop: e.target.value === "none" ? { kind: "none" } : e.target.value === "atr" ? { kind: "atr", mult: 2, length: 14 } : { kind: "percent", value: 3 } })} className={`${field} bg-panel`}><option value="percent">% of fill</option><option value="atr">ATR multiple</option><option value="none">None</option></select></label>
      {x.stop.kind === "percent" ? <label>Stop %<input type="number" step="0.25" value={x.stop.value} onChange={(e) => setX({ ...x, stop: { kind: "percent", value: n(e.target.value) } })} className={field} /></label>
        : x.stop.kind === "atr" ? <label>ATR × (length 14)<input type="number" step="0.25" value={x.stop.mult} onChange={(e) => setX({ ...x, stop: { kind: "atr", mult: n(e.target.value), length: 14 } })} className={field} /></label> : <span />}
      <label>Target<select value={x.target.kind} onChange={(e) => setX({ ...x, target: e.target.value === "none" ? { kind: "none" } : e.target.value === "percent" ? { kind: "percent", value: 6 } : { kind: "rMultiple", value: 2 } })} className={`${field} bg-panel`}><option value="rMultiple">R multiple</option><option value="percent">% of fill</option><option value="none">None</option></select></label>
      {x.target.kind !== "none" ? <label>{x.target.kind === "percent" ? "Target %" : "Target (R)"}<input type="number" step="0.25" value={x.target.value} onChange={(e) => setX({ ...x, target: { kind: x.target.kind as "percent", value: n(e.target.value) } })} className={field} /></label> : <span />}
      <label>Time exit (bars, blank = none)<input type="number" value={x.timeExitBars ?? ""} onChange={(e) => setX({ ...x, timeExitBars: e.target.value === "" ? null : n(e.target.value) })} className={field} /></label>
      <label className="flex items-end gap-1.5 pb-0.5"><input type="checkbox" checked={x.sellExits} onChange={(e) => setX({ ...x, sellExits: e.target.checked })} />SELL closes a long</label>
      <label>Cost per side %<input type="number" step="0.01" value={c.costPct} onChange={(e) => setC({ ...c, costPct: n(e.target.value) })} className={field} /></label>
      <label>Slippage %<input type="number" step="0.01" value={c.slippagePct} onChange={(e) => setC({ ...c, slippagePct: n(e.target.value) })} className={field} /></label>
      {hasShort && <label className="col-span-2 flex items-center gap-1.5"><input type="checkbox" checked={x.simulateShorts} onChange={(e) => setX({ ...x, simulateShorts: e.target.checked })} />Simulate the rule&apos;s Short entry / Short exit (historical simulation only)</label>}
    </div>
  );
}

function BacktestView({ name, run, bars, intraday, hasShort }: { name: string; run: ConsensusRun | null; bars: StrategyBars; intraday: boolean; hasShort: boolean }) {
  const [x, setX] = useState<ExitSettings>(DEFAULT_EXITS);
  const [c, setC] = useState<CostSettings>(DEFAULT_COSTS);
  const [res, setRes] = useState<SourceBacktest | null>(null);
  if (!run) return <p className="text-muted">Waiting for completed bars.</p>;
  const ok = res?.status === "ok" ? res : null, s = ok?.run.stats;
  return (
    <div className="space-y-2">
      <ExitForm x={x} c={c} setX={setX} setC={setC} hasShort={hasShort} />
      <button className={btn} onClick={() => setRes(backtestSource(name, run, bars, x, c, { intraday }))}>Run XBacktest</button>
      {res?.status === "error" && <Notes items={res.errors} />}
      {ok && s && (
        <div className="space-y-1.5">
          <p className="font-medium">{s.trades} closed trade{s.trades === 1 ? "" : "s"} · {ok.events} events · {ok.conflicts} conflicts skipped</p>
          {s.trades > 0 && (
            <table className="w-full text-left"><tbody>
              <tr><td className="text-muted">Win rate (observed)</td><td>{s.winRatePct}%{s.winRateCi ? ` (95% interval ${s.winRateCi[0]}–${s.winRateCi[1]}%, n = ${s.trades})` : ""}</td></tr>
              <tr><td className="text-muted">Average / median trade (net)</td><td>{s.avgNetPct}% / {s.medianNetPct}%</td></tr>
              <tr><td className="text-muted">Total return / max drawdown</td><td>{s.totalReturnPct}% / {s.maxDrawdownPct}%</td></tr>
              <tr><td className="text-muted">Profit factor</td><td>{s.profitFactor ?? "—"}</td></tr>
              <tr><td className="text-muted">Buy and hold over the same bars</td><td>{s.buyHoldPct ?? "—"}%</td></tr>
              <tr><td className="text-muted">Exposure</td><td>{s.exposurePct ?? "—"}%</td></tr>
            </tbody></table>
          )}
          {ok.run.trades.length > 0 && (
            <table className="w-full text-left"><thead className="text-muted"><tr><th>Detected</th><th>Entry (next open)</th><th>Exit</th><th className="text-right">Net %</th></tr></thead>
              <tbody>{ok.run.trades.slice(-8).reverse().map((t) => (
                <tr key={t.entryIndex} className="border-t border-line"><td>{fmtT(bars.time[t.entryIndex - 1] ?? t.entryTime, intraday)}</td><td>{t.side} {t.entryPrice.toFixed(2)}</td><td>{t.exitReason} {t.exitPrice.toFixed(2)}</td><td className="text-right">{t.netPct.toFixed(2)}</td></tr>
              ))}</tbody></table>
          )}
          <Notes items={ok.assumptions} />
        </div>
      )}
    </div>
  );
}

function OptimizerView({ run, bars, intraday }: { run: ConsensusRun | null; bars: StrategyBars; intraday: boolean }) {
  const [r, setR] = useState({ stop: [1, 5, 1], target: [1, 3, 1], time: [10, 30, 10] });
  const [objective, setObjective] = useState<Objective>("returnOverDrawdown");
  const [res, setRes] = useState<SourceOptimise | null>(null);
  if (!run) return <p className="text-muted">Waiting for completed bars.</p>;
  const row = (k: keyof typeof r, label: string) => (
    <div className="grid grid-cols-4 items-end gap-1"><span className="text-muted">{label}</span>{r[k].map((v, i) => <input key={i} aria-label={`${label} ${["from", "to", "step"][i]}`} type="number" step="0.25" value={v} onChange={(e) => setR({ ...r, [k]: r[k].map((x, j) => (j === i ? Number(e.target.value) : x)) })} className={field} />)}</div>
  );
  const go = () => setRes(optimiseSource(run, bars, [
    { key: "stopPct", from: r.stop[0], to: r.stop[1], step: r.stop[2] }, { key: "targetR", from: r.target[0], to: r.target[1], step: r.target[2] }, { key: "timeBars", from: r.time[0], to: r.time[1], step: r.time[2] },
  ], { objective, minTrades: 5, folds: 4, cscvBlocks: 8 }, DEFAULT_EXITS, DEFAULT_COSTS, intraday));
  const ok = res?.status === "ok" ? res.result : null;
  return (
    <div className="space-y-2">
      <p className="text-muted">Ranges the exits applied to this source&apos;s own entries (the source is not refitted). From · to · step:</p>
      {row("stop", "Stop %")}{row("target", "Target R")}{row("time", "Time exit")}
      <label>Objective<select value={objective} onChange={(e) => setObjective(e.target.value as Objective)} className={`${field} bg-panel`}>{OBJECTIVES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
      <button className={btn} onClick={go}>Run XOptimizer</button>
      {res?.status === "error" && <Notes items={res.errors} />}
      {ok && (
        <div className="space-y-1.5">
          <p className="font-medium">{ok.combos} combinations · {ok.eligible} with at least {ok.minTrades} trades</p>
          <table className="w-full text-left"><thead className="text-muted"><tr><th>Stop %</th><th>Target R</th><th>Time</th><th className="text-right">In-sample score</th></tr></thead>
            <tbody>{ok.top.slice(0, 5).map((t, i) => <tr key={i} className="border-t border-line"><td>{t.params.stopPct}</td><td>{t.params.targetR}</td><td>{t.params.timeBars}</td><td className="text-right">{t.score ?? "—"}</td></tr>)}</tbody></table>
          <p>Walk-forward (out of sample): {ok.walkForward.trades} trades, total {ok.walkForward.stats.totalReturnPct ?? "—"}%, max drawdown {ok.walkForward.stats.maxDrawdownPct ?? "—"}%</p>
          {ok.pbo && <p>CSCV overfitting frequency (PBO): {ok.pbo.pbo}% of {ok.pbo.splits} splits</p>}
          <Notes items={ok.notes} />
        </div>
      )}
    </div>
  );
}

type ScanRes = { label: string; scanned: number; noData: string[]; hits: { symbol: string; outcome: string; date: string; referenceClose: number; through: string }[]; notes: string[] };
function ScanView({ source, offChart }: { source: HandoffSource; offChart: string | null }) {
  const [universe, setUniverse] = useState("NIFTY 50");
  const [within, setWithin] = useState(1);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ScanRes | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (offChart) return <p>MarketScan runs on the server&apos;s end-of-day bars, and this source runs on the chart only: {offChart}</p>;
  const go = () => { setBusy(true); setErr(null); api<ScanRes>("/api/charts/handoff/scan", { method: "POST", body: JSON.stringify({ source, universe, within }) }).then(setRes, (e: Error) => setErr(e.message)).finally(() => setBusy(false)); };
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-1.5">
        <label>Universe<select value={universe} onChange={(e) => setUniverse(e.target.value)} className={`${field} bg-panel`}>{UNIVERSES.map((u) => <option key={u}>{u}</option>)}</select></label>
        <label>Outcomes in the last N sessions<input type="number" min={1} max={20} value={within} onChange={(e) => setWithin(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} className={field} /></label>
      </div>
      <button className={btn} disabled={busy} onClick={go}>{busy ? "Scanning…" : "Run MarketScan"}</button>
      {err && <p className="text-amber-300">{err}</p>}
      {res && (
        <div className="space-y-1.5">
          <p className="font-medium">{res.hits.length} hit{res.hits.length === 1 ? "" : "s"} in {res.scanned} instruments{res.noData.length ? ` (${res.noData.length} without stored history)` : ""}</p>
          {res.hits.length > 0 && <table className="w-full text-left"><thead className="text-muted"><tr><th>Symbol</th><th>Outcome</th><th>Session</th><th className="text-right">Reference close</th></tr></thead>
            <tbody>{res.hits.map((h) => <tr key={`${h.symbol}${h.date}${h.outcome}`} className="border-t border-line"><td>{h.symbol}</td><td>{h.outcome}</td><td>{h.date}</td><td className="text-right">{h.referenceClose}</td></tr>)}</tbody></table>}
          <Notes items={res.notes} />
        </div>
      )}
    </div>
  );
}

function ReplayView({ events, intraday, replaying, onReplay }: { events: readonly ConsensusEvent[]; intraday: boolean; replaying: boolean; onReplay(i: number): void }) {
  if (replaying) return <p className="text-muted">XReplay is running. Exit it to start a new replay from an event.</p>;
  if (!events.length) return <p className="text-muted">No events on the loaded bars.</p>;
  return (
    <div className="space-y-2">
      <p className="text-muted">XReplay starts 5 bars before the event, with every later bar hidden, so you can watch it form bar by bar.</p>
      <ul>{events.slice(-20).reverse().map((e) => (
        <li key={`${e.index}${e.outcome}`} className="flex items-center justify-between gap-2 border-t border-line py-1">
          <span>{evLabel(e)} · {fmtT(e.time, intraday)} · close {e.referencePrice.toFixed(2)}</span>
          <button className={btn} onClick={() => onReplay(e.index)}>Replay</button>
        </li>
      ))}</ul>
    </div>
  );
}

type Account = { positions: { instrument: string; qty: number }[] };
function PaperView({ events, completed, symbol, tf, replaying }: { events: readonly ConsensusEvent[]; completed: number; symbol: string; tf: string; replaying: boolean }) {
  const equity = symbol.startsWith("NSE:") ? symbol.slice(4) : symbol;
  const isIndex = !symbol.startsWith("NSE:");
  const [held, setHeld] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (isIndex) return;
    let live = true;
    api<Account>("/api/intelligence/paper").then((a) => { if (live) setHeld(a.positions.find((x) => x.instrument === symbol)?.qty ?? 0); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [symbol, isIndex]);
  const last = events.length && events[events.length - 1].index === completed - 1 ? events[events.length - 1] : null;
  const t = paperTicket(last, { symbol: equity, isIndex, lastCompleted: completed - 1, heldQty: held, suggestedQty: qty });
  // In replay the last completed bar is the replay cursor, not the latest session: a paper order now would fill after
  // the latest session, so a historical reading is never offered as a current ticket.
  if (replaying) return <p>XReplay is running: the bars shown end at a past session, so no paper order can be prepared from them. Exit replay to send the latest session&apos;s reading.</p>;
  if (tf !== "1D") return <p>The paper account runs on end-of-day data, so only daily charts can send an order (this chart is {tf}).</p>;
  const place = () => {
    if (!t.ok) return;
    setErr(null);
    api<{ id: number; note: string }>("/api/intelligence/paper", { method: "POST", body: JSON.stringify({ action: "order", instrument: t.instrument, side: t.side, qty: t.side === "SELL" ? t.qty : qty, type: "MARKET" }) })
      .then((r) => setDone(`Paper order ${r.id} placed. ${r.note}`), (e: Error) => setErr(e.message));
  };
  return (
    <div className="space-y-2">
      {!t.ok ? <p>{t.reason}</p> : (
        <>
          <p>{last ? `${evLabel(last)} on the last completed session.` : ""} {last && last.outcome !== "conflict" ? OUTCOME_MEANING[last.outcome] : ""}</p>
          <div className="grid grid-cols-3 items-end gap-1.5">
            <span>{t.side} {t.instrument}</span>
            <label>Quantity<input type="number" min={1} value={t.side === "SELL" ? t.qty : qty} disabled={t.side === "SELL"} onChange={(e) => setQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className={field} /></label>
            <button className={btn} onClick={place}>Place paper order</button>
          </div>
          <p className="text-muted">{t.note}</p>
        </>
      )}
      {err && <p className="text-amber-300">{err}</p>}
      {done && <p className="text-emerald-300">{done}</p>}
    </div>
  );
}

function AlertView({ source, symbol, tf, offChart }: { source: HandoffSource; symbol: string; tf: string; offChart: string | null }) {
  const [repeat, setRepeat] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (offChart) return <p>The alert monitor evaluates on the server&apos;s end-of-day bars, and this source runs on the chart only: {offChart} In-chart alerts from the Signals menu still fire while the chart is open.</p>;
  if (!/^(NSE|NSEIDX):/.test(symbol)) return <p>Durable alerts are available for NSE stocks and indices with stored end-of-day history.</p>;
  const go = () => api<{ id: number }>("/api/intelligence/alerts", { method: "POST", body: JSON.stringify({ instrument: symbol, condition: "xchart_source", threshold: 0, repeat, params: { source, label: sourceLabel(source) } }) })
    .then((r) => setMsg({ ok: true, text: `Alert ${r.id} created. It is checked after each daily data load; triggers appear in Monitor → Alerts and in notifications.` }), (e: Error) => setMsg({ ok: false, text: e.message }));
  return (
    <div className="space-y-2">
      <p>Creates a durable alert in the existing monitor: it evaluates this source on daily bars after each end-of-day load and notifies you of new BUY, SELL, entry or exit outcomes, also when the chart is closed.{tf !== "1D" ? ` Your chart is ${tf}; the monitor uses daily bars.` : ""}</p>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />Keep active after it triggers (repeat)</label>
      <button className={btn} onClick={go}>Create alert</button>
      {msg && <p className={msg.ok ? "text-emerald-300" : "text-amber-300"}>{msg.text}</p>}
    </div>
  );
}

type ArchiveItem = { id: number; instrument: string; timeframe: string; label: string; note: string; savedAt: string; snapshot: { evaluatedOn?: string; reason?: string; eventCount?: number; through?: string } };
function ArchiveView({ source, symbol, tf, settingsReason }: { source: HandoffSource; symbol: string; tf: string; settingsReason: string | null }) {
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ArchiveItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // A daily snapshot would be computed with the default settings; chart-only detectors save the definition only.
  const blocked = settingsReason && tf === "1D" ? settingsReason : null;
  useEffect(() => {
    let live = true;
    api<{ items: ArchiveItem[] }>("/api/charts/handoff/archive").then((r) => { if (live) setItems(r.items); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [reload]);
  const save = () => { setErr(null); api("/api/charts/handoff/archive", { method: "POST", body: JSON.stringify({ source, instrument: symbol, timeframe: tf, note }) }).then(() => { setNote(""); setReload((x) => x + 1); }, (e: Error) => setErr(e.message)); };
  const del = (id: number) => api(`/api/charts/handoff/archive?id=${id}`, { method: "DELETE" }).then(() => setReload((x) => x + 1), (e: Error) => setErr(e.message));
  return (
    <div className="space-y-2">
      <p className="text-muted">Keeps the definition with the server&apos;s own end-of-day evaluation at save time (daily charts); otherwise the definition only. Nothing shown here is taken from your browser.</p>
      <label>Note<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      {blocked ? <p>{blocked}</p> : <button className={btn} onClick={save}>Save to Research Archive</button>}
      {err && <p className="text-amber-300">{err}</p>}
      {items && (items.length ? <ul>{items.map((i) => (
        <li key={i.id} className="flex items-start justify-between gap-2 border-t border-line py-1">
          <span>{i.label} · {i.instrument} {i.timeframe} · {i.savedAt.slice(0, 10)}<span className="block text-[11px] text-muted">{i.snapshot.evaluatedOn === "server end-of-day bars" ? `${i.snapshot.eventCount} events through ${i.snapshot.through}` : i.snapshot.reason}{i.note ? ` · ${i.note}` : ""}</span></span>
          <button className={btn} onClick={() => del(i.id)}>Delete</button>
        </li>
      ))}</ul> : <p className="text-muted">Nothing archived yet.</p>)}
    </div>
  );
}
