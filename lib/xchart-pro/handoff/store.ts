/**
 * Server side of the send-to integrations (S.06): MarketScan over stored end-of-day candles and the chart research
 * archive (migration 013). Pure database functions taking a postgres client, so they run against a scratch database
 * in tests; routes add the session, feature flag and rate limit. A user only ever reads or writes their own rows.
 */
import type postgres from "postgres";
import { OUTCOME_LABEL } from "../consensus/spec.ts";
import { eodBars, evaluateOnBars, isoDay, offChartReason } from "./series.ts";
import { MAX_SOURCE_BYTES, sourceLabel, sourceSpec, validateSource, type HandoffSource } from "./source.ts";

type Sql = postgres.Sql;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const r2 = (v: number) => Math.round(v * 100) / 100;
export class HandoffError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export function checkSource(x: unknown): HandoffSource {
  let size = 0;
  try { size = JSON.stringify(x ?? null).length; } catch { throw new HandoffError("source must be plain data"); }
  if (size > MAX_SOURCE_BYTES) throw new HandoffError(`source larger than ${MAX_SOURCE_BYTES} bytes`, 413);
  const e = validateSource(x);
  if (e.length) throw new HandoffError(e.join("; "));
  return structuredClone(x) as HandoffSource;
}

async function dailyBars(sql: Sql, series: string, limit = 800) {
  const rows = await sql<{ d: Date; o: number; h: number; l: number; c: number; v: number }[]>`
    SELECT d, o, h, l, c, v FROM (SELECT d, o, h, l, c, v FROM candles WHERE series = ${series} ORDER BY d DESC LIMIT ${limit}) x ORDER BY d`;
  return rows.map((r) => ({ d: iso(r.d), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }));
}

// ---------------------------------------------------------------- MarketScan

export const MAX_SCAN_SYMBOLS = 200;
export const SCAN_NOTES = [
  "Evaluated on stored end-of-day bars (completed sessions only), with the same consensus evaluator as the chart.",
  "A hit is an outcome reported on one of the last sessions you chose; its reference close is not an execution price.",
  "Universes are today's index constituents: a historical study on them would carry survivorship bias, so the scan reports current readings only.",
  "Analytical readings, not recommendations or orders.",
];
export type ScanHit = { symbol: string; outcome: string; date: string; referenceClose: number; through: string };
export type ScanResult = { label: string; scanned: number; noData: string[]; hits: ScanHit[]; notes: string[] };

/** Scans `symbols` (NSE cash symbols or NSEIDX:INDEX series) for the source's outcomes on the last `withinSessions` sessions. */
export async function scanSource(sql: Sql, source: HandoffSource, symbols: readonly string[], withinSessions = 1): Promise<ScanResult> {
  const spec = sourceSpec(source);
  const why = offChartReason(spec);
  if (why) throw new HandoffError(`This source runs on the chart only: ${why}`);
  const uniq = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter((s) => /^(NSEIDX:)?[A-Z0-9 &_.-]{1,40}$/.test(s)))].slice(0, MAX_SCAN_SYMBOLS);
  if (!uniq.length) throw new HandoffError("no valid symbols to scan");
  const w = Math.max(1, Math.min(20, Math.floor(withinSessions)));
  const hits: ScanHit[] = [], noData: string[] = [];
  for (const s of uniq) {
    const series = s.startsWith("NSEIDX:") ? s : `NSE:${s}`;
    const rows = await dailyBars(sql, series);
    if (rows.length < 30) { noData.push(s); continue; }
    const r = evaluateOnBars(spec, eodBars(rows), 86_400);
    if (!r.ok) throw new HandoffError(`This source runs on the chart only: ${r.reason}`);
    const last = rows.length - 1;
    for (const e of r.run.events) {
      if (e.outcome === "conflict" || e.index < last - w + 1) continue;
      hits.push({ symbol: s, outcome: OUTCOME_LABEL[e.outcome], date: isoDay(e.time), referenceClose: r2(e.referencePrice), through: rows[last].d });
    }
  }
  hits.sort((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));
  return { label: sourceLabel(source), scanned: uniq.length - noData.length, noData, hits, notes: SCAN_NOTES };
}

