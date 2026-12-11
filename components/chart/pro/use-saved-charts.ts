"use client";

import { useCallback, useEffect, useState } from "react";
import { MAX_SAVED_CHARTS, checkSavedChart, nameTaken, type SavedChart } from "@/lib/xchart-pro/chart-grid";

const KEY = "txp.xpro.savedCharts.v1";
export type ChartStore = "account" | "browser";

function readLocal(): SavedChart[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x) => {
      const c = checkSavedChart(x);
      return c.ok ? [{ ...c.chart, modifiedAt: Number((x as { modifiedAt?: unknown }).modifiedAt) || 0 }] : [];
    }).slice(0, MAX_SAVED_CHARTS);
  } catch { return []; }
}
function writeLocal(list: SavedChart[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}
const byName = (a: SavedChart, b: SavedChart) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/**
 * The user's named saved charts. Saved to the account when the server store is available (migration 012); otherwise
 * kept in this browser only, and the UI says so. Every chart is validated before it is kept.
 */
export function useSavedCharts() {
  const [list, setList] = useState<SavedChart[]>([]);
  const [store, setStore] = useState<ChartStore>("browser");

  useEffect(() => {
    let cancelled = false;
    const local = readLocal();
    Promise.resolve().then(() => { if (!cancelled) setList(local.sort(byName)); });
    fetch("/api/charts/saved", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) return;
        const j = (await r.json()) as { charts?: unknown[] };
        const server = (j.charts ?? []).flatMap((x) => {
          const c = checkSavedChart(x);
          return c.ok ? [{ ...c.chart, modifiedAt: Number((x as { modifiedAt?: unknown }).modifiedAt) || 0 }] : [];
        });
        // Charts saved in this browser before the account store existed are uploaded once (skipping name clashes).
        const missing = local.filter((l) => !server.some((s) => s.id === l.id) && !nameTaken(server, l.name));
        for (const m of missing) await fetch("/api/charts/saved", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ chart: m }) }).catch(() => {});
        if (cancelled) return;
        const merged = [...server, ...missing].slice(0, MAX_SAVED_CHARTS).sort(byName);
        setList(merged);
        writeLocal(merged);
        setStore("account");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const save = useCallback(async (chart: Omit<SavedChart, "modifiedAt">): Promise<{ ok: boolean; error?: string }> => {
    const c = checkSavedChart(chart);
    if (!c.ok) return { ok: false, error: c.errors.join("; ") };
    if (nameTaken(list, c.chart.name, c.chart.id)) return { ok: false, error: `A saved chart named "${c.chart.name}" already exists` };
    const exists = list.some((s) => s.id === c.chart.id);
    if (!exists && list.length >= MAX_SAVED_CHARTS) return { ok: false, error: `At most ${MAX_SAVED_CHARTS} saved charts; delete one first` };
    let modifiedAt = Date.now();
    if (store === "account") {
      const r = await fetch("/api/charts/saved", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ chart: c.chart }) }).catch(() => null);
      const j = r ? ((await r.json().catch(() => ({}))) as { error?: string; errors?: string[]; modifiedAt?: number }) : {};
      if (!r || !r.ok) return { ok: false, error: j.errors?.join("; ") ?? j.error ?? "Could not reach the server; the chart was not saved." };
      modifiedAt = j.modifiedAt ?? modifiedAt;
    }
    const saved = { ...c.chart, modifiedAt };
    const next = (exists ? list.map((s) => (s.id === saved.id ? saved : s)) : [...list, saved]).sort(byName);
    setList(next);
    writeLocal(next);
    return { ok: true };
  }, [list, store]);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    if (store === "account") {
      const r = await fetch(`/api/charts/saved?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      if (!r || !r.ok) return false;
    }
    const next = list.filter((s) => s.id !== id);
    setList(next);
    writeLocal(next);
    return true;
  }, [list, store]);

  return { list, store, save, remove };
}
