"use client";

import { useMemo, useState } from "react";
import { AUTO_PATTERN_TYPES, CATEGORY_LABELS, type AutoPatternType } from "@/lib/xchart-pro/patterns/autodraw";
import { SIGNAL_RULES } from "@/lib/xchart-pro/signals/registry";
import { STRATEGY_INDICATORS } from "@/lib/xchart-pro/strategy/indicators";
import {
  CONSENSUS_TEMPLATES, OUTCOME_ORDER, appendChild, blankConsensus, duplicateSpec, emptyRule, findNode, newGroup, newLeaf, removeNode, removeSpec, restoreDefaults, saveSpec, toggleSpec, updateNode,
} from "@/lib/xchart-pro/consensus/builder";
import { agreementText, describeLeaf, describeNode, eventEvidence, type ConsensusEvent, type ConsensusRun, type OutcomeBreakdown } from "@/lib/xchart-pro/consensus/evaluate";
import {
  COMPARE_LABEL, COMPARE_OPS, FIELDS, GROUP_LABEL, GROUP_OPS, LIBRARY, LIMITS, OUTCOME_LABEL, OUTCOME_MEANING, STATE_LABEL, leafAvailability, leafFamily, FAMILY_LABEL,
  validateConsensus, type CNode, type COperand, type CompareOp, type ConsensusSpec, type DataContext, type GroupNode, type GroupOp, type Leaf, type Outcome,
} from "@/lib/xchart-pro/consensus/spec";

const btn = "rounded border border-line px-2 py-1 text-xs hover:border-white/30 disabled:opacity-40";
const inp = "h-7 rounded border border-line bg-ink px-1.5 text-xs";
const num = (v: number) => (Number.isFinite(v) ? v.toFixed(Math.abs(v) >= 1000 ? 1 : Math.abs(v) >= 1 ? 2 : 4) : "—");
const fmtDT = (t: number | null | undefined, intraday: boolean) => (t === null || t === undefined ? "—" : new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(intraday ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) }) + (intraday ? " IST" : ""));
const INDICATOR_IDS = Object.keys(STRATEGY_INDICATORS).sort();
type Picked = { runId: string; index: number; outcome: string } | null;

/**
 * XSignal Consensus (S.04): build declarative rules that combine conditions from several families into BUY / SELL,
 * entries / exits, WAIT, NO TRADE, conflict and insufficient-data outcomes, and inspect every outcome's evidence.
 */
