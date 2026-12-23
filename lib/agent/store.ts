import "server-only";
import { db } from "../db";
import type { ClaudeMonitor, LlmError } from "./llm";
import type { Advice, Level, Position } from "./rules.ts";
import type { Style } from "./engine.ts";

// Storage for the Options Agent: positions, alerts and one settings/state row per user.

export type StoredPosition = Position & {
  exitPrice: number | null;
  exitTime: string | null;
  notes: string;
  advice: Omit<Advice, "hwm" | "flatSince"> | null;
  alerted: Record<string, number>;
  lastLlm: ClaudeMonitor | LlmError | null;
  lastLlmAt: string | null;
  lastUpdate: string | null;
  createdAt: string;
};

type Row = Record<string, unknown>;
/** JSONB column as an object (also accepts a value that was stored as a JSON string). */
function obj<T>(v: unknown): T | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}
const num =(v: unknown) => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? null : String(v));

const COLS = `id, symbol, expiry::text AS expiry, strike, opt_right, qty, style, entry_price, entry_time, stop_loss, initial_sl, target1, target2,
  underlying_stop, status, hwm, t1_hit, last_ltp, last_spot, last_iv, last_update, entry_iv, entry_ctx, exit_price, exit_time, notes,
  advice, alerted, last_llm, last_llm_at, flat_since, created_at`;

function toPos(r: Row): StoredPosition {
  return {
    id: Number(r.id), symbol: String(r.symbol), expiry: String(r.expiry), strike: Number(r.strike), right: r.opt_right as "CE" | "PE",
    qty: Number(r.qty), style: r.style as Style, entryPrice: Number(r.entry_price), entryTime: iso(r.entry_time)!,
    stopLoss: Number(r.stop_loss), initialSl: Number(r.initial_sl), target1: Number(r.target1), target2: Number(r.target2),
    underlyingStop: num(r.underlying_stop), status: r.status as "OPEN" | "CLOSED", hwm: num(r.hwm), t1Hit: Boolean(r.t1_hit),
    lastLtp: num(r.last_ltp), lastSpot: num(r.last_spot), lastIv: num(r.last_iv), entryIv: num(r.entry_iv),
    entryCtx: obj<Position["entryCtx"]>(r.entry_ctx),
    flatSince: r.flat_since instanceof Date ? r.flat_since.getTime() : null,
    exitPrice: num(r.exit_price), exitTime: iso(r.exit_time), notes: String(r.notes ?? ""),
    advice: obj<StoredPosition["advice"]>(r.advice), alerted: obj<Record<string, number>>(r.alerted) ?? {},
    lastLlm: obj<StoredPosition["lastLlm"]>(r.last_llm), lastLlmAt: iso(r.last_llm_at), lastUpdate: iso(r.last_update), createdAt: iso(r.created_at)!,
  };
}

export async function listPositions(userId: number, status?: "OPEN" | "CLOSED"): Promise<StoredPosition[]> {
  const sql = await db();
  const rows = status
    ? await sql.unsafe(`SELECT ${COLS} FROM agent_positions WHERE user_id = $1 AND status = $2 ORDER BY id DESC LIMIT 200`, [userId, status])
    : await sql.unsafe(`SELECT ${COLS} FROM agent_positions WHERE user_id = $1 ORDER BY id DESC LIMIT 200`, [userId]);
  return rows.map(toPos);
}

/**
 * Positions on one underlying for chart overlays: every OPEN one (they are monitored, so never evicted by history),
 * then the most recent closed ones.
 */
export async function listPositionsForSymbol(userId: number, symbol: string): Promise<StoredPosition[]> {
  const sql = await db();
  const open = await sql.unsafe(`SELECT ${COLS} FROM agent_positions WHERE user_id = $1 AND symbol = $2 AND status = 'OPEN' ORDER BY id DESC`, [userId, symbol]);
  const closed = await sql.unsafe(`SELECT ${COLS} FROM agent_positions WHERE user_id = $1 AND symbol = $2 AND status <> 'OPEN' ORDER BY id DESC LIMIT 200`, [userId, symbol]);
  return [...open, ...closed].map(toPos);
}

