"use client";

import { useEffect, useMemo, useState } from "react";
import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { timeAxis } from "@/lib/xchart-pro/time-axis";
import { DEFAULT_PLAN, planDrawings, planFromPosition, riskPlan, type PositionLevels, type RiskPlanInput, type StopMethod, type TargetMethod } from "@/lib/xchart-pro/risk/xrisk";
import { fmtMoney } from "@/lib/xchart-sdk/drawings/risk";
import type { Segment } from "@/lib/intelligence/risk/costs";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { fmtPrice } from "../engine";

type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
const num = (s: string): number | undefined => { const x = Number(s); return s.trim() !== "" && Number.isFinite(x) ? x : undefined; };
const money = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "–" : fmtMoney(Math.round(x * 100) / 100));
const STOP_LABEL: Record<StopMethod, string> = { atr: "ATR multiple", swing: "Swing level", percent: "Percent", manual: "Manual price" };
const STATUS_COLOR = { confirms: "text-up", "does not confirm": "text-gold", unavailable: "text-muted" } as const;

function Field({ id, label, value, onChange, width = "w-16", placeholder }: { id: string; label: string; value: number | undefined | null; onChange(v: number | undefined): void; width?: string; placeholder?: string }) {
  return (
    <label htmlFor={id} className="flex items-center gap-1 text-muted">
      {label}
      <input id={id} inputMode="decimal" defaultValue={value ?? ""} key={String(value ?? "")} placeholder={placeholder} onBlur={(e) => onChange(num(e.target.value))} onKeyDown={(e) => { if (e.key === "Enter") onChange(num((e.target as HTMLInputElement).value)); }} className={`${width} rounded border border-line bg-transparent px-1 py-0.5 font-mono text-[11px]`} />
    </label>
  );
}

/**
 * XRisk planner strip (B.25): entry, stop-loss, targets, sizing with estimated costs, confirmations and the rule's
 * history, at the last completed bar. A plan can be drawn as a Long/Short position drawing; while linked, moving the
 * drawing's entry, stop or target recalculates the plan.
 */
