/**
 * Recorded order flow (migration 023): the owner's broker live feed, classified per minute by the recorder that runs
 * on the owner's own server (scripts/feed-recorder.ts). Server-only.
 */
import { timingSafeEqual } from "node:crypto";
import type { Sql } from "postgres";
import { invalidMinute, type FlowMinute } from "../xchart-pro/microstructure/tick-flow.ts";

export type FeedSource = "dhan-feed" | "icici-feed";
export const FEED_SOURCES: readonly FeedSource[] = ["dhan-feed", "icici-feed"];
export const MAX_INGEST_MINUTES = 5000;

/** Bearer RECORDER_TOKEN (at least 32 characters). Unset or short token: every call is refused. */
export function recorderTokenOk(req: Request, env: Record<string, string | undefined> = process.env): boolean {
  const token = env.RECORDER_TOKEN;
  const h = req.headers.get("authorization");
  if (!h || !token || token.length < 32) return false;
  const a = Buffer.from(h), b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Days of minutes kept on the server (FLOW_KEEP_DAYS, default 30, minimum 1). The raw day files stay off-site. */
export function flowKeepDays(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.FLOW_KEEP_DAYS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 30;
}

/** Validates and upserts minutes (a resent minute replaces the stored one). Returns counts and the rejects. */
export async function saveMinutes(sql: Sql, source: FeedSource, minutes: unknown[]): Promise<{ saved: number; rejected: { index: number; reason: string }[] }> {
  const rejected: { index: number; reason: string }[] = [];
  const ok: FlowMinute[] = [];
  minutes.forEach((m, i) => { const why = invalidMinute(m); if (why) rejected.push({ index: i, reason: why }); else ok.push(m as FlowMinute); });
  for (const m of ok) {
    await sql`
      INSERT INTO flow_minutes (series, source, t0, o, h, l, c, cells, min_delta, max_delta, events, matched, total)
      VALUES (${m.series}, ${source}, ${m.t0}, ${m.o}, ${m.h}, ${m.l}, ${m.c}, ${sql.json(m.cells)}, ${m.minDelta}, ${m.maxDelta}, ${m.events}, ${m.matched}, ${m.total})
      ON CONFLICT (series, source, t0) DO UPDATE SET o = EXCLUDED.o, h = EXCLUDED.h, l = EXCLUDED.l, c = EXCLUDED.c, cells = EXCLUDED.cells,
        min_delta = EXCLUDED.min_delta, max_delta = EXCLUDED.max_delta, events = EXCLUDED.events, matched = EXCLUDED.matched, total = EXCLUDED.total, received_at = now()`;
  }
  return { saved: ok.length, rejected };
}

export async function pruneMinutes(sql: Sql, keepDays: number, nowS = Math.floor(Date.now() / 1000)): Promise<number> {
  const r = await sql`DELETE FROM flow_minutes WHERE t0 < ${nowS - keepDays * 86_400}`;
  return r.count;
}

type Row = { series: string; t0: string; o: number; h: number; l: number; c: number; cells: [number, number, number, number][]; min_delta: number; max_delta: number; events: number; matched: number; total: number };

/** Minutes of one series in [from, to), oldest first. */
export async function readMinutes(sql: Sql, series: string, source: FeedSource, from: number, to: number): Promise<FlowMinute[]> {
  const rows = await sql<Row[]>`
    SELECT series, t0, o, h, l, c, cells, min_delta, max_delta, events, matched, total FROM flow_minutes
     WHERE series = ${series} AND source = ${source} AND t0 >= ${from} AND t0 < ${to} ORDER BY t0 LIMIT 20000`;
  return rows.map((r) => ({ series: r.series, t0: Number(r.t0), o: r.o, h: r.h, l: r.l, c: r.c, cells: r.cells, minDelta: r.min_delta, maxDelta: r.max_delta, events: r.events, matched: r.matched, total: r.total }));
}

/** Latest recorded day (IST) for a series, as [from, to) epoch seconds; null when nothing was recorded. */
export async function latestDay(sql: Sql, series: string, source: FeedSource): Promise<[number, number] | null> {
  const [r] = await sql<{ t0: string | null }[]>`SELECT max(t0) AS t0 FROM flow_minutes WHERE series = ${series} AND source = ${source}`;
  if (!r?.t0) return null;
  const t = Number(r.t0), day = Math.floor((t + 19_800) / 86_400) * 86_400 - 19_800;
  return [day, day + 86_400];
}

export type RecorderInfo = { state?: string; instruments?: number; packets?: number; decodeErrors?: number; reconnects?: number; coverage?: number | null; note?: string; version?: string };
export async function saveHeartbeat(sql: Sql, source: FeedSource, info: RecorderInfo) {
  const clean: RecorderInfo = {};
  for (const k of ["state", "note", "version"] as const) if (typeof info[k] === "string") clean[k] = String(info[k]).slice(0, 200);
  for (const k of ["instruments", "packets", "decodeErrors", "reconnects", "coverage"] as const) if (Number.isFinite(info[k] as number)) clean[k] = Number(info[k]);
  await sql`INSERT INTO flow_recorder (source, seen_at, info) VALUES (${source}, now(), ${sql.json(clean)})
            ON CONFLICT (source) DO UPDATE SET seen_at = now(), info = EXCLUDED.info`;
}
export async function heartbeats(sql: Sql): Promise<{ source: string; seenAt: string; info: RecorderInfo }[]> {
  const rows = await sql<{ source: string; seen_at: Date; info: RecorderInfo }[]>`SELECT source, seen_at, info FROM flow_recorder ORDER BY source`;
  return rows.map((r) => ({ source: r.source, seenAt: r.seen_at.toISOString(), info: r.info }));
}

export type RecorderInstrument = { segment: "NSE_EQ" | "NSE_FNO"; securityId: string; series: string; tick: number; label: string };

/**
 * What the recorder subscribes to: the NIFTY and BANKNIFTY near-month futures and the NIFTY 50 stocks (Dhan security
 * ids are the contract-master and NSE instrument tokens; the caller passes the NIFTY 50 members). Instruments
 * missing from the masters are skipped.
 */
/** NSE contract-file tick (paise) to rupees; 0.05 when missing. */
export function paiseTick(v: string | number | null | undefined): number {
  const n = Number(v);
  return n > 0 ? Math.round(n) / 100 : 0.05;
}

export async function recorderInstruments(sql: Sql, nifty50: string[]): Promise<RecorderInstrument[]> {
  const out: RecorderInstrument[] = [];
  const futs = await sql<{ underlying: string; token: string; tick_size: string | null; expiry: string }[]>`
    SELECT DISTINCT ON (underlying) underlying, token, tick_size::text, to_char(expiry, 'YYYY-MM-DD') AS expiry FROM derivative_contracts
     WHERE exchange = 'NFO' AND instrument_type = 'FUTIDX' AND underlying IN ('NIFTY', 'BANKNIFTY') AND expiry >= (now() AT TIME ZONE 'Asia/Kolkata')::date
     ORDER BY underlying, expiry`;
  // derivative_contracts.tick_size is in paise (NSE contract file: 5 = ₹0.05); instruments.tick_size is in rupees.
  for (const f of futs) out.push({ segment: "NSE_FNO", securityId: f.token, series: `NFO:${f.token}`, tick: paiseTick(f.tick_size), label: `${f.underlying} FUT ${f.expiry}` });
  const syms = [...new Set(nifty50.map((m) => m.toUpperCase()).filter((m) => /^[A-Z0-9&-]{1,20}$/.test(m)))];
  if (syms.length) {
    const rows = await sql<{ symbol: string; token: string; tick_size: string | null }[]>`
      SELECT DISTINCT ON (symbol) symbol, token, tick_size::text FROM instruments WHERE exchange = 'NSE' AND active AND symbol IN ${sql(syms)} ORDER BY symbol, id`;
    for (const r of rows) out.push({ segment: "NSE_EQ", securityId: r.token, series: `NSE:${r.symbol}`, tick: Number(r.tick_size) > 0 ? Number(r.tick_size) : 0.05, label: r.symbol });
  }
  return out;
}

/**
 * Series recorded for a chart symbol. A stock is itself. An index chart has no traded volume, so its near-month
 * futures flow is offered instead, and the response says so (never silently).
 */
export async function flowSeriesFor(sql: Sql, chartSymbol: string): Promise<{ series: string; note: string | null } | null> {
  const s = chartSymbol.trim().toUpperCase();
  if (/^NSE:[A-Z0-9&-]{1,20}$/.test(s) || /^NFO:[A-Z0-9_-]{1,40}$/.test(s)) return { series: s, note: null };
  const idx: Record<string, string> = { "NSEIDX:NIFTY 50": "NIFTY", "NSEIDX:NIFTY BANK": "BANKNIFTY" };
  const u = idx[s];
  if (!u) return null;
  const [f] = await sql<{ token: string; expiry: string }[]>`
    SELECT token, to_char(expiry, 'YYYY-MM-DD') AS expiry FROM derivative_contracts
     WHERE exchange = 'NFO' AND instrument_type = 'FUTIDX' AND underlying = ${u} AND expiry >= (now() AT TIME ZONE 'Asia/Kolkata')::date ORDER BY expiry LIMIT 1`;
  return f ? { series: `NFO:${f.token}`, note: `An index has no traded volume: showing ${u} futures (expiry ${f.expiry}) order flow.` } : null;
}
