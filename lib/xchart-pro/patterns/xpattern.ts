/**
 * XPattern Builder (B.60): user-defined bar patterns as declarative data. A pattern is a window of `bars` bars
 * (bar 0 = the bar being tested, bar k = k bars earlier) and a list of conditions that must all hold. Nothing here
 * evaluates code: a pattern is JSON checked key by key against this contract (unknown keys and values are refused),
 * capped in size, and run by the fixed evaluator below. User patterns are not library detectors and are not counted
 * as such.
 *
 * Conditions (all use bars inside the window only, so a match at bar i uses bars ≤ i):
 *   compare     A(bar a, measure) op factor × B(bar b, measure) [+ offset × ATR(14) at bar 0], or against a constant
 *   direction   bar k is up (close > open), down, or a doji (body ≤ dojiPct × range)
 *   volume      volume of bar k ≥ / ≤ factor × the average volume of the `length` bars before bar k
 *   trend       close of bar 0 above / below SMA(length) at bar 0
 *   swing       bar k is a swing high / low with `strength` bars on each side, all inside the window (k ≥ strength)
 *   oi          OI change over bar k is up / down (needs an aligned OI series; otherwise the pattern is unavailable)
 *
 * Measures: open, high, low, close, volume, body (|close − open|), range (high − low), upperWick, lowerWick, mid.
 */
export const XPATTERN_VERSION = "xpattern-1";
export const PATTERN_PREFIX = "p-";
export const MAX_PATTERN_BARS = 8;
export const MAX_CONDITIONS = 20;
export const MAX_PATTERN_BYTES = 8_000;
export const MAX_USER_PATTERNS = 50;

export const MEASURES = ["open", "high", "low", "close", "volume", "body", "range", "upperWick", "lowerWick", "mid"] as const;
export type Measure = (typeof MEASURES)[number];
export const OPS = ["gt", "gte", "lt", "lte"] as const;
export type Op = (typeof OPS)[number];
export const OP_LABEL: Record<Op, string> = { gt: ">", gte: "≥", lt: "<", lte: "≤" };

export type Term = { bar: number; measure: Measure };
export type Condition =
  | { kind: "compare"; left: Term; op: Op; right: Term | { value: number }; factor?: number; atrOffset?: number }
  | { kind: "direction"; bar: number; dir: "up" | "down" | "doji"; dojiPct?: number }
  | { kind: "volume"; bar: number; op: "gte" | "lte"; factor: number; length: number }
  | { kind: "trend"; dir: "above" | "below"; length: number }
  | { kind: "swing"; bar: number; type: "high" | "low"; strength: number }
  | { kind: "oi"; bar: number; dir: "up" | "down" };
export type PatternSpec = { id: string; name: string; version: 1; bars: number; bias: "bullish" | "bearish" | "neutral"; description?: string; conditions: Condition[] };

export type PBar = { t: number; o: number; h: number; l: number; c: number; v?: number };
export type PatternMatch = { index: number; t: number };
export type PatternRun =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XPATTERN_VERSION; matches: PatternMatch[]; tested: number; warmup: number; description: string;
    /** Bars (after the warm-up) where no condition failed but one could not be computed (missing volume or OI). */
    unknown?: number[];
  };

// ---------------------------------------------------------------- validation (data only, strict keys)

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
const isNum = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
function keys(o: Record<string, unknown>, allowed: string[], where: string, e: string[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) e.push(`${where}: unknown key "${k}"`);
}
function termErr(t: unknown, bars: number, where: string, e: string[]) {
  if (!isObj(t)) return void e.push(`${where}: must be an object`);
  if ("value" in t) { keys(t, ["value"], where, e); if (!isNum(t.value, -1e12, 1e12)) e.push(`${where}.value: must be a finite number`); return; }
  keys(t, ["bar", "measure"], where, e);
  if (!isInt(t.bar, 0, bars - 1)) e.push(`${where}.bar: must be 0…${bars - 1}`);
  if (!MEASURES.includes(t.measure as Measure)) e.push(`${where}.measure: unknown measure`);
}