export async function getPosition(userId: number, id: number): Promise<StoredPosition | null> {
  const sql = await db();
  const [r] = await sql.unsafe(`SELECT ${COLS} FROM agent_positions WHERE user_id = $1 AND id = $2`, [userId, id]);
  return r ? toPos(r) : null;
}

export type NewPosition = {
  symbol: string; expiry: string; strike: number; right: "CE" | "PE"; qty: number; style: Style; entryPrice: number;
  stopLoss: number; target1: number; target2: number; underlyingStop: number | null; entryIv: number | null;
  entryCtx: Position["entryCtx"]; notes: string;
};

export async function insertPosition(userId: number, p: NewPosition): Promise<StoredPosition> {
  const sql = await db();
  const [r] = await sql<{ id: string }[]>`
    INSERT INTO agent_positions (user_id, symbol, expiry, strike, opt_right, qty, style, entry_price, stop_loss, initial_sl, target1, target2,
      underlying_stop, hwm, entry_iv, entry_ctx, notes, last_ltp)
    VALUES (${userId}, ${p.symbol}, ${p.expiry}, ${p.strike}, ${p.right}, ${p.qty}, ${p.style}, ${p.entryPrice}, ${p.stopLoss}, ${p.stopLoss},
      ${p.target1}, ${p.target2}, ${p.underlyingStop}, ${p.entryPrice}, ${p.entryIv}, ${p.entryCtx ? sql.json(p.entryCtx as never) : null},
      ${p.notes}, ${p.entryPrice})
    RETURNING id`;
  return (await getPosition(userId, Number(r.id)))!;
}

const FIELD_COLS: Record<string, string> = {
  stopLoss: "stop_loss", target1: "target1", target2: "target2", underlyingStop: "underlying_stop", qty: "qty", hwm: "hwm", t1Hit: "t1_hit",
  lastLtp: "last_ltp", lastSpot: "last_spot", lastIv: "last_iv", advice: "advice", alerted: "alerted", lastLlm: "last_llm",
  lastLlmAt: "last_llm_at", flatSince: "flat_since", lastUpdate: "last_update", status: "status", exitPrice: "exit_price", exitTime: "exit_time",
};
const JSON_COLS = new Set(["advice", "alerted", "last_llm"]);

export async function updatePosition(userId: number, id: number, fields: Partial<Record<keyof typeof FIELD_COLS, unknown>>) {
  const entries = Object.entries(fields).filter(([k, v]) => k in FIELD_COLS && v !== undefined);
  if (!entries.length) return;
  const sql = await db();
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of entries) {
    const col = FIELD_COLS[k];
    let val = v;
    if (JSON_COLS.has(col)) val = v === null ? null : JSON.stringify(v);
    else if (k === "flatSince" || k === "lastLlmAt" || k === "lastUpdate" || k === "exitTime") val = v === null ? null : new Date(v as string | number);
    vals.push(val);
    // JSON goes in as text and is parsed by Postgres: a bare ::jsonb parameter makes the driver
    // JSON-encode the already-stringified value again (stored as a JSON string, not an object).
    sets.push(`${col} = $${vals.length}${JSON_COLS.has(col) ? "::text::jsonb" : ""}`);
  }
  vals.push(userId, id);
  await sql.unsafe(`UPDATE agent_positions SET ${sets.join(", ")} WHERE user_id = $${vals.length - 1} AND id = $${vals.length}`, vals as never[]);
}

export async function deletePosition(userId: number, id: number) {
  const sql = await db();
  await sql`DELETE FROM agent_alerts WHERE user_id = ${userId} AND position_id = ${id}`;
  await sql`DELETE FROM agent_positions WHERE user_id = ${userId} AND id = ${id}`;
}

// ------------------------------------------------------------------ alerts
export type AlertRow = { id: number; positionId: number | null; ts: string; level: Level; code: string; message: string };

