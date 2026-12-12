"use client";

import { useMemo, useRef, useState } from "react";
import {
  BUILDER_FIELDS, COMPARISONS, RULE_SLOTS, appendAt, checkUserStrategy, comparison, constOperand, countNodes, depthOf, describeCondition,
  exportStrategyJson, fieldOperand, getAt, group, importStrategyJson, indicatorOperand, newParam, removeAt, removeParam, replaceAt, toggleNot, type CompOp, type Path,
} from "@/lib/xchart-pro/strategy/builder";
import { STRATEGY_INDICATORS } from "@/lib/xchart-pro/strategy/indicators";
import { FLOW_INDICATOR_IDS } from "@/lib/xchart-pro/strategy/flow-indicators";
import type { IndicatorRef, Num, ParamDef, StrategySpec, TCondition, TOperand } from "@/lib/xchart-pro/strategy/spec";
import type { Field } from "@/lib/xchart-pro/contracts/rules";

// Order-flow operands need a trades footprint, which chart candles never carry; they are used from the Footprint panel (B.47).
const INDICATORS = Object.values(STRATEGY_INDICATORS).filter((d) => !FLOW_INDICATOR_IDS.has(d.id)).sort((a, b) => a.name.localeCompare(b.name));
const inputCls = "rounded border border-line bg-transparent px-1.5 py-1 text-xs";
const btnCls = "rounded border border-line px-2 py-1 text-xs hover:bg-white/5";

/** A number that may instead refer to one of the strategy's parameters. */
function NumInput({ value, params, onChange, label, step = "any" }: { value: Num | undefined; params: ParamDef[]; onChange: (v: Num) => void; label: string; step?: string }) {
  const isRef = typeof value === "object" && value !== null;
  return (
    <span className="inline-flex items-center gap-1">
      {params.length > 0 && (
        <select aria-label={`${label}: value or parameter`} value={isRef ? value.param : ""} onChange={(e) => onChange(e.target.value ? { param: e.target.value } : params.find((p) => p.key === (isRef ? value.param : ""))?.default ?? 0)} className={inputCls}>
          <option value="">value</option>
          {params.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      )}
      {!isRef && <input aria-label={label} type="number" step={step} value={typeof value === "number" ? value : ""} onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(v)) onChange(v); }} className={`${inputCls} w-20`} />}
    </span>
  );
}