/** Validates an unknown value as a user pattern. Returns the pattern (a deep copy) or the list of errors. */
export function checkPattern(x: unknown): { ok: true; spec: PatternSpec } | { ok: false; errors: string[] } {
  const e: string[] = [];
  let size = Infinity;
  try { size = JSON.stringify(x)?.length ?? Infinity; } catch { /* cyclic */ }
  if (size > MAX_PATTERN_BYTES) return { ok: false, errors: [`pattern must be at most ${MAX_PATTERN_BYTES} bytes of JSON`] };
  if (!isObj(x)) return { ok: false, errors: ["pattern must be a JSON object"] };
  keys(x, ["id", "name", "version", "bars", "bias", "description", "conditions"], "pattern", e);
  if (typeof x.id !== "string" || !/^p-[a-z0-9-]{1,46}$/.test(x.id)) e.push(`id must start with "${PATTERN_PREFIX}" and use a–z, 0–9 and hyphens (at most 48 characters)`);
  if (typeof x.name !== "string" || !x.name.trim() || x.name.length > 60) e.push("name must be 1–60 characters");
  if (x.version !== 1) e.push("version must be 1");
  if (!["bullish", "bearish", "neutral"].includes(x.bias as string)) e.push("bias must be bullish, bearish or neutral");
  if (x.description !== undefined && (typeof x.description !== "string" || x.description.length > 300)) e.push("description must be at most 300 characters");
  const bars = isInt(x.bars, 1, MAX_PATTERN_BARS) ? x.bars : (e.push(`bars must be an integer 1…${MAX_PATTERN_BARS}`), MAX_PATTERN_BARS);
  if (!Array.isArray(x.conditions) || x.conditions.length < 1 || x.conditions.length > MAX_CONDITIONS) e.push(`conditions must be a list of 1–${MAX_CONDITIONS}`);
  else x.conditions.forEach((c, i) => {
    const w = `conditions[${i}]`;
    if (!isObj(c)) return void e.push(`${w}: must be an object`);
    const barOk = (b: unknown, lo = 0) => { if (!isInt(b, lo, bars - 1)) e.push(`${w}.bar: must be ${lo}…${bars - 1}`); };
    switch (c.kind) {
      case "compare":
        keys(c, ["kind", "left", "op", "right", "factor", "atrOffset"], w, e);
        termErr(c.left, bars, `${w}.left`, e); termErr(c.right, bars, `${w}.right`, e);
        if (isObj(c.left) && "value" in c.left) e.push(`${w}.left: must be a bar measure`);
        if (!OPS.includes(c.op as Op)) e.push(`${w}.op: must be gt, gte, lt or lte`);
        if (c.factor !== undefined && !isNum(c.factor, 0, 100)) e.push(`${w}.factor: must be within 0…100`);
        if (c.atrOffset !== undefined && !isNum(c.atrOffset, -10, 10)) e.push(`${w}.atrOffset: must be within −10…10`);
        break;
      case "direction":
        keys(c, ["kind", "bar", "dir", "dojiPct"], w, e); barOk(c.bar);
        if (!["up", "down", "doji"].includes(c.dir as string)) e.push(`${w}.dir: must be up, down or doji`);
        if (c.dojiPct !== undefined && !isNum(c.dojiPct, 0, 0.5)) e.push(`${w}.dojiPct: must be within 0…0.5`);
        break;
      case "volume":
        keys(c, ["kind", "bar", "op", "factor", "length"], w, e); barOk(c.bar);
        if (!["gte", "lte"].includes(c.op as string)) e.push(`${w}.op: must be gte or lte`);
        if (!isNum(c.factor, 0, 100)) e.push(`${w}.factor: must be within 0…100`);
        if (!isInt(c.length, 2, 200)) e.push(`${w}.length: must be 2…200`);
        break;
      case "trend":
        keys(c, ["kind", "dir", "length"], w, e);
        if (!["above", "below"].includes(c.dir as string)) e.push(`${w}.dir: must be above or below`);
        if (!isInt(c.length, 2, 400)) e.push(`${w}.length: must be 2…400`);
        break;
      case "swing":
        keys(c, ["kind", "bar", "type", "strength"], w, e);
        if (!["high", "low"].includes(c.type as string)) e.push(`${w}.type: must be high or low`);
        if (!isInt(c.strength, 1, 3)) e.push(`${w}.strength: must be 1…3`);
        else if (!isInt(c.bar, c.strength, bars - 1 - c.strength)) e.push(`${w}.bar: a swing needs ${c.strength} bars on each side inside the window (bar ${c.strength}…${bars - 1 - c.strength})`);
        break;
      case "oi":
        keys(c, ["kind", "bar", "dir"], w, e); barOk(c.bar);
        if (!["up", "down"].includes(c.dir as string)) e.push(`${w}.dir: must be up or down`);
        break;
      default: e.push(`${w}.kind: unknown condition kind`);
    }
  });
  return e.length ? { ok: false, errors: e } : { ok: true, spec: structuredClone(x) as PatternSpec };
}

// ---------------------------------------------------------------- evaluation

