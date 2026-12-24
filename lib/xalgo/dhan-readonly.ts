import "server-only";
/**
 * XI.23 read-only broker synchronisation for Dhan (the owner's existing connection). GET requests to four
 * read-only endpoints only; the allowlist below is the whole surface. No order endpoint is reachable from here.
 */
import { brokerSession } from "../brokers/store";

export const DHAN_READ_ONLY = { funds: "/v2/fundlimit", positions: "/v2/positions", holdings: "/v2/holdings", orders: "/v2/orders" } as const;
export type DhanRead = keyof typeof DHAN_READ_ONLY;
const BASE = "https://api.dhan.co";

export type SyncResult = { connected: boolean; at: string; funds: { available: number | null; utilized: number | null } | null; positions: unknown[]; holdings: unknown[]; orders: unknown[]; errors: string[] };

async function get(path: (typeof DHAN_READ_ONLY)[DhanRead], s: Record<string, string>): Promise<unknown> {
  if (!Object.values(DHAN_READ_ONLY).includes(path)) throw new Error("not a read-only endpoint");
  const r = await fetch(`${BASE}${path}`, { method: "GET", headers: { "access-token": s.accessToken, "client-id": s.clientId, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** Funds, positions, holdings and the order book, read-only. A missing connection returns connected: false. */
export async function dhanSync(userId: number, now = new Date()): Promise<SyncResult> {
  const s = await brokerSession(userId, "dhan").catch(() => null);
  const out: SyncResult = { connected: Boolean(s?.accessToken), at: now.toISOString(), funds: null, positions: [], holdings: [], orders: [], errors: [] };
  if (!s?.accessToken) return out;
  const [f, p, h, o] = await Promise.allSettled([get(DHAN_READ_ONLY.funds, s), get(DHAN_READ_ONLY.positions, s), get(DHAN_READ_ONLY.holdings, s), get(DHAN_READ_ONLY.orders, s)]);
  if (f.status === "fulfilled") { const x = f.value as Record<string, unknown>; out.funds = { available: Number(x.availabelBalance ?? x.availableBalance ?? NaN) || null, utilized: Number(x.utilizedAmount ?? NaN) || null }; } else out.errors.push(String(f.reason?.message ?? f.reason));
  for (const [k, r] of [["positions", p], ["holdings", h], ["orders", o]] as const) {
    if (r.status === "fulfilled") out[k] = Array.isArray(r.value) ? r.value : [];
    else out.errors.push(String((r.reason as Error)?.message ?? r.reason));
  }
  return out;
}
