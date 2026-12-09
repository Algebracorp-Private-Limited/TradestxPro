"use client";

/**
 * Cross-device drawing sync for /charts (Phase 4.1B.16).
 * - The browser copy (localStorage layout) stays the working copy and the offline fallback.
 * - Signed-in users with the server store available: changes are pushed (debounced), with per-drawing versions;
 *   a 409 is merged (last writer wins per drawing) and retried; reads are incremental (`since`).
 * - Other tabs are told through a BroadcastChannel and fetch the changes; returning to the tab or coming back online
 *   fetches and pushes again.
 * - Signed-out users, or a server without migration 010, stay local-only without errors.
 */
import { useEffect, useRef, useState } from "react";
import type { DrawingInstance, InstanceContext } from "@/lib/xchart-pro/instance";
import { afterWrite, emptyMeta, mergeRemote, pendingOps, readMeta, type Change, type SyncMeta } from "@/lib/xchart-pro/sync";

export type SyncStatus = "local" | "syncing" | "synced" | "offline" | "error";
const CHANNEL = "txp.xpro.drawings";
const metaKey = (chart: string) => `txp.xpro.sync.${chart}`;
const PUSH_DEBOUNCE_MS = 800;
const FOCUS_THROTTLE_MS = 5000;

export function useDrawingSync(o: { chart: string; ready: boolean; drawings: DrawingInstance[]; setDrawings(f: (cur: DrawingInstance[]) => DrawingInstance[]): void; ctx: InstanceContext }): { status: SyncStatus; lastSync: number | null } {
  const [status, setStatus] = useState<SyncStatus>("local");
  const [lastSync, setLastSync] = useState<number | null>(null);
  const live = useRef(o);
  const meta = useRef<SyncMeta>(emptyMeta());
  const enabled = useRef(false);
  const busy = useRef(false);
  const again = useRef(false);
  const lastPull = useRef(0);
  const chan = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    live.current = o;
  });

  const saveMeta = (chart: string, m: SyncMeta) => {
    meta.current = m;
    try {
      localStorage.setItem(metaKey(chart), JSON.stringify(m));
    } catch {}
  };
  const apply = (chart: string, changes: Change[], revision: number, full: boolean) => {
    const { drawings, ctx } = live.current;
    const r = mergeRemote(drawings, meta.current, changes, { revision, full, ctx });
    saveMeta(chart, r.meta);
    if (r.changed) live.current.setDrawings(() => r.list);
    return r;
  };

  /** Fetches changes since the last seen revision. Returns false when sync is not available for this user. */
  const pull = async (chart: string): Promise<boolean> => {
    const since = meta.current.revision > 0 && Object.keys(meta.current.versions).length ? `&since=${meta.current.revision}` : "";
    let res: Response;
    try {
      res = await fetch(`/api/charts/drawings?chart=${encodeURIComponent(chart)}${since}`, { cache: "no-store" });
    } catch {
      setStatus("offline");
      return true;
    }
    if (res.status === 401 || res.status === 503) {
      enabled.current = false;
      setStatus("local");
      return false;
    }
    if (!res.ok) {
      setStatus("error");
      return true;
    }
    const j = (await res.json()) as { revision: number; full: boolean; changes: Change[] };
    if (live.current.chart !== chart) return true;
    apply(chart, j.changes, j.revision, j.full);
    lastPull.current = Date.now();
    return true;
  };

  /** Pushes pending changes; merges and retries on conflicts (at most three rounds). */
  const push = async (chart: string) => {
    if (!enabled.current) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      for (let round = 0; round < 3; round++) {
        const ops = pendingOps(live.current.drawings, meta.current);
        if (!ops.length) {
          setStatus("synced");
          setLastSync(Date.now());
          break;
        }
        setStatus("syncing");
        let res: Response;
        try {
          res = await fetch("/api/charts/drawings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ chart, ops }) });
        } catch {
          setStatus("offline");
          return;
        }
        if (live.current.chart !== chart) return;
        if (res.status === 409) {
          const j = (await res.json()) as { revision: number; conflicts: Change[] };
          apply(chart, j.conflicts, meta.current.revision, false);
          continue;
        }
        if (res.status === 401 || res.status === 503) {
          enabled.current = false;
          setStatus("local");
          return;
        }
        if (!res.ok) {
          setStatus("error");
          return;
        }
        const j = (await res.json()) as { revision: number; versions: Record<string, number> };
        saveMeta(chart, afterWrite(meta.current, ops, j.revision, j.versions));
        chan.current?.postMessage({ chart, revision: j.revision });
      }
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        void push(chart);
      }
    }
  };

  // Start (and restart on symbol change): load metadata, pull, then push anything made offline or before sign-in.
  useEffect(() => {
    if (!o.ready) return;
    const chart = o.chart;
    let stop = false;
    try {
      meta.current = readMeta(localStorage.getItem(metaKey(chart)));
    } catch {
      meta.current = emptyMeta();
    }
    enabled.current = true;
    void (async () => {
      const ok = await pull(chart);
      if (!stop && ok) await push(chart);
    })();
    try {
      chan.current = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;
      if (chan.current) chan.current.onmessage = (e) => { if (enabled.current && e.data?.chart === chart && e.data.revision > meta.current.revision) void pull(chart); };
    } catch {
      chan.current = null;
    }
    const refresh = () => {
      if (!enabled.current || document.visibilityState === "hidden" || Date.now() - lastPull.current < FOCUS_THROTTLE_MS) return;
      void pull(chart).then((ok) => (ok ? push(chart) : undefined));
    };
    const online = () => {
      if (enabled.current) void pull(chart).then((ok) => (ok ? push(chart) : undefined));
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", online);
    return () => {
      stop = true;
      enabled.current = false;
      chan.current?.close();
      chan.current = null;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", online);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restarts per chart
  }, [o.chart, o.ready]);

  // Debounced push on local changes.
  useEffect(() => {
    if (!o.ready || !enabled.current) return;
    const chart = o.chart;
    const t = setTimeout(() => void push(chart), PUSH_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- push reads the latest drawings through `live`
  }, [o.drawings, o.ready, o.chart]);

  return { status, lastSync };
}
