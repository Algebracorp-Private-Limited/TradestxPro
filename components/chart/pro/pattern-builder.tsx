"use client";

import { useEffect, useMemo, useState } from "react";
import type { Marker } from "../engine";
import { PatternBacktestView } from "./pattern-backtest-view";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import {
  MAX_CONDITIONS, MAX_PATTERN_BARS, MAX_USER_PATTERNS, MEASURES, OPS, OP_LABEL, PATTERN_TEMPLATES, blankPattern, checkPattern, describeCondition, runPattern,
  type Condition, type Measure, type Op, type PBar, type PatternRun, type PatternSpec,
} from "@/lib/xchart-pro/patterns/xpattern";

const KEY = "txp.xpro.userPatterns.v1";
/** Fired in this tab after the saved patterns change. */
export const USER_PATTERNS_EVENT = "txp:user-patterns";

/** Saved user patterns (this browser only). Every stored pattern is validated before it is used. */
export function useUserPatterns() {
  const [list, setList] = useState<PatternSpec[]>([]);
  useEffect(() => {
    const load = () => {
      let raw: unknown = [];
      try { raw = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch {}
      const ok = Array.isArray(raw) ? raw.flatMap((x) => { const c = checkPattern(x); return c.ok ? [c.spec] : []; }).slice(0, MAX_USER_PATTERNS) : [];
      setList(ok);
    };
    Promise.resolve().then(load);
    // Other consumers (Auto Patterns, other tabs) follow saves and deletions without a reload.
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) load(); };
    window.addEventListener(USER_PATTERNS_EVENT, load);
    window.addEventListener("storage", onStorage);
    return () => { window.removeEventListener(USER_PATTERNS_EVENT, load); window.removeEventListener("storage", onStorage); };
  }, []);
  const persist = (next: PatternSpec[]) => {
    setList(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    window.dispatchEvent(new Event(USER_PATTERNS_EVENT));
  };
  return {
    list,
    save(spec: PatternSpec): string | null {
      const c = checkPattern(spec);
      if (!c.ok) return c.errors[0];
      const exists = list.some((p) => p.id === c.spec.id);
      if (!exists && list.length >= MAX_USER_PATTERNS) return `At most ${MAX_USER_PATTERNS} saved patterns; delete one first.`;
      persist(exists ? list.map((p) => (p.id === c.spec.id ? c.spec : p)) : [...list, c.spec]);
      return null;
    },
    remove(id: string) { persist(list.filter((p) => p.id !== id)); },
  };
}

const BIAS_COLOR = { bullish: "#16a34a", bearish: "#dc2626", neutral: "#9333EA" } as const;

/** Runs the shown pattern on completed bars and returns chart markers. */
export function usePatternRun(o: { spec: PatternSpec | null; bars: readonly PBar[]; tf: string; oi?: readonly number[] | null }) {
  const { spec, bars, tf, oi } = o;
  const lastT = bars[bars.length - 1]?.t;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000)));
  }, [lastT, spec]);
  const run: PatternRun | null = useMemo(() => {
    if (!spec) return null;
    const completed = completedCount(bars.map((b) => b.t), tf, now);
    const done = bars.slice(0, completed);
    return runPattern(spec, done, { oi: oi && oi.length === bars.length ? oi.slice(0, completed) : null });
  }, [spec, bars, tf, now, oi]);
  const markers: Marker[] = useMemo(() => {
    if (!spec || run?.status !== "ok") return [];
    const color = BIAS_COLOR[spec.bias], pos = spec.bias === "bearish" ? "above" : "below";
    return run.matches.slice(-200).map((m) => ({ index: m.index, text: "◆", color, position: pos as "above" | "below" }));
  }, [spec, run]);
  return { run, markers };
}

const KINDS: { kind: Condition["kind"]; label: string; make(): Condition }[] = [
  { kind: "compare", label: "Compare two bars", make: () => ({ kind: "compare", left: { bar: 0, measure: "close" }, op: "gt", right: { bar: 1, measure: "close" } }) },
  { kind: "direction", label: "Bar direction", make: () => ({ kind: "direction", bar: 0, dir: "up" }) },
  { kind: "volume", label: "Volume vs average", make: () => ({ kind: "volume", bar: 0, op: "gte", factor: 1.5, length: 20 }) },
  { kind: "trend", label: "Close vs SMA", make: () => ({ kind: "trend", dir: "above", length: 50 }) },
  { kind: "swing", label: "Swing high / low", make: () => ({ kind: "swing", bar: 1, type: "high", strength: 1 }) },
  { kind: "oi", label: "OI change (F&O, daily)", make: () => ({ kind: "oi", bar: 0, dir: "up" }) },
];
const barLabel = (k: number) => (k === 0 ? "this bar" : k === 1 ? "previous bar" : `${k} bars ago`);
const numOr = (s: string, d: number) => (s.trim() === "" || !Number.isFinite(Number(s)) ? d : Number(s));

