"use client";

import { useState } from "react";
/** Object tree and per-drawing properties for the single drawing engine (B.03.4 style modification). */
import { REGISTERED_TOOL_IDS, TOOL_REGISTRY } from "@/lib/xchart-pro/registry";
import { ALERTABLE_TOOLS } from "@/lib/xchart-pro/alerts";
import { readStyleTemplates, writeStyleTemplate } from "@/lib/xchart-pro/style-templates";
import { FIB_DEFAULT_LEVELS, FIB_PRESETS } from "@/lib/xchart-pro/tools/fib";
import { PITCHFORK_PRESETS } from "@/lib/xchart-pro/tools/pitchfork";
import { GANN_DEFAULT_LEVELS } from "@/lib/xchart-pro/tools/gann";
import { ELLIOTT_DEGREES, degreeLabel } from "@/lib/xchart-pro/tools/elliott";
import { PROJECTION_DEFAULT_LEVELS } from "@/lib/xchart-pro/tools/forecast";
import { DEFAULT_CONE_LEVELS } from "@/lib/xchart-pro/analytics/forecast";
import { EMOJI_PALETTE, ICONS, ICON_NAMES, isEmoji } from "@/lib/xchart-pro/tools/annotations";
import { PITCHFORK_LEVELS } from "@/lib/xchart-sdk/drawings/tools";
import { alertRows, cleanName, groupTree } from "@/lib/xchart-pro/management";

/** Default level list and presets of each level-based tool family (properties panel; Reset restores the default). */
const LEVEL_DEFAULTS: Record<string, readonly number[]> = { projection: PROJECTION_DEFAULT_LEVELS, "volatility-cone": DEFAULT_CONE_LEVELS, ...FIB_DEFAULT_LEVELS, ...GANN_DEFAULT_LEVELS, pitchfork: PITCHFORK_LEVELS, "schiff-pitchfork": PITCHFORK_LEVELS, "modified-schiff-pitchfork": PITCHFORK_LEVELS, "inside-pitchfork": PITCHFORK_LEVELS };
const LEVEL_PRESETS: Record<string, readonly { id: string; label: string; levels: readonly number[] }[]> = { fibonacci: FIB_PRESETS, pitchfork: PITCHFORK_PRESETS };
import type { DrawingInstance } from "@/lib/xchart-pro/instance";
import type { DrawingData, DrawingStyle } from "@/lib/xchart-sdk/drawings/types";
import { fmtPrice } from "../engine";
import type { DrawingsApi } from "./use-chart-drawings";

const nameOf = (t: string) => TOOL_REGISTRY[t]?.name ?? t;
const TF_CHOICES = ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"];

type InstancesUpdate = (f: (list: DrawingInstance[]) => DrawingInstance[]) => void;
const touch = (i: DrawingInstance, patch: Partial<DrawingInstance>): DrawingInstance => ({ ...i, ...patch, modifiedAt: Math.max(i.createdAt, Date.now()) });

