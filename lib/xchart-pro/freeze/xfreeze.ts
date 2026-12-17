/**
 * XFreeze (B.66): immutable analytical snapshots of a chart.
 *
 * A frozen bundle carries the B.03.11 snapshot contract plus the observed bars the chart showed (copied as
 * loaded — never generated), and a digest of every active indicator output computed on those bars. The
 * content is hashed with SHA-256 over a canonical JSON form, so any change to bars, state or study values
 * is detectable. Reopening a bundle verifies the hash, re-checks the bar checksum, recomputes the indicators
 * from the stored bars and compares them with the frozen digests. Comparing with live data reports which
 * frozen bars were revised, how many bars arrived after the freeze, and how the chart state has changed.
 *
 * Only state that this package can reproduce is frozen: bars, chart type, timeframe, indicators (with
 * parameters) and drawings. Other analytical modules that were switched on are recorded by name only; their
 * outputs are not frozen and are not claimed to be reproducible.
 */
import type { DrawingInstance } from "../instance.ts";
import { barsChecksum, validateSnapshot, type FrozenSnapshot } from "../contracts/snapshot.ts";
import { withDefaults, type Bar } from "../../ta/catalog.ts";
import { CHART_INDICATOR_BY_ID } from "../../ta/chart-catalog.ts";
import { buildDerived, cleanSettings, isPriceStyle, isTerminalStyle, usableOnPriceAxis } from "../chart-types.ts";

export const XFREEZE_VERSION = "xfreeze-1";
export const MAX_SNAPSHOTS = 20;
export const MAX_BARS = 5000;
/** Total characters the snapshot store may use in browser storage (localStorage is typically ~5 MB). */
export const MAX_STORE_CHARS = 4_000_000;
const TAIL = 20;

export type IndicatorRef = { uid: string; id: string; params: Record<string, number> };
export type StudyOutput = { key: string; label: string; n: number; digest: string; last: number | null; tail: (number | null)[] };
export type StudyRecord = { uid: string; id: string; name: string; params: Record<string, number>; outputs: StudyOutput[]; error?: string };

export type FreezeInput = {
  exchange: string;
  symbol: string;
  timeframe: string;
  style: string;
  /** Settings of the selected price-based chart type (Renko box size, …); ignored for time-based types. */
  typeSettings?: Record<string, unknown>;
  bars: Bar[];
  source: string;
  name: string;
  delayed: string | null;
  intraday: boolean;
  indicators: IndicatorRef[];
  drawings: DrawingInstance[];
  /** True when the chart was in replay: the bars end at the replay cursor, not at the latest bar. */
  replay: boolean;
  /** Other analytical modules switched on at freeze time (recorded by name only). */
  modules: string[];
  createdAt: number;
};

export type FrozenBundle = {
  schema: "xchart.freeze";
  version: 1;
  engine: string;
  id: string;
  hash: string;
  snapshot: FrozenSnapshot;
  bars: Bar[];
  /** Bars dropped from the start because the chart had more than MAX_BARS. */
  truncated: number;
  context: { source: string; name: string; delayed: string | null; intraday: boolean; replay: boolean; modules: string[] };
  /** Cleaned settings of a price-based chart type (hashed); null for time-based types. */
  chartSettings: Record<string, unknown> | null;
  studies: StudyRecord[];
  /** Editable label and note: outside the hash, so renaming never changes the frozen content. */
  meta: { label: string; note: string };
};

/** JSON with sorted object keys and no undefined members: the hashed form. Non-finite numbers become null. */
export function canonicalJson(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return Number.isFinite(v) ? JSON.stringify(v) : "null";
  if (typeof v === "string" || typeof v === "boolean") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return "null";
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

const num = (x: number) => (Number.isFinite(x) ? x : null);
/** Values rounded to 12 significant digits so the digest is stable across formatting, not across maths. */
const sig = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(12)) : null);

export type StudyBasis = { style: string; settings: Record<string, unknown> | null };

/**
 * The series indicators run on, exactly as PriceChart does it: price-based chart types (Renko, Kagi, Point &
 * Figure, Line Break, Range) compute on the derived bars with no intraday context, and indicators that need
 * volume or session time are not shown on them; time-based types compute on the candles.
 */