// ---------------------------------------------------------------- research archive

export async function archiveAvailable(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.xchart_research_archive')::text AS t`;
  return Boolean(r?.t);
}
export const MAX_ARCHIVE_ITEMS = 500;
const INSTRUMENT = /^[A-Z0-9 &_.:-]{1,50}$/;
const TF = /^(1m|5m|15m|30m|1h|4h|1D|1W|1M)$/;

/**
 * Snapshot stored with an archived source. For daily charts of instruments with stored candles, the server evaluates the
 * source on those bars at save time (the last 50 outcomes). Otherwise (intraday charts, chart-only sources, no stored
 * history) only the definition is kept and the snapshot says why. Nothing in the snapshot comes from the request.
 */
async function snapshotFor(sql: Sql, source: HandoffSource, instrument: string, timeframe: string) {
  if (timeframe !== "1D") return { evaluatedOn: "definition only", reason: "The server stores end-of-day bars only; intraday results are not recomputed for the archive." };
  const series = instrument.includes(":") ? instrument : `NSE:${instrument}`;
  const rows = await dailyBars(sql, series);
  if (rows.length < 30) return { evaluatedOn: "definition only", reason: "No stored end-of-day history for this instrument." };
  const r = evaluateOnBars(sourceSpec(source), eodBars(rows), 86_400);
  if (!r.ok) return { evaluatedOn: "definition only", reason: `Runs on the chart only: ${r.reason}` };
  const ev = r.run.events.slice(-50).map((e) => ({ date: isoDay(e.time), outcome: e.outcome === "conflict" ? "Conflicting signals" : OUTCOME_LABEL[e.outcome], referenceClose: r2(e.referencePrice) }));
  return { evaluatedOn: "server end-of-day bars", from: rows[0].d, through: rows.at(-1)!.d, bars: rows.length, version: r.run.version, events: ev, eventCount: r.run.events.length };
}

export async function archiveSource(sql: Sql, userId: number, input: { source: unknown; instrument: unknown; timeframe: unknown; note?: unknown }) {
  const source = checkSource(input.source);
  const instrument = String(input.instrument ?? "").toUpperCase();
  const timeframe = String(input.timeframe ?? "");
  if (!INSTRUMENT.test(instrument)) throw new HandoffError("instrument invalid");
  if (!TF.test(timeframe)) throw new HandoffError("timeframe invalid");
  const note = typeof input.note === "string" ? input.note.replace(/[<>]/g, "").trim().slice(0, 500) : "";
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM xchart_research_archive WHERE user_id = ${userId}`;
  if (n >= MAX_ARCHIVE_ITEMS) throw new HandoffError(`The archive holds at most ${MAX_ARCHIVE_ITEMS} items; delete some first.`, 409);
  const snapshot = await snapshotFor(sql, source, instrument, timeframe);
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO xchart_research_archive (user_id, instrument, timeframe, label, source, snapshot, note)
    VALUES (${userId}, ${instrument}, ${timeframe}, ${sourceLabel(source).slice(0, 160)}, ${sql.json(source as never)}, ${sql.json(snapshot as never)}, ${note}) RETURNING id`;
  return { id: Number(row.id), snapshot };
}

export async function listArchive(sql: Sql, userId: number) {
  const rows = await sql<{ id: string; instrument: string; timeframe: string; label: string; source: HandoffSource; snapshot: Record<string, unknown>; note: string; created_at: Date }[]>`
    SELECT id, instrument, timeframe, label, source, snapshot, note, created_at FROM xchart_research_archive WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT 200`;
  return rows.map((r) => ({ id: Number(r.id), instrument: r.instrument, timeframe: r.timeframe, label: r.label, source: r.source, snapshot: r.snapshot, note: r.note, savedAt: r.created_at.toISOString() }));
}

export async function deleteArchive(sql: Sql, userId: number, id: number) {
  return (await sql`DELETE FROM xchart_research_archive WHERE id = ${id} AND user_id = ${userId} RETURNING id`).length > 0;
}
