"use client";

/**
 * Binds the single SDK drawing engine (DrawingManager) to the /charts ChartEngine (B.03.4) and keeps the
 * persisted v2 DrawingInstance list in sync. The legacy 5-tool /charts drawing engine is no longer used for
 * new drawings; its saved drawings are migrated on load (lib/xchart-pro/instance.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChartEngine, EngineLayer, InteractionDelegate } from "../engine";
import { fmtPrice } from "../engine";
import { DrawingManager } from "@/lib/xchart-sdk/drawings/manager";
import type { DrawingData, DrawingEvent, DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { EXTENSION_TOOL_IDS, PRO_TOOLS, REGISTERED_TOOL_IDS } from "@/lib/xchart-pro/registry";
import { readStyleTemplates } from "@/lib/xchart-pro/style-templates";
import { createDrawingHost, type HostBar } from "@/lib/xchart-pro/drawing-host";
import { fromDrawingData, toDrawingData, visibleOnTimeframe, type DrawingInstance, type InstanceContext } from "@/lib/xchart-pro/instance";
import { CLIPBOARD_KEY, boxZoomRange, fromClipboard, toClipboard, type BoxPoint } from "@/lib/xchart-pro/management";

export type DrawingsApi = {
  manager: DrawingManager | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumps whenever selection, history or the drawing list changes (for UI re-render). */
  version: number;
  selected: string | null;
  tool: string | null;
  setTool(id: string | null): void;
  magnet: boolean;
  setMagnet(v: boolean): void;
  stay: boolean;
  setStay(v: boolean): void;
  list(): DrawingData[];
  undo(): void;
  redo(): void;
  deleteSelected(): void;
  /** Removes every unlocked drawing (locked drawings are kept). */
  deleteAllUnlocked(): number;
  /** Adds generated drawings as one undo step; returns how many were added. */
  addAll(specs: DrawingSpec[]): number;
  /** Toggles lock on all drawings (one undo step). */
  lockAll(): void;
  hideAll(): void;
  allLocked: boolean;
  allHidden: boolean;
  /** Z-order (one undo step). */
  reorder(id: string, op: "front" | "back" | "forward" | "backward"): void;
  /** Shows/hides or locks/unlocks several drawings (a group) as one undo step. */
  setMany(ids: string[], patch: { visible?: boolean; locked?: boolean }): void;
  /** Removes several unlocked drawings as one undo step; returns how many were removed. */
  removeMany(ids: string[]): number;
  /** Copies drawings to the clipboard (this browser); returns how many were copied. */
  copy(ids: string[]): number;
  /** Pastes the clipboard onto this chart (one undo step); returns a message for the user. */
  paste(): string;
  /** Pastes and shows the result as a notice. */
  notifyPaste(): void;
  boxZoom: boolean;
  setBoxZoom(v: boolean): void;
};

/** Pastes carry over instance metadata (name, group, timeframes) through this callback. */
export type PasteMeta = { id: string; name?: string; group?: string; timeframes?: string[] };

const timeLabel = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");