export function XRiskStrip({ bars, tf, intraday, oiCombination, oiNote, readPosition, selectedId, version, onDraw, onClose, drawDisabled }: {
  bars: readonly Bar[]; tf: string; intraday: boolean;
  /** Conventional price/OI combination of the latest session; undefined when OI is off, null when there is none. */
  oiCombination: string | null | undefined; oiNote: string | null;
  readPosition(id: string | null): PositionLevels | null; selectedId: string | null; version: number;
  onDraw(specs: DrawingSpec[]): number; onClose(): void;
  /** Reason drawing is unavailable (e.g. a price-based chart type); the plan is still computed on time bars. */
  drawDisabled?: string | null;
}) {
  const [p, setP] = useState<RiskPlanInput>(DEFAULT_PLAN);
  const [linked, setLinked] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const lastT = bars.length ? bars[bars.length - 1].t : 0;
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [lastT]);
  const asOf = useMemo(() => (now ? completedCount(bars.map((b) => b.t), tf, now) : bars.length) - 1, [bars, tf, now]);

  // A linked drawing drives the plan: its moved levels replace the side, entry, stop and target 1.
  const linkedPos = useMemo(() => (linked ? readPosition(linked) : null), [linked, readPosition, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const effective = useMemo(() => (linkedPos ? planFromPosition(linkedPos, p) ?? p : p), [linkedPos, p]);
  const plan = useMemo(() => riskPlan(bars as never, asOf, effective, { intraday, oiCombination, oiNote }), [bars, asOf, effective, intraday, oiCombination, oiNote]);
  const selectedPos = useMemo(() => readPosition(selectedId), [selectedId, readPosition, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const linkLost = linked !== null && !linkedPos;

  const set = (patch: Partial<RiskPlanInput>) => { setLinked(null); setP((x) => ({ ...x, ...patch })); };
  const setRisk = (k: keyof RiskPlanInput["risk"], v: number | undefined) => setP((x) => ({ ...x, risk: { ...x.risk, [k]: v } }));
  const draw = () => {
    if (plan.status !== "ok") return;
    const id = `xrisk-${Date.now().toString(36)}`;
    const specs = planDrawings(plan, effective, timeAxis(bars.map((b) => b.t)).step() || 60, id, MODULE_COLORS.XRisk);
    const n = onDraw(specs);
    if (n > 0) { setLinked(id); setP(effective); setMsg(`Drew the plan (${n} drawings). Move the position drawing's entry, stop or target to recalculate.`); }
    else setMsg("Could not add drawings (the 500-drawing limit may be reached).");
  };
  const useSelected = () => {
    if (!selectedPos || !selectedId) return;
    const q = planFromPosition(selectedPos, p);
    if (!q) { setMsg("The selected position drawing has inconsistent levels (the stop and target must be on opposite sides of the entry)."); return; }
    setP(q); setLinked(selectedId); setMsg("Linked to the selected position drawing: moving it recalculates the plan.");
  };

  const ok = plan.status === "ok" ? plan : null;
  const z = ok?.sizing;
  return (
    <div role="region" aria-label="Risk planner" className="flex max-h-[45vh] items-start gap-3 overflow-y-auto border-b md:max-h-none md:overflow-visible border-line bg-panel px-3 py-1.5 text-[11px]">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS.XRisk }}>Risk planner</span>
          <label className="sr-only" htmlFor="xr-side">Side</label>
          <select id="xr-side" value={effective.side} onChange={(e) => set({ side: e.target.value as RiskPlanInput["side"], stopValue: p.stopMethod === "manual" ? 0 : p.stopValue })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
          <Field id="xr-entry" label="Entry" value={effective.entry} placeholder="last close" width="w-20" onChange={(v) => set({ entry: v ?? null })} />
          <label className="sr-only" htmlFor="xr-stop-method">Stop method</label>
          <select id="xr-stop-method" value={effective.stopMethod} onChange={(e) => { const m = e.target.value as StopMethod; set({ stopMethod: m, stopValue: m === "atr" ? 2 : m === "percent" ? 2 : m === "manual" ? 0 : p.stopValue }); }} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            {(Object.keys(STOP_LABEL) as StopMethod[]).map((m) => <option key={m} value={m}>Stop: {STOP_LABEL[m]}</option>)}
          </select>
          {effective.stopMethod === "swing"
            ? <Field id="xr-buffer" label="buffer ATR" value={effective.swingBufferAtr} width="w-12" onChange={(v) => set({ swingBufferAtr: v ?? 0 })} />
            : <Field id="xr-stop" label={effective.stopMethod === "atr" ? "× ATR" : effective.stopMethod === "percent" ? "%" : "price"} value={effective.stopMethod === "manual" && !effective.stopValue ? null : effective.stopValue} width={effective.stopMethod === "manual" ? "w-20" : "w-12"} onChange={(v) => set({ stopValue: v ?? 0 })} />}
          <label className="sr-only" htmlFor="xr-target-method">Target method</label>
          <select id="xr-target-method" value={effective.targetMethod} onChange={(e) => set({ targetMethod: e.target.value as TargetMethod })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            <option value="r-multiple">Targets: R multiples</option>
            <option value="structure">Targets: swing structure</option>
          </select>
          <label htmlFor="xr-rs" className="flex items-center gap-1 text-muted">R
            <input id="xr-rs" defaultValue={effective.rMultiples.join(", ")} key={effective.rMultiples.join(",")} onBlur={(e) => { const v = e.target.value.split(/[,\s]+/).map(Number).filter((x) => x > 0); if (v.length === 3) set({ rMultiples: [v[0], v[1], v[2]] }); }} className="w-20 rounded border border-line bg-transparent px-1 py-0.5 font-mono text-[11px]" />
          </label>
          <Field id="xr-account" label="Account" value={p.risk.accountSize} width="w-20" onChange={(v) => setRisk("accountSize", v)} />
          <Field id="xr-riskpct" label="Risk %" value={p.risk.riskPercent} width="w-12" onChange={(v) => setRisk("riskPercent", v)} />
          <Field id="xr-qty" label="Qty" value={p.risk.quantity} width="w-14" placeholder="auto" onChange={(v) => setRisk("quantity", v)} />
          <Field id="xr-lot" label="Lot" value={p.risk.lotSize} width="w-12" onChange={(v) => setRisk("lotSize", v)} />
          <Field id="xr-tick" label="Tick" value={p.risk.tickSize} width="w-12" onChange={(v) => setRisk("tickSize", v)} />
          <label className="sr-only" htmlFor="xr-segment">Cost segment</label>
          <select id="xr-segment" value={p.segment ?? ""} onChange={(e) => setP((x) => ({ ...x, segment: (e.target.value || null) as Segment | null }))} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            <option value="">Costs: not estimated</option>
            <option value="equity-delivery">Costs: equity delivery</option>
            <option value="equity-intraday">Costs: equity intraday</option>
            <option value="futures">Costs: futures</option>
          </select>
          <button type="button" onClick={draw} disabled={!ok || !!drawDisabled} title={drawDisabled ?? undefined} className="rounded border border-line px-1.5 py-0.5 hover:bg-hover disabled:opacity-40">Draw on chart</button>
          <button type="button" onClick={useSelected} disabled={!selectedPos || !!drawDisabled} title={selectedPos ? "Recalculate from the selected Long/Short position drawing" : "Select a Long or Short position drawing first"} className="rounded border border-line px-1.5 py-0.5 hover:bg-hover disabled:opacity-40">Use selected position</button>
          {linked && <button type="button" onClick={() => setLinked(null)} className="rounded border border-line px-1.5 py-0.5 hover:bg-hover">Unlink</button>}
          <button type="button" onClick={() => { setP(DEFAULT_PLAN); setLinked(null); setMsg(null); }} className="rounded border border-line px-1.5 py-0.5 hover:bg-hover">Defaults</button>
        </div>
        {msg && <p className="text-muted" role="status">{msg}{linkLost ? " The linked drawing was removed; the plan uses the inputs above." : ""}</p>}
        {drawDisabled && <p className="text-muted">{drawDisabled}</p>}
        {plan.status !== "ok" && <p className="text-gold">{plan.reason}</p>}
        {ok && z && (
          <>
            <p className="font-mono text-muted">
              {ok.side === "long" ? "Long" : "Short"} entry {fmtPrice(ok.entry)}{ok.entryZone ? ` (zone ${fmtPrice(ok.entryZone[0])}–${fmtPrice(ok.entryZone[1])})` : ""} · stop {fmtPrice(ok.stop)} ({ok.stopSource}) · risk {fmtPrice(ok.riskPerUnit)}/unit ({ok.riskPct}%)
              {" · "}{ok.targets.map((t) => `${t.label.replace("Target ", "T")} ${fmtPrice(t.price)} (${t.r}R${t.source !== `${t.r}R` ? `, ${t.source}` : ""}${t.netMoney !== null ? `, net ${money(t.netMoney)}` : ""})`).join(" · ")}
            </p>
            <p className="font-mono text-muted">
              {z.quantity > 0 ? `Qty ${z.quantity}${p.risk.lotSize ? ` (${+z.lots.toFixed(2)} lots)` : ""} · money at risk ${money(z.quantity * ok.riskPerUnit)}${ok.stopCost !== null ? ` + est. costs ${money(ok.stopCost)} = ${money(ok.moneyRiskWithCosts)}` : ""}${z.accountRiskPct !== null ? ` (${((ok.moneyRiskWithCosts ?? z.moneyRisk) / (p.risk.accountSize || 1) * 100).toFixed(2)}% of account)` : ""} · notional ${money(z.notional)}` : "Set an account size and risk % (or a quantity) to size the position"}
              {" · "}margin {ok.margin} · {ok.trailing ? `trailing stop ${fmtPrice(ok.trailing.initial)} (${ok.trailing.rule})` : "trailing stop needs ATR"} · {ok.timeExit}
            </p>
            <p className="text-muted">
              Wait for {ok.entryConfirmation}; {ok.invalidation}.{" "}
              {ok.confirmations.map((c) => <span key={c.name} className={`mr-2 ${STATUS_COLOR[c.status]}`} title={c.detail}>{c.name}: {c.status}</span>)}
            </p>
            <p className="font-mono text-muted" title={ok.history.note}>
              Rule history ({ok.history.samples} past entries): target 1 first {ok.history.target}, stop first {ok.history.stop}{ok.history.gapStops ? ` (${ok.history.gapStops} gapped through the stop)` : ""}, both in one bar {ok.history.ambiguous}, time exit {ok.history.timeout}
              {ok.history.targetFirstPct !== null ? ` · target first in ${ok.history.targetFirstPct}% of decided cases${ok.history.targetFirstCi ? ` (95% interval ${ok.history.targetFirstCi[0].toFixed(1)}–${ok.history.targetFirstCi[1].toFixed(1)}%)` : ""}` : ""}
              {ok.worstGap ? ` · worst adverse opening gap in the last 250 bars ${ok.worstGap.pct}%` : ""}
            </p>
            <p className="text-muted">{ok.notes.join(" ")} History is descriptive: overlapping samples, not a probability of profit.</p>
          </>
        )}
      </div>
      <button type="button" onClick={onClose} aria-label="Close risk planner" className="rounded px-1 text-muted hover:text-ink">✕</button>
    </div>
  );
}
