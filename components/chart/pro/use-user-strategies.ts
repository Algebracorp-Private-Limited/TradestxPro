"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { MAX_USER_STRATEGIES, checkUserStrategy } from "@/lib/xchart-pro/strategy/builder";
import type { StrategySpec } from "@/lib/xchart-pro/strategy/spec";

const KEY = "txp.xpro.userStrategies.v1";
export type StrategyStore = "account" | "browser";

function readLocal(): StrategySpec[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x) => { const c = checkUserStrategy(x); return c.ok ? [c.spec] : []; }).slice(0, MAX_USER_STRATEGIES);
  } catch { return []; }
}
function writeLocal(list: StrategySpec[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}

/**
 * The signed-in user's no-code builder strategies (B.21). Saved to the account when the server store is available
 * (migration 011); otherwise kept in this browser only, and the UI says so. Every spec is validated before it is kept.
 */
export function useUserStrategies() {
  const [list, setList] = useState<StrategySpec[]>([]);
  const [store, setStore] = useState<StrategyStore>("browser");
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const local = readLocal();
    Promise.resolve().then(() => { if (!cancelled) setList(local); });
    fetch("/api/charts/strategies", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) return;
        const j = (await r.json()) as { strategies?: { spec: unknown }[] };
        const server = (j.strategies ?? []).flatMap((s) => { const c = checkUserStrategy(s.spec); return c.ok ? [c.spec] : []; });
        // Strategies made in this browser before the account store existed are uploaded once.
        const missing = local.filter((l) => !server.some((s) => s.id === l.id));
        for (const m of missing) await fetch("/api/charts/strategies", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: m }) }).catch(() => {});
        if (cancelled) return;
        const merged = [...server, ...missing].slice(0, MAX_USER_STRATEGIES);
        setList(merged);
        writeLocal(merged);
        setStore("account");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const save = useCallback(async (spec: StrategySpec): Promise<{ ok: boolean; errors: string[] }> => {
    const c = checkUserStrategy(spec);
    if (!c.ok) return { ok: false, errors: c.errors };
    const exists = list.some((s) => s.id === c.spec.id);
    if (!exists && list.length >= MAX_USER_STRATEGIES) return { ok: false, errors: [`at most ${MAX_USER_STRATEGIES} saved strategies; delete one first`] };
    if (store === "account") {
      const r = await fetch("/api/charts/strategies", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: c.spec }) }).catch(() => null);
      if (!r || !r.ok) {
        const j = r ? ((await r.json().catch(() => ({}))) as { error?: string; errors?: string[] }) : {};
        return { ok: false, errors: j.errors ?? [j.error ?? "Could not reach the server; the strategy was not saved."] };
      }
    }
    const next = exists ? list.map((s) => (s.id === c.spec.id ? c.spec : s)) : [c.spec, ...list];
    setList(next);
    writeLocal(next);
    setNote(c.warnings.length ? c.warnings.join("; ") : null);
    return { ok: true, errors: [] };
  }, [list, store]);

  const remove = useCallback(async (id: string) => {
    if (store === "account") {
      const r = await fetch(`/api/charts/strategies?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      if (!r || !r.ok) { setNote("Could not delete on the server; try again."); return; }
    }
    const next = list.filter((s) => s.id !== id);
    setList(next);
    writeLocal(next);
  }, [list, store]);

  const byId = useMemo(() => Object.fromEntries(list.map((s) => [s.id, s])), [list]);
  return { list, byId, store, note, save, remove };
}