export function useChartDrawings(o: {
  engineRef: React.MutableRefObject<ChartEngine | null>;
  mounted: boolean;
  bars: readonly HostBar[];
  timeframe: string;
  drawings: DrawingInstance[];
  onDrawings(next: DrawingInstance[]): void;
  ctx: InstanceContext;
  /** Changes when panes are added/removed (re-registers per-pane layers). */
  paneKey: string;
  onToolDone?(): void;
  /** Called after a paste with the metadata of the pasted drawings. */
  onPasted?(meta: PasteMeta[]): void;
  /** User-facing notices (copy/paste results). */
  notify?(msg: string): void;
  /** Analytical layers registered alongside the drawing layers (e.g. XVolume profiles). */
  extraLayers?: readonly EngineLayer[];
  /** Hides drawing layers and disables drawing interaction (price-based chart types have no time axis). */
  suspended?: boolean;
}): DrawingsApi {
  const mgr = useRef<DrawingManager | null>(null);
  const [version, setVersionRaw] = useState(0);
  const [manager, setManager] = useState<DrawingManager | null>(null);
  const [snap, setSnap] = useState<{ list: DrawingData[]; canUndo: boolean; canRedo: boolean }>({ list: [], canUndo: false, canRedo: false });
  /** Re-renders with a fresh snapshot of the engine state (called from events/effects only, never during render). */
  const setVersion = useCallback((f: (v: number) => number) => {
    const mm = mgr.current;
    setSnap(mm ? { list: mm.serialize(), canUndo: mm.canUndo(), canRedo: mm.canRedo() } : { list: [], canUndo: false, canRedo: false });
    setVersionRaw(f);
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setToolState] = useState<string | null>(null);
  const [magnet, setMagnetState] = useState(true);
  const [stay, setStay] = useState(false);
  const [boxZoom, setBoxZoomState] = useState(false);
  const boxRef = useRef<{ on: boolean; a: BoxPoint | null; b: BoxPoint | null }>({ on: false, a: null, b: null });
  const boxLayer = useMemo<EngineLayer>(() => ({
    pane: "main",
    z: "above",
    draw: (api) => {
      const { a, b } = boxRef.current;
      if (!a || !b) return;
      const x0 = api.xOfIndex(a.index), x1 = api.xOfIndex(b.index), y0 = api.yOfPrice(a.price), y1 = api.yOfPrice(b.price);
      const ctx = api.ctx;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = api.theme.select;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.9;
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = api.theme.select;
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.restore();
    },
  }), []);
  const live = useRef(o);
  const lastTool = useRef<string | null>(null);
  const justCreated = useRef(false);
  const activeTool = useRef<string | null>(null);
  const loading = useRef(false);
  const persisted = useRef<string>("");
  const stayRef = useRef(stay);
  useEffect(() => {
    live.current = o;
    stayRef.current = stay;
  });

  const persist = useCallback(() => {
    const m = mgr.current;
    if (!m || loading.current) return;
    const { drawings: prev, timeframe, ctx } = live.current;
    const byId = new Map(prev.map((d) => [d.id, d]));
    const next = m.serialize().map((d, i) => {
      const p = byId.get(d.id);
      const inst = fromDrawingData(d, i, ctx, p);
      // Drawings hidden only because of timeframe visibility keep their own visible flag.
      return p && !visibleOnTimeframe(p, timeframe) ? { ...inst, visible: p.visible, modifiedAt: p.modifiedAt } : inst;
    });
    persisted.current = JSON.stringify(next.map((d) => toDrawingData(d, timeframe)));
    live.current.onDrawings(next);
  }, []);

  const load = useCallback((list: DrawingInstance[], record = false) => {
    const m = mgr.current;
    if (!m) return;
    const tf = live.current.timeframe;
    const data = [...list].sort((a, b) => a.layerOrder - b.layerOrder).map((d) => toDrawingData(d, tf));
    const key = JSON.stringify(data);
    if (key === persisted.current) return;
    loading.current = true;
    try {
      m.load(data, record);
    } catch (e) {
      console.error("[XChart] saved drawings could not be loaded", e);
    }
    loading.current = false;
    persisted.current = key;
    setVersion((v) => v + 1);
  }, [setVersion]);

  // Create / bind / unbind with the chart engine.
  useEffect(() => {
    const engine = o.engineRef.current;
    if (!o.mounted || !engine) return;
    const onEvent = (e: DrawingEvent) => {
      if (e.type === "select") setSelected(e.id);
      // Only a drawing completed with an active tool counts as interactive creation (not undo/redo/duplicate/load).
      if (e.type === "create" && !loading.current && activeTool.current === e.drawing.type) {
        justCreated.current = true;
        // Saved style template for this tool applies to interactively created drawings (no extra undo step).
        const tpl = readStyleTemplates(REGISTERED_TOOL_IDS)[e.drawing.type];
        if (tpl) queueMicrotask(() => { try { mgr.current?.patch(e.drawing.id, { style: tpl }, false); } catch {} });
      }
      if (e.type === "tool") {
        const finished = justCreated.current;
        justCreated.current = false;
        activeTool.current = e.tool;
        if (e.tool) lastTool.current = e.tool;
        // Stay-in-drawing mode re-arms the tool only after a completed drawing (never after Esc/cancel).
        else if (finished && stayRef.current && lastTool.current) {
          const t = lastTool.current;
          queueMicrotask(() => mgr.current?.setTool(t));
          return;
        } else live.current.onToolDone?.();
        setToolState(e.tool);
      }
      if (e.type === "create" || e.type === "update" || e.type === "remove") persist();
      setVersion((v) => v + 1);
    };
    const host = createDrawingHost({ engine: () => o.engineRef.current, bars: () => live.current.bars, fmt: fmtPrice, timeLabel, emit: onEvent });
    const m = new DrawingManager(host);
    for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
    m.snap = magnet;
    mgr.current = m;
    setManager(m);
    persisted.current = "";
    load(live.current.drawings);
    m.onCopy = (id) => void copyIds([id]);
    m.onPaste = () => {
      const msg = pasteNow();
      if (msg) live.current.notify?.(msg);
      return true;
    };
    engine.setInteraction(withBoxZoom(m.delegate()));
    return () => {
      engine.setInteraction(null);
      engine.setLayers([]);
      m.destroy();
      if (mgr.current === m) mgr.current = null;
      setManager((x) => (x === m ? null : x));
      setSelected(null);
      setToolState(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- binds once per chart mount
  }, [o.mounted, o.engineRef]);

  // Per-pane layers (after the engine has laid out the panes).
  useEffect(() => {
    if (!o.mounted) return;
    const id = requestAnimationFrame(() => {
      const e = o.engineRef.current, m = mgr.current;
      if (!e || !m) return;
      if (o.suspended) { e.setLayers([...(o.extraLayers ?? [])]); return; }
      const panes = new Set([...e.getPanes().map((p) => p.id), ...m.paneIds()]);
      e.setLayers([...(o.extraLayers ?? []), ...[...panes].map((p) => m.layer(p)), boxLayer]);
    });
    return () => cancelAnimationFrame(id);
  }, [o.mounted, o.paneKey, o.engineRef, version, boxLayer, o.extraLayers, o.suspended]);

  // Drawing interaction is off while suspended (anchors are market times; a logical axis has none).
  useEffect(() => {
    const e = o.engineRef.current;
    if (!o.mounted || !e || !manager) return;
    if (o.suspended) { manager.setTool(null); e.setInteraction(null); }
    else e.setInteraction(withBoxZoom(manager.delegate()));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- withBoxZoom is stable per mount
  }, [o.suspended, o.mounted, manager]);

  // External changes (symbol switch, import, timeframe change) reload the engine.
  useEffect(() => {
    load(o.drawings);
  }, [o.drawings, o.timeframe, load]);

  /** Box zoom: while armed, a drag on the main pane draws a rectangle and zooms to it (bars and price). */
  function withBoxZoom(inner: InteractionDelegate): InteractionDelegate {
    const st = boxRef.current;
    const at = (p: { index: number; price: number | null }): BoxPoint | null => (p.price === null ? null : { index: p.index, price: p.price });
    return {
      ...inner,
      hover: (p) => (st.on ? "crosshair" : inner.hover?.(p) ?? null),
      down: (p) => {
        if (!st.on) return inner.down?.(p) ?? false;
        if (p.paneId !== "main") return true;
        st.a = at(p);
        st.b = st.a;
        return true;
      },
      move: (p) => {
        if (!st.on) return inner.move?.(p);
        if (st.a && p.paneId === "main") {
          st.b = at(p) ?? st.b;
          o.engineRef.current?.requestRedraw();
        }
      },
      up: (p) => {
        if (!st.on) return inner.up?.(p);
        const a = st.a, b = (p.paneId === "main" ? at(p) : null) ?? st.b;
        st.a = st.b = null;
        const r = a && b ? boxZoomRange(a, b) : null;
        const e = o.engineRef.current;
        if (r && e) {
          e.setViewRange(r.from, r.to);
          e.setScale({ range: [r.lo, r.hi], auto: false });
        }
        st.on = false;
        setBoxZoomState(false);
        e?.requestRedraw();
      },
      key: (ev) => {
        if (st.on && ev.key === "Escape") {
          st.on = false;
          st.a = st.b = null;
          setBoxZoomState(false);
          return true;
        }
        return inner.key?.(ev) ?? false;
      },
    };
  }

  function copyIds(ids: string[]): number {
    const mm = mgr.current;
    if (!mm) return 0;
    const items = mm.serialize().filter((d) => ids.includes(d.id));
    if (!items.length) return 0;
    const clip = toClipboard(items, live.current.drawings, live.current.ctx.instrument);
    try {
      localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clip));
    } catch {
      live.current.notify?.("Copy failed: browser storage is unavailable");
      return 0;
    }
    live.current.notify?.(`Copied ${items.length} drawing(s)`);
    return items.length;
  }
  function pasteNow(): string {
    const mm = mgr.current;
    if (!mm) return "";
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(CLIPBOARD_KEY);
    } catch {}
    if (!raw) return "Nothing to paste";
    const stamp = Date.now().toString(36);
    const r = fromClipboard(raw, live.current.ctx.instrument, (k) => `paste-${stamp}-${k + 1}`);
    if ("error" in r) return `Paste refused: ${r.error}`;
    const cur = mm.serialize();
    const room = Math.max(0, 500 - cur.length);
    const specs = r.specs.slice(0, room);
    if (!specs.length) return room ? "Nothing to paste" : "Paste refused: 500-drawing limit";
    try {
      bulk((x) => x.load([...cur, ...specs], true));
    } catch (e) {
      console.error("[XChart] paste rejected", e);
      return "Paste refused: invalid drawings";
    }
    live.current.onPasted?.(specs.map((sp, k) => ({ id: sp.id!, ...r.meta[k] })));
    mm.select(specs[specs.length - 1].id!);
    const skipped = r.rejected + (r.specs.length - specs.length);
    return `Pasted ${specs.length} drawing(s)${skipped ? `, skipped ${skipped}` : ""}${r.warning ? ` · ${r.warning}` : ""}`;
  }

  /** Applies a bulk change as ONE undo step and ONE persistence write. */
  const bulk = (fn: (mm: DrawingManager) => void) => {
    const mm = mgr.current;
    if (!mm) return;
    loading.current = true;
    try {
      fn(mm);
    } finally {
      loading.current = false;
    }
    persist();
    setVersion((v) => v + 1);
  };
  const all = snap.list;
  const api: DrawingsApi = {
    manager,
    canUndo: snap.canUndo,
    canRedo: snap.canRedo,
    version,
    selected,
    tool,
    setTool: (id) => {
      try {
        mgr.current?.setTool(id);
        setToolState(id);
      } catch (e) {
        console.error(e);
      }
    },
    magnet,
    setMagnet: (v) => {
      setMagnetState(v);
      if (mgr.current) mgr.current.snap = v;
    },
    stay,
    setStay,
    list: () => all,
    undo: () => void mgr.current?.undo(),
    redo: () => void mgr.current?.redo(),
    deleteSelected: () => {
      const mm = mgr.current;
      if (!mm?.selected) return;
      const d = mm.dataOf(mm.selected);
      if (!d.locked) mm.remove(d.id);
    },
    deleteAllUnlocked: () => {
      const mm = mgr.current;
      if (!mm) return 0;
      const cur = mm.serialize();
      const keep = cur.filter((d) => d.locked);
      if (keep.length === cur.length) return 0;
      bulk((x) => x.load(keep, true));
      return cur.length - keep.length;
    },
    addAll: (specs) => {
      const mm = mgr.current;
      if (!mm || !specs.length) return 0;
      const cur = mm.serialize();
      const room = Math.max(0, 500 - cur.length);
      const add = specs.slice(0, room);
      try {
        bulk((x) => x.load([...cur, ...add], true));
      } catch (e) {
        console.error("[XChart] generated drawings rejected", e);
        return 0;
      }
      return add.length;
    },
    lockAll: () => {
      const mm = mgr.current;
      if (!mm) return;
      const cur = mm.serialize();
      if (!cur.length) return;
      const v = !cur.every((d) => d.locked);
      bulk((x) => x.load(cur.map((d) => ({ ...d, locked: v })), true));
    },
    hideAll: () => {
      const mm = mgr.current;
      if (!mm) return;
      const cur = mm.serialize();
      if (!cur.length) return;
      const v = cur.every((d) => !d.visible);
      if (!v && mm.selected) mm.select(null);
      bulk((x) => x.load(cur.map((d) => ({ ...d, visible: v })), true));
    },
    allLocked: all.length > 0 && all.every((d) => d.locked),
    allHidden: all.length > 0 && all.every((d) => !d.visible),
    reorder: (id, op) => void mgr.current?.reorder(id, op),
    setMany: (ids, patch) => {
      const mm = mgr.current;
      if (!mm || !ids.length) return;
      const cur = mm.serialize();
      if (patch.visible === false && mm.selected && ids.includes(mm.selected)) mm.select(null);
      bulk((x) => x.load(cur.map((d) => (ids.includes(d.id) ? { ...d, ...patch } : d)), true));
    },
    removeMany: (ids) => {
      const mm = mgr.current;
      if (!mm) return 0;
      const cur = mm.serialize();
      const keep = cur.filter((d) => !ids.includes(d.id) || d.locked);
      if (keep.length === cur.length) return 0;
      bulk((x) => x.load(keep, true));
      return cur.length - keep.length;
    },
    copy: (ids) => copyIds(ids),
    paste: () => pasteNow(),
    notifyPaste: () => {
      const msg = pasteNow();
      if (msg) live.current.notify?.(msg);
    },
    boxZoom,
    setBoxZoom: (v) => {
      boxRef.current = { on: v, a: null, b: null };
      setBoxZoomState(v);
      if (v) mgr.current?.setTool(null);
    },
  };
  return api;
}