export function studySeries(bars: Bar[], basis: StudyBasis, intraday: boolean): { bars: Bar[]; intraday: boolean; derived: boolean; error?: string } {
  if (!isTerminalStyle(basis.style) || !isPriceStyle(basis.style)) return { bars, intraday, derived: false };
  const b = buildDerived(basis.style, bars, basis.settings ?? undefined);
  if (!b.ok) return { bars, intraday, derived: false, error: b.error };
  return { bars: b.bars, intraday: false, derived: true };
}

/** Computes each indicator on `bars` and digests its outputs. Unknown ids are recorded with an error, never dropped. */
export async function computeStudies(indicators: IndicatorRef[], candles: Bar[], intraday0: boolean, basis: StudyBasis = { style: "candles", settings: null }): Promise<StudyRecord[]> {
  const out: StudyRecord[] = [];
  const { bars, intraday, derived } = studySeries(candles, basis, intraday0);
  for (const ind of indicators) {
    const def = CHART_INDICATOR_BY_ID[ind.id];
    if (!def) { out.push({ uid: ind.uid, id: ind.id, name: ind.id, params: { ...ind.params }, outputs: [], error: "indicator not in this build's catalogue" }); continue; }
    if (derived && !usableOnPriceAxis(ind.id)) { out.push({ uid: ind.uid, id: ind.id, name: def.name, params: withDefaults(def, ind.params), outputs: [], error: "hidden on price-based chart types (needs volume or session time), as on the chart" }); continue; }
    const params = withDefaults(def, ind.params);
    const outputs: StudyOutput[] = [];
    for (const o of def.compute(bars, params, { intraday })) {
      const vals = o.values.map(sig);
      // Displayed values are read at the as-of bar, as the chart legend does. Some outputs (Ichimoku spans) are
      // projected past the last bar; the projection is still in the hashed digest but is not the as-of value.
      const at = bars.length - 1;
      const last = at >= 0 && at < vals.length ? vals[at] : null;
      outputs.push({ key: o.key, label: o.label, n: vals.length, digest: await sha256Hex(canonicalJson(vals)), last, tail: o.values.slice(Math.max(0, at - TAIL + 1), at + 1).map(num) });
    }
    out.push({ uid: ind.uid, id: ind.id, name: def.name, params, outputs });
  }
  return out;
}

const hashable = (b: Omit<FrozenBundle, "hash" | "id" | "meta">) => canonicalJson({ ...b, snapshot: { ...b.snapshot, id: undefined } });

/** Freezes the chart. The bars must be the ones the chart shows (already cut at the replay cursor in replay). */
export async function freezeChart(input: FreezeInput, meta: { label?: string; note?: string } = {}): Promise<FrozenBundle> {
  if (!input.bars.length) throw new Error("Nothing to freeze: the chart has no bars.");
  for (let i = 1; i < input.bars.length; i++) if (!(input.bars[i].t > input.bars[i - 1].t)) throw new Error("Bars must be in strictly increasing time order.");
  const truncated = Math.max(0, input.bars.length - MAX_BARS);
  const bars = input.bars.slice(truncated).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
  const first = bars[0].t, lastT = bars[bars.length - 1].t;
  const indicators = input.indicators.map((i) => ({ id: i.id, params: { ...i.params } }));
  const snapshot: FrozenSnapshot = {
    schema: "xchart.snapshot", version: 1, frozen: true, id: "",
    createdAt: input.createdAt,
    instrument: { exchange: input.exchange, symbol: input.symbol },
    asOf: lastT,
    chart: { timeframe: input.timeframe, style: input.style },
    drawings: structuredClone(input.drawings),
    indicators,
    marketDataRef: { source: input.source, firstBar: first, lastBar: lastT, bars: bars.length, checksum: barsChecksum(bars) },
    overlays: [],
  };
  const chartSettings = isTerminalStyle(input.style) && isPriceStyle(input.style) ? cleanSettings(input.style, input.typeSettings) : null;
  const studies = await computeStudies(input.indicators, bars, input.intraday, { style: input.style, settings: chartSettings });
  const body = {
    schema: "xchart.freeze" as const, version: 1 as const, engine: XFREEZE_VERSION, snapshot, bars, truncated, chartSettings,
    context: { source: input.source, name: input.name, delayed: input.delayed, intraday: input.intraday, replay: input.replay, modules: [...input.modules] },
    studies,
  };
  const hash = await sha256Hex(hashable(body));
  const id = hash.slice(0, 16);
  return deepFreeze({ ...body, snapshot: { ...snapshot, id }, id, hash, meta: { label: (meta.label ?? "").slice(0, 80), note: (meta.note ?? "").slice(0, 500) } });
}