function ConditionRow({ c, bars, onChange, onRemove }: { c: Condition; bars: number; onChange(c: Condition): void; onRemove(): void }) {
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1 text-xs";
  const num = `${sel} w-16`;
  const barSel = (v: number, f: (n: number) => void, lo = 0, hi = bars - 1, label = "Bar") => (
    <select aria-label={label} className={sel} value={v} onChange={(e) => f(Number(e.target.value))}>
      {Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i).map((k) => <option key={k} value={k}>{barLabel(k)}</option>)}
    </select>
  );
  const mSel = (v: Measure, f: (m: Measure) => void, label: string) => (
    <select aria-label={label} className={sel} value={v} onChange={(e) => f(e.target.value as Measure)}>{MEASURES.map((m) => <option key={m} value={m}>{m}</option>)}</select>
  );
  let body: React.ReactNode = null;
  switch (c.kind) {
    case "compare": {
      const isConst = "value" in c.right;
      body = (<>
        {barSel(c.left.bar, (bar) => onChange({ ...c, left: { ...c.left, bar } }), 0, bars - 1, "Left bar")}
        {mSel(c.left.measure, (measure) => onChange({ ...c, left: { ...c.left, measure } }), "Left measure")}
        <select aria-label="Comparison" className={sel} value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as Op })}>{OPS.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
        {!isConst && <input aria-label="Factor" inputMode="decimal" className={num} value={c.factor ?? 1} onChange={(e) => onChange({ ...c, factor: numOr(e.target.value, 1) })} title="Multiply the right side" />}
        {!isConst && <span className="text-muted">×</span>}
        <select aria-label="Right side" className={sel} value={isConst ? "const" : "bar"} onChange={(e) => onChange(e.target.value === "const" ? { kind: "compare", left: c.left, op: c.op, right: { value: 0 } } : { ...c, right: { bar: 0, measure: "close" } })}>
          <option value="bar">a bar</option><option value="const">a number</option>
        </select>
        {"value" in c.right
          ? <input aria-label="Value" inputMode="decimal" className={num} value={c.right.value} onChange={(e) => onChange({ ...c, right: { value: numOr(e.target.value, 0) } })} />
          : (() => { const r = c.right; return (<>{barSel(r.bar, (bar) => onChange({ ...c, right: { ...r, bar } }), 0, bars - 1, "Right bar")}{mSel(r.measure, (measure) => onChange({ ...c, right: { ...r, measure } }), "Right measure")}</>); })()}
        <label className="inline-flex items-center gap-1 text-muted">+ ATR×<input aria-label="ATR offset" inputMode="decimal" className={num} value={c.atrOffset ?? 0} onChange={(e) => { const v = numOr(e.target.value, 0); const { atrOffset: _drop, ...rest } = c; void _drop; onChange(v ? { ...rest, atrOffset: v } : rest); }} /></label>
      </>);
      break;
    }
    case "direction":
      body = (<>{barSel(c.bar, (bar) => onChange({ ...c, bar }))}<span className="text-muted">is</span>
        <select aria-label="Direction" className={sel} value={c.dir} onChange={(e) => onChange({ ...c, dir: e.target.value as "up" | "down" | "doji" })}><option value="up">up</option><option value="down">down</option><option value="doji">a doji</option></select></>);
      break;
    case "volume":
      body = (<>{barSel(c.bar, (bar) => onChange({ ...c, bar }))}<span className="text-muted">volume</span>
        <select aria-label="Volume comparison" className={sel} value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as "gte" | "lte" })}><option value="gte">≥</option><option value="lte">≤</option></select>
        <input aria-label="Volume factor" inputMode="decimal" className={num} value={c.factor} onChange={(e) => onChange({ ...c, factor: numOr(e.target.value, 1) })} />
        <span className="text-muted">× average of</span><input aria-label="Volume average length" inputMode="numeric" className={num} value={c.length} onChange={(e) => onChange({ ...c, length: Math.round(numOr(e.target.value, 20)) })} /><span className="text-muted">bars</span></>);
      break;
    case "trend":
      body = (<><span className="text-muted">close</span>
        <select aria-label="Trend side" className={sel} value={c.dir} onChange={(e) => onChange({ ...c, dir: e.target.value as "above" | "below" })}><option value="above">above</option><option value="below">below</option></select>
        <span className="text-muted">SMA</span><input aria-label="SMA length" inputMode="numeric" className={num} value={c.length} onChange={(e) => onChange({ ...c, length: Math.round(numOr(e.target.value, 50)) })} /></>);
      break;
    case "swing":
      body = (<>{barSel(c.bar, (bar) => onChange({ ...c, bar }))}<span className="text-muted">is a swing</span>
        <select aria-label="Swing type" className={sel} value={c.type} onChange={(e) => onChange({ ...c, type: e.target.value as "high" | "low" })}><option value="high">high</option><option value="low">low</option></select>
        <span className="text-muted">with</span>
        <select aria-label="Swing strength" className={sel} value={c.strength} onChange={(e) => onChange({ ...c, strength: Number(e.target.value) })}>{[1, 2, 3].map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <span className="text-muted">bar(s) each side</span></>);
      break;
    case "oi":
      body = (<><span className="text-muted">OI</span>
        <select aria-label="OI direction" className={sel} value={c.dir} onChange={(e) => onChange({ ...c, dir: e.target.value as "up" | "down" })}><option value="up">rose</option><option value="down">fell</option></select>
        <span className="text-muted">on</span>{barSel(c.bar, (bar) => onChange({ ...c, bar }))}</>);
      break;
  }
  return (
    <li className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line p-2 text-xs">
      <select aria-label="Condition kind" className={`${sel} font-medium`} value={c.kind} onChange={(e) => onChange(KINDS.find((k) => k.kind === e.target.value)!.make())}>
        {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
      </select>
      {body}
      <button onClick={onRemove} aria-label="Remove condition" className="ml-auto rounded px-1.5 text-muted hover:text-white">✕</button>
    </li>
  );
}

