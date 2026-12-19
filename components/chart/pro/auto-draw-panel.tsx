"use client";

import { useState } from "react";
import { AUTO_DRAW_BY_ID, AUTO_DRAW_GROUPS, AUTO_DRAW_ITEMS, type AutoDrawId, type AutoDrawItem, type AutoDrawModule } from "@/lib/xchart-pro/autodraw/catalog";
import type { AutoDrawSettings } from "@/lib/xchart-pro/autodraw/settings";
import type { AutoDrawRun } from "./use-auto-draw";

export type ModuleState = { on: boolean; note: string | null };
export type ScopeAction = "keep-symbol" | "apply-all" | "use-shared" | "restore";

const btn = "rounded border border-line px-2 py-1 text-xs hover:border-white/30 disabled:opacity-40";
const fmtDT = (t: number | null, intraday: boolean) => (t === null ? "—" : new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(intraday ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) }) + (intraday ? " IST" : ""));
const CAP: Record<string, string> = { ohlcv: "OHLC bars", volume: "volume", oi: "open interest", "option-chain": "option chain", greeks: "option Greeks", depth: "order-book depth" };

/**
 * Auto Draw (S.05): automatic analytical drawings from the existing engines. Each entry has an information view with
 * the data it reads, its methodology and what it does not mean. Settings are saved in this browser.
 */
