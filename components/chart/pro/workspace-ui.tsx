"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { MODULE_COLORS, tint } from "@/lib/xchart-pro/tokens";
import {
  ADVANCED_STUDIES, BOTTOM_PANEL, DRAWING_CONTROLS, DRAWING_GROUPS, PATTERN_CATEGORIES, QUICK_TOOLBAR, RIGHT_PANEL, STRATEGY_CATEGORIES, TOOL_SHORTCUTS, TOP_MENUS,
  quickStatus, sanitizeQuickPrefs, slotStatus, type Availability, type MenuItem, type TopMenu, type WorkspaceAction,
} from "@/lib/xchart-pro/workspace";
import { usesForStudy } from "@/lib/xchart-pro/competitive-audit";
import { readinessLine } from "@/lib/xchart-pro/study-readiness";
import { ToolIcon } from "./icons";
import { railMenuPosition, type MenuPosition } from "@/lib/xchart-pro/popover-position";

export function PlannedBadge({ a }: { a: Availability }) {
  if (a.status !== "planned") return null;
  return <span className="ml-auto shrink-0 rounded bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-medium text-muted" title={a.reason}>Planned · {a.package}</span>;
}

/** Closes a popover on outside click and Escape. */
function usePopover(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);
  return ref;
}

function ItemRow({ item, onAction }: { item: MenuItem; onAction: (a: WorkspaceAction) => void }) {
  const base = "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs";
  if (item.status === "planned") {
    return (
      <div className={`${base} cursor-default text-muted`} aria-disabled="true">
        <span>{item.label}</span>
        <PlannedBadge a={item} />
      </div>
    );
  }
  if (item.href) return <Link href={item.href} className={`${base} hover:bg-white/[0.06]`}>{item.label}<span className="ml-auto text-[10px] text-muted">open ↗</span></Link>;
  return <button onClick={() => item.action && onAction(item.action)} className={`${base} hover:bg-white/[0.06]`}>{item.label}</button>;
}