export async function insertAlert(userId: number, positionId: number | null, level: Level, code: string, message: string) {
  const sql = await db();
  await sql`INSERT INTO agent_alerts (user_id, position_id, level, code, message) VALUES (${userId}, ${positionId}, ${level}, ${code}, ${message})`;
}

export async function listAlerts(userId: number, limit = 100): Promise<AlertRow[]> {
  const sql = await db();
  const rows = await sql<{ id: string; position_id: string | null; ts: Date; level: Level; code: string; message: string }[]>`
    SELECT id, position_id, ts, level, code, message FROM agent_alerts WHERE user_id = ${userId} ORDER BY id DESC LIMIT ${limit}`;
  return rows.map((r) => ({ id: Number(r.id), positionId: r.position_id === null ? null : Number(r.position_id), ts: r.ts.toISOString(), level: r.level, code: r.code, message: r.message }));
}

// ------------------------------------------------------------------ settings + scanner state
export type ScanSettings = {
  enabled: boolean; // Start / Stop
  pausedUntil: string | null; // IST date; paused through that day, resumes automatically after
  indices: string[];
  sectors: string[];
  stocks: string[];
  styles: Style[];
  interval: number;
  quiet: boolean;
  llm: "on_signal" | "always" | "never";
  maxClaude: number; // Claude reviews per scan (cost cap)
  start: string;
  end: string;
  intradayCutoff: string;
  repeatMin: number;
};
export type TelegramSettings = {
  newIntraday: boolean; // new intraday trade ideas at/above minConviction
  newPositional: boolean; // new positional trade ideas at/above minConviction
  minConviction: number; // 0-100, see lib/agent/scanplan.ts conviction()
  digest: boolean; // the market digest after each scan
  exits: boolean; // exit signals on your open positions
  warnings: boolean; // warnings / trailing-SL / T1 on your open positions
  info: boolean; // tracking started / closed confirmations
};

export type ScanJob = {
  id: number;
  scheduled: boolean;
  send: boolean;
  queue: { sym: string; style: Style }[];
  total: number;
  rows: unknown[];
  claudeUsed: number;
  startedAt: number;
};

export type AgentSettings = {
  scan: ScanSettings;
  telegram: TelegramSettings;
  monitor: { autoClaude: boolean };
  state: {
    lastScanAt?: number;
    lastSpots?: Record<string, number>;
    sent?: Record<string, { at: number; key: string }>;
    /** Conviction-80 ideas already sent on Telegram (key → time), for the repeat window and quiet mode. */
    ideasSent?: Record<string, number>;
    claudeCache?: Record<string, { at: number; ruleKey: string; review: unknown }>;
    lastLogged?: { id: number; at: number };
    lastCron?: { at: number; note: string };
    scanJob?: ScanJob | null;
    lastScanResult?: { at: number; scheduled: boolean; total: number; rows: unknown[] } | null;
    /** XI.03 XChart overlay preferences by workspace (all OFF unless set). Display only: never read by scans. */
    chartOverlays?: Record<string, Record<string, boolean>>;
  };
};

export const DEFAULT_SETTINGS: AgentSettings = {
  scan: {
    enabled: true, pausedUntil: null, indices: ["NIFTY", "BANKNIFTY", "SENSEX"], sectors: [], stocks: [], styles: ["intraday"],
    interval: 15, quiet: false, llm: "on_signal", maxClaude: 5, start: "09:30", end: "15:00", intradayCutoff: "14:30", repeatMin: 60,
  },
  telegram: { newIntraday: true, newPositional: true, minConviction: 85, digest: true, exits: true, warnings: false, info: false },
  monitor: { autoClaude: true },
  state: {},
};

const INDEX_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX"];

