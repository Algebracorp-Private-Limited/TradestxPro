/**
 * Footprint inputs from files the user loads in their own browser (B.34). Nothing is uploaded or stored.
 *
 *  - `parseRecording`: a B.33 `txp-microstructure-v1` recording. Its quote lines are snapshots, so they feed the
 *    APPROXIMATE footprint through `inferFlowFromSnapshots` — never the true one.
 *  - `parseTradesCsv`: a trades file with one row per executed trade and a trade id. Rows become TradeEvents with
 *    provenance `entitlement: "user-file"`. A side column, when present, is used as given and marked
 *    `file-supplied`; without one, the tick rule is applied and marked `tick-rule`. Rows without a trade id are
 *    rejected (a row number is not a trade id).
 */
import type { DepthSnapshot, QuoteEvent, TradeEvent, TradeSide } from "../contracts/market-data.ts";
import type { Provenance } from "../contracts/provenance.ts";
import { RECORD_FORMAT, parseLine, type RecordingHeader } from "../microstructure/recorder.ts";
import { tickRule } from "../microstructure/trades.ts";

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2_000_000;

/** `depth`: depth snapshots by instrument in receipt order (B.39 DOM replay). Resting liquidity, never trades. */
export type RecordingImport = { header: RecordingHeader; quotes: Map<string, QuoteEvent[]>; depth: Map<string, DepthSnapshot[]>; lines: number; errors: string[] };

/** Parses a recording; quote lines are grouped by instrument in receipt order. */
export function parseRecording(text: string): RecordingImport | { error: string } {
  if (text.length > MAX_IMPORT_BYTES) return { error: "File is larger than 50 MB" };
  const rows = text.split(/\r?\n/);
  let header: RecordingHeader;
  try { header = JSON.parse(rows[0]); } catch { return { error: "First line is not a recording header" }; }
  if (!header || header.format !== RECORD_FORMAT) return { error: `Not a ${RECORD_FORMAT} recording` };
  if (header.redistribution !== "not-permitted") return { error: "Recording header has no usage restriction; refusing to load" };
  const quotes = new Map<string, QuoteEvent[]>();
  const depth = new Map<string, DepthSnapshot[]>();
  const errors: string[] = [];
  let lines = 0;
  for (let i = 1; i < rows.length && lines < MAX_IMPORT_ROWS; i++) {
    const s = rows[i].trim();
    if (!s) continue;
    const l = parseLine(s);
    if (!l) { if (errors.length < 20) errors.push(`line ${i + 1}: not a valid record`); continue; }
    lines++;
    if (l.t !== "q" && l.t !== "d") continue;
    const p: Provenance = {
      provider: header.provider, instrument: l.i, exchange: l.i.split(":")[0] ?? "", exchangeTime: l.x, receiptTime: l.r,
      quality: l.q === "stale" ? "stale" : "provider", freshness: "historical", entitlement: header.entitlement, nature: "observed", missing: [],
    };
    if (l.t === "d") {
      const lv = (xs: [number, number, number?][]) => xs.map(([price, qty, orders]) => (orders === undefined ? { price, qty } : { price, qty, orders }));
      const ds = depth.get(l.i) ?? [];
      ds.push({ p, bids: lv(l.b), asks: lv(l.a), levels: l.lv });
      depth.set(l.i, ds);
      continue;
    }
    const q: QuoteEvent = { p, ltp: l.ltp, ltq: l.ltq, ltt: l.ltt, cumVolume: l.v, bid: l.b, ask: l.a, bidQty: l.bq, askQty: l.aq, oi: l.oi };
    const xs = quotes.get(l.i) ?? [];
    xs.push(q);
    quotes.set(l.i, xs);
  }
  return { header, quotes, depth, lines, errors };
}

export type TradesImport = { trades: TradeEvent[]; rejected: { row: number; reason: string }[]; sideColumn: boolean; columns: string[] };

const ALIASES: Record<string, string[]> = {
  time: ["time", "timestamp", "datetime", "ts", "trade_time"],
  price: ["price", "px", "trade_price", "ltp"],
  qty: ["qty", "quantity", "size", "volume", "trade_qty"],
  side: ["side", "aggressor", "aggressor_side", "buy_sell"],
  id: ["trade_id", "tradeid", "id", "trade_no", "tradeno"],
};