export function XSignalConsensusPanel(p: {
  specs: readonly ConsensusSpec[]; runs: readonly ConsensusRun[]; data: DataContext; customTypes: readonly AutoPatternType[]; intraday: boolean; tf: string; source: string;
  onSave(list: ConsensusSpec[]): void; onDraft?(draft: ConsensusSpec | null): void; onClose(): void;
}) {
  const { specs, runs, data, customTypes, intraday, tf, source, onSave, onDraft, onClose } = p;
  const [tab, setTab] = useState<"rules" | "builder" | "signals" | "info">("rules");
  const [draft, setDraftRaw] = useState<ConsensusSpec | null>(null);
  // The chart runs the detections the draft's pattern conditions need, so they can be checked before saving.
  const setDraft = (d: ConsensusSpec | null) => { setDraftRaw(d); onDraft?.(d); };
  const [picked, setPicked] = useState<Picked>(null);
  const [msg, setMsg] = useState<string[]>([]);
  const taken = useMemo(() => new Set(specs.map((s) => s.id)), [specs]);
  const edit = (s: ConsensusSpec) => { setDraft(structuredClone(s)); setMsg([]); setTab("builder"); };
  const save = () => {
    if (!draft) return;
    const r = saveSpec(specs, draft);
    setMsg(r.errors);
    if (!r.errors.length) { onSave(r.list); setDraft(r.list.find((s) => s.id === draft.id) ?? null); setMsg(["Saved."]); }
  };
  const events = useMemo(() => runs.flatMap((r) => r.events.map((e) => ({ run: r, e }))).sort((a, b) => b.e.time - a.e.time).slice(0, 200), [runs]);
  const pickedEvent = picked ? (() => { const run = runs.find((r) => r.spec.id === picked.runId); const e = run?.events.find((x) => x.index === picked.index && x.outcome === picked.outcome); return run && e ? { run, e } : null; })() : null;

  return (
    <aside role="dialog" aria-label="XSignal Consensus" className="fixed bottom-2 right-2 top-16 z-40 flex w-[min(520px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-sm shadow-2xl">
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div>
          <h2 className="font-semibold">XSignal Consensus</h2>
          <p className="text-[11px] leading-snug text-muted">Combine conditions from several families into one reading. Agreement is a count of conditions, not a probability of profit; correlated conditions are flagged. Outcomes are analytical, not orders.</p>
        </div>
        <button onClick={onClose} aria-label="Close XSignal Consensus" className="text-muted hover:text-white">✕</button>
      </div>
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-line px-2 py-1 text-xs">
        {(["rules", "builder", "signals", "info"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded px-2 py-1 ${tab === t ? "bg-white/10 text-white" : "text-muted hover:text-white"}`}>
            {t === "rules" ? `Rules (${specs.length})` : t === "builder" ? (draft ? `Builder · ${draft.name}` : "Builder") : t === "signals" ? `Outcomes (${events.length})` : "Info"}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-xs">
        {tab === "rules" && (
          <div className="space-y-3">
            <p className="text-muted">Rules hold no instrument or timeframe: an enabled rule runs on every chart, on completed bars only. Saved in this browser.</p>
            {specs.length === 0 && <p className="text-muted">No consensus rules yet. Start from a template or a blank rule.</p>}
            <ul className="space-y-1.5">
              {specs.map((s) => {
                const run = runs.find((r) => r.spec.id === s.id);
                const st = run?.states.at(-1);
                return (
                  <li key={s.id} className="rounded border border-line p-2">
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={s.enabled} onChange={() => onSave(toggleSpec(specs, s.id))} aria-label={`Enable ${s.name}`} />
                      <span className="min-w-0 flex-1 truncate font-medium" title={s.description || s.name}>{s.name}</span>
                      <span className="text-[10px] text-muted">rev {s.revision}</span>
                    </div>
                    <p className="mt-1 text-muted">
                      {s.enabled ? (st ? <>Now: <span className="text-white">{STATE_LABEL[st]}</span> · {run!.events.length} outcome(s) on this chart</> : "No completed bars yet") : "Disabled"}
                      {" · "}{OUTCOME_ORDER.filter((o) => s.rules[o]).map((o) => OUTCOME_LABEL[o]).join(", ")}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <button className={btn} onClick={() => edit(s)}>Edit</button>
                      <button className={btn} onClick={() => { const d = duplicateSpec(specs, s.id); if (d) { const r = saveSpec(specs, d); if (!r.errors.length) onSave(r.list); else setMsg(r.errors); } }} disabled={specs.length >= LIMITS.specs}>Duplicate</button>
                      <button className={btn} onClick={() => edit(restoreDefaults(s))}>Restore defaults</button>
                      <button className={btn} onClick={() => { if (window.confirm(`Delete ${s.name}?`)) onSave(removeSpec(specs, s.id)); }}>Delete</button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="space-y-1">
              <p className="font-medium">New rule</p>
              <button className={btn} disabled={specs.length >= LIMITS.specs} onClick={() => edit(blankConsensus(taken))}>Blank rule</button>
              <ul className="space-y-1">
                {CONSENSUS_TEMPLATES.map((t) => (
                  <li key={t.id} className="flex items-start gap-2">
                    <button className={btn} disabled={specs.length >= LIMITS.specs} onClick={() => edit(t.make(taken))}>{t.name}</button>
                    <span className="text-[11px] text-muted">{t.description}</span>
                  </li>
                ))}
              </ul>
            </div>
            {msg.length > 0 && <ul className="text-amber-300">{msg.map((m) => <li key={m}>{m}</li>)}</ul>}
          </div>
        )}
        {tab === "builder" && (draft ? <Builder draft={draft} setDraft={setDraft} data={data} customTypes={customTypes} onSave={save} msg={msg} /> : <p className="text-muted">Choose Edit on a rule, or start a new one in Rules.</p>)}
        {tab === "signals" && (
          <div className="space-y-1">
            {!runs.length && <p className="text-muted">Enable a consensus rule to see its outcomes on this chart.</p>}
            {runs.map((r) => r.suppressed > 0 && <p key={r.spec.id} className="text-muted">{r.spec.name}: {r.suppressed} outcome(s) withheld by NO TRADE.</p>)}
            <ul className="divide-y divide-line">
              {events.map(({ run, e }) => (
                <li key={`${run.spec.id}|${e.index}|${e.outcome}`}>
                  <button className="flex w-full items-center gap-2 py-1 text-left hover:bg-white/5" onClick={() => { setPicked({ runId: run.spec.id, index: e.index, outcome: e.outcome }); setTab("info"); }}>
                    <span className="w-24 shrink-0 font-medium">{e.outcome === "conflict" ? "Conflict" : OUTCOME_LABEL[e.outcome]}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">{run.spec.name}</span>
                    <span className="shrink-0 text-muted">{fmtDT(e.time, intraday)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {tab === "info" && (pickedEvent ? <EventInfo run={pickedEvent.run} e={pickedEvent.e} intraday={intraday} tf={tf} source={source} /> : <p className="text-muted">Choose an outcome in Outcomes to see its evidence.</p>)}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------- builder

function Builder({ draft, setDraft, data, customTypes, onSave, msg }: { draft: ConsensusSpec; setDraft(s: ConsensusSpec): void; data: DataContext; customTypes: readonly AutoPatternType[]; onSave(): void; msg: string[] }) {
  const [outcome, setOutcome] = useState<Outcome>(OUTCOME_ORDER.find((o) => draft.rules[o]) ?? "buy");
  const [adding, setAdding] = useState<{ group: string; replace?: string } | null>(null);
  const errors = validateConsensus(draft);
  const root = draft.rules[outcome];
  const setRoot = (r: GroupNode | undefined) => { const rules = { ...draft.rules }; if (r) rules[outcome] = r; else delete rules[outcome]; setDraft({ ...draft, rules }); };
  const patch = (id: string, f: (n: CNode) => CNode) => root && setRoot(updateNode(root, id, f) as GroupNode);
  const set = <K extends keyof ConsensusSpec>(k: K, v: ConsensusSpec[K]) => setDraft({ ...draft, [k]: v });
  const intIn = (value: number, lo: number, hi: number, on: (v: number) => void, label: string) => (
    <input type="number" aria-label={label} min={lo} max={hi} value={value} className={`${inp} w-16`} onChange={(e) => { const v = Math.round(Number(e.target.value)); if (Number.isFinite(v)) on(Math.max(lo, Math.min(hi, v))); }} />
  );

  const nodeView = (n: CNode, parent: GroupNode | null, depth: number): React.ReactNode => {
    const common = (
      <span className="flex flex-wrap items-center gap-1">
        {parent && (
          <select aria-label="Role" value={n.role} className={inp} onChange={(e) => patch(n.id, (x) => ({ ...x, role: e.target.value as CNode["role"] }))}>
            <option value="mandatory">Mandatory</option><option value="optional">Optional</option>
          </select>
        )}
        {parent?.op === "weighted" && n.role === "optional" && <label className="flex items-center gap-1">w {intIn(n.weight, 1, LIMITS.weight, (v) => patch(n.id, (x) => ({ ...x, weight: v })), "Weight")}</label>}
        <label className="flex items-center gap-1"><input type="checkbox" checked={n.negate} onChange={(e) => patch(n.id, (x) => ({ ...x, negate: e.target.checked }))} /> NOT</label>
      </span>
    );
    if (n.type === "leaf") {
      const why = leafAvailability(n.leaf, data);
      return (
        <li key={n.id} className="rounded border border-line/70 p-1.5">
          <p className={why ? "text-amber-300" : ""}>{describeNode(n)}</p>
          <p className="text-[10px] text-muted">Family: {FAMILY_LABEL(leafFamily(n.leaf))}{why ? ` · ${why}` : ""}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {common}
            <label className="flex items-center gap-1" title="Holds on this many consecutive completed bars">consecutive {intIn(n.consecutive, 1, LIMITS.bars, (v) => patch(n.id, (x) => ({ ...x, consecutive: v })), "Consecutive bars")}</label>
            <label className="flex items-center gap-1" title="Held on at least one of the last N completed bars">within {intIn(n.within, 1, LIMITS.bars, (v) => patch(n.id, (x) => ({ ...x, within: v })), "Within bars")}</label>
            {n.leaf.kind !== "pattern" && <label className="flex items-center gap-1" title="Evaluated on completed bars of N × the chart timeframe">TF × {intIn(n.htf, 1, LIMITS.htf, (v) => patch(n.id, (x) => ({ ...x, htf: v })), "Timeframe multiple")}</label>}
            <button className={btn} onClick={() => setAdding({ group: parent!.id, replace: n.id })}>Change</button>
            <button className={btn} onClick={() => root && setRoot(removeNode(root, n.id))}>Remove</button>
          </div>
        </li>
      );
    }
    return (
      <li key={n.id} className={`space-y-1 rounded border p-1.5 ${depth ? "border-line/70" : "border-white/20"}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <select aria-label="Group operator" value={n.op} className={inp} onChange={(e) => patch(n.id, (x) => ({ ...(x as GroupNode), op: e.target.value as GroupOp }))}>
            {GROUP_OPS.map((o) => <option key={o} value={o}>{GROUP_LABEL[o]}</option>)}
          </select>
          {(n.op === "atLeast" || n.op === "weighted") && intIn(n.min, 1, n.op === "weighted" ? LIMITS.weight * LIMITS.children : LIMITS.children, (v) => patch(n.id, (x) => ({ ...(x as GroupNode), min: v })), "Threshold")}
          {(n.op === "atLeast" || n.op === "weighted") && <label className="flex items-center gap-1" title="Correlated conditions (one family) count once"><input type="checkbox" checked={n.distinctFamilies} onChange={(e) => patch(n.id, (x) => ({ ...(x as GroupNode), distinctFamilies: e.target.checked }))} /> count each family once</label>}
          {common}
          {parent && <button className={btn} onClick={() => root && setRoot(removeNode(root, n.id))}>Remove group</button>}
        </div>
        <p className="text-[10px] text-muted">Mandatory conditions must all hold; optional ones are combined by the operator.</p>
        <ul className="space-y-1 pl-2">{n.children.map((c) => nodeView(c, n, depth + 1))}</ul>
        <div className="flex flex-wrap gap-1">
          <button className={btn} disabled={n.children.length >= LIMITS.children} onClick={() => setAdding({ group: n.id })}>Add condition</button>
          {depth < LIMITS.depth - 1 && root && <button className={btn} disabled={n.children.length >= LIMITS.children} onClick={() => setRoot(appendChild(root, n.id, newGroup(root)))}>Add group</button>}
        </div>
        {adding?.group === n.id && root && (
          <ConditionPicker data={data} customTypes={customTypes} initial={adding.replace ? (findNode(root, adding.replace) as Extract<CNode, { type: "leaf" }> | null)?.leaf : undefined} onCancel={() => setAdding(null)}
            onPick={(leaf) => {
              if (adding.replace) setRoot(updateNode(root, adding.replace, (x) => ({ ...x, leaf, ...(leaf.kind === "pattern" ? { htf: 1 } : {}) }) as CNode) as GroupNode);
              else setRoot(appendChild(root, n.id, newLeaf(root, leaf)));
              setAdding(null);
            }} />
        )}
      </li>
    );
  };

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2">Name <input value={draft.name} maxLength={LIMITS.name} onChange={(e) => set("name", e.target.value)} className={`${inp} flex-1`} /></label>
      <label className="flex items-start gap-2">Notes <textarea value={draft.description} maxLength={LIMITS.description} onChange={(e) => set("description", e.target.value)} className="min-h-[2.5rem] flex-1 rounded border border-line bg-ink px-1.5 py-1 text-xs" /></label>
      <div role="tablist" aria-label="Outcome rules" className="flex flex-wrap gap-1">
        {OUTCOME_ORDER.map((o) => (
          <button key={o} role="tab" aria-selected={outcome === o} onClick={() => { setOutcome(o); setAdding(null); }} className={`rounded px-2 py-0.5 ${outcome === o ? "bg-white/10 text-white" : "text-muted hover:text-white"}`}>
            {OUTCOME_LABEL[o]}{draft.rules[o] ? " ●" : ""}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-muted">{OUTCOME_MEANING[outcome]}</p>
      {root ? (
        <>
          <ul>{nodeView(root, null, 0)}</ul>
          <button className={btn} onClick={() => setRoot(undefined)}>Remove the {OUTCOME_LABEL[outcome]} rule</button>
        </>
      ) : <button className={btn} onClick={() => setRoot(emptyRule())}>Add a {OUTCOME_LABEL[outcome]} rule</button>}
      <fieldset className="space-y-1 rounded border border-line p-2">
        <legend className="px-1 text-muted">Reporting</legend>
        <label className="flex items-center justify-between gap-2">Report after the rule holds on consecutive bars {intIn(draft.confirmBars, 1, 50, (v) => set("confirmBars", v), "Confirmation bars")}</label>
        <label className="flex items-center justify-between gap-2">Cooldown (bars) before the same outcome again {intIn(draft.cooldownBars, 0, LIMITS.bars, (v) => set("cooldownBars", v), "Cooldown bars")}</label>
        <label className="flex flex-wrap items-center gap-2"><input type="checkbox" checked={!!draft.session} onChange={(e) => set("session", e.target.checked ? { from: "09:15", to: "15:30" } : null)} /> Session filter (IST, intraday bars)
          {draft.session && <>
            <input type="time" aria-label="Session from" value={draft.session.from} onChange={(e) => set("session", { ...draft.session!, from: e.target.value })} className={inp} />
            <input type="time" aria-label="Session to" value={draft.session.to} onChange={(e) => set("session", { ...draft.session!, to: e.target.value })} className={inp} />
          </>}
        </label>
      </fieldset>
      {errors.length > 0 && <ul aria-label="Problems" className="list-disc pl-4 text-amber-300">{errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}</ul>}
      <div className="flex items-center gap-2">
        <button className={btn} disabled={errors.length > 0} onClick={onSave}>Save rule</button>
        <span className="text-muted">Revision {draft.revision}; saving a change creates the next revision.</span>
      </div>
      {msg.length > 0 && <ul className={msg[0] === "Saved." ? "text-up" : "text-amber-300"}>{msg.map((m) => <li key={m}>{m}</li>)}</ul>}
    </div>
  );
}

// ---------------------------------------------------------------- condition picker

const defaultParams = (id: string) => Object.fromEntries((STRATEGY_INDICATORS[id]?.params ?? []).map((p) => [p.key, p.default]));
function OperandEdit({ value, onChange, allowConst, label }: { value: COperand; onChange(o: COperand): void; allowConst: boolean; label: string }) {
  const def = value.kind === "indicator" ? STRATEGY_INDICATORS[value.id] : null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      <select aria-label={`${label} kind`} value={value.kind} className={inp} onChange={(e) => {
        const k = e.target.value;
        onChange(k === "const" ? { kind: "const", value: 0 } : k === "field" ? { kind: "field", field: "close" } : { kind: "indicator", id: "ema", output: "value", params: defaultParams("ema") });
      }}>
        <option value="field">Price / volume / OI</option><option value="indicator">Indicator or study</option>{allowConst && <option value="const">Number</option>}
      </select>
      {value.kind === "field" && <select aria-label={`${label} field`} value={value.field} className={inp} onChange={(e) => onChange({ kind: "field", field: e.target.value as typeof FIELDS[number] })}>{FIELDS.map((f) => <option key={f} value={f}>{f === "oi" ? "Open interest" : f}</option>)}</select>}
      {value.kind === "const" && <input type="number" aria-label={`${label} number`} value={value.value} className={`${inp} w-20`} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange({ kind: "const", value: v }); }} />}
      {value.kind === "indicator" && <>
        <select aria-label={`${label} indicator`} value={value.id} className={`${inp} max-w-[12rem]`} onChange={(e) => onChange({ kind: "indicator", id: e.target.value, output: STRATEGY_INDICATORS[e.target.value].outputs[0], params: defaultParams(e.target.value) })}>
          {INDICATOR_IDS.map((id) => <option key={id} value={id} title={STRATEGY_INDICATORS[id].name}>{id}</option>)}
        </select>
        {def && def.outputs.length > 1 && <select aria-label={`${label} output`} value={value.output} className={inp} onChange={(e) => onChange({ ...value, output: e.target.value })}>{def.outputs.map((o) => <option key={o} value={o}>{o}</option>)}</select>}
        {def?.params.map((p) => (
          <label key={p.key} className="flex items-center gap-0.5">{p.key}
            <input type="number" aria-label={`${label} ${p.key}`} min={p.min} max={p.max} step={p.integer ? 1 : "any"} value={value.params[p.key] ?? p.default} className={`${inp} w-14`}
              onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange({ ...value, params: { ...value.params, [p.key]: v } }); }} />
          </label>
        ))}
      </>}
    </span>
  );
}

