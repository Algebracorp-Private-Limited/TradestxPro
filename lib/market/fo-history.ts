import "server-only";
import { db } from "../db";
import type { FoHistoryRow } from "./fo-history-core.ts";

type Sql = Awaited<ReturnType<typeof db>>;

/** Whether migration 021 has been applied. */
export async function hasFoHistory(sql: Sql): Promise<boolean> {
  const [{ o, f }] = await sql<{ o: string | null; f: string | null }[]>`SELECT to_regclass('public.fo_option_history')::text AS o, to_regclass('public.fo_future_history')::text AS f`;
  return Boolean(o && f);
}

const COLS = "d::text AS d, open, high, low, close, settle, underlying_px, oi_qty, oi_chg_qty, contracts, lot";

/** Stored sessions of one option contract, oldest first. */
export async function optionHistory(sql: Sql, c: { underlying: string; expiry: string; strike: number; right: "CE" | "PE" }): Promise<FoHistoryRow[]> {
  if (!(await hasFoHistory(sql))) return [];
  return sql.unsafe<FoHistoryRow[]>(`SELECT ${COLS} FROM fo_option_history WHERE underlying = $1 AND expiry = $2 AND strike = $3 AND opt = $4 ORDER BY d`, [c.underlying, c.expiry, c.strike, c.right]);
}

/** Stored sessions of one futures contract, oldest first. */
export async function futureHistory(sql: Sql, c: { underlying: string; expiry: string }): Promise<FoHistoryRow[]> {
  if (!(await hasFoHistory(sql))) return [];
  return sql.unsafe<FoHistoryRow[]>(`SELECT ${COLS} FROM fo_future_history WHERE underlying = $1 AND expiry = $2 ORDER BY d`, [c.underlying, c.expiry]);
}

/** Every stored futures session of an underlying (all expiries), for rollover. */
export async function futuresByUnderlying(sql: Sql, underlying: string): Promise<(FoHistoryRow & { expiry: string })[]> {
  if (!(await hasFoHistory(sql))) return [];
  return sql.unsafe<(FoHistoryRow & { expiry: string })[]>(`SELECT ${COLS}, expiry::text AS expiry FROM fo_future_history WHERE underlying = $1 ORDER BY d, expiry`, [underlying]);
}