export async function getSettings(userId: number): Promise<AgentSettings> {
  const sql = await db();
  const [r] = await sql<{ settings: Record<string, Record<string, unknown> | undefined> }[]>`SELECT settings FROM agent_settings WHERE user_id = ${userId}`;
  const s = r?.settings ?? {};
  const savedScan = (s.scan ?? {}) as Partial<ScanSettings> & { symbols?: string[] };
  const scan: ScanSettings = { ...DEFAULT_SETTINGS.scan, ...savedScan };
  // Older settings kept one flat watchlist: split it into indices and individual stocks.
  if (Array.isArray(savedScan.symbols) && savedScan.indices === undefined) {
    const idx = new Set(INDEX_UNDERLYINGS);
    scan.indices = savedScan.symbols.filter((x) => idx.has(x));
    scan.stocks = savedScan.symbols.filter((x) => !idx.has(x));
  }
  delete (scan as { symbols?: unknown }).symbols;
  const savedTg = (s.telegram ?? {}) as Partial<TelegramSettings> & { minLevel?: Level; sendRecos?: boolean };
  const telegram: TelegramSettings = { ...DEFAULT_SETTINGS.telegram, ...savedTg };
  if (savedTg.minLevel && savedTg.warnings === undefined) {
    telegram.warnings = savedTg.minLevel !== "exit";
    telegram.info = savedTg.minLevel === "info";
  }
  if (savedTg.sendRecos === false && savedTg.newIntraday === undefined) telegram.newIntraday = telegram.newPositional = false;
  delete (telegram as { minLevel?: unknown }).minLevel;
  delete (telegram as { sendRecos?: unknown }).sendRecos;
  return {
    scan,
    telegram,
    monitor: { ...DEFAULT_SETTINGS.monitor, ...((s.monitor ?? {}) as Partial<AgentSettings["monitor"]>) },
    state: { ...((s.state ?? {}) as AgentSettings["state"]) },
  };
}

/** Saves user-editable config sections (merged at the top level, so concurrent state writes survive). */
export async function saveConfig(userId: number, cfg: Partial<Pick<AgentSettings, "scan" | "telegram" | "monitor">>) {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json(cfg as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET settings = agent_settings.settings || EXCLUDED.settings, updated_at = now()`;
}

/** Merges keys into settings.state without touching config or other state keys. */
export async function patchState(userId: number, patch: Partial<AgentSettings["state"]>) {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ state: patch } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET
              settings = jsonb_set(agent_settings.settings, '{state}', COALESCE(agent_settings.settings->'state', '{}'::jsonb) || ${sql.json(patch as never)}),
              updated_at = now()`;
}

/** Saves one workspace's XChart overlay preferences without touching any other state key or workspace. */
export async function saveChartOverlays(userId: number, ws: string, prefs: Record<string, boolean>) {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ state: { chartOverlays: { [ws]: prefs } } } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET
              settings = jsonb_set(agent_settings.settings, '{state}',
                COALESCE(agent_settings.settings->'state', '{}'::jsonb)
                || jsonb_build_object('chartOverlays', COALESCE(agent_settings.settings->'state'->'chartOverlays', '{}'::jsonb) || jsonb_build_object(${ws}::text, ${sql.json(prefs as never)}::jsonb))),
              updated_at = now()`;
}

/**
 * Saves scan-job progress only if that job is still the active one (one atomic UPDATE), so a batch
 * that finishes after Stop / Pause / Cancel cannot bring the cancelled job back. Returns false if cancelled.
 */
export async function saveScanJobIfCurrent(userId: number, job: ScanJob): Promise<boolean> {
  const sql = await db();
  const r = await sql`UPDATE agent_settings
       SET settings = jsonb_set(settings, '{state,scanJob}', ${sql.json(job as never)}), updated_at = now()
     WHERE user_id = ${userId} AND settings->'state'->'scanJob'->>'id' = ${String(job.id)}`;
  return r.count > 0;
}

/** The account background jobs act for: AGENT_OWNER_EMAIL, else the first ADMIN_EMAILS entry. */
export async function ownerUserId(): Promise<{ id: number; email: string } | null> {
  const email = (process.env.AGENT_OWNER_EMAIL || (process.env.ADMIN_EMAILS ?? "").split(",")[0] || "").trim().toLowerCase();
  if (!email) return null;
  const sql = await db();
  const [u] = await sql<{ id: string; email: string }[]>`SELECT id, email FROM users WHERE lower(email) = ${email}`;
  return u ? { id: Number(u.id), email: u.email } : null;
}