export function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

export type StudyCheck = { uid: string; name: string; key: string; status: "reproduced" | "differs" | "missing"; maxTailDiff: number | null };
export type Verification = { ok: boolean; hashOk: boolean; checksumOk: boolean; contract: string[]; structure: string[]; studies: StudyCheck[] };

/** Shape checks for anything read from storage or a file, before it is trusted. */
export function checkBundleShape(x: unknown): string[] {
  const b = x as FrozenBundle;
  if (!b || typeof b !== "object" || b.schema !== "xchart.freeze") return ["not an XFreeze snapshot"];
  const e: string[] = [];
  if (b.version !== 1) e.push("unsupported XFreeze version");
  if (typeof b.hash !== "string" || !/^[0-9a-f]{64}$/.test(b.hash)) e.push("hash missing");
  if (b.id !== b.hash?.slice(0, 16) || b.snapshot?.id !== b.id) e.push("id does not match the hash");
  if (!Array.isArray(b.bars) || !b.bars.length || b.bars.length > MAX_BARS) e.push("bars missing or too many");
  else if (!b.bars.every((r) => r && [r.t, r.o, r.h, r.l, r.c, r.v].every((v) => typeof v === "number" && Number.isFinite(v)))) e.push("bars must be finite numbers");
  if (!Array.isArray(b.studies)) e.push("studies missing");
  if (!b.context || typeof b.context.source !== "string" || !Array.isArray(b.context.modules)) e.push("context missing");
  if (b.chartSettings !== null && (typeof b.chartSettings !== "object" || Array.isArray(b.chartSettings))) e.push("chart settings malformed");
  if (!b.meta || typeof b.meta.label !== "string" || typeof b.meta.note !== "string") e.push("meta missing");
  // A matching hash proves integrity, not that the content is well formed: the contract must hold too.
  if (!b.snapshot || typeof b.snapshot !== "object") e.push("snapshot missing");
  else {
    e.push(...validateSnapshot(b.snapshot).map((x) => `snapshot: ${x}`));
    const ins = b.snapshot.instrument, ch = b.snapshot.chart;
    if (typeof ins?.exchange !== "string" || typeof ins?.symbol !== "string") e.push("snapshot: instrument must be text");
    if (!ch || typeof ch.timeframe !== "string" || typeof ch.style !== "string") e.push("snapshot: chart timeframe and style required");
    const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
    const numMap = (x: unknown) => obj(x) && Object.values(x).every((v) => typeof v === "number" && Number.isFinite(v));
    const numOrNull = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
    if (Array.isArray(b.studies) && !b.studies.every((x) => obj(x) && typeof x.uid === "string" && typeof x.id === "string" && typeof x.name === "string" && numMap(x.params) && (x.error === undefined || typeof x.error === "string")
      && Array.isArray(x.outputs) && x.outputs.every((o) => obj(o) && typeof o.key === "string" && typeof o.label === "string" && typeof o.digest === "string" && Number.isInteger(o.n) && numOrNull(o.last) && Array.isArray(o.tail) && o.tail.every(numOrNull)))) e.push("studies malformed");
    const sn = b.snapshot as unknown as Record<string, unknown>;
    if (Array.isArray(sn.drawings) && !(sn.drawings as unknown[]).every((d) => obj(d) && typeof d.id === "string" && typeof d.tool === "string" && Array.isArray(d.points))) e.push("snapshot: drawings malformed");
    if (Array.isArray(sn.indicators) && !(sn.indicators as unknown[]).every((i) => obj(i) && typeof i.id === "string" && numMap(i.params))) e.push("snapshot: indicators malformed");
    if (Array.isArray(sn.overlays) && !(sn.overlays as unknown[]).every(obj)) e.push("snapshot: overlays malformed");
    const m = sn.marketDataRef;
    if (!obj(m) || typeof m.source !== "string" || typeof m.checksum !== "string" || ![m.firstBar, m.lastBar, m.bars].every((v) => typeof v === "number" && Number.isFinite(v))) e.push("snapshot: market-data reference malformed");
    if (Array.isArray(b.studies) && Array.isArray(sn.indicators) && b.studies.length !== (sn.indicators as unknown[]).length) e.push("studies do not match the indicators");
  }
  return e;
}

