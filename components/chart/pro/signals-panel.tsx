"use client";

import { useMemo, useState } from "react";
import { CHART_INDICATOR_BY_ID } from "@/lib/ta/chart-catalog";
import { SIGNAL_RULES, type SignalRule } from "@/lib/xchart-pro/signals/registry";
import type { Signal } from "@/lib/xchart-pro/signals/evaluate";
import {
  DISPLAY_MODES, DISPLAY_MODE_LABELS, LABEL_KINDS, LABEL_KIND_NAMES, LABEL_MEANING, MARKER_SHAPES, MARKER_SIZES, MAX_SIGNAL_CONFIGS, PLACEMENTS,
  labelWord, restoreDefaults, type SignalConfig,
} from "@/lib/xchart-pro/signals/settings";
import type { SignalResult } from "./use-chart-signals";

export type SignalAlert = { key: string; configId: string; label: string; time: number; availableAt: number | null; firedAt: number };
type Selected = { configId: string; time: number; direction: Signal["direction"] } | null;

const indName = (id: string) => CHART_INDICATOR_BY_ID[id]?.name ?? id;
const fmtDT = (t: number | null, intraday: boolean) => {
  if (t === null) return "—";
  const d = new Date(t * 1000);
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(intraday ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) }) + (intraday ? " IST" : "");
};
const num = (v: number) => (Number.isFinite(v) ? v.toFixed(Math.abs(v) >= 1000 ? 1 : Math.abs(v) >= 1 ? 2 : 4) : "—");
const SHAPE_LABEL: Record<string, string> = { arrow: "Arrow", triangle: "Triangle", circle: "Circle", label: "Text label" };
const SIZE_LABEL: Record<string, string> = { s: "Small", m: "Medium", l: "Large" };
const PLACE_LABEL: Record<string, string> = { auto: "Auto (bullish below, bearish above)", above: "Above candle", below: "Below candle" };
const sel = "h-7 rounded border border-line bg-ink px-1.5 text-xs";
const btn = "rounded border border-line px-2 py-1 text-xs hover:border-white/30";

/**
 * Signals menu (S.02): add indicator signal rules to the chart, choose how each is displayed, customise markers,
 * read what a signal means and how it was computed, and see in-chart alerts. Labels are vocabulary only: no order is
 * placed, and SELL never means opening a short position.
 */