function measure(b: PBar, m: Measure): number {
  switch (m) {
    case "open": return b.o; case "high": return b.h; case "low": return b.l; case "close": return b.c;
    case "volume": return b.v ?? NaN; case "body": return Math.abs(b.c - b.o); case "range": return b.h - b.l;
    case "upperWick": return b.h - Math.max(b.o, b.c); case "lowerWick": return Math.min(b.o, b.c) - b.l; case "mid": return (b.h + b.l) / 2;
  }
}
const cmp = (a: number, op: Op, b: number) => (op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : a <= b);
/** Wilder ATR(14), causal. */
function atr14(bars: readonly PBar[]): number[] {
  const out = new Array(bars.length).fill(NaN);
  let a = NaN, sum = 0;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
    if (i <= 14) { sum += tr; if (i === 14) a = sum / 14; } else a = (a * 13 + tr) / 14;
    out[i] = a;
  }
  return out;
}

/** Which inputs the pattern needs. */
export function needs(spec: PatternSpec): { volume: boolean; oi: boolean; atr: boolean; lookback: number } {
  let volume = false, oi = false, atr = false, lookback = spec.bars - 1;
  for (const c of spec.conditions) {
    if (c.kind === "volume") { volume = true; lookback = Math.max(lookback, c.bar + c.length); }
    if (c.kind === "compare") {
      if (c.left.measure === "volume" || ("measure" in c.right && c.right.measure === "volume")) volume = true;
      if (c.atrOffset) { atr = true; lookback = Math.max(lookback, 14); }
    }
    if (c.kind === "trend") lookback = Math.max(lookback, c.length - 1);
    if (c.kind === "oi") { oi = true; lookback = Math.max(lookback, c.bar + 1); }
  }
  return { volume, oi, atr, lookback };
}

/** Runs a validated pattern over completed bars. A match at bar i uses bars ≤ i only. */
/** Why a pattern cannot run on these bars (invalid, or data it uses is missing), or null when it can. */
export function patternUnavailable(spec: PatternSpec, bars: readonly PBar[], opts: { oi?: readonly number[] | null } = {}): string | null {
  const chk = checkPattern(spec);
  if (!chk.ok) return `Invalid pattern: ${chk.errors[0]}`;
  const need = needs(spec);
  if (need.volume && !bars.some((b) => (b.v ?? 0) > 0)) return "The pattern uses volume, and this series has none.";
  if (need.oi && !(opts.oi && opts.oi.length === bars.length)) return "The pattern uses OI; turn on XInterest on a daily F&O chart.";
  return null;
}

export function runPattern(spec: PatternSpec, bars: readonly PBar[], opts: { oi?: readonly number[] | null } = {}): PatternRun {
  const why = patternUnavailable(spec, bars, opts);
  if (why) return { status: "unavailable", reason: why };
  const need = needs(spec);
  const oi = opts.oi && opts.oi.length === bars.length ? opts.oi : null;
  const atr = need.atr ? atr14(bars) : null;
  const closes = bars.map((b) => b.c);
  const prefix = [0];
  for (const c of closes) prefix.push(prefix[prefix.length - 1] + c);
  const vols = bars.map((b) => b.v ?? NaN);
  const matches: PatternMatch[] = [];
  const unknown: number[] = [];
  let tested = 0;
  const at = (i: number, k: number) => bars[i - k];
  for (let i = need.lookback; i < bars.length; i++) {
    tested++;
    // A condition that cannot be computed (missing data) is unknown, not failed: the bar matches only when every
    // condition holds, and is unknown when none failed but one could not be computed.
    let ok = true, unk = false;
    for (const c of spec.conditions) {
      if (!ok) break;
      switch (c.kind) {
        case "compare": {
          const a = measure(at(i, c.left.bar), c.left.measure);
          let b = "value" in c.right ? c.right.value : measure(at(i, c.right.bar), c.right.measure) * (c.factor ?? 1);
          if (c.atrOffset) b += c.atrOffset * atr![i];
          if (!Number.isFinite(a) || !Number.isFinite(b)) { unk = true; break; }
          ok = cmp(a, c.op, b);
          break;
        }
        case "direction": {
          const x = at(i, c.bar), body = Math.abs(x.c - x.o), range = x.h - x.l;
          ok = c.dir === "up" ? x.c > x.o : c.dir === "down" ? x.c < x.o : range > 0 && body <= (c.dojiPct ?? 0.1) * range;
          break;
        }
        case "volume": {
          const j = i - c.bar, w = vols.slice(j - c.length, j).filter(Number.isFinite);
          const avg = w.length === c.length ? w.reduce((s, v) => s + v, 0) / c.length : NaN;
          if (!Number.isFinite(vols[j]) || !(avg > 0)) { unk = true; break; }
          ok = c.op === "gte" ? vols[j] >= c.factor * avg : vols[j] <= c.factor * avg;
          break;
        }
        case "trend": {
          const sma = (prefix[i + 1] - prefix[i + 1 - c.length]) / c.length;
          ok = c.dir === "above" ? closes[i] > sma : closes[i] < sma;
          break;
        }
        case "swing": {
          const j = i - c.bar, v = c.type === "high" ? bars[j].h : bars[j].l;
          for (let d = 1; d <= c.strength && ok; d++) {
            const L = c.type === "high" ? bars[j - d].h : bars[j - d].l, R = c.type === "high" ? bars[j + d].h : bars[j + d].l;
            ok = c.type === "high" ? v > L && v > R : v < L && v < R;
          }
          break;
        }
        case "oi": {
          const j = i - c.bar, d = oi![j] - oi![j - 1];
          if (!Number.isFinite(d)) { unk = true; break; }
          ok = c.dir === "up" ? d > 0 : d < 0;
          break;
        }
      }
    }
    if (ok && !unk) matches.push({ index: i, t: bars[i].t });
    else if (ok && unk) unknown.push(i);
  }
  return { status: "ok", version: XPATTERN_VERSION, matches, tested, warmup: Math.min(bars.length, need.lookback), description: describePattern(spec), unknown };
}

