/**
 * Snapshot recorder (B.33): the format and bounded in-memory buffer that historical depth (B.40 heatmaps) and
 * snapshot replay will be built on. Persistence is deliberately NOT added here: a server table needs a migration
 * (production requires authorisation) and a retention decision; B.40 adds it on this format.
 *
 * Rights: recordings are the subscriber's own market data. Every record carries the owner and the entitlement,
 * and the format marks it not-for-redistribution. Nothing here shares a recording with another user.
 */
import type { DepthSnapshot, OIObservation, QuoteEvent } from "../contracts/market-data.ts";

export const RECORD_FORMAT = "txp-microstructure-v1";

export type RecordBody =
  | { t: "q"; ltp: number; ltq?: number; ltt?: number; v?: number; b?: number; a?: number; bq?: number; aq?: number; oi?: number }
  | { t: "d"; lv: number; b: [number, number, number?][]; a: [number, number, number?][] }
  | { t: "o"; oi: number };

/** One line of a recording. Times are UTC seconds (receipt) and the raw exchange time when present. */
export type RecordLine = { r: number; x: number | null; i: string; q: string } & RecordBody;

export type RecordingHeader = {
  format: typeof RECORD_FORMAT;
  owner: number;
  provider: string;
  entitlement: "user-broker-session";
  redistribution: "not-permitted";
  lttOffsetS: number;
  startedAt: number;
};

export function toLine(o: { type: "quote"; quote: QuoteEvent } | { type: "depth"; depth: DepthSnapshot } | { type: "oi"; oi: OIObservation }): RecordLine {
  if (o.type === "quote") {
    const q = o.quote;
    if (q.p.nature !== "observed") throw new Error("only observed data is recorded");
    return { r: q.p.receiptTime, x: q.p.exchangeTime, i: q.p.instrument, q: q.p.quality, t: "q", ltp: q.ltp, ltq: q.ltq, ltt: q.ltt, v: q.cumVolume, b: q.bid, a: q.ask, bq: q.bidQty, aq: q.askQty, oi: q.oi };
  }
  if (o.type === "depth") {
    const d = o.depth;
    if (d.p.nature !== "observed") throw new Error("only observed data is recorded");
    const lv = (xs: DepthSnapshot["bids"]) => xs.map((l): [number, number, number?] => (l.orders === undefined ? [l.price, l.qty] : [l.price, l.qty, l.orders]));
    return { r: d.p.receiptTime, x: d.p.exchangeTime, i: d.p.instrument, q: d.p.quality, t: "d", lv: d.levels, b: lv(d.bids), a: lv(d.asks) };
  }
  const x = o.oi;
  return { r: x.p.receiptTime, x: x.p.exchangeTime, i: x.p.instrument, q: x.p.quality, t: "o", oi: x.oi };
}

/** Drops undefined fields so lines stay compact. */
export const serialize = (l: RecordLine) => JSON.stringify(l, (_k, v) => (v === undefined ? undefined : v));

/** Parses and validates one line; malformed lines are rejected, not repaired. */
export function parseLine(s: string): RecordLine | null {
  let o: unknown;
  try { o = JSON.parse(s); } catch { return null; }
  const l = o as Partial<RecordLine> & Record<string, unknown>;
  if (!l || typeof l !== "object" || !Number.isFinite(l.r) || typeof l.i !== "string" || typeof l.q !== "string") return null;
  if (!(l.x === null || Number.isFinite(l.x))) return null;
  if (l.t === "q") return Number.isFinite(l.ltp) ? (l as RecordLine) : null;
  if (l.t === "o") return Number.isFinite(l.oi) ? (l as RecordLine) : null;
  if (l.t === "d") {
    const okSide = (xs: unknown) => Array.isArray(xs) && xs.every((v) => Array.isArray(v) && v.length >= 2 && v.every(Number.isFinite));
    return Number.isFinite(l.lv) && okSide(l.b) && okSide(l.a) ? (l as RecordLine) : null;
  }
  return null;
}

/**
 * Bounded per-instrument ring buffer. When full, the oldest line of that instrument is dropped and counted, so a
 * gap in a replay is visible rather than silent.
 */
/** Fixed-capacity circular buffer per instrument: O(1) append; the oldest line is overwritten and counted as dropped. */
type Ring = { xs: RecordLine[]; head: number; dropped: number };

export class SnapshotRecorder {
  private buf = new Map<string, Ring>();
  readonly header: RecordingHeader;
  private readonly perInstrument: number;
  constructor(header: RecordingHeader, perInstrument = 20_000) { this.header = header; this.perInstrument = Math.max(1, perInstrument); }

  add(line: RecordLine) {
    let r = this.buf.get(line.i);
    if (!r) { r = { xs: [], head: 0, dropped: 0 }; this.buf.set(line.i, r); }
    if (r.xs.length < this.perInstrument) { r.xs.push(line); return; }
    r.xs[r.head] = line;
    r.head = (r.head + 1) % this.perInstrument;
    r.dropped++;
  }

  private ordered(r: Ring): RecordLine[] {
    return r.head === 0 ? r.xs : [...r.xs.slice(r.head), ...r.xs.slice(0, r.head)];
  }

  lines(instrument: string, from = -Infinity, to = Infinity): RecordLine[] {
    const r = this.buf.get(instrument);
    return r ? this.ordered(r).filter((l) => l.r >= from && l.r <= to) : [];
  }

  stats() {
    return [...this.buf.entries()].map(([i, r]) => {
      const xs = this.ordered(r);
      return { instrument: i, lines: xs.length, dropped: r.dropped, from: xs[0]?.r ?? null, to: xs[xs.length - 1]?.r ?? null };
    });
  }

  /** JSON Lines: the header, then every line in receipt order. */
  export(): string {
    const all = [...this.buf.values()].flatMap((r) => this.ordered(r)).sort((a, b) => a.r - b.r);
    return [JSON.stringify(this.header), ...all.map(serialize)].join("\n") + "\n";
  }
}

/** Storage estimate for planning retention: bytes per line × lines per second × session seconds. */
export function estimateSessionBytes(avgLineBytes: number, linesPerSecond: number, instruments: number, sessionSeconds = 22_500) {
  return Math.round(avgLineBytes * linesPerSecond * instruments * sessionSeconds);
}