export const basisOf = (b: FrozenBundle): StudyBasis => ({ style: b.snapshot.chart.style, settings: b.chartSettings });

/** Reopens a bundle: hash, bar checksum, contract, then recomputes every study from the stored bars. */
export async function verifyBundle(b: FrozenBundle): Promise<Verification> {
  const structure = checkBundleShape(b);
  if (structure.length) return { ok: false, hashOk: false, checksumOk: false, contract: [], structure, studies: [] };
  const { hash: _h, id: _i, meta: _m, ...body } = b;
  void _h; void _i; void _m;
  const hashOk = (await sha256Hex(hashable(body))) === b.hash;
  const checksumOk = barsChecksum(b.bars) === b.snapshot.marketDataRef.checksum && b.bars.length === b.snapshot.marketDataRef.bars;
  const contract = validateSnapshot(b.snapshot);
  const refs: IndicatorRef[] = b.studies.map((s) => ({ uid: s.uid, id: s.id, params: s.params }));
  const again = await computeStudies(refs, b.bars, b.context.intraday, basisOf(b));
  const studies: StudyCheck[] = [];
  b.studies.forEach((s, i) => {
    const r = again[i];
    for (const o of s.outputs) {
      const n = r?.outputs.find((x) => x.key === o.key);
      if (!n) { studies.push({ uid: s.uid, name: s.name, key: o.key, status: "missing", maxTailDiff: null }); continue; }
      let d = 0;
      o.tail.forEach((v, k) => { const w = n.tail[k]; if (v !== null && w !== null && w !== undefined) d = Math.max(d, Math.abs(v - w)); else if ((v === null) !== (w === null)) d = Infinity; });
      studies.push({ uid: s.uid, name: s.name, key: o.key, status: n.digest === o.digest ? "reproduced" : "differs", maxTailDiff: Number.isFinite(d) ? d : null });
    }
  });
  const ok = hashOk && checksumOk && !contract.length && studies.every((s) => s.status === "reproduced");
  return { ok, hashOk, checksumOk, contract, structure, studies };
}

export type Revision = { t: number; fields: string[] };
export type LiveComparison = {
  sameInstrument: boolean;
  matched: number;
  missing: number;
  revised: Revision[];
  newBars: number;
  frozenClose: number;
  liveClose: number | null;
  change: number | null;
  changePct: number | null;
  /** Per study output: frozen last value at asOf vs the same study on live bars up to asOf. */
  studies: { uid: string; name: string; key: string; frozen: number | null; live: number | null; diff: number | null }[];
  indicators: { added: string[]; removed: string[] };
  drawings: { added: number; removed: number; changed: number };
  sameData: boolean;
};

const label = (i: { id: string; params: Record<string, number> }) => `${i.id}(${Object.keys(i.params).sort().map((k) => `${k}=${i.params[k]}`).join(",")})`;