/** Object tree (B.15): top-most first, grouped drawings together; select, rename, show/hide, lock, delete per drawing or per group. */
export function DrawingObjectTree({ api, instances, onInstances, onProperties }: { api: DrawingsApi; instances: DrawingInstance[]; onInstances: InstancesUpdate; onProperties(): void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const list = api.list();
  const m = api.manager;
  if (!list.length) return <p className="text-muted">No drawings on this chart.</p>;
  const byId = new Map(instances.map((i) => [i.id, i]));
  const label = (d: DrawingData) => byId.get(d.id)?.name ?? nameOf(d.type);
  const rename = (id: string, v: string) => {
    const name = cleanName(v);
    onInstances((l) => l.map((x) => (x.id === id ? touch(x, { name }) : x)));
    setRenaming(null);
  };
  const row = (d: DrawingData, indent: boolean) => (
    <li key={d.id} className={`flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-white/[0.04] ${indent ? "ml-3" : ""} ${api.selected === d.id ? "bg-white/[0.06]" : ""}`}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: d.style.color ?? "#2563EB" }} aria-hidden />
      {renaming === d.id ? (
        <input autoFocus defaultValue={byId.get(d.id)?.name ?? ""} placeholder={nameOf(d.type)} maxLength={64} aria-label={`Name for ${nameOf(d.type)}`}
          onBlur={(e) => rename(d.id, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") rename(d.id, e.currentTarget.value); if (e.key === "Escape") setRenaming(null); }}
          className="h-6 min-w-0 flex-1 rounded border border-line bg-ink px-1 text-xs" />
      ) : (
        <button className={`min-w-0 flex-1 truncate text-left ${d.visible ? "" : "text-muted line-through"}`} disabled={!d.visible} title={d.visible ? "Select (double-click to rename)" : "Hidden drawings cannot be selected"} onClick={() => { m?.select(d.id); onProperties(); }} onDoubleClick={() => setRenaming(d.id)}>
          {label(d)} <span className="font-mono text-[10px] text-muted">{fmtPrice(d.points[0].price)}{d.points[1] ? ` → ${fmtPrice(d.points[1].price)}` : ""}</span>
        </button>
      )}
      <button aria-label={`Rename ${label(d)}`} onClick={() => setRenaming(d.id)} className="px-1 text-[11px] text-muted hover:text-white">✎</button>
      <button aria-label={`${d.visible ? "Hide" : "Show"} ${label(d)}`} aria-pressed={!d.visible} onClick={() => { if (!d.visible || api.selected !== d.id) m?.patch(d.id, { visible: !d.visible }); else { m?.select(null); m?.patch(d.id, { visible: false }); } }} className="px-1 text-[11px] text-muted hover:text-white">{d.visible ? "👁" : "◌"}</button>
      <button aria-label={`${d.locked ? "Unlock" : "Lock"} ${label(d)}`} aria-pressed={d.locked} onClick={() => m?.patch(d.id, { locked: !d.locked })} className="px-1 text-[11px] text-muted hover:text-white">{d.locked ? "🔒" : "🔓"}</button>
      <button aria-label={`Delete ${label(d)}`} disabled={d.locked} title={d.locked ? "Unlock to delete" : "Delete"} onClick={() => m?.remove(d.id)} className="px-1 text-muted hover:text-rose-300 disabled:opacity-30">✕</button>
    </li>
  );
  return (
    <ul className="space-y-0.5" aria-label="Drawings">
      {groupTree(list, instances).map((g) => {
        if (g.group === null) return row(g.items[0], false);
        const ids = g.items.map((d) => d.id), allHidden = g.items.every((d) => !d.visible), allLocked = g.items.every((d) => d.locked);
        return (
          <li key={`group:${g.group}`}>
            <div className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] font-medium">
              <span className="min-w-0 flex-1 truncate">▾ {g.group} <span className="text-muted">({g.items.length})</span></span>
              <button aria-label={`${allHidden ? "Show" : "Hide"} group ${g.group}`} onClick={() => api.setMany(ids, { visible: allHidden })} className="px-1 text-muted hover:text-white">{allHidden ? "◌" : "👁"}</button>
              <button aria-label={`${allLocked ? "Unlock" : "Lock"} group ${g.group}`} onClick={() => api.setMany(ids, { locked: !allLocked })} className="px-1 text-muted hover:text-white">{allLocked ? "🔒" : "🔓"}</button>
              <button aria-label={`Delete unlocked drawings in group ${g.group}`} onClick={() => { if (confirm(`Delete the unlocked drawings in “${g.group}”?`)) api.removeMany(ids); }} className="px-1 text-muted hover:text-rose-300">✕</button>
            </div>
            <ul className="space-y-0.5">{g.items.map((d) => row(d, true))}</ul>
          </li>
        );
      })}
    </ul>
  );
}