export function AutoDrawPanel(p: {
  settings: AutoDrawSettings; scope: "symbol" | "all"; symbol: string; run: AutoDrawRun; modules: Record<AutoDrawModule, ModuleState>; intraday: boolean; drawingDisabled: string | null;
  onSettings(s: AutoDrawSettings): void; onScope(a: ScopeAction): void; onCopy(): void; onClose(): void;
}) {
  const { settings, scope, symbol, run, modules, intraday, drawingDisabled, onSettings, onScope, onCopy, onClose } = p;
  const [info, setInfo] = useState<AutoDrawId | null>(null);
  const sel = new Set(settings.selected), hid = new Set(settings.hiddenItems);
  const toggle = (id: AutoDrawId) => onSettings(sel.has(id) ? { ...settings, selected: settings.selected.filter((x) => x !== id), hiddenItems: settings.hiddenItems.filter((x) => x !== id) } : { ...settings, selected: [...settings.selected, id] });
  const toggleHide = (id: AutoDrawId) => onSettings({ ...settings, hiddenItems: hid.has(id) ? settings.hiddenItems.filter((x) => x !== id) : [...settings.hiddenItems, id] });
  const drawn = run.specs.length;

  const status = (it: AutoDrawItem): { text: string; tone: "ok" | "warn" | "muted" } => {
    if (it.kind === "module") {
      const m = modules[it.module!];
      if (m.note) return { text: m.note, tone: "warn" };
      return m.on ? { text: sel.has(it.id) ? "on in its module" : "module on (not selected here)", tone: "ok" } : { text: "off", tone: "muted" };
    }
    const why = run.availability[it.id];
    if (why) return { text: why, tone: "warn" };
    if (!sel.has(it.id)) return { text: "off", tone: "muted" };
    const r = run.results[it.id];
    if (!r) return { text: drawingDisabled ?? "waiting for completed bars", tone: "muted" };
    if (r.error) return { text: `error: ${r.error}`, tone: "warn" };
    if (!r.drawings) return { text: r.unavailable[0]?.reason ?? "nothing found", tone: "warn" };
    return { text: `${r.drawings} drawing${r.drawings === 1 ? "" : "s"}${hid.has(it.id) || settings.hidden ? " · hidden" : ""}`, tone: "ok" };
  };

  return (
    <aside role="dialog" aria-label="Auto Draw" className="fixed bottom-2 right-2 top-16 z-40 flex w-[min(440px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-sm shadow-2xl">
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div>
          <h2 className="font-semibold">Auto Draw</h2>
          <p className="text-[11px] leading-snug text-muted">Automatic analytical drawings from the existing XChart engines, computed at the last completed bar ({fmtDT(run.asOfTime, intraday)}) and updated as bars complete. Constructions from past data: not forecasts, probabilities or trade instructions.</p>
        </div>
        <button onClick={onClose} aria-label="Close Auto Draw" className="text-muted hover:text-white">✕</button>
      </div>

      <div className="space-y-1.5 border-b border-line px-3 py-2 text-xs">
        <p className="text-muted">Applies to: <span className="text-white">{scope === "symbol" ? `${symbol} only` : "all instruments"}</span> · every timeframe (entries that cannot run on this one say why)</p>
        <div className="flex flex-wrap gap-1.5">
          {scope === "all"
            ? <button className={btn} onClick={() => onScope("keep-symbol")}>Keep for {symbol} only</button>
            : <><button className={btn} onClick={() => onScope("apply-all")}>Apply to all instruments</button><button className={btn} onClick={() => onScope("use-shared")}>Use shared settings</button></>}
          <button className={btn} onClick={() => onScope("restore")}>Restore defaults</button>
        </div>
        <div className="flex flex-wrap gap-3 pt-0.5">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={settings.hidden} onChange={(e) => onSettings({ ...settings, hidden: e.target.checked })} />Hide all (keep computing)</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={settings.labels} onChange={(e) => onSettings({ ...settings, labels: e.target.checked })} />Labels</label>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {info ? <InfoView item={AUTO_DRAW_BY_ID[info]} run={run} intraday={intraday} onBack={() => setInfo(null)} /> : (
          <div className="space-y-2">
            {AUTO_DRAW_GROUPS.map((g) => (
              <section key={g}>
                <h3 className="pb-0.5 text-[11px] font-medium uppercase tracking-wide text-muted">{g}</h3>
                <ul>
                  {AUTO_DRAW_ITEMS.filter((i) => i.group === g).map((it) => {
                    const st = status(it), on = it.kind === "module" ? modules[it.module!].on && sel.has(it.id) : sel.has(it.id);
                    const blocked = it.kind === "drawing" ? !!run.availability[it.id] : !!modules[it.module!].note && !on;
                    return (
                      <li key={it.id} className="flex items-center gap-1.5 py-0.5">
                        <input type="checkbox" checked={on} disabled={blocked && !on} onChange={() => toggle(it.id)} aria-label={`Auto draw ${it.name}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate" title={it.name}>{it.name}</span>
                          <span className={`block truncate text-[10px] ${st.tone === "warn" ? "text-amber-500" : st.tone === "ok" ? "text-emerald-500" : "text-muted"}`} title={st.text}>{st.text}</span>
                        </span>
                        {on && <button onClick={() => toggleHide(it.id)} aria-label={`${hid.has(it.id) ? "Show" : "Hide"} ${it.name}`} title={hid.has(it.id) ? "Hidden: still computed" : "Shown"} className="px-0.5 text-xs">{hid.has(it.id) ? "◌" : "◉"}</button>}
                        <button onClick={() => setInfo(it.id)} aria-label={`About ${it.name}`} className="px-0.5">ⓘ</button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs">
        <span className="text-muted">{drawingDisabled ?? `${drawn} drawing${drawn === 1 ? "" : "s"} on the chart`}</span>
        <button className={btn} disabled={!drawn || !!drawingDisabled} onClick={onCopy} title="Adds editable copies to your drawings; they then stay fixed and no longer update">Copy as drawings</button>
      </div>
    </aside>
  );
}

function InfoView({ item, run, intraday, onBack }: { item: AutoDrawItem; run: AutoDrawRun; intraday: boolean; onBack(): void }) {
  const r = run.results[item.id];
  const dl = "grid grid-cols-[92px_1fr] gap-x-2 gap-y-1 text-xs";
  return (
    <div className="space-y-2">
      <button className={btn} onClick={onBack}>← All entries</button>
      <div className="text-sm font-semibold">{item.name}</div>
      <dl className={dl}>
        <dt className="text-muted">Engine</dt><dd>{item.engine}</dd>
        <dt className="text-muted">Data needed</dt><dd>{item.requires.map((c) => CAP[c] ?? c).join(", ")}. {item.data}</dd>
        <dt className="text-muted">Methodology</dt><dd>{item.methodology}</dd>
        <dt className="text-muted">Limits</dt><dd>{item.limits}</dd>
        {item.kind === "drawing" && <><dt className="text-muted">Minimum</dt><dd>{item.minBars} completed bars</dd></>}
        {item.kind === "module" && <><dt className="text-muted">Drawn by</dt><dd>its chart module, whose strip shows settings and data status</dd></>}
        {item.kind === "drawing" && <><dt className="text-muted">Computed at</dt><dd>{fmtDT(run.asOfTime, intraday)} (last completed bar)</dd></>}
      </dl>
      {r && (
        <div className="space-y-1 rounded border border-line/60 p-2 text-xs">
          <p className="font-medium">Latest run · {r.drawings} drawing(s)</p>
          {r.summary.filter(Boolean).map((s, i) => <p key={i} className="break-words font-mono text-[11px] text-muted">{s}</p>)}
          {r.overlays.map((o) => (
            <div key={o.id} className="space-y-0.5 border-t border-line/40 pt-1">
              <p className="text-muted">{o.methodology}</p>
              {o.evidence.slice(0, 6).map((e, i) => <p key={i} className="font-mono text-[11px]">{e.label}: {String(e.value)}{e.time ? ` · ${fmtDT(e.time, intraday)}` : ""}</p>)}
              {o.invalidation?.rule && <p className="text-[11px] text-muted">Invalidation: {o.invalidation.rule}</p>}
            </div>
          ))}
          {r.unavailable.map((u, i) => <p key={i} className="text-amber-500">Unavailable ({u.missing.join(", ")}): {u.reason}</p>)}
        </div>
      )}
    </div>
  );
}