/** Extra content for menus whose entries are computed (taxonomies) rather than actions. */
function MenuExtra({ menu, onAction }: { menu: TopMenu; onAction: (a: WorkspaceAction) => void }) {
  if (menu.id === "strategies") {
    return (
      <div className="border-t border-line p-2">
        <p className="px-1 pb-1 text-[10px] uppercase tracking-wider text-muted">Strategy categories</p>
        <div className="flex flex-wrap gap-1">{STRATEGY_CATEGORIES.map((c) => <span key={c} className="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-muted">{c}</span>)}</div>
      </div>
    );
  }
  if (menu.id === "patterns") {
    return (
      <div className="border-t border-line p-1">
        {PATTERN_CATEGORIES.map((p) => <ItemRow key={p.id} item={p} onAction={onAction} />)}
      </div>
    );
  }
  if (menu.id === "advanced-studies") {
    return (
      <div className="p-1">
        {ADVANCED_STUDIES.map((s) => {
          const uses = usesForStudy(s.id).filter((u) => u.action !== s.id);
          const ready = s.status === "planned" ? readinessLine(s.id) : null;
          return (
            <div key={s.id} className="rounded-md px-2.5 py-1.5">
              {s.status === "active" ? (
                <button onClick={() => s.action && onAction(s.action)} className="flex w-full items-center gap-2 rounded text-left text-xs hover:bg-white/[0.06]">
                  <span className="h-2 w-2 rounded-full" style={{ background: MODULE_COLORS[s.module] }} aria-hidden />
                  {s.label}
                  <span className="ml-auto shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">On chart</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs text-muted" aria-disabled="true">
                  <span className="h-2 w-2 rounded-full" style={{ background: MODULE_COLORS[s.module] }} aria-hidden />
                  {s.label}
                  <PlannedBadge a={s} />
                </div>
              )}
              {ready && <div className="mt-0.5 pl-4 text-[10px] text-muted" data-testid={`readiness-${s.id}`}>Readiness: {ready}</div>}
              {uses.length > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-1 pl-4 text-[10px]">
                  <span className="text-muted">Available now:</span>
                  {uses.map((u) =>
                    u.href ? (
                      <Link key={u.href} href={u.href} className="rounded bg-white/[0.06] px-1.5 py-0.5 text-soft hover:text-white">{u.label} ↗</Link>
                    ) : (
                      <button key={u.action} onClick={() => u.action && onAction(u.action)} className="rounded bg-white/[0.06] px-1.5 py-0.5 text-soft hover:text-white">{u.label}</button>
                    ),
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  return null;
}

/** The 22-menu strip (B.02.2). Direct actions run on click; others open a popover. */
export function TopMenuBar({ onAction }: { onAction: (a: WorkspaceAction, menuId: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  // Popovers are fixed-position at their button; near the right edge they are pulled left to stay on screen.
  const [left, setLeft] = useState<number | undefined>(undefined);
  const ref = usePopover(open !== null, () => setOpen(null));
  return (
    <nav aria-label="XChart PRO menus" ref={ref} className="relative flex items-center gap-1 overflow-x-auto border-b border-line bg-panel px-2 py-1 [&>*]:shrink-0">
      <span className="mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white" style={{ background: MODULE_COLORS["XChart PRO"] }}>XChart PRO</span>
      {TOP_MENUS.map((m) => {
        const color = MODULE_COLORS[m.module];
        const hasPopover = m.items.length > 0 || m.status === "planned" || ["strategies", "patterns", "advanced-studies"].includes(m.id);
        const direct = m.status === "active" && !hasPopover;
        const onClick = (e: React.MouseEvent<HTMLButtonElement>) => {
          const r = e.currentTarget.getBoundingClientRect();
          setLeft(window.innerWidth >= 640 ? Math.max(8, Math.min(r.left, window.innerWidth - 328)) : undefined);
          if (direct && m.action) onAction(m.action, m.id);
          else if (m.status === "active" && m.href && !m.items.length) window.location.assign(m.href);
          else setOpen(open === m.id ? null : m.id);
        };
        return (
          <div key={m.id} className="relative">
            <button
              onClick={onClick}
              aria-haspopup={hasPopover ? "menu" : undefined}
              aria-expanded={hasPopover ? open === m.id : undefined}
              title={m.status === "planned" ? `${m.label} — planned (${m.package}): ${m.reason}` : m.label}
              className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium ${m.status === "planned" ? "text-muted" : "text-soft hover:text-white"}`}
              style={{ background: open === m.id ? tint(color, 0.18) : m.status === "planned" ? "transparent" : tint(color, 0.08) }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: m.status === "planned" ? "#94A3B8" : color }} aria-hidden />
              {m.label}
            </button>
            {open === m.id && (
              <div role="menu" aria-label={m.label} style={{ left }} className="fixed z-40 mt-1 max-h-[80vh] w-80 max-w-[90vw] overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl max-sm:inset-x-2 max-sm:top-14 max-sm:w-auto max-sm:max-w-none">
                <div className="flex items-center gap-2 border-b border-line px-3 py-2" style={{ background: tint(color, 0.1) }}>
                  <span className="text-xs font-semibold">{m.label}</span>
                  <span className="text-[10px] text-muted">{m.module}</span>
                  <PlannedBadge a={m} />
                </div>
                {m.status === "planned" && <p className="px-3 py-2 text-[11px] text-muted">{m.reason}. No data is shown until the capability is implemented and validated.</p>}
                {m.items.length > 0 && <div className="p-1">{m.items.map((it) => <ItemRow key={it.id} item={it} onAction={(a) => { setOpen(null); onAction(a, m.id); }} />)}</div>}
                <MenuExtra menu={m} onAction={(a) => { setOpen(null); onAction(a, m.id); }} />
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

export type DrawingControlState = {
  registered: ReadonlySet<string>;
  tool: string;
  setTool(id: string): void;
  /** Controls the backend implements (others render as planned). */
  supports: Partial<Record<(typeof DRAWING_CONTROLS)[number]["id"], boolean>>;
  pressed: Partial<Record<string, boolean>>;
  run(control: (typeof DRAWING_CONTROLS)[number]["id"]): void;
};

/** Left drawing toolbar (B.02.7): 24 expandable groups plus the drawing controls. */
export function DrawingRail({ s }: { s: DrawingControlState }) {
  const [open, setOpen] = useState<string | null>(null);
  const [pos, setPos] = useState<MenuPosition | null>(null);
  const [last, setLast] = useState<Record<string, string>>({});
  const ref = usePopover(open !== null, () => setOpen(null));
  const anchor = useRef<HTMLButtonElement | null>(null);
  // The menu is placed from its button's on-screen position: it follows the button when the rail or page scrolls or
  // the window resizes, and closes once the button has scrolled out of the rail.
  useEffect(() => {
    if (open === null) return;
    const place = (e: Event) => {
      const t = e.target;
      if (t instanceof Node && t !== ref.current && ref.current?.contains(t)) return; // scrolling inside the menu
      const b = anchor.current, rail = ref.current;
      if (!b || !rail) return;
      const r = b.getBoundingClientRect(), box = rail.getBoundingClientRect();
      if (r.bottom < box.top || r.top > box.bottom) return setOpen(null);
      setPos(railMenuPosition(r, { width: window.innerWidth, height: window.innerHeight }));
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, ref]);
  const toggle = (id: string, e: React.MouseEvent<HTMLButtonElement>) => {
    if (open === id) return setOpen(null);
    anchor.current = e.currentTarget;
    setPos(railMenuPosition(e.currentTarget.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }));
    setOpen(id);
  };
  return (
    <div ref={ref} role="toolbar" aria-label="Drawing tools" aria-orientation="vertical" className="relative flex w-10 shrink-0 flex-col items-center gap-0.5 overflow-y-auto overflow-x-visible border-r border-line bg-panel py-1.5">
      {DRAWING_GROUPS.map((g) => {
        const color = MODULE_COLORS[g.module];
        const active = g.tools.filter((x) => slotStatus(x, s.registered).status === "active");
        const shown = last[g.id] && active.some((x) => x.tool === last[g.id]) ? last[g.id] : active[0]?.tool;
        const selected = g.tools.some((x) => x.tool === s.tool) || (g.id === "cursor" && s.tool === "cursor");
        return (
          <div key={g.id} className="relative">
            <button
              title={`${g.label}${active.length ? "" : " — planned"}`}
              aria-label={g.label}
              aria-haspopup="menu"
              aria-expanded={open === g.id}
              aria-pressed={selected}
              onClick={(e) => (g.id === "cursor" ? s.setTool("cursor") : toggle(g.id, e))}
              className={`grid h-8 w-8 place-items-center rounded-md ${active.length ? "" : "opacity-40"}`}
              style={{ background: selected ? tint(color, 0.22) : undefined, color: selected ? color : undefined }}
            >
              <ToolIcon id={g.id === "cursor" ? "cursor" : shown ?? g.id} />
            </button>
            {open === g.id && pos && (
              <div role="menu" aria-label={g.label} style={pos} className="fixed z-40 w-72 overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-1 shadow-2xl">
                <p className="px-2 py-1 text-[10px] uppercase tracking-wider" style={{ color }}>{g.label}</p>
                {g.reason && <p className="px-2 pb-1 text-[10px] text-muted">{g.reason}</p>}
                {g.tools.map((x) => {
                  const st = slotStatus(x, s.registered);
                  const sc = TOOL_SHORTCUTS[x.tool];
                  return st.status === "active" ? (
                    <button key={x.tool} role="menuitemradio" aria-checked={s.tool === x.tool} onClick={() => { s.setTool(x.tool); setLast((l) => ({ ...l, [g.id]: x.tool })); setOpen(null); }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/[0.06]" style={{ background: s.tool === x.tool ? tint(color, 0.15) : undefined }}>
                      <ToolIcon id={x.tool} color={color} />
                      {x.label}
                      {sc && <kbd className="ml-auto font-mono text-[10px] text-muted">{sc}</kbd>}
                    </button>
                  ) : (
                    <div key={x.tool} className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted" aria-disabled="true">
                      <ToolIcon id={x.tool} />
                      {x.label}
                      <PlannedBadge a={st} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <span className="my-1 h-px w-6 shrink-0 bg-line" aria-hidden />
      {DRAWING_CONTROLS.map((c) => {
        const ok = !("planned" in c) && s.supports[c.id];
        return (
          <button key={c.id} title={`${c.label}${c.shortcut ? ` (${c.shortcut})` : ""}${ok ? "" : " — planned"}`} aria-label={c.label} aria-pressed={s.pressed[c.id]} disabled={!ok} onClick={() => s.run(c.id)}
            className="grid h-7 w-8 shrink-0 place-items-center rounded-md text-soft hover:bg-white/5 hover:text-white disabled:opacity-30"
            style={{ background: s.pressed[c.id] ? tint(MODULE_COLORS.XDraw, 0.22) : undefined, color: s.pressed[c.id] ? MODULE_COLORS.XDraw : undefined }}>
            <ToolIcon id={c.id} size={14} />
          </button>
        );
      })}
    </div>
  );
}

const QUICK_KEY = "txp.xpro.quick";

/** Quick analytical toolbar (B.02.8): customisable order/visibility; only backed entries are actionable. */
export function QuickToolbar({ registered, overlays, onToggle, activeIds }: { registered: ReadonlySet<string>; overlays?: ReadonlySet<string>; onToggle(id: string): void; activeIds: ReadonlySet<string> }) {
  const [prefs, setPrefs] = useState(() => sanitizeQuickPrefs(null));
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    let raw: unknown = null;
    try { raw = JSON.parse(localStorage.getItem(QUICK_KEY) ?? "null"); } catch {}
    Promise.resolve().then(() => setPrefs(sanitizeQuickPrefs(raw)));
  }, []);
  const save = (p: { order: string[]; hidden: string[] }) => {
    setPrefs(p);
    try { localStorage.setItem(QUICK_KEY, JSON.stringify(p)); } catch {}
  };
  const byId = Object.fromEntries(QUICK_TOOLBAR.map((i) => [i.id, i]));
  const move = (id: string, d: number) => {
    const o = [...prefs.order];
    const i = o.indexOf(id), j = i + d;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    save({ ...prefs, order: o });
  };
  return (
    <div role="toolbar" aria-label="Quick analytical toolbar" className="flex items-center gap-1 overflow-x-auto border-t border-line bg-panel px-2 py-1 [&>*]:shrink-0">
      {prefs.order.filter((id) => !prefs.hidden.includes(id)).map((id) => {
        const it = byId[id];
        const st = quickStatus(it, registered, overlays);
        const color = MODULE_COLORS[it.module];
        const on = activeIds.has(id);
        return (
          <button key={id} disabled={st.status !== "active"} aria-pressed={st.status === "active" ? on : undefined} onClick={() => onToggle(id)}
            title={st.status === "active" ? it.label : `${it.label} — planned (${st.package}): ${st.reason}`}
            className="h-6 rounded-md border px-2 text-[10px] font-medium disabled:cursor-not-allowed"
            style={{ borderColor: st.status === "active" ? tint(color, 0.5) : "transparent", background: on ? tint(color, 0.25) : st.status === "active" ? tint(color, 0.08) : "transparent", color: st.status === "active" ? undefined : "#94A3B8" }}>
            {it.label}
          </button>
        );
      })}
      <button onClick={() => setEdit((v) => !v)} aria-expanded={edit} className="ml-1 h-6 rounded-md px-2 text-[10px] text-muted hover:bg-white/5">Customise</button>
      {edit && (
        <div role="dialog" aria-label="Customise quick toolbar" className="fixed bottom-12 left-1/2 z-40 max-h-[50vh] w-80 -translate-x-1/2 overflow-auto rounded-xl border border-line bg-panel p-2 shadow-2xl">
          <div className="mb-1 flex items-center justify-between"><p className="text-xs font-semibold">Quick toolbar</p><button onClick={() => save(sanitizeQuickPrefs(null))} className="text-[10px] text-muted hover:text-white">Reset</button></div>
          {prefs.order.map((id) => (
            <div key={id} className="flex items-center gap-1 py-0.5 text-xs">
              <input type="checkbox" aria-label={`Show ${byId[id].label}`} checked={!prefs.hidden.includes(id)} onChange={(e) => save({ ...prefs, hidden: e.target.checked ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id] })} />
              <span className="flex-1">{byId[id].label}</span>
              <button aria-label={`Move ${byId[id].label} left`} onClick={() => move(id, -1)} className="px-1 text-muted hover:text-white">↑</button>
              <button aria-label={`Move ${byId[id].label} right`} onClick={() => move(id, 1)} className="px-1 text-muted hover:text-white">↓</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Right-side analytical panel (B.02.9): grouped tabs; `render` supplies content for the active built-in sections. */
export function SidePanel({ render, onClose, tab, setTab }: { render: (id: string) => ReactNode | null; onClose(): void; tab: string; setTab(id: string): void }) {
  const [width, setWidth] = useState(300);
  const drag = useRef<{ x: number; w: number } | null>(null);
  useEffect(() => {
    let w = 300;
    try { w = Number(localStorage.getItem("txp.xpro.panelw")) || 300; } catch {}
    Promise.resolve().then(() => setWidth(Math.min(520, Math.max(240, w))));
  }, []);
  const item = RIGHT_PANEL.find((x) => x.id === tab)!;
  return (
    <aside aria-label="Analytical panel" className="relative hidden min-h-0 shrink-0 flex-col border-l border-line bg-panel md:flex" style={{ width }}>
      <div
        role="separator" aria-orientation="vertical" aria-label="Resize panel" tabIndex={0}
        onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const w = Math.min(520, Math.max(240, width + (e.key === "ArrowLeft" ? 16 : -16))); setWidth(w); try { localStorage.setItem("txp.xpro.panelw", String(w)); } catch {} } }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, w: width }; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (drag.current) setWidth(Math.min(520, Math.max(240, drag.current.w - (e.clientX - drag.current.x)))); }}
        onPointerUp={() => { drag.current = null; try { localStorage.setItem("txp.xpro.panelw", String(width)); } catch {} }}
        className="absolute -left-1 top-0 z-10 h-full w-2 cursor-col-resize"
      />
      <div className="flex items-center gap-2 border-b border-line px-2 py-1.5">
        <label className="sr-only" htmlFor="xpro-panel-tab">Panel section</label>
        <select id="xpro-panel-tab" value={tab} onChange={(e) => setTab(e.target.value)} className="h-7 flex-1 rounded-md border border-line bg-ink px-1.5 text-xs">
          <optgroup label="Chart">{RIGHT_PANEL.filter((x) => ["instrument", "object-tree", "properties", "data-window"].includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>
          <optgroup label="Intelligence">{RIGHT_PANEL.filter((x) => !["instrument", "object-tree", "properties", "data-window"].includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.label}{x.status === "planned" ? " (planned)" : ""}</option>)}</optgroup>
        </select>
        <button onClick={onClose} aria-label="Collapse panel" className="h-7 w-7 rounded-md text-muted hover:bg-white/5">›</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2 text-xs">
        {item.status === "planned" ? (
          <div className="rounded-lg border border-dashed border-line p-3 text-muted"><p className="font-medium text-soft">{item.label}</p><p className="mt-1">Planned · {item.package}. {item.reason}.</p><p className="mt-1">No data is shown for planned capabilities.</p></div>
        ) : item.href ? (
          <Link href={item.href} className="block rounded-lg border border-line p-3 hover:bg-white/[0.04]">{item.label} <span className="text-muted">— open ↗</span></Link>
        ) : (
          render(tab)
        )}
      </div>
    </aside>
  );
}

/** Bottom workspace panel (B.02.10). */
export function BottomPanel({ onClose, onAction }: { onClose(): void; onAction?(a: string): void }) {
  const [tab, setTab] = useState(BOTTOM_PANEL[0].id);
  const item = BOTTOM_PANEL.find((x) => x.id === tab)!;
  return (
    <section aria-label="Workspace panel" className="flex h-40 shrink-0 flex-col border-t border-line bg-panel">
      <div role="tablist" className="flex items-center gap-0.5 overflow-x-auto border-b border-line px-1 [&>*]:shrink-0">
        {BOTTOM_PANEL.map((x) => (
          <button key={x.id} role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)} className={`h-7 rounded-t-md px-2 text-[11px] ${tab === x.id ? "bg-ink font-medium text-white" : x.status === "planned" ? "text-muted" : "text-soft hover:text-white"}`}>{x.label}</button>
        ))}
        <button onClick={onClose} aria-label="Collapse workspace panel" className="ml-auto h-7 w-7 text-muted hover:text-white">⌄</button>
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-auto p-3 text-xs">
        {item.status === "planned" ? (
          <p className="text-muted">{item.label}: planned · {item.package}. {item.reason}. No data is shown for planned capabilities.</p>
        ) : item.href ? (
          <Link href={item.href} className="inline-block rounded-md border border-line px-3 py-1.5 hover:bg-white/[0.04]">Open {item.label} ↗</Link>
        ) : item.action && onAction ? (
          <button onClick={() => onAction(item.action!)} className="rounded-md border border-line px-3 py-1.5 hover:bg-white/[0.04]">Open {item.label}</button>
        ) : null}
      </div>
    </section>
  );
}