export function SignalsPanel(props: {
  configs: SignalConfig[];
  results: SignalResult[];
  intraday: boolean;
  tf: string;
  source: string;
  lastBarTime: number | null;
  alerts: SignalAlert[];
  onChange(configs: SignalConfig[]): void;
  onAdd(ruleId: string): void;
  onApplyAll(): void;
  onSaveDefault(): void;
  onClose(): void;
  note?: string | null;
}) {
  const { configs, results, intraday, tf, source, lastBarTime, alerts, onChange, onAdd, onApplyAll, onSaveDefault, onClose, note } = props;
  const [tab, setTab] = useState<"active" | "add" | "info" | "alerts">(configs.length ? "active" : "add");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected>(null);
  const byId = useMemo(() => Object.fromEntries(results.map((r) => [r.config.id, r])), [results]);
  const update = (id: string, f: (c: SignalConfig) => SignalConfig) => onChange(configs.map((c) => (c.id === id ? f(c) : c)));

  const library = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = SIGNAL_RULES.filter((r) => !s || `${r.name} ${r.indicator} ${indName(r.indicator)} ${r.family}`.toLowerCase().includes(s));
    const groups = new Map<string, SignalRule[]>();
    for (const r of list) groups.set(r.indicator, [...(groups.get(r.indicator) ?? []), r]);
    return [...groups.entries()];
  }, [q]);

  const info = useMemo(() => {
    if (!selected) return null;
    const r = byId[selected.configId];
    const s = r?.signals.find((x) => x.time === selected.time && x.direction === selected.direction);
    return r && s ? { r, s } : null;
  }, [selected, byId]);

  const showInfo = (configId: string, s: Signal) => { setSelected({ configId, time: s.time, direction: s.direction }); setTab("info"); };

  return (
    <aside role="dialog" aria-label="Signals" className="fixed bottom-2 right-2 top-16 z-40 flex w-[min(440px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-sm shadow-2xl">
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div>
          <h2 className="font-semibold">Signals</h2>
          <p className="text-[11px] leading-snug text-muted">Rule-based events from indicator values, confirmed at the bar close. Labels are not orders: nothing is placed, and SELL never means opening a short.</p>
        </div>
        <button onClick={onClose} aria-label="Close Signals" className="text-muted hover:text-white">✕</button>
      </div>
      <div role="tablist" className="flex gap-1 border-b border-line px-2 py-1 text-xs">
        {(["active", "add", "info", "alerts"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded px-2 py-1 ${tab === t ? "bg-white/10 text-white" : "text-muted hover:text-white"}`}>
            {t === "active" ? `On chart (${configs.length})` : t === "add" ? "Add signal" : t === "info" ? "Signal info" : `Alerts (${alerts.length})`}
          </button>
        ))}
      </div>
      {note && <p role="status" className="border-b border-line px-3 py-1 text-[11px] text-up">{note}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-xs">
        {tab === "active" && (
          <div className="space-y-2">
            {!configs.length && <p className="text-muted">No signals on this chart. Open <b>Add signal</b> to choose one.</p>}
            {configs.map((c) => {
              const r = byId[c.id];
              const rule = r?.rule;
              const last = r?.signals.filter((s) => c.show[s.direction]).at(-1);
              return (
                <div key={c.id} className="rounded-lg border border-line p-2" data-signal={c.ruleId}>
                  <div className="flex items-center gap-2">
                    <input type="checkbox" checked={c.enabled} onChange={(e) => update(c.id, (x) => ({ ...x, enabled: e.target.checked }))} aria-label={`Enable ${rule?.name ?? c.ruleId}`} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{rule?.name ?? c.ruleId}</div>
                      <div className="truncate text-[11px] text-muted">{indName(rule?.indicator ?? "")}{r && Object.keys(r.params).length ? ` · ${Object.entries(r.params).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}</div>
                    </div>
                    <select aria-label="Display mode" value={c.mode} onChange={(e) => update(c.id, (x) => ({ ...x, mode: e.target.value as SignalConfig["mode"] }))} className={sel}>
                      {DISPLAY_MODES.map((m) => <option key={m} value={m}>{DISPLAY_MODE_LABELS[m]}</option>)}
                    </select>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    {!r || r.status === "off" ? <span className="text-muted">{c.enabled ? "Display mode shows the indicator only; signals are not evaluated." : "Disabled."}</span>
                      : r.status === "unavailable" ? <span className="text-amber-300">Unavailable: {r.reason}</span>
                      : <>
                        <span>{r.signals.filter((s) => s.status === "confirmed").length} confirmed in loaded history</span>
                        {last && <button className="underline decoration-dotted" onClick={() => showInfo(c.id, last)}>Latest: {labelWord(c, last.direction)} · {fmtDT(last.time, intraday)}{last.status === "developing" ? " (developing)" : ""} ⓘ</button>}
                        {r.stale && <span className="text-amber-300">Data is stale; developing signals withheld</span>}
                      </>}
                  </div>
                  <div className="mt-1 flex gap-2">
                    <button className={btn} onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id}>{open === c.id ? "Hide settings" : "Settings"}</button>
                    <button className={btn} onClick={() => update(c.id, restoreDefaults)}>Restore defaults</button>
                    <button className={`${btn} hover:text-rose-300`} onClick={() => onChange(configs.filter((x) => x.id !== c.id))}>Remove</button>
                  </div>
                  {open === c.id && <ConfigEditor c={c} onChange={(f) => update(c.id, f)} />}
                  {open === c.id && r?.status === "ok" && (
                    <div className="mt-2">
                      <div className="mb-1 text-[11px] text-muted">Recent signals (newest first)</div>
                      <ul className="space-y-0.5">
                        {r.signals.slice(-8).reverse().map((s) => (
                          <li key={`${s.time}${s.direction}${s.status}`}>
                            <button className="w-full truncate rounded px-1 text-left hover:bg-white/5" onClick={() => showInfo(c.id, s)}>
                              <span style={{ color: c.marker.colors[s.direction] }}>{labelWord(c, s.direction)}</span> · {fmtDT(s.time, intraday)} · ref {num(s.referencePrice)}{s.status === "developing" ? " · developing" : ""} ⓘ
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
            {configs.length > 0 && (
              <div className="flex flex-wrap gap-2 border-t border-line pt-2">
                <button className={btn} onClick={onApplyAll}>Apply to all saved instruments</button>
                <button className={btn} onClick={onSaveDefault}>Use for new charts</button>
                <button className={`${btn} hover:text-rose-300`} onClick={() => onChange([])}>Remove all</button>
              </div>
            )}
            <p className="text-[11px] text-muted">Settings are saved with this instrument&apos;s chart layout in this browser and apply to every timeframe. Hiding an indicator (Signals only) keeps its signals.</p>
          </div>
        )}

        {tab === "add" && (
          <div className="space-y-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search indicators or rules (e.g. MACD, RSI, crossover)" aria-label="Search signal rules" className="h-8 w-full rounded border border-line bg-ink px-2" />
            {configs.length >= MAX_SIGNAL_CONFIGS && <p className="text-amber-300">At most {MAX_SIGNAL_CONFIGS} signals per chart.</p>}
            {library.map(([ind, rules]) => (
              <div key={ind}>
                <div className="font-medium">{indName(ind)}</div>
                <ul className="mt-0.5 space-y-1">
                  {rules.map((r) => {
                    const on = configs.some((c) => c.ruleId === r.id);
                    return (
                      <li key={r.id} className="flex items-start gap-2 rounded border border-line/60 p-1.5">
                        <div className="min-w-0 flex-1">
                          <div>{r.name}{r.equivalentTo ? <span className="text-muted"> · same signals as {r.equivalentTo}</span> : null}</div>
                          <div className="text-[11px] text-muted">{r.bullish}</div>
                          {r.needs.includes("volume") && <div className="text-[11px] text-muted">Needs volume.</div>}
                        </div>
                        <button disabled={on || configs.length >= MAX_SIGNAL_CONFIGS} onClick={() => { onAdd(r.id); setTab("active"); }} className={`${btn} disabled:opacity-40`} aria-label={`Add ${r.name}`}>{on ? "Added" : "Add"}</button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {!library.length && <p className="text-muted">No rule matches. Indicators without a direction (volatility, statistics, levels) have no signal rule; see the signal inventory.</p>}
          </div>
        )}

        {tab === "info" && (
          info ? <SignalInfo c={info.r.config} rule={info.r.rule} params={info.r.params} s={info.s} intraday={intraday} tf={tf} source={source} lastBarTime={lastBarTime} stale={info.r.stale} />
            : <p className="text-muted">Choose a signal (the ⓘ entries under <b>On chart</b>) to see how it was produced.</p>
        )}

        {tab === "alerts" && (
          <div className="space-y-2">
            <p className="text-[11px] text-muted">In-chart alerts fire in this browser tab when a new confirmed signal appears on the latest completed bar, once per signal (display modes &quot;Alerts only&quot; or &quot;Indicator + signals + alerts&quot;). Signals already in the history never alert. Delivery while the chart is closed uses the durable alert monitor and arrives with S.06.</p>
            {!alerts.length && <p className="text-muted">No alerts yet.</p>}
            <ul className="space-y-1">
              {alerts.slice().reverse().map((a) => (
                <li key={a.key} className="rounded border border-line/60 p-1.5">
                  <div>{a.label}</div>
                  <div className="text-[11px] text-muted">Bar {fmtDT(a.time, intraday)} · available {fmtDT(a.availableAt, true)} · alerted {fmtDT(a.firedAt, true)}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
}

function ConfigEditor({ c, onChange }: { c: SignalConfig; onChange(f: (c: SignalConfig) => SignalConfig): void }) {
  const m = c.marker;
  const setM = (p: Partial<SignalConfig["marker"]>) => onChange((x) => ({ ...x, marker: { ...x.marker, ...p } }));
  const row = "flex items-center justify-between gap-2";
  return (
    <div className="mt-2 grid gap-1.5 rounded border border-line/60 p-2 sm:grid-cols-2">
      <label className={row}>Labels
        <select value={c.labelKind} onChange={(e) => onChange((x) => ({ ...x, labelKind: e.target.value as SignalConfig["labelKind"] }))} className={sel}>
          {LABEL_KINDS.map((k) => <option key={k} value={k}>{LABEL_KIND_NAMES[k]}</option>)}
        </select>
      </label>
      <label className={row}>Shape
        <select value={m.shape} onChange={(e) => setM({ shape: e.target.value as typeof m.shape })} className={sel}>
          {MARKER_SHAPES.map((k) => <option key={k} value={k}>{SHAPE_LABEL[k]}</option>)}
        </select>
      </label>
      <label className={row}>Size
        <select value={m.size} onChange={(e) => setM({ size: e.target.value as typeof m.size })} className={sel}>
          {MARKER_SIZES.map((k) => <option key={k} value={k}>{SIZE_LABEL[k]}</option>)}
        </select>
      </label>
      <label className={row}>Position
        <select value={m.placement} onChange={(e) => setM({ placement: e.target.value as typeof m.placement })} className={sel}>
          {PLACEMENTS.map((k) => <option key={k} value={k}>{PLACE_LABEL[k]}</option>)}
        </select>
      </label>
      {(["bullish", "bearish"] as const).map((d) => (
        <div key={d} className={`${row} sm:col-span-2`}>
          <label className="flex items-center gap-1"><input type="checkbox" checked={c.show[d]} onChange={(e) => onChange((x) => ({ ...x, show: { ...x.show, [d]: e.target.checked } }))} /> Show {d} ({labelWord(c, d)})</label>
          <span className="flex items-center gap-1">
            <input aria-label={`${d} label text`} value={m.texts[d]} maxLength={24} placeholder={labelWord({ ...c, marker: { ...m, texts: { bullish: "", bearish: "" } } }, d)} onChange={(e) => setM({ texts: { ...m.texts, [d]: e.target.value } })} className="h-7 w-28 rounded border border-line bg-ink px-1.5" />
            <input aria-label={`${d} colour`} type="color" value={m.colors[d]} onChange={(e) => setM({ colors: { ...m.colors, [d]: e.target.value } })} className="h-7 w-8 rounded border border-line bg-ink" />
          </span>
        </div>
      ))}
      <div className="flex flex-wrap gap-x-3 gap-y-1 sm:col-span-2">
        {([["showName", "Indicator name"], ["showPrice", "Reference price"], ["showTime", "Time"], ["showInfo", "Info icon"]] as const).map(([k, l]) => (
          <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={m[k]} onChange={(e) => setM({ [k]: e.target.checked })} /> {l}</label>
        ))}
      </div>
      <label className={row}>History
        <select value={c.history} onChange={(e) => onChange((x) => ({ ...x, history: e.target.value === "latest" ? "latest" : "all" }))} className={sel}>
          <option value="all">All signals</option>
          <option value="latest">Latest signal only</option>
        </select>
      </label>
      <label className={row}>Spacing (bars)
        <input type="number" min={0} max={500} value={c.spacingBars} onChange={(e) => onChange((x) => ({ ...x, spacingBars: Math.max(0, Math.min(500, Math.round(Number(e.target.value) || 0))) }))} className="h-7 w-16 rounded border border-line bg-ink px-1.5" />
      </label>
      <label className={row}>Cooldown (bars)
        <input type="number" min={0} max={500} value={c.cooldownBars} onChange={(e) => onChange((x) => ({ ...x, cooldownBars: Math.max(0, Math.min(500, Math.round(Number(e.target.value) || 0))) }))} className="h-7 w-16 rounded border border-line bg-ink px-1.5" />
      </label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={c.suppressDuplicates} onChange={(e) => onChange((x) => ({ ...x, suppressDuplicates: e.target.checked }))} /> Suppress repeated same-direction signals</label>
      <label className="flex items-center gap-1 sm:col-span-2"><input type="checkbox" checked={c.includeDeveloping} onChange={(e) => onChange((x) => ({ ...x, includeDeveloping: e.target.checked }))} /> Show developing signals on the forming bar (hollow, may disappear before the close; never alerted)</label>
    </div>
  );
}

function SignalInfo({ c, rule, params, s, intraday, tf, source, lastBarTime, stale }: { c: SignalConfig; rule: SignalRule; params: Record<string, number>; s: Signal; intraday: boolean; tf: string; source: string; lastBarTime: number | null; stale: boolean }) {
  const def = CHART_INDICATOR_BY_ID[rule.indicator];
  const settings = def?.params.map((p) => `${p.label} ${params[p.key] ?? p.default}`).join(", ");
  const f = rule.filters ?? {};
  const filters = [
    f.trendEma ? `Trend: close above EMA ${f.trendEma} for bullish, below for bearish` : null,
    f.volume ? `Volume: signal bar volume ≥ ${f.volume.mult}× its ${f.volume.length}-bar average` : null,
    f.mtf ? `Higher timeframe: the same rule agrees on completed bars of ${f.mtf.factor} × ${tf}` : null,
    f.gate ? `Gate: ${f.gate.output} ≥ ${f.gate.min}` : null,
  ].filter(Boolean);
  const dl = "grid grid-cols-[8.5rem_1fr] gap-x-2 gap-y-1";
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-semibold" style={{ color: c.marker.colors[s.direction] }}>{labelWord(c, s.direction)} · {rule.name}</div>
        <p className="text-[11px] text-muted">{LABEL_MEANING[c.labelKind][s.direction]}</p>
      </div>
      <dl className={dl}>
        <dt className="text-muted">Indicator</dt><dd>{def?.name ?? rule.indicator}</dd>
        <dt className="text-muted">Settings</dt><dd>{settings || "Defaults"}</dd>
        <dt className="text-muted">Condition</dt><dd>{s.direction === "bullish" ? rule.bullish : rule.bearish}</dd>
        {filters.length > 0 && <><dt className="text-muted">Filters</dt><dd>{filters.join("; ")}</dd></>}
        <dt className="text-muted">Values</dt>
        <dd>{Object.entries(s.values).map(([k, v]) => `${k}: ${num(v.previous)} → ${num(v.current)}`).join("; ") || "—"}</dd>
        <dt className="text-muted">Candle time</dt><dd>{fmtDT(s.time, intraday)}</dd>
        <dt className="text-muted">Available from</dt><dd>{s.status === "confirmed" ? `${fmtDT(s.availableAt, true)} (end of the bar period)` : "Not yet: the bar is still forming"}</dd>
        <dt className="text-muted">Reference price</dt><dd>{num(s.referencePrice)} — the signal bar&apos;s close, for reference only; not an execution price</dd>
        <dt className="text-muted">Status</dt><dd>{s.status === "confirmed" ? "Confirmed at the bar close; never moved or removed later" : "Developing: computed on the forming bar and may disappear before it closes"}</dd>
        <dt className="text-muted">Confirmation</dt><dd>{rule.confirmation}</dd>
        {rule.invalidation && <><dt className="text-muted">Invalidation</dt><dd>{rule.invalidation}</dd></>}
        <dt className="text-muted">Data</dt><dd>{source || "Unknown source"} · {tf} bars · last bar {fmtDT(lastBarTime, intraday)}{stale ? " · stale" : ""}</dd>
        <dt className="text-muted">Rule</dt><dd>{rule.id} (v{rule.version}) · family {rule.family}</dd>
      </dl>
      <div>
        <div className="text-muted">Methodology</div>
        <p>{rule.methodology}</p>
      </div>
      <p className="text-[11px] text-muted">No historical win rate is shown: none has been validated for this rule. A signal is an observation about indicator values, not a forecast or a probability of profit.</p>
    </div>
  );
}