/** XPattern Builder dialog (B.60) with the Pattern Backtester tab (B.61). Patterns are declarative data run by a fixed evaluator; no code is executed. */
export function PatternBuilder({ bars, tf, oi, shown, onShow, onClose, initialTab = "build" }: {
  bars: readonly PBar[]; tf: string; oi?: readonly number[] | null; shown: PatternSpec | null; onShow(p: PatternSpec | null): void; onClose(): void; initialTab?: "build" | "backtest";
}) {
  const [tab, setTab] = useState<"build" | "backtest">(initialTab);
  const store = useUserPatterns();
  const [spec, setSpec] = useState<PatternSpec>(() => shown ?? structuredClone(PATTERN_TEMPLATES[0]));
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const check = checkPattern(spec);
  const { run } = usePatternRun({ spec: check.ok ? check.spec : null, bars, tf, oi });
  const setCond = (i: number, c: Condition) => setSpec({ ...spec, conditions: spec.conditions.map((x, j) => (j === i ? c : x)) });
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const taken = new Set(store.list.map((p) => p.id));
  const exportJson = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: "application/json" }));
    a.download = `${spec.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importJson = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 64_000) return setMsg("The file is too large for a pattern.");
    let x: unknown;
    try { x = JSON.parse(await f.text()); } catch { return setMsg("The file is not valid JSON."); }
    const c = checkPattern(x);
    if (!c.ok) return setMsg(`Not imported: ${c.errors.slice(0, 3).join("; ")}`);
    setSpec(c.spec); setMsg(`Imported ${c.spec.name}. Save it to keep it.`);
  };
  const last = run?.status === "ok" ? run.matches.slice(-5).reverse() : [];
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XPattern Builder" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">XPattern Builder</h2>
            <p className="text-xs text-muted">Describe a bar pattern with rules; it is matched on this chart&apos;s completed bars using each bar and the bars before it. Patterns are data, never code.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div role="tablist" aria-label="Pattern views" className="flex gap-1 border-b border-line px-4 pt-2 text-xs">
          {(["build", "backtest"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`-mb-px rounded-t-md border border-b-0 px-3 py-1.5 ${tab === t ? "border-line bg-panel-2 font-medium" : "border-transparent text-muted hover:text-white"}`}>{t === "build" ? "Build" : "Backtest"}</button>
          ))}
          <span className="ml-auto self-center truncate pb-1 text-muted">{spec.name}</span>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          {tab === "backtest" ? <PatternBacktestView spec={check.ok ? check.spec : null} bars={bars} tf={tf} oi={oi} /> : (<>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Start from" className={sel} value="" onChange={(e) => {
              const v = e.target.value;
              if (v === "new") setSpec(blankPattern(taken));
              else { const t = [...store.list, ...PATTERN_TEMPLATES].find((p) => p.id === v); if (t) setSpec(structuredClone(t)); }
              setMsg(null);
            }}>
              <option value="" disabled>Open…</option>
              <option value="new">New pattern</option>
              {store.list.length > 0 && <optgroup label="Saved in this browser">{store.list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
              <optgroup label="Starting points">{PATTERN_TEMPLATES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
            </select>
            <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-panel-2 px-2.5 hover:border-accent">Import JSON
              <input type="file" accept=".json,application/json" className="sr-only" aria-label="Import pattern JSON" onChange={(e) => { void importJson(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <button onClick={exportJson} disabled={!check.ok} className="h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40">Export JSON</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1 text-muted">Name <input aria-label="Pattern name" className={`${sel} w-48`} value={spec.name} onChange={(e) => setSpec({ ...spec, name: e.target.value })} /></label>
            <label className="inline-flex items-center gap-1 text-muted">Id <input aria-label="Pattern id" className={`${sel} w-44 font-mono`} value={spec.id} onChange={(e) => setSpec({ ...spec, id: e.target.value })} /></label>
            <label className="inline-flex items-center gap-1 text-muted">Bars in window
              <select aria-label="Bars in window" className={sel} value={spec.bars} onChange={(e) => setSpec({ ...spec, bars: Number(e.target.value) })}>{Array.from({ length: MAX_PATTERN_BARS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}</select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Bias
              <select aria-label="Bias" className={sel} value={spec.bias} onChange={(e) => setSpec({ ...spec, bias: e.target.value as PatternSpec["bias"] })}><option value="bullish">bullish</option><option value="bearish">bearish</option><option value="neutral">neutral</option></select>
            </label>
          </div>
          <p className="text-muted">All conditions must hold. Bar 0 is the bar being tested; earlier bars count back from it.</p>
          <ol data-testid="pattern-conditions" className="space-y-1.5">
            {spec.conditions.map((c, i) => <ConditionRow key={i} c={c} bars={spec.bars} onChange={(x) => setCond(i, x)} onRemove={() => setSpec({ ...spec, conditions: spec.conditions.filter((_, j) => j !== i) })} />)}
          </ol>
          <button disabled={spec.conditions.length >= MAX_CONDITIONS} onClick={() => setSpec({ ...spec, conditions: [...spec.conditions, KINDS[0].make()] })} className="h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40">+ Add condition</button>
          {check.ok
            ? <p data-testid="pattern-description" className="rounded-md border border-line bg-panel-2 p-2 text-soft">{check.spec.conditions.map(describeCondition).join("; and ")}.</p>
            : <ul role="alert" data-testid="pattern-errors" className="list-disc space-y-0.5 rounded-md border border-down/40 bg-down/10 py-2 pl-6 pr-2 text-down">{check.errors.slice(0, 6).map((e) => <li key={e}>{e}</li>)}</ul>}
          {run && (
            <p data-testid="pattern-result" className="text-soft">
              {run.status === "ok"
                ? <>On this chart: {run.matches.length} match{run.matches.length === 1 ? "" : "es"} in {run.tested} completed bars tested{run.warmup ? ` (first ${run.warmup} bars need earlier history)` : ""}.{last.length ? ` Latest: ${last.map((m) => new Date((m.t + 19_800) * 1000).toISOString().slice(0, 10)).join(", ")}.` : ""}</>
                : run.reason}
            </p>
          )}
          <p className="text-muted">Matches describe past bars only; what followed them is studied on the Backtest tab. Saved patterns stay in this browser; export JSON to move them.</p>
          </>)}
          {msg && <p role="status" className="text-gold">{msg}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-xs">
          <button disabled={!check.ok} onClick={() => { const err = store.save(spec); setMsg(err ?? `Saved ${spec.name} in this browser.`); }} className="h-8 rounded-md border border-line px-3 hover:border-accent disabled:opacity-40">Save</button>
          {store.list.some((p) => p.id === spec.id) && <button onClick={() => { store.remove(spec.id); setMsg(`Deleted ${spec.name} from this browser.`); }} className="h-8 rounded-md border border-line px-3 text-down hover:border-down">Delete</button>}
          <span className="ml-auto" />
          {shown && <button onClick={() => onShow(null)} className="h-8 rounded-md border border-line px-3">Hide markers</button>}
          <button disabled={!check.ok} onClick={() => { if (check.ok) { onShow(check.spec); onClose(); } }} className="h-8 rounded-md bg-accent px-3 font-medium text-black disabled:opacity-40">Show on chart</button>
        </div>
      </div>
    </div>
  );
}
