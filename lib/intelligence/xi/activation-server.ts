import "server-only";
/**
 * XI.25A.06–08 facts for the activation report. Reads counts, dates and connection status only; environment variables
 * are reported as set or not set, never their values. Missing tables (migrations not applied) read as empty.
 */
import { db } from "../../db";
import { expectedEodSession } from "../../readiness";
import { flagStates } from "../../flags";
import { providerStatus } from "../ai-providers/config";
import { quantConfigFromEnv } from "../../quant/client";
import { aiRows, assetRows, permissionRows, type AiFacts, type DataFacts } from "./activation.ts";

type Sql = Awaited<ReturnType<typeof db>>;

/** Rows of a query as a plain array, or `fallback` when the table does not exist yet. */
async function safe<T>(fn: () => PromiseLike<ArrayLike<T>>, fallback: T[]): Promise<T[]> {
  try {
    return Array.from(await fn());
  } catch {
    return fallback;
  }
}

const day = (d: Date | string | null | undefined) => (d ? (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10)) : null);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function dataFacts(sql: Sql, ownerId: number | null, now = new Date()): Promise<DataFacts> {
  const eod = await safe(() => sql<{ kind: string; last: string | null; days: number }[]>`
    SELECT kind, max(d)::text AS last, count(*) FILTER (WHERE status = 'ok')::int AS days FROM eod_days WHERE exchange = 'NSE' GROUP BY kind`, []);
  const instruments = await safe(() => sql<{ exchange: string; count: number }[]>`SELECT exchange, count(*)::int AS count FROM instruments WHERE active GROUP BY exchange`, []);
  const [sync] = await safe(() => sql<{ at: Date | null }[]>`SELECT max(finished_at) AS at FROM instrument_syncs WHERE status = 'ok'`, [{ at: null }]);
  const derivatives = await safe(() => sql<{ exchange: string; type: string; contracts: number; underlyings: number }[]>`
    SELECT exchange, instrument_type AS type, count(*)::int AS contracts, count(DISTINCT underlying)::int AS underlyings FROM derivative_contracts GROUP BY 1, 2`, []);
  const [cons] = await safe(() => sql<{ indices: number; rows: number; updated: Date | null }[]>`SELECT count(DISTINCT index_key)::int AS indices, count(*)::int AS rows, max(updated_at) AS updated FROM index_constituents`, [{ indices: 0, rows: 0, updated: null }]);
  const [mi] = await safe(() => sql<{ n: number }[]>`SELECT count(*)::int AS n FROM market_indices`, [{ n: 0 }]);
  // DATA-003/004: per-contract history (migration 021) when applied; otherwise the latest-session screener tables.
  const [focH] = await safe(() => sql<{ days: number; last: string | null }[]>`SELECT count(DISTINCT d)::int AS days, max(d)::text AS last FROM fo_option_history`, [{ days: 0, last: null }]);
  const [fofH] = await safe(() => sql<{ days: number; last: string | null }[]>`SELECT count(DISTINCT d)::int AS days, max(d)::text AS last FROM fo_future_history`, [{ days: 0, last: null }]);
  const [focL] = await safe(() => sql<{ days: number; last: string | null }[]>`SELECT count(DISTINCT d)::int AS days, max(d)::text AS last FROM fo_contracts`, [{ days: 0, last: null }]);
  const [fofL] = await safe(() => sql<{ days: number; last: string | null }[]>`SELECT count(DISTINCT d)::int AS days, max(d)::text AS last FROM fo_futures`, [{ days: 0, last: null }]);
  const foc = focH.days ? focH : focL, fof = fofH.days ? fofH : fofL;
  const [fun] = await safe(() => sql<{ n: number; at: Date | null }[]>`SELECT count(*)::int AS n, max(imported_at) AS at FROM fundamentals_companies`, [{ n: 0, at: null }]);
  const [bars] = await safe(() => sql<{ n: number }[]>`SELECT count(*)::int AS n FROM candles WHERE series LIKE 'NSEIDX:%'`, [{ n: 0 }]);
  const brokers = (ownerId === null ? [] : await safe(() => sql<{ broker: string; status: string; expires_at: Date | null; last_error: string | null; connected_at: Date | null }[]>`
    SELECT broker, status, expires_at, last_error, connected_at FROM broker_connections WHERE user_id = ${ownerId}`, []))
    .map((r) => ({ broker: r.broker, status: r.status, expiresAt: iso(r.expires_at), lastError: r.last_error, connectedAt: iso(r.connected_at) }));
  return {
    now: now.toISOString(), expectedSession: expectedEodSession(now), eod, instruments, lastInstrumentSync: iso(sync?.at ?? null), derivatives,
    constituents: { indices: cons?.indices ?? 0, rows: cons?.rows ?? 0, updated: iso(cons?.updated ?? null) }, indicesTracked: mi?.n ?? 0,
    foContracts: { days: foc?.days ?? 0, last: day(foc?.last) }, foFutures: { days: fof?.days ?? 0, last: day(fof?.last) },
    fundamentals: { companies: fun?.n ?? 0, last: iso(fun?.at ?? null) }, intradayIndexBars: bars?.n ?? 0, brokers,
  };
}

export async function aiFacts(sql: Sql, env: Record<string, string | undefined> = process.env): Promise<AiFacts> {
  const q = quantConfigFromEnv(env);
  const [sh] = await safe(() => sql<{ n: number; bad: number }[]>`SELECT count(*)::int AS n, count(*) FILTER (WHERE outcome = 'mismatch')::int AS bad FROM quant_shadow_observations`, []);
  return {
    providers: providerStatus(env), aiDisabled: env.AI_DISABLED === "1",
    quant: { configured: Boolean(q), mode: (env.QUANT_ENGINE_MODE ?? "off").trim() || "off", tokenSet: Boolean(env.QUANT_ENGINE_TOKEN) },
    shadow: sh ? { observations: sh.n, mismatches: sh.bad } : null,
  };
}

export async function activationReport(ownerId: number | null, now = new Date()) {
  const sql = await db();
  const facts = await dataFacts(sql, ownerId, now);
  return { facts, assets: assetRows(facts), ai: aiRows(await aiFacts(sql)), permissions: permissionRows(flagStates()) };
}
