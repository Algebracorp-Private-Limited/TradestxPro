"use client";

import type { AgentSettings } from "@/lib/agent/store";
import type { ScanRow } from "@/lib/agent/service";
import type { ScanRunState } from "@/lib/agent/scanplan";

// Small shared UI pieces for the Options Agent page.

export type LlmError = { error: string };
export type SettingsView = Pick<AgentSettings, "scan" | "telegram" | "monitor"> & {
  run: ScanRunState;
  selection: { count: number; jobs: number; minutes: number };
  job: { total: number; done: number; startedAt: number; scheduled: boolean } | null;
  lastScan: { at: number; scheduled: boolean; total: number; rows: ScanRow[] } | null;
  status: { claude: boolean; model: string; telegram: boolean; telegramBotOnly: boolean; webhookSecret: boolean; cronSecret: boolean; isOwner: boolean; ownerEmail: string | null; youEmail: string; lastCron: { at: number; note: string } | null; lastScanAt: number | null; nextScan: string | null };
};

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({ ok: false, error: r.statusText }));
  if (!r.ok || d.ok === false) throw new Error(d.error || d.description || r.statusText);
  return d as T;
}
export const post = <T,>(url: string, body: unknown, method = "POST") => api<T>(url, { method, body: JSON.stringify(body) });

export const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: d }));
export const big = (v: number | null | undefined) => {
  if (v === null || v === undefined) return "–";
  const a = Math.abs(v);
  return a >= 1e7 ? `${(v / 1e7).toFixed(2)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(2)}L` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : fmt(v, 0);
};
export const tone = (v: number | null | undefined) => (!v ? "" : v > 0 ? "text-up" : "text-down");
export const isErr = (x: unknown): x is LlmError => Boolean(x && typeof x === "object" && "error" in x);
export const minsAgo = (ms: number) => Math.max(0, Math.round((Date.now() - ms) / 60_000));

const VERDICT: Record<string, string> = {
  BUY: "bg-up/15 text-up", TAKE: "bg-up/15 text-up", HOLD: "bg-up/15 text-up",
  WAIT: "bg-gold/15 text-gold", WATCH: "bg-gold/15 text-gold", TRAIL_SL: "bg-gold/15 text-gold", BOOK_PARTIAL: "bg-gold/15 text-gold",
  AVOID: "bg-down/15 text-down", EXIT: "bg-down/15 text-down", ERROR: "bg-down/15 text-down",
};
export const Badge = ({ v }: { v: string }) => <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${VERDICT[v] ?? "bg-white/10"}`}>{v.replace("_", " ")}</span>;
export const Card = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => <section className={`rounded-2xl border border-line bg-panel p-5 ${className}`}>{children}</section>;
export const Lv = ({ label, value, cls = "" }: { label: string; value: React.ReactNode; cls?: string }) => (
  <div className="rounded-lg border border-line bg-ink px-3 py-2"><p className="text-[11px] uppercase tracking-wide text-muted">{label}</p><p className={`font-mono font-semibold ${cls}`}>{value}</p></div>
);
export const input = "w-full rounded-lg border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-accent";
export const btn = "rounded-lg border border-line px-3 py-1.5 text-sm hover:border-accent disabled:opacity-50";
export const primary = "rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50";

/** Conviction 0-100 as a coloured pill. */
export const Conviction = ({ v }: { v: number }) => (
  <span title="Conviction: rule strength and Claude's confidence combined (not a win probability)" className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold ${v >= 85 ? "bg-up/15 text-up" : v >= 70 ? "bg-gold/15 text-gold" : "bg-white/10 text-muted"}`}>{v}</span>
);