function ConditionPicker({ data, customTypes, initial, onPick, onCancel }: { data: DataContext; customTypes: readonly AutoPatternType[]; initial?: Leaf; onPick(l: Leaf): void; onCancel(): void }) {
  const [mode, setMode] = useState<"library" | Leaf["kind"]>(initial ? initial.kind : "library");
  const [leaf, setLeaf] = useState<Leaf>(initial ?? { kind: "compare", op: "above", left: { kind: "field", field: "close" }, right: { kind: "indicator", id: "ema", output: "value", params: { length: 20 } } });
  const [q, setQ] = useState("");
  const patterns = useMemo(() => [...AUTO_PATTERN_TYPES, ...customTypes], [customTypes]);
  const start = (k: Leaf["kind"]) => {
    setMode(k);
    if (leaf.kind === k) return;
    const close: COperand = { kind: "field", field: "close" };
    setLeaf(k === "compare" ? { kind: "compare", op: "above", left: close, right: { kind: "indicator", id: "ema", output: "value", params: { length: 20 } } }
      : k === "trend" ? { kind: "trend", op: "rising", operand: close, bars: 3 }
      : k === "change" ? { kind: "change", op: "atLeast", operand: close, bars: 5, pct: 1 }
      : k === "signal" ? { kind: "signal", ruleId: SIGNAL_RULES[0].id, direction: "bullish" }
      : { kind: "pattern", typeId: patterns[0].id, direction: "any", confirmedOnly: false });
  };
  const why = mode === "library" ? null : leafAvailability(leaf, data);
  return (
    <div className="space-y-1.5 rounded border border-white/20 bg-ink/60 p-2">
      <div className="flex flex-wrap gap-1">
        {(["library", "compare", "trend", "change", "signal", "pattern"] as const).map((m) => (
          <button key={m} onClick={() => (m === "library" ? setMode("library") : start(m))} className={`rounded px-2 py-0.5 ${mode === m ? "bg-white/10 text-white" : "text-muted hover:text-white"}`}>
            {m === "library" ? "Library" : m === "compare" ? "Compare" : m === "trend" ? "Rising / falling" : m === "change" ? "% change" : m === "signal" ? "Indicator signal" : "Pattern"}
          </button>
        ))}
      </div>
      {mode === "library" && (
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {LIBRARY.map((f) => {
            const missing = f.unavailableReason;
            return (
              <li key={f.id}>
                <p className="font-medium">{f.label}{missing ? <span className="font-normal text-amber-300"> — Unavailable: {missing}</span> : null}</p>
                {f.note && <p className="text-[10px] text-muted">{f.note}</p>}
                {f.presets.map((x) => {
                  const w = leafAvailability(x.leaf, data);
                  return <button key={x.label} className={`${btn} m-0.5`} disabled={!!w} title={w ?? describeLeaf(x.leaf)} onClick={() => onPick(structuredClone(x.leaf))}>{x.label}</button>;
                })}
                {!missing && !f.presets.length && <button className={`${btn} m-0.5`} onClick={() => start("pattern")}>Choose a pattern…</button>}
              </li>
            );
          })}
        </ul>
      )}
      {leaf.kind === "compare" && mode === "compare" && (
        <div className="space-y-1">
          <OperandEdit label="Left" value={leaf.left} allowConst={false} onChange={(o) => setLeaf({ ...leaf, left: o })} />
          <select aria-label="Comparison" value={leaf.op} className={inp} onChange={(e) => setLeaf({ ...leaf, op: e.target.value as CompareOp })}>{COMPARE_OPS.map((o) => <option key={o} value={o}>{COMPARE_LABEL[o]}</option>)}</select>
          <OperandEdit label="Right" value={leaf.right} allowConst onChange={(o) => setLeaf({ ...leaf, right: o })} />
        </div>
      )}
      {(leaf.kind === "trend" || leaf.kind === "change") && mode === leaf.kind && (
        <div className="space-y-1">
          <OperandEdit label="Series" value={leaf.operand} allowConst={false} onChange={(o) => setLeaf({ ...leaf, operand: o } as Leaf)} />
          <span className="flex flex-wrap items-center gap-1">
            {leaf.kind === "trend"
              ? <select aria-label="Direction" value={leaf.op} className={inp} onChange={(e) => setLeaf({ ...leaf, op: e.target.value as "rising" | "falling" })}><option value="rising">rising</option><option value="falling">falling</option></select>
              : <><select aria-label="Bound" value={leaf.op} className={inp} onChange={(e) => setLeaf({ ...leaf, op: e.target.value as "atLeast" | "atMost" })}><option value="atLeast">change at least</option><option value="atMost">change at most</option></select>
                <input type="number" aria-label="Percent" value={leaf.pct} className={`${inp} w-16`} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setLeaf({ ...leaf, pct: v }); }} />%</>}
            over <input type="number" aria-label="Bars" min={1} max={LIMITS.bars} value={leaf.bars} className={`${inp} w-16`} onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1) setLeaf({ ...leaf, bars: Math.min(LIMITS.bars, v) } as Leaf); }} /> bars
          </span>
        </div>
      )}
      {leaf.kind === "signal" && mode === "signal" && (
        <span className="flex flex-wrap items-center gap-1">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search signals" aria-label="Search signals" className={`${inp} w-32`} />
          <select aria-label="Signal rule" value={leaf.ruleId} className={`${inp} max-w-[16rem]`} onChange={(e) => setLeaf({ ...leaf, ruleId: e.target.value })}>
            {SIGNAL_RULES.filter((r) => !q || `${r.name} ${r.id} ${r.family}`.toLowerCase().includes(q.toLowerCase()) || r.id === leaf.ruleId).map((r) => <option key={r.id} value={r.id}>{r.name} ({r.family})</option>)}
          </select>
          <select aria-label="Signal direction" value={leaf.direction} className={inp} onChange={(e) => setLeaf({ ...leaf, direction: e.target.value as "bullish" | "bearish" })}><option value="bullish">bullish</option><option value="bearish">bearish</option></select>
        </span>
      )}
      {leaf.kind === "pattern" && mode === "pattern" && (
        <span className="flex flex-wrap items-center gap-1">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patterns" aria-label="Search patterns" className={`${inp} w-32`} />
          <select aria-label="Pattern" value={leaf.typeId} className={`${inp} max-w-[16rem]`} onChange={(e) => setLeaf({ ...leaf, typeId: e.target.value })}>
            {patterns.filter((t) => !q || `${t.name} ${t.categories.map((c) => CATEGORY_LABELS[c]).join(" ")}`.toLowerCase().includes(q.toLowerCase()) || t.id === leaf.typeId).map((t) => <option key={t.id} value={t.id}>{t.name} ({CATEGORY_LABELS[t.categories[0]]})</option>)}
          </select>
          <select aria-label="Pattern direction" value={leaf.direction} className={inp} onChange={(e) => setLeaf({ ...leaf, direction: e.target.value as "bullish" | "bearish" | "any" })}><option value="any">any direction</option><option value="bullish">bullish</option><option value="bearish">bearish</option></select>
          <label className="flex items-center gap-1"><input type="checkbox" checked={leaf.confirmedOnly} onChange={(e) => setLeaf({ ...leaf, confirmedOnly: e.target.checked })} /> confirmed only</label>
          <span className="w-full text-[10px] text-muted">Uses the Auto Patterns detection settings; the pattern runs in the background while this rule is enabled.</span>
        </span>
      )}
      {mode !== "library" && <p className={why ? "text-amber-300" : "text-muted"}>{why ?? describeLeaf(leaf)}</p>}
      <div className="flex gap-1">
        {mode !== "library" && <button className={btn} disabled={!!why} onClick={() => onPick(leaf)}>{initial ? "Apply" : "Add"}</button>}
        <button className={btn} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- outcome information (C.04)