function IndicatorFields({ refv, params, onChange, label }: { refv: IndicatorRef; params: ParamDef[]; onChange: (r: IndicatorRef) => void; label: string }) {
  const def = STRATEGY_INDICATORS[refv.id];
  return (
    <>
      <select aria-label={`${label} indicator`} value={refv.id} onChange={(e) => { const o = indicatorOperand(e.target.value) as IndicatorRef; onChange({ id: o.id, output: o.output, params: o.params }); }} className={`${inputCls} max-w-[14rem]`}>
        {INDICATORS.map((d) => <option key={d.id} value={d.id} title={d.name}>{d.name}{d.intradayOnly ? " (intraday)" : ""}</option>)}
      </select>
      {def && def.outputs.length > 1 && (
        <select aria-label={`${label} output`} value={refv.output ?? def.outputs[0]} onChange={(e) => onChange({ ...refv, output: e.target.value })} className={inputCls}>
          {def.outputs.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      )}
      {def?.params.map((p) => (
        <label key={p.key} className="inline-flex items-center gap-1 text-xs text-muted">
          {p.key}
          <NumInput label={`${label} ${p.key}`} value={refv.params?.[p.key] ?? p.default} params={params} onChange={(v) => onChange({ ...refv, params: { ...refv.params, [p.key]: v } })} />
        </label>
      ))}
    </>
  );
}

const withOffset = (o: TOperand, v: number): TOperand => {
  const n = { ...o } as TOperand & { offset?: number };
  if (v > 0) n.offset = Math.min(500, v); else delete n.offset;
  return n;
};

function OperandEditor({ o, params, onChange, label }: { o: TOperand; params: ParamDef[]; onChange: (o: TOperand) => void; label: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <select aria-label={`${label} type`} value={o.kind} onChange={(e) => onChange(e.target.value === "const" ? constOperand(0) : e.target.value === "field" ? fieldOperand("close") : indicatorOperand("sma"))} className={inputCls}>
        <option value="field">Price</option>
        <option value="indicator">Indicator</option>
        <option value="const">Number</option>
      </select>
      {o.kind === "const" && <NumInput label={label} value={o.value} params={params} onChange={(v) => onChange({ kind: "const", value: v })} />}
      {o.kind === "field" && (
        <select aria-label={`${label} field`} value={o.field} onChange={(e) => onChange({ ...o, field: e.target.value as Field })} className={inputCls}>
          {BUILDER_FIELDS.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
        </select>
      )}
      {o.kind === "indicator" && <IndicatorFields label={label} refv={o} params={params} onChange={(r) => onChange({ kind: "indicator", ...r, ...(o.offset ? { offset: o.offset } : {}) })} />}
      {o.kind !== "const" && (
        <label className="inline-flex items-center gap-1 text-xs text-muted" title="Read the value this many completed bars earlier (past bars only)">
          bars ago
          <input aria-label={`${label} bars ago`} type="number" min={0} max={500} step={1} value={o.offset ?? 0} onChange={(e) => { const v = Math.trunc(Number(e.target.value)); if (Number.isFinite(v)) onChange(withOffset(o, v)); }} className={`${inputCls} w-14`} />
        </label>
      )}
    </span>
  );
}

function ConditionEditor({ root, path, params, onChange, label }: { root: TCondition; path: Path; params: ParamDef[]; onChange: (c: TCondition) => void; label: string }) {
  const node = getAt(root, path);
  if (!node) return null;
  const negated = node.op === "not";
  const inner: TCondition = node.op === "not" ? node.arg : node;
  const innerPath = negated ? [...path, 0] : path;
  const canRemove = path.length > 0;
  const controls = (
    <span className="inline-flex items-center gap-1">
      <button type="button" className={`${btnCls} ${negated ? "border-gold text-gold" : ""}`} aria-pressed={negated} onClick={() => onChange(toggleNot(root, path))} title="Negate this condition">not</button>
      {canRemove && <button type="button" className={btnCls} aria-label={`Remove ${label}`} onClick={() => onChange(removeAt(root, path))}>✕</button>}
    </span>
  );
  if (inner.op === "and" || inner.op === "or") {
    const args = (inner as { args: TCondition[] }).args;
    return (
      <div className="space-y-1.5 rounded-lg border border-line p-2">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={`${label} combine`} value={inner.op} onChange={(e) => onChange(replaceAt(root, innerPath, { op: e.target.value as "and" | "or", args }))} className={inputCls}>
            <option value="and">All of</option>
            <option value="or">Any of</option>
          </select>
          {controls}
        </div>
        <div className="space-y-1.5 pl-3">
          {args.map((_, i) => <ConditionEditor key={i} root={root} path={[...innerPath, i]} params={params} onChange={onChange} label={`${label} ${i + 1}`} />)}
        </div>
        <div className="flex gap-1.5 pl-3">
          <button type="button" className={btnCls} onClick={() => onChange(appendAt(root, innerPath, comparison()))}>+ Condition</button>
          <button type="button" className={btnCls} onClick={() => onChange(appendAt(root, innerPath, group(inner.op === "and" ? "or" : "and")))}>+ Group</button>
        </div>
      </div>
    );
  }
  if (!("left" in inner)) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line/60 p-1.5">
      <OperandEditor label={`${label} left`} o={inner.left} params={params} onChange={(o) => onChange(replaceAt(root, innerPath, { ...inner, left: o }))} />
      <select aria-label={`${label} comparison`} value={inner.op} onChange={(e) => onChange(replaceAt(root, innerPath, { ...inner, op: e.target.value as CompOp }))} className={inputCls}>
        {COMPARISONS.map((c) => <option key={c.op} value={c.op}>{c.label}</option>)}
      </select>
      <OperandEditor label={`${label} right`} o={inner.right} params={params} onChange={(o) => onChange(replaceAt(root, innerPath, { ...inner, right: o }))} />
      {controls}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-b border-line px-4 py-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}

/**
 * No-code strategy builder (B.21). Edits a declarative StrategySpec with form controls; validation runs on every change
 * with the same checks the server and the engine use. There is no code field anywhere.
 */
export function StrategyBuilder({ initial, taken, store, onSave, onClose }: {
  initial: StrategySpec; taken: ReadonlySet<string>; store: "account" | "browser";
  onSave: (spec: StrategySpec) => Promise<{ ok: boolean; errors: string[] }>; onClose: () => void;
}) {
  const [spec, setSpec] = useState<StrategySpec>(initial);
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [json, setJson] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const check = useMemo(() => checkUserStrategy(spec), [spec]);
  const set = (patch: Partial<StrategySpec>) => { setSpec((s) => ({ ...s, ...patch })); setServerErrors([]); };
  const setRule = (k: (typeof RULE_SLOTS)[number]["key"], c: TCondition | undefined) => setSpec((s) => { const n = { ...s }; if (c) n[k] = c; else delete n[k]; return n; });
  const sideOk = (side: "long" | "short") => spec.direction === "both" || spec.direction === side;
  const trailSides = (["long", "short"] as const).filter(sideOk);

  const doImport = (text: string) => {
    const r = importStrategyJson(text, taken);
    if (r.ok) { setSpec(r.spec); setImportErrors([]); setJson(null); } else setImportErrors(r.errors);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Strategy builder" onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Strategy builder</h2>
            <p className="text-[11px] text-muted">Rules are built from fields, indicators and numbers; no code is accepted. Saved to {store === "account" ? "your account" : "this browser only"}.</p>
          </div>
          <button onClick={onClose} aria-label="Close strategy builder" className="rounded px-2 text-muted hover:bg-white/5">✕</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Section title="Basics">
            <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
              <label className="flex flex-col gap-1 text-xs text-muted">Name<input value={spec.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} className={inputCls} /></label>
              <label className="flex flex-col gap-1 text-xs text-muted">Sides
                <select value={spec.direction} onChange={(e) => set({ direction: e.target.value as StrategySpec["direction"] })} className={inputCls}>
                  <option value="long">Long only</option><option value="short">Short only</option><option value="both">Long and short</option>
                </select>
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs text-muted">Description<textarea value={spec.description} maxLength={500} rows={2} onChange={(e) => set({ description: e.target.value })} className={inputCls} /></label>
            <p className="font-mono text-[11px] text-muted">id {spec.id} · {spec.origin}</p>
          </Section>

          <Section title={`Parameters (${spec.params.length}/12)`}>
            <p className="text-[11px] text-muted">Parameters can be changed on the chart without editing the rules. Pick one instead of a value in any number field.</p>
            {spec.params.map((p, i) => {
              const up = (patch: Partial<ParamDef>) => set({ params: spec.params.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
              const n = (k: "default" | "min" | "max") => (
                <label className="inline-flex items-center gap-1 text-muted">{k}<input aria-label={`${p.label} ${k}`} type="number" step="any" value={p[k]} onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(v)) up({ [k]: v }); }} className={`${inputCls} w-20`} /></label>
              );
              return (
                <div key={p.key} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-muted">{p.key}</span>
                  <input aria-label={`Parameter ${p.key} label`} value={p.label} maxLength={40} onChange={(e) => up({ label: e.target.value })} className={`${inputCls} w-36`} />
                  {n("default")}{n("min")}{n("max")}
                  <label className="inline-flex items-center gap-1 text-muted"><input type="checkbox" checked={p.integer} onChange={(e) => up({ integer: e.target.checked })} />whole number</label>
                  <button type="button" className={btnCls} aria-label={`Remove parameter ${p.label}`} onClick={() => { setSpec((s) => removeParam(s, p.key)); }}>✕</button>
                </div>
              );
            })}
            {spec.params.length < 12 && <button type="button" className={btnCls} onClick={() => set({ params: [...spec.params, newParam(spec)] })}>+ Parameter</button>}
          </Section>

          <Section title="Rules">
            <p className="text-[11px] text-muted">Signals are read at a bar&apos;s close and filled at the next bar&apos;s open. &ldquo;Bars ago&rdquo; only reads completed past bars.</p>
            {RULE_SLOTS.filter((r) => sideOk(r.side)).map((r) => {
              const c = spec[r.key];
              return (
                <div key={r.key} className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium">{r.label}</span>
                    {c ? <button type="button" className={btnCls} onClick={() => setRule(r.key, undefined)}>Remove rule</button> : <button type="button" className={btnCls} onClick={() => setRule(r.key, group("and"))}>+ Add rule</button>}
                    {c && c.op !== "and" && c.op !== "or" && <button type="button" className={btnCls} onClick={() => setRule(r.key, group("and", [c, comparison()]))}>+ Condition</button>}
                    {c && <span className="text-[11px] text-muted">{countNodes(c)}/64 nodes · depth {depthOf(c)}/8</span>}
                  </div>
                  {c && <ConditionEditor root={c} path={[]} params={spec.params} onChange={(n) => setRule(r.key, n)} label={r.label} />}
                  {c && <p className="text-[11px] text-muted">{describeCondition(c)}</p>}
                </div>
              );
            })}
          </Section>

          <Section title="Risk and exits">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="w-24 text-muted">Stop</span>
              <select aria-label="Stop type" value={spec.stop?.kind ?? "none"} onChange={(e) => set({ stop: e.target.value === "percent" ? { kind: "percent", value: 2 } : e.target.value === "atr" ? { kind: "atr", mult: 2, length: 14 } : undefined, ...(e.target.value === "none" && spec.target?.kind === "rMultiple" ? { target: undefined } : {}) })} className={inputCls}>
                <option value="none">None</option><option value="percent">Percent from entry</option><option value="atr">ATR multiple</option>
                {spec.stop?.kind === "level" && <option value="level">Indicator level (from import)</option>}
              </select>
              {spec.stop?.kind === "percent" && <NumInput label="Stop percent" value={spec.stop.value} params={spec.params} onChange={(v) => set({ stop: { kind: "percent", value: v } })} />}
              {spec.stop?.kind === "atr" && (() => { const s = spec.stop; return <><NumInput label="ATR multiple" value={s.mult} params={spec.params} onChange={(v) => set({ stop: { ...s, mult: v } })} /><span className="text-muted">× ATR</span><NumInput label="ATR length" value={s.length} params={spec.params} onChange={(v) => set({ stop: { ...s, length: v } })} /></>; })()}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="w-24 text-muted">Target</span>
              <select aria-label="Target type" value={spec.target?.kind ?? "none"} onChange={(e) => set({ target: e.target.value === "percent" ? { kind: "percent", value: 4 } : e.target.value === "rMultiple" ? { kind: "rMultiple", value: 2 } : undefined })} className={inputCls}>
                <option value="none">None</option><option value="percent">Percent from entry</option><option value="rMultiple" disabled={!spec.stop}>Multiple of the stop distance (R)</option>
              </select>
              {spec.target && <NumInput label="Target value" value={spec.target.value} params={spec.params} onChange={(v) => set({ target: { ...spec.target!, value: v } })} />}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="w-24 text-muted">Trailing stop</span>
              <select aria-label="Trailing stop" value={spec.trail ? "on" : "none"} onChange={(e) => set({ trail: e.target.value === "on" ? Object.fromEntries(trailSides.map((s) => [s, { id: "chandelier", output: s, params: { length: 22, mult: 3 } }])) : undefined })} className={inputCls}>
                <option value="none">None</option><option value="on">Follow an indicator (only tightens)</option>
              </select>
            </div>
            {spec.trail && trailSides.map((side) => {
              const r = spec.trail?.[side];
              return (
                <div key={side} className="flex flex-wrap items-center gap-1.5 pl-24 text-xs">
                  <span className="text-muted">{side}</span>
                  {r ? <IndicatorFields label={`Trail ${side}`} refv={r} params={spec.params} onChange={(n) => set({ trail: { ...spec.trail, [side]: n } })} />
                    : <button type="button" className={btnCls} onClick={() => set({ trail: { ...spec.trail, [side]: { id: "chandelier", output: side, params: { length: 22, mult: 3 } } } })}>+ Set</button>}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="w-24 text-muted">Time exit</span>
              <label className="inline-flex items-center gap-1 text-muted"><input type="checkbox" checked={spec.timeExitBars !== undefined} onChange={(e) => set({ timeExitBars: e.target.checked ? 20 : undefined })} />after</label>
              {spec.timeExitBars !== undefined && <><NumInput label="Time exit bars" step="1" value={spec.timeExitBars} params={spec.params} onChange={(v) => set({ timeExitBars: v })} /><span className="text-muted">bars</span></>}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="w-24 text-muted">Intraday</span>
              <label className="inline-flex items-center gap-1 text-muted"><input type="checkbox" checked={spec.squareOff !== undefined} onChange={(e) => set({ squareOff: e.target.checked ? "15:15" : undefined })} />square off at</label>
              {spec.squareOff !== undefined && <input aria-label="Square-off time (IST)" type="time" value={spec.squareOff} onChange={(e) => set({ squareOff: e.target.value })} className={inputCls} />}
              {spec.squareOff !== undefined && <span className="text-[11px] text-muted">IST; runs on intraday timeframes only</span>}
            </div>
          </Section>

          <Section title="JSON">
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={btnCls} onClick={() => setJson(exportStrategyJson(spec))}>Show JSON</button>
              <button type="button" className={btnCls} disabled={!check.ok} onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([exportStrategyJson(spec)], { type: "application/json" })); a.download = `${spec.id}.json`; a.click(); URL.revokeObjectURL(a.href); }}>Download</button>
              <button type="button" className={btnCls} onClick={() => setJson("")}>Paste to import</button>
              <button type="button" className={btnCls} onClick={() => fileRef.current?.click()}>Import file</button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f && f.size <= 32_000) f.text().then(doImport); else if (f) setImportErrors(["file is larger than 32000 bytes"]); e.target.value = ""; }} />
            </div>
            {json !== null && (
              <div className="space-y-1.5">
                <textarea aria-label="Strategy JSON" value={json} onChange={(e) => setJson(e.target.value)} rows={8} spellCheck={false} className={`${inputCls} w-full font-mono text-[11px]`} />
                <button type="button" className={btnCls} onClick={() => doImport(json)}>Load this JSON</button>
              </div>
            )}
            {importErrors.length > 0 && <ul className="list-disc pl-5 text-[11px] text-gold">{importErrors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}</ul>}
          </Section>
        </div>
        <footer className="space-y-2 border-t border-line px-4 py-3">
          {!check.ok && <ul aria-live="polite" className="max-h-24 list-disc overflow-y-auto pl-5 text-[11px] text-gold">{check.errors.slice(0, 10).map((e) => <li key={e}>{e}</li>)}</ul>}
          {check.ok && check.warnings.length > 0 && <p className="text-[11px] text-muted">{check.warnings.join("; ")}</p>}
          {serverErrors.length > 0 && <ul className="list-disc pl-5 text-[11px] text-gold">{serverErrors.map((e) => <li key={e}>{e}</li>)}</ul>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-muted">{check.ok ? "Valid. Saving runs it on the chart's completed bars." : "Fix the items above to save."}</p>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className={btnCls}>Cancel</button>
              <button type="button" disabled={!check.ok || saving} onClick={async () => { setSaving(true); const r = await onSave(spec); setSaving(false); if (!r.ok) setServerErrors(r.errors); }} className="rounded border border-accent/60 bg-accent/15 px-3 py-1 text-xs font-medium text-accent disabled:opacity-40">{saving ? "Saving…" : "Save and run"}</button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