// ---------------------------------------------------------------- plain-language description

const barName = (k: number) => (k === 0 ? "this bar" : k === 1 ? "the previous bar" : `${k} bars ago`);
const termText = (t: Term | { value: number }) => ("value" in t ? String(t.value) : `${barName(t.bar)}'s ${t.measure}`);
export function describeCondition(c: Condition): string {
  switch (c.kind) {
    case "compare": return `${termText(c.left)} ${OP_LABEL[c.op]} ${c.factor !== undefined && c.factor !== 1 && !("value" in c.right) ? `${c.factor} × ` : ""}${termText(c.right)}${c.atrOffset ? ` ${c.atrOffset > 0 ? "+" : "−"} ${Math.abs(c.atrOffset)} × ATR(14)` : ""}`;
    case "direction": return `${barName(c.bar)} is ${c.dir === "doji" ? `a doji (body ≤ ${Math.round(100 * (c.dojiPct ?? 0.1))}% of range)` : c.dir}`;
    case "volume": return `${barName(c.bar)}'s volume ${c.op === "gte" ? "≥" : "≤"} ${c.factor} × the average of the ${c.length} bars before it`;
    case "trend": return `close ${c.dir} SMA(${c.length})`;
    case "swing": return `${barName(c.bar)} is a swing ${c.type} (${c.strength} bar${c.strength > 1 ? "s" : ""} each side)`;
    case "oi": return `OI ${c.dir === "up" ? "rose" : "fell"} on ${barName(c.bar)}`;
  }
}
export function describePattern(spec: PatternSpec): string {
  return `${spec.name} (${spec.bars} bar${spec.bars > 1 ? "s" : ""}, ${spec.bias}): ${spec.conditions.map(describeCondition).join("; and ")}.`;
}

// ---------------------------------------------------------------- starting points (editable presets, not detectors)

export const PATTERN_TEMPLATES: PatternSpec[] = [
  {
    id: "p-inside-bar-uptrend", name: "Inside bar in an uptrend", version: 1, bars: 2, bias: "neutral",
    conditions: [
      { kind: "compare", left: { bar: 0, measure: "high" }, op: "lt", right: { bar: 1, measure: "high" } },
      { kind: "compare", left: { bar: 0, measure: "low" }, op: "gt", right: { bar: 1, measure: "low" } },
      { kind: "trend", dir: "above", length: 50 },
    ],
  },
  {
    id: "p-wide-range-volume", name: "Wide up bar on high volume", version: 1, bars: 2, bias: "bullish",
    conditions: [
      { kind: "direction", bar: 0, dir: "up" },
      { kind: "compare", left: { bar: 0, measure: "range" }, op: "gte", right: { bar: 1, measure: "range" }, factor: 2 },
      { kind: "volume", bar: 0, op: "gte", factor: 1.5, length: 20 },
    ],
  },
  {
    id: "p-higher-low-swing", name: "Swing low above the previous low", version: 1, bars: 5, bias: "bullish",
    conditions: [
      { kind: "swing", bar: 1, type: "low", strength: 1 },
      { kind: "compare", left: { bar: 1, measure: "low" }, op: "gt", right: { bar: 4, measure: "low" } },
      { kind: "direction", bar: 0, dir: "up" },
    ],
  },
];

/** A new pattern with a unique id. */
export function blankPattern(taken: ReadonlySet<string> = new Set()): PatternSpec {
  let id = "p-my-pattern";
  for (let n = 2; taken.has(id); n++) id = `p-my-pattern-${n}`;
  return { id, name: "My pattern", version: 1, bars: 2, bias: "neutral", conditions: [{ kind: "compare", left: { bar: 0, measure: "close" }, op: "gt", right: { bar: 1, measure: "high" } }] };
}
