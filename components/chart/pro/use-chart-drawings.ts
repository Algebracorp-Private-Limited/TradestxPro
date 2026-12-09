"use client";

/**
 * Binds the single SDK drawing engine (DrawingManager) to the /charts ChartEngine (B.03.4) and keeps the
 * persisted v2 DrawingInstance list in sync. The legacy 5-tool /charts drawing engine is no longer used for
 * new drawings; its saved drawings are migrated on load (lib/xchart-pro/instance.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChartEngine } from "../engine";
import { fmtPrice } from "../engine";
import { DrawingManager } from "@/lib/xchart-sdk/drawings/manager";
import type { DrawingData, DrawingEvent, DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { EXTENSION_TOOL_IDS, PRO_TOOLS, REGISTERED_TOOL_IDS } from "@/lib/xchart-pro/registry";
import { readStyleTemplates } from "@/lib/xchart-pro/style-templates";
import { createDrawingHost, type HostBar } from "@/lib/xchart-pro/drawing-host";
import { fromDrawingData, toDrawingData, visibleOnTimeframe, type DrawingInstance, type InstanceContext } from "@/lib/xchart-pro/instance";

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
};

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
    engine.setInteraction(m.delegate());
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
      const panes = new Set([...e.getPanes().map((p) => p.id), ...m.paneIds()]);
      e.setLayers([...panes].map((p) => m.layer(p)));
    });
    return () => cancelAnimationFrame(id);
  }, [o.mounted, o.paneKey, o.engineRef, version]);

  // External changes (symbol switch, import, timeframe change) reload the engine.
  useEffect(() => {
    load(o.drawings);
  }, [o.drawings, o.timeframe, load]);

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
  };
  return api;
}