/** Drawing alerts (B.15): every drawing with an alert configured, with its state and last trigger time. */
export function DrawingAlerts({ api, instances, onInstances, onProperties }: { api: DrawingsApi; instances: DrawingInstance[]; onInstances: InstancesUpdate; onProperties(): void }) {
  const rows = alertRows(instances);
  if (!rows.length) return <p className="text-muted">No drawing alerts. Select a line, zone, channel, pitchfork or pattern drawing and turn on its alert in Drawing properties.</p>;
  const set = (id: string, patch: Partial<NonNullable<DrawingInstance["alert"]>> | null) =>
    onInstances((l) => l.map((x) => (x.id !== id ? x : patch === null ? touch(x, { alert: undefined }) : touch(x, { alert: { enabled: x.alert?.enabled ?? false, ...(x.alert?.lastTime ? { lastTime: x.alert.lastTime } : {}), ...patch } }))));
  return (
    <div>
      <p className="mb-1 text-[11px] text-muted">Evaluated in this chart tab on each new completed bar (closes, not intrabar wicks). Notifications appear here; they are not sent elsewhere.</p>
      <ul className="space-y-0.5" aria-label="Drawing alerts">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-white/[0.04]">
            <button className="min-w-0 flex-1 truncate text-left" onClick={() => { api.manager?.select(r.id); onProperties(); }}>
              {r.name ?? nameOf(r.tool)} <span className="font-mono text-[10px] text-muted">{r.lastTime ? `last ${new Date(r.lastTime * 1000).toISOString().slice(0, 16).replace("T", " ")}` : "not triggered"}</span>
            </button>
            <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={r.enabled} onChange={(e) => set(r.id, { enabled: e.target.checked })} aria-label={`Alert on ${r.name ?? nameOf(r.tool)}`} />on</label>
            <button aria-label={`Remove alert on ${r.name ?? nameOf(r.tool)}`} onClick={() => set(r.id, null)} className="px-1 text-muted hover:text-rose-300">✕</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DrawingProperties({ api, instances, onInstance }: { api: DrawingsApi; instances: DrawingInstance[]; onInstance(i: DrawingInstance): void }) {
  const m = api.manager;
  if (!m || !api.selected) return <p className="text-muted">Select a drawing on the chart or in the object tree to edit its properties.</p>;
  let d: DrawingData;
  try {
    d = m.dataOf(api.selected);
  } catch {
    return null;
  }
  const def = TOOL_REGISTRY[d.type];
  const keys = new Set<keyof DrawingStyle>(def?.styleKeys ?? ["color", "lineWidth", "lineStyle"]);
  const inst = instances.find((i) => i.id === d.id);
  const locked = d.locked;
  const style = (s: Partial<DrawingStyle>) => {
    try {
      m.patch(d.id, { style: s });
    } catch (e) {
      console.error(e);
    }
  };
  const row = "flex items-center justify-between gap-2 py-1";
  return (
    <div className="space-y-1">
      <p className="font-medium">{def?.name ?? d.type} {locked && <span className="text-[10px] text-gold">· locked</span>}</p>
      {def && <p className="text-[11px] text-muted">{def.geometry}{def.scale === "screen-geometry" ? " · visual shape depends on the price scale" : ""}</p>}
      <fieldset disabled={locked} className="space-y-0.5 disabled:opacity-60">
        {keys.has("color") && <label className={row}><span>Colour</span><input type="color" value={toHex(d.style.color) ?? "#2563eb"} onChange={(e) => style({ color: e.target.value })} aria-label="Line colour" /></label>}
        {keys.has("lineWidth") && <label className={row}><span>Thickness</span><input type="range" min={0.5} max={6} step={0.5} value={d.style.lineWidth ?? 1.5} onChange={(e) => style({ lineWidth: Number(e.target.value) })} /></label>}
        {keys.has("lineStyle") && (
          <label className={row}><span>Line style</span>
            <select value={d.style.lineStyle ?? "solid"} onChange={(e) => style({ lineStyle: e.target.value as DrawingStyle["lineStyle"] })} className="rounded border border-line bg-ink px-1 text-xs">
              <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
            </select>
          </label>
        )}
        {keys.has("fontSize") && <NumField label={d.type.startsWith("arrow-") ? "Mark size" : "Font size"} value={d.style.fontSize} placeholder="12" min={6} max={72} step={1} integer onCommit={(v) => style({ fontSize: v })} />}
        {keys.has("fillOpacity") && <label className={row}><span>Fill opacity</span><input type="range" min={0} max={1} step={0.05} value={d.style.fillOpacity ?? 0.12} onChange={(e) => style({ fillOpacity: Number(e.target.value) })} /></label>}
        {keys.has("extendLeft") && <label className={row}><span>Extend left</span><input type="checkbox" checked={!!d.style.extendLeft} onChange={(e) => style({ extendLeft: e.target.checked })} /></label>}
        {keys.has("extendRight") && (
          // Pitchforks and Gann rays extend to the right unless switched off; other tools are opt-in.
          <label className={row}><span>Extend right</span><input type="checkbox" checked={def?.category === "pitchfork" || def?.category === "gann" ? d.style.extendRight !== false : !!d.style.extendRight} onChange={(e) => style({ extendRight: e.target.checked })} /></label>
        )}
        {keys.has("showLabels") && <label className={row}><span>Labels</span><input type="checkbox" checked={d.style.showLabels !== false} onChange={(e) => style({ showLabels: e.target.checked })} /></label>}
        {keys.has("multiplier") && <NumField label="Band multiplier" value={d.style.multiplier} placeholder="2" min={0} max={10} step={0.25} onCommit={(v) => style({ multiplier: v })} />}
        {keys.has("quantile") && <NumField label="Lower quantile τ" value={d.style.quantile} placeholder="0.1" min={0.01} max={0.49} step={0.01} onCommit={(v) => style({ quantile: v })} />}
        {keys.has("pricePerBar") && <NumField label="Price per bar (1×1)" value={d.style.pricePerBar} placeholder="from anchors" min={1e-9} max={1e9} step={0.01} onCommit={(v) => style({ pricePerBar: v })} />}
        {keys.has("tolerance") && <NumField label="Ratio tolerance (±, relative)" value={d.style.tolerance} placeholder="0.05" min={0} max={0.5} step={0.01} onCommit={(v) => style({ tolerance: v })} />}
        {keys.has("period") && <NumField label={d.type === "volatility-cone" ? "Horizon (bars)" : d.type.endsWith("-profile") ? "Rows" : "Period (bars)"} value={d.style.period} placeholder="default" min={2} max={500} step={1} integer onCommit={(v) => style({ period: v })} />}
        {keys.has("levels") && def?.category === "channels" && <LevelsField value={d.style.levels} onCommit={(v) => style({ levels: v })} />}
        {(["priceLabels", "percentLabels", "timeLabels", "percentChange", "barCount", "reverse", "logScale"] as const).filter((k) => keys.has(k)).map((k) => {
          // Fibonacci price and ratio labels are on unless switched off; the other toggles are opt-in.
          const onByDefault = def?.category === "fibonacci" && (k === "priceLabels" || k === "percentLabels");
          return (
            <label key={k} className={row}><span>{{ priceLabels: "Price labels", percentLabels: "Ratio labels", timeLabels: "Time labels", percentChange: "% change", barCount: "Bar count", reverse: "Reverse", logScale: "Logarithmic levels" }[k]}</span>
              <input type="checkbox" checked={onByDefault ? d.style[k] !== false : !!d.style[k]} onChange={(e) => style({ [k]: e.target.checked })} /></label>
          );
        })}
        {keys.has("quantity") && (
          <div className="mt-1 border-t border-line pt-1">
            <p className="text-[11px] text-muted">{keys.has("accountSize") ? "Position sizing (illustration only; no orders are placed)" : "Ticks and money"}</p>
            {keys.has("accountSize") && <NumField label="Account size" value={d.style.accountSize} placeholder="—" min={0} max={1e13} step={1000} onCommit={(v) => style({ accountSize: v })} />}
            {keys.has("riskPercent") && <NumField label="Risk per trade (%)" value={d.style.riskPercent} placeholder="—" min={0} max={100} step={0.25} onCommit={(v) => style({ riskPercent: v })} />}
            <NumField label={keys.has("accountSize") ? "Quantity (overrides risk sizing)" : "Quantity"} value={d.style.quantity} placeholder="—" min={0} max={1e9} step={1} onCommit={(v) => style({ quantity: v })} />
            {keys.has("lotSize") && <NumField label="Lot size (units)" value={d.style.lotSize} placeholder="1" min={0.000001} max={1e9} step={1} onCommit={(v) => style({ lotSize: v })} />}
            <NumField label="Tick size" value={d.style.tickSize} placeholder="—" min={0.000001} max={1e9} step={0.05} onCommit={(v) => style({ tickSize: v })} />
            {keys.has("costs") && <NumField label="Round-trip costs" value={d.style.costs} placeholder="0" min={0} max={1e12} step={1} onCommit={(v) => style({ costs: v })} />}
          </div>
        )}
        {keys.has("degree") && (
          <label className={row}><span>Wave degree</span>
            <select value={d.style.degree ?? "minor"} onChange={(e) => style({ degree: e.target.value as DrawingStyle["degree"] })} className="h-7 rounded border border-line bg-ink px-1 text-xs">
              {ELLIOTT_DEGREES.map((g) => <option key={g} value={g}>{g[0].toUpperCase() + g.slice(1)} · {degreeLabel("1", g)} {degreeLabel("A", g)}</option>)}
            </select>
          </label>
        )}
        {keys.has("labelAlign") && (
          <label className={row}><span>Label alignment</span>
            <select value={d.style.labelAlign ?? "left"} onChange={(e) => style({ labelAlign: e.target.value as DrawingStyle["labelAlign"] })} className="h-7 rounded border border-line bg-ink px-1 text-xs">
              <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
            </select>
          </label>
        )}
        {keys.has("levels") && (def?.category === "fibonacci" || def?.category === "pitchfork" || def?.category === "gann" || def?.category === "forecasting") && <LevelsEditor d={d} style={style} presets={LEVEL_PRESETS[def.category] ?? []} unit={d.type === "gann-square-of-nine" ? "°" : ""} />}
        {keys.has("icon") && (
          <label className={row}><span>Icon</span>
            <select value={d.style.icon ?? "star"} onChange={(e) => style({ icon: e.target.value })} className="h-7 rounded border border-line bg-ink px-1 text-xs">
              {ICON_NAMES.map((n) => <option key={n} value={n}>{ICONS[n].label}</option>)}
            </select>
          </label>
        )}
        {d.type === "emoji" ? (
          <div className="py-1">
            <p className="text-muted">Emoji</p>
            <div className="mt-0.5 flex flex-wrap gap-0.5" role="group" aria-label="Choose an emoji">
              {EMOJI_PALETTE.map((e) => <button key={e} type="button" aria-label={`Emoji ${e}`} aria-pressed={d.text === e} onClick={() => m.patch(d.id, { text: e })} className={`h-7 w-7 rounded border text-base ${d.text === e ? "border-gold" : "border-line"}`}>{e}</button>)}
            </div>
            <input value={d.text ?? ""} maxLength={16} placeholder="or type one emoji" onChange={(e) => { if (!e.target.value || isEmoji(e.target.value)) m.patch(d.id, { text: e.target.value }); }} aria-label="Emoji" className="mt-1 h-7 w-full rounded border border-line bg-ink px-1.5 text-xs" />
          </div>
        ) : (def?.editing.text || d.text !== undefined) && (
          <label className="block py-1"><span className="text-muted">Text</span>
            {def?.category === "annotations" && def.package === "B.14"
              ? <textarea value={d.text ?? ""} maxLength={500} rows={3} onChange={(e) => m.patch(d.id, { text: e.target.value })} className="mt-0.5 w-full rounded border border-line bg-ink px-1.5 py-1 text-xs" />
              : <input value={d.text ?? ""} maxLength={500} onChange={(e) => m.patch(d.id, { text: e.target.value })} className="mt-0.5 h-7 w-full rounded border border-line bg-ink px-1.5 text-xs" />}
          </label>
        )}
        <div className="py-1">
          <p className="text-muted">Anchors (time UTC · price)</p>
          {d.points.map((p, i) => (
            <div key={i} className="mt-0.5 flex items-center gap-1 font-mono text-[11px]">
              <span className="w-28 truncate text-muted">{new Date(p.time * 1000).toISOString().slice(0, 16).replace("T", " ")}</span>
              <input type="number" step="any" aria-label={`Anchor ${i + 1} price`} defaultValue={p.price} key={`${d.id}-${i}-${p.price}`} onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v !== p.price) m.patch(d.id, { points: d.points.map((q, j) => (j === i ? { ...q, price: v } : q)) });
              }} className="h-6 min-w-0 flex-1 rounded border border-line bg-ink px-1" />
            </div>
          ))}
        </div>
      </fieldset>
      {inst && (
        <>
          <label className={row}><span>Name</span>
            <input key={`n-${inst.id}-${inst.name ?? ""}`} defaultValue={inst.name ?? ""} placeholder={def?.name ?? d.type} maxLength={64} onBlur={(e) => { const name = cleanName(e.target.value); if (name !== inst.name) onInstance({ ...inst, name, modifiedAt: Math.max(inst.createdAt, Date.now()) }); }} className="h-7 w-36 rounded border border-line bg-ink px-1.5 text-xs" />
          </label>
          <label className={row}><span>Group</span>
            <input key={`g-${inst.id}-${inst.group ?? ""}`} list="xpro-groups" defaultValue={inst.group ?? ""} placeholder="none" maxLength={64} onBlur={(e) => { const group = cleanName(e.target.value); if (group !== inst.group) onInstance({ ...inst, group, modifiedAt: Math.max(inst.createdAt, Date.now()) }); }} className="h-7 w-36 rounded border border-line bg-ink px-1.5 text-xs" />
            <datalist id="xpro-groups">{[...new Set(instances.map((x) => x.group).filter(Boolean))].map((g) => <option key={g} value={g} />)}</datalist>
          </label>
        </>
      )}
      <div className={row}><span>Order</span>
        <span className="flex gap-1">
          {([["back", "⤓", "Send to back (Ctrl+Shift+[)"], ["backward", "↓", "Send backward (Ctrl+[)"], ["forward", "↑", "Bring forward (Ctrl+])"], ["front", "⤒", "Bring to front (Ctrl+Shift+])"]] as const).map(([op, g, t]) => (
            <button key={op} title={t} aria-label={t} onClick={() => api.reorder(d.id, op)} className="h-6 w-6 rounded border border-line text-xs hover:bg-white/5">{g}</button>
          ))}
        </span>
      </div>
      <label className={row}><span>Locked</span><input type="checkbox" checked={locked} onChange={(e) => m.patch(d.id, { locked: e.target.checked })} /></label>
      <label className={row}><span>Visible</span><input type="checkbox" checked={d.visible} onChange={(e) => { if (!e.target.checked) m.select(null); m.patch(d.id, { visible: e.target.checked }); }} /></label>
      {inst && (
        <div className="py-1">
          <p className="text-muted">Show on timeframes <span className="text-[10px]">(none selected = all)</span></p>
          <div className="mt-1 flex flex-wrap gap-1">
            {TF_CHOICES.map((tf) => {
              const on = !!inst.timeframes?.includes(tf);
              return (
                <button key={tf} aria-pressed={on} disabled={locked} onClick={() => {
                  const next = on ? (inst.timeframes ?? []).filter((x) => x !== tf) : [...(inst.timeframes ?? []), tf];
                  onInstance({ ...inst, timeframes: next.length ? next : undefined, modifiedAt: Math.max(inst.createdAt, Date.now()) });
                }} className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${on ? "bg-accent/20 text-accent" : "bg-white/5 text-muted"}`}>{tf}</button>
              );
            })}
          </div>
        </div>
      )}
      {inst && ALERTABLE_TOOLS.has(d.type) && (
        <label className={row}>
          <span>Alert on {d.type === "price-zone" || d.type === "rectangle" ? "zone entry/exit" : "close crossing"}<br /><span className="text-[10px] text-muted">In this chart tab; see Drawing alerts</span></span>
          <input type="checkbox" checked={!!inst.alert?.enabled} onChange={(e) => onInstance({ ...inst, alert: { enabled: e.target.checked, ...(inst.alert?.lastTime ? { lastTime: inst.alert.lastTime } : {}) } })} />
        </label>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <button onClick={() => writeStyleTemplate(REGISTERED_TOOL_IDS, d.type, d.style)} title="New drawings of this tool start with this style" className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5">Save style as default</button>
        <button disabled={locked} onClick={() => { const t = readStyleTemplates(REGISTERED_TOOL_IDS)[d.type]; if (t) style(t); }} className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5 disabled:opacity-40">Apply saved style</button>
        <button onClick={() => writeStyleTemplate(REGISTERED_TOOL_IDS, d.type, null)} className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5">Reset default</button>
      </div>
      <div className="flex gap-2 pt-1">
        <button onClick={() => m.duplicate(d.id)} className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5">Duplicate</button>
        <button onClick={() => api.copy([d.id])} title="Ctrl+C" className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5">Copy</button>
        <button onClick={() => api.notifyPaste()} title="Ctrl+V" className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5">Paste</button>
        <button disabled={locked} onClick={() => m.remove(d.id)} className="rounded border border-line px-2 py-0.5 text-xs hover:bg-white/5 disabled:opacity-40">Delete</button>
      </div>
    </div>
  );
}

function toHex(c?: string): string | undefined {
  if (!c) return undefined;
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return "#" + [...c.slice(1)].map((x) => x + x).join("");
  return undefined;
}

/** Numeric style field: commits only valid values in [min, max]; empty restores the tool default. */
function NumField({ label, value, placeholder, min, max, step, integer, onCommit }: { label: string; value?: number; placeholder: string; min: number; max: number; step: number; integer?: boolean; onCommit(v: number | undefined): void }) {
  return (
    <label className="flex items-center justify-between gap-2 py-1"><span>{label}</span>
      <input type="number" min={min} max={max} step={step} defaultValue={value ?? ""} placeholder={placeholder} key={String(value)}
        onBlur={(e) => {
          const raw = e.target.value.trim();
          if (!raw) return onCommit(undefined);
          const v = Number(raw);
          if (Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v))) onCommit(v);
          else e.target.value = value === undefined ? "" : String(value);
        }}
        className="h-7 w-20 rounded border border-line bg-ink px-1.5 text-right text-xs" />
    </label>
  );
}

/** Channel internal levels: comma-separated fractions between the lower (0) and upper (1) boundary. */
function LevelsField({ value, onCommit }: { value?: number[]; onCommit(v: number[] | undefined): void }) {
  return (
    <label className="block py-1"><span className="text-muted">Internal levels (0–1, comma-separated)</span>
      <input defaultValue={value?.join(", ") ?? ""} placeholder="0.5" key={value?.join(",") ?? ""}
        onBlur={(e) => {
          const raw = e.target.value.trim();
          if (!raw) return onCommit(undefined);
          const v = raw.split(",").map((x) => Number(x.trim()));
          if (v.length <= 16 && v.every((x) => Number.isFinite(x) && x > 0 && x < 1)) onCommit(v);
          else e.target.value = value?.join(", ") ?? "";
        }}
        className="mt-0.5 h-7 w-full rounded border border-line bg-ink px-1.5 text-xs" />
    </label>
  );
}

/**
 * Level editor for Fibonacci ratios, pitchfork parallels (median 0, tines ±1, internal / warning lines), Gann angles
 * and eighths, and Square-of-Nine degrees: add a custom value (positive or negative), remove, hide, colour per level,
 * apply a preset, reset. `levels`, `levelColors` and `hiddenLevels` are kept aligned; the engine validates them again.
 */
function LevelsEditor({ d, style, presets, unit }: { d: DrawingData; style(s: Partial<DrawingStyle>): void; presets: readonly { id: string; label: string; levels: readonly number[] }[]; unit: string }) {
  const levels = [...(d.style.levels ?? LEVEL_DEFAULTS[d.type] ?? [])];
  const colors = levels.map((_, i) => d.style.levelColors?.[i] ?? d.style.color ?? "#2563eb");
  const hidden = new Set(d.style.hiddenLevels ?? []);
  const commit = (lv: number[], cs: string[], hd: Set<number>) => {
    const order = lv.map((v, i) => i).sort((a, b) => lv[a] - lv[b]);
    style({ levels: order.map((i) => lv[i]), levelColors: order.map((i) => cs[i]), hiddenLevels: [...hd].filter((h) => lv.includes(h)) });
  };
  return (
    <div className="space-y-1 py-1">
      <div className="flex items-center justify-between"><span className="text-muted">Levels</span>
        {presets.length > 0 && (
          <select aria-label="Apply preset" value="" onChange={(e) => { const p = presets.find((x) => x.id === e.target.value); if (p) style({ levels: [...p.levels], levelColors: undefined, hiddenLevels: undefined }); }} className="h-6 max-w-[9rem] rounded border border-line bg-ink px-1 text-[11px]">
            <option value="">Preset…</option>{presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        )}
      </div>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto">
        {levels.map((v, i) => (
          <li key={`${v}-${i}`} className="flex items-center gap-1.5">
            <input type="checkbox" aria-label={`Show ${v}`} checked={!hidden.has(v)} onChange={(e) => { const h = new Set(hidden); if (e.target.checked) h.delete(v); else h.add(v); commit(levels, colors, h); }} />
            <input type="color" aria-label={`Colour of ${v}`} value={/^#[0-9a-f]{6}$/i.test(colors[i]) ? colors[i] : "#2563eb"} onChange={(e) => { const cs = [...colors]; cs[i] = e.target.value; commit(levels, cs, hidden); }} className="h-5 w-6" />
            <span className="flex-1 tabular-nums">{v}{unit}</span>
            <button type="button" aria-label={`Remove ${v}`} onClick={() => commit(levels.filter((_, j) => j !== i), colors.filter((_, j) => j !== i), hidden)} className="px-1 text-muted hover:text-down">×</button>
          </li>
        ))}
      </ul>
      <div className="flex gap-1">
        <input aria-label="Custom ratio" placeholder={unit ? "Add degrees, e.g. 720" : "Add value, e.g. 1.272 or -0.618"} className="h-7 flex-1 rounded border border-line bg-ink px-1.5 text-xs"
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const v = Number((e.target as HTMLInputElement).value);
            if (!Number.isFinite(v) || Math.abs(v) > 1000 || levels.includes(v) || levels.length >= 32) return;
            commit([...levels, v], [...colors, d.style.color ?? "#2563eb"], hidden);
            (e.target as HTMLInputElement).value = "";
          }} />
        <button type="button" onClick={() => style({ levels: undefined, levelColors: undefined, hiddenLevels: undefined, reverse: undefined, logScale: undefined, labelAlign: undefined })} className="rounded border border-line px-2 text-[11px]">Reset</button>
      </div>
    </div>
  );
}