/** Splits one CSV line (quotes and doubled quotes supported). */
export function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** Epoch seconds from epoch seconds/milliseconds or an ISO date (a value without a zone is read as IST). */
export function parseTime(s: string): number | null {
  if (/^\d{9,10}(\.\d+)?$/.test(s)) return Number(s);
  if (/^\d{12,13}$/.test(s)) return Number(s) / 1000;
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.test(s)) return null;
  const iso = s.replace(" ", "T");
  const ms = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}+05:30`);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

function parseSide(s: string): TradeSide | null {
  const v = s.toLowerCase();
  if (["b", "buy", "buyer", "bid-lift", "buy-aggressor", "1"].includes(v)) return "buy-aggressor";
  if (["s", "sell", "seller", "ask-hit", "sell-aggressor", "-1"].includes(v)) return "sell-aggressor";
  if (["", "u", "unknown", "n", "0"].includes(v)) return "unknown";
  return null;
}

/** Parses a trades CSV for one instrument. Rows must be in time order; out-of-order rows are rejected. */
export function parseTradesCsv(text: string, instrument: string, fileName = "file"): TradesImport | { error: string } {
  if (text.length > MAX_IMPORT_BYTES) return { error: "File is larger than 50 MB" };
  const rows = text.split(/\r?\n/).filter((r) => r.trim().length);
  if (rows.length < 2) return { error: "The file needs a header row and at least one trade" };
  const head = splitCsv(rows[0]).map((h) => h.toLowerCase().replace(/[\s-]+/g, "_"));
  const col = (k: string) => head.findIndex((h) => ALIASES[k].includes(h));
  const ci = { time: col("time"), price: col("price"), qty: col("qty"), side: col("side"), id: col("id") };
  const need = (["time", "price", "qty", "id"] as const).filter((k) => ci[k] < 0);
  if (need.length) return { error: `Missing column${need.length > 1 ? "s" : ""}: ${need.map((k) => (k === "id" ? "trade_id" : k)).join(", ")}. Each row must be one executed trade with its trade id.` };
  const rejected: TradesImport["rejected"] = [];
  const raw: { t: number; price: number; qty: number; id: string; side: TradeSide | null }[] = [];
  const seen = new Set<string>();
  let lastT = -Infinity;
  for (let i = 1; i < rows.length && raw.length < MAX_IMPORT_ROWS; i++) {
    const c = splitCsv(rows[i]);
    const t = parseTime(c[ci.time] ?? ""), price = Number(c[ci.price]), qty = Number(c[ci.qty]), id = (c[ci.id] ?? "").trim();
    const side = ci.side >= 0 ? parseSide(c[ci.side] ?? "") : null;
    const bad = t === null ? "invalid time" : !(price > 0) ? "invalid price" : !(qty > 0) ? "invalid quantity" : !id ? "no trade id" : seen.has(id) ? "duplicate trade id" : ci.side >= 0 && side === null ? "unrecognised side" : t < lastT ? "out of time order" : null;
    if (bad) { rejected.push({ row: i + 1, reason: bad }); continue; }
    seen.add(id); lastT = t!;
    raw.push({ t: t!, price, qty, id, side });
  }
  const ticks = ci.side < 0 ? tickRule(raw.map((r) => r.price)) : [];
  const trades: TradeEvent[] = raw.map((r, i) => {
    const side = ci.side >= 0 ? r.side! : ticks[i];
    const sideMethod: TradeEvent["sideMethod"] = side === "unknown" ? "none" : ci.side >= 0 ? "file-supplied" : "tick-rule";
    return {
      p: {
        provider: `User file: ${fileName.slice(0, 80)}`, instrument, exchange: instrument.split(":")[0] ?? "", exchangeTime: r.t, receiptTime: r.t,
        quality: "provider", freshness: "historical", entitlement: "user-file", nature: "observed",
        missing: ci.side >= 0 ? ["side verification"] : ["aggressor flag"],
      },
      price: r.price, qty: r.qty, tradeId: r.id, side, sideMethod,
    };
  });
  return { trades, rejected, sideColumn: ci.side >= 0, columns: head };
}