/** Compares a frozen bundle with the live chart. Causal: live studies are computed only on bars up to asOf. */
export async function compareWithLive(
  b: FrozenBundle,
  live: { exchange: string; symbol: string; timeframe: string; bars: Bar[]; indicators: IndicatorRef[]; drawings: DrawingInstance[] },
): Promise<LiveComparison> {
  const sameInstrument = live.symbol === b.snapshot.instrument.symbol && live.exchange === b.snapshot.instrument.exchange && live.timeframe === b.snapshot.chart.timeframe;
  const byT = new Map(live.bars.map((x) => [x.t, x]));
  let matched = 0, missing = 0;
  const revised: Revision[] = [];
  for (const f of b.bars) {
    const l = byT.get(f.t);
    if (!l) { missing++; continue; }
    matched++;
    const fields = (["o", "h", "l", "c", "v"] as const).filter((k) => l[k] !== f[k]);
    if (fields.length) revised.push({ t: f.t, fields });
  }
  const asOf = b.snapshot.asOf;
  const newBars = live.bars.filter((x) => x.t > asOf).length;
  const frozenClose = b.bars[b.bars.length - 1].c;
  const liveClose = live.bars.length ? live.bars[live.bars.length - 1].c : null;
  const change = sameInstrument && liveClose !== null ? liveClose - frozenClose : null;
  const changePct = change !== null && frozenClose !== 0 ? (change / frozenClose) * 100 : null;
  const cut = live.bars.filter((x) => x.t >= b.bars[0].t && x.t <= asOf);
  const sameData = sameInstrument && barsChecksum(cut) === b.snapshot.marketDataRef.checksum && cut.length === b.bars.length;
  const studies: LiveComparison["studies"] = [];
  if (sameInstrument && cut.length) {
    const again = await computeStudies(b.studies.map((s) => ({ uid: s.uid, id: s.id, params: s.params })), cut, b.context.intraday, basisOf(b));
    b.studies.forEach((s, i) => {
      for (const o of s.outputs) {
        const n = again[i]?.outputs.find((x) => x.key === o.key);
        const lv = n?.last ?? null;
        studies.push({ uid: s.uid, name: s.name, key: o.key, frozen: o.last, live: lv, diff: o.last !== null && lv !== null ? lv - o.last : null });
      }
    });
  }
  // Multiset difference: two identical indicators count twice, so removing one of them is reported.
  const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  const fz = count(b.snapshot.indicators.map(label)), lv = count(live.indicators.map(label));
  const minus = (a: Map<string, number>, c: Map<string, number>) => [...a].flatMap(([k, n]) => Array<string>(Math.max(0, n - (c.get(k) ?? 0))).fill(k));
  const fd = new Map(b.snapshot.drawings.map((d) => [d.id, canonicalJson(d)])), ld = new Map(live.drawings.map((d) => [d.id, canonicalJson(d)]));
  let changed = 0;
  for (const [id, j] of fd) if (ld.has(id) && ld.get(id) !== j) changed++;
  return {
    sameInstrument, matched, missing, revised, newBars, frozenClose, liveClose, change, changePct, studies,
    indicators: { added: minus(lv, fz), removed: minus(fz, lv) },
    drawings: { added: [...ld.keys()].filter((k) => !fd.has(k)).length, removed: [...fd.keys()].filter((k) => !ld.has(k)).length, changed },
    sameData,
  };
}

export type StoreResult = { ok: true; list: FrozenBundle[] } | { ok: false; error: string };

/** Adds a bundle to the list: newest first, immutable (same id must carry the same hash), capped by count and size. */
export function addToStore(list: FrozenBundle[], b: FrozenBundle): StoreResult {
  const existing = list.find((x) => x.id === b.id);
  if (existing) return existing.hash === b.hash ? { ok: true, list } : { ok: false, error: "A different snapshot already uses this id." };
  if (list.length >= MAX_SNAPSHOTS) return { ok: false, error: `At most ${MAX_SNAPSHOTS} snapshots are kept. Delete one first.` };
  const next = [b, ...list];
  if (JSON.stringify(next).length > MAX_STORE_CHARS) return { ok: false, error: "Not enough browser storage for this snapshot. Export and delete older snapshots first." };
  return { ok: true, list: next };
}

/** Only the label and note may change; the frozen content and its hash stay as they were. */
export function relabel(b: FrozenBundle, meta: { label: string; note: string }): FrozenBundle {
  return deepFreeze({ ...b, meta: { label: meta.label.slice(0, 80), note: meta.note.slice(0, 500) } });
}

/** Parses stored or imported JSON; anything malformed is dropped (stored) or reported (imported). */
export function parseBundles(raw: unknown): { bundles: FrozenBundle[]; rejected: string[] } {
  const arr = Array.isArray(raw) ? raw : [raw];
  const bundles: FrozenBundle[] = [], rejected: string[] = [];
  for (const x of arr.slice(0, MAX_SNAPSHOTS)) {
    const e = checkBundleShape(x);
    if (e.length) rejected.push(e[0]);
    else bundles.push(deepFreeze(x as FrozenBundle));
  }
  return { bundles, rejected };
}