function Breakdown({ b, title }: { b: OutcomeBreakdown; title: string }) {
  return (
    <div className="space-y-1">
      <p className="font-medium">{title}</p>
      <p>{agreementText(b)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-muted">Selected conditions</dt><dd>{b.total}</dd>
        <dt className="text-muted">Satisfied</dt><dd>{b.met.length}</dd>
        <dt className="text-muted">Failed</dt><dd>{b.failed.length}{b.failed.length ? `: ${b.failed.map((x) => x.text).join("; ")}` : ""}</dd>
        <dt className="text-muted">Mandatory failed</dt><dd>{b.mandatoryFailed.length ? b.mandatoryFailed.join("; ") : "None"}</dd>
        <dt className="text-muted">Missing data</dt><dd>{b.missing.length ? b.missing.map((x) => `${x.text}${x.reason ? ` (${x.reason})` : " (warm-up or no value on this bar)"}`).join("; ") : "None"}</dd>
        <dt className="text-muted">Supporting evidence</dt><dd>{b.met.length ? b.met.map((x) => x.text).join("; ") : "None"}</dd>
        <dt className="text-muted">Families</dt><dd>{b.families.length ? b.families.map((f) => `${f.label}${f.conditions.length > 1 ? ` (${f.conditions.length}, correlated)` : ""}`).join(", ") : "None"}</dd>
      </dl>
    </div>
  );
}

function EventInfo({ run, e, intraday, tf, source }: { run: ConsensusRun; e: ConsensusEvent; intraday: boolean; tf: string; source: string }) {
  const ev = eventEvidence(run, e);
  const label = e.outcome === "conflict" ? `Conflict: ${e.rules.map((o) => OUTCOME_LABEL[o]).join(" and ")}` : OUTCOME_LABEL[e.outcome];
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{label} · {run.spec.name}</h3>
      <p className="text-muted">{e.outcome === "conflict" ? "Opposing rules held on the same bar, so no directional outcome is reported." : OUTCOME_MEANING[e.outcome]}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-muted">Bar</dt><dd>{fmtDT(e.time, intraday)} ({tf})</dd>
        <dt className="text-muted">Confirmed at</dt><dd>{fmtDT(e.confirmedAt, true)} — the end of the bar period</dd>
        <dt className="text-muted">Reference price</dt><dd>{num(e.referencePrice)} — close of the bar, not an execution price</dd>
        <dt className="text-muted">Rule version</dt><dd>{run.version}</dd>
        <dt className="text-muted">Reporting</dt><dd>after {run.spec.confirmBars} consecutive bar(s) · cooldown {run.spec.cooldownBars} bar(s){run.spec.session ? ` · session ${run.spec.session.from}–${run.spec.session.to} IST` : ""}</dd>
        <dt className="text-muted">Data</dt><dd>{source || "Unknown source"} · completed bars only</dd>
      </dl>
      {ev.main.map((b) => <Breakdown key={b.outcome} b={b} title={`${OUTCOME_LABEL[b.outcome]} conditions`} />)}
      <div className="space-y-1">
        <p className="font-medium">Conflicting evidence</p>
        {ev.opposite ? <p>{ev.opposite.met.length ? `${OUTCOME_LABEL[ev.opposite.outcome]} conditions that also held: ${ev.opposite.met.map((x) => x.text).join("; ")}` : `No ${OUTCOME_LABEL[ev.opposite.outcome]} condition held.`}</p>
          : <p className="text-muted">{e.outcome === "conflict" ? "Both rules above held." : "No opposite rule is defined."}</p>}
      </div>
      <p className="text-[11px] text-muted">A count of agreeing conditions is not a probability of profit. No order is placed from a consensus outcome; live execution is disabled.</p>
    </div>
  );
}
