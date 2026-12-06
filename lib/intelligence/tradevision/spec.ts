/**
 * TradeVision chart specification: a declarative, JSON-only description of what to draw on the
 * proprietary XChart canvas (levels, zones, markers, indicators). Specs are DATA, never code:
 *   - every element type, field and enum is whitelisted; unknown fields are rejected;
 *   - prices must be finite and inside a sane band around the instrument's data range;
 *   - times must fall inside the chart's data window (zones may extend at most 30 days ahead);
 *   - text is plain, short, and rejected if it looks like markup or script;
 *   - indicator ids must be in the SDK's registry list supplied by the caller.
 * AI-proposed elements go through the same validator as engine elements (and numeric grounding in the
 * API layer). Nothing from a spec is ever evaluated as JavaScript.
 */

export const SPEC_VERSION = 1;
/** Contract revision within version 1 (4.1A.4.7): additions only, so a v1 renderer ignores what it does not know. */
export const CONTRACT_REVISION = "1.1";
export const LEVEL_ROLES = ["support", "resistance", "entry", "stop", "target", "invalidation", "breakeven", "expected-move", "max-pain", "last-close", "confirmation", "statistical"] as const;
export const ZONE_ROLES = ["demand", "supply", "entry", "target", "expected-move", "stop-area", "pattern"] as const;
export type LevelRole = (typeof LEVEL_ROLES)[number];
export type ZoneRole = (typeof ZONE_ROLES)[number];
export type ElementSource = "engine" | "ai";

export const VALIDATION_STATES = ["cross-validated", "converges", "unvalidated"] as const;
/** Where a value came from (optional on every element; required for engine series). */
export type ElementProvenance = { engine: "typescript" | "python-quant-engine"; validation?: (typeof VALIDATION_STATES)[number]; computedAt?: string };
type Base = { id: string; source: ElementSource; label: string; evidence: string; provenance?: ElementProvenance };
export type LevelEl = Base & { kind: "level"; role: LevelRole; price: number };
export type ZoneEl = Base & { kind: "zone"; role: ZoneRole; from: number; to: number | null; low: number; high: number };
export type MarkerEl = Base & { kind: "marker"; time: number; position: "aboveBar" | "belowBar" | "inBar"; shape: "arrowUp" | "arrowDown" | "circle" | "square" };
export type IndicatorEl = Base & { kind: "indicator"; indicator: string; params: Record<string, number> };
/** A validated, precomputed indicator output (e.g. from the quant engine): drawn as a line, never recomputed. */
export type SeriesEl = Base & { kind: "series"; indicator: string; params: Record<string, number>; output: string; pane: "main" | "separate"; points: [number, number | null][] };
export type Element = LevelEl | ZoneEl | MarkerEl | IndicatorEl | SeriesEl;

/** Non-drawn analytics shown beside the chart: numbers and short labels only, each block with its provenance. */
export type Analytics = {
  regime?: { label: string; confidence: string | null; provenance: ElementProvenance };
  volatility?: { values: Record<string, number | null>; provenance: ElementProvenance };
  risk?: { values: Record<string, number | null>; provenance: ElementProvenance };
  statistical?: { values: Record<string, number | null>; provenance: ElementProvenance };
  greeks?: { values: Record<string, number | null>; units: string; provenance: ElementProvenance };
  payoff?: { points: { s: number; pnl: number }[]; provenance: ElementProvenance };
  unavailable?: { item: string; reason: string }[];
};

export type ChartSpec = {
  version: typeof SPEC_VERSION;
  instrument: string;
  timeframe: "1D";
  /** Data window the spec was built for (epoch seconds) and the price range of that window. */
  window: { from: number; to: number; low: number; high: number };
  elements: Element[];
  notes: string[];
  /** Contract 1.1: analytics panels (absent on older specs). */
  analytics?: Analytics;
};

export type SpecContext = { window: ChartSpec["window"]; indicatorIds: readonly string[] };
export type SpecIssue = { path: string; message: string };

const MAX_ELEMENTS = 80;
const MAX_SERIES_POINTS = 2000;
const AHEAD_S = 30 * 86400;
const BAD_TEXT = /[<>{}`]|javascript:|=>|function\s*\(|\beval\b|\bimport\s*\(|on\w+\s*=/i;
const KEYS: Record<Element["kind"], string[]> = {
  level: ["id", "kind", "source", "label", "evidence", "provenance", "role", "price"],
  zone: ["id", "kind", "source", "label", "evidence", "provenance", "role", "from", "to", "low", "high"],
  marker: ["id", "kind", "source", "label", "evidence", "provenance", "time", "position", "shape"],
  indicator: ["id", "kind", "source", "label", "evidence", "provenance", "indicator", "params"],
  series: ["id", "kind", "source", "label", "evidence", "provenance", "indicator", "params", "output", "pane", "points"],
};

function provenanceOf(v: unknown, path: string, issues: SpecIssue[]): ElementProvenance | undefined | null {
  if (v === undefined) return undefined;
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o || Object.keys(o).some((k) => !["engine", "validation", "computedAt"].includes(k))) return (issues.push({ path, message: "provenance has unknown fields" }), null);
  if (o.engine !== "typescript" && o.engine !== "python-quant-engine") return (issues.push({ path: `${path}.engine`, message: "must be typescript or python-quant-engine" }), null);
  if (o.validation !== undefined && !VALIDATION_STATES.includes(o.validation as (typeof VALIDATION_STATES)[number])) return (issues.push({ path: `${path}.validation`, message: "unknown validation status" }), null);
  if (o.computedAt !== undefined && (typeof o.computedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(o.computedAt))) return (issues.push({ path: `${path}.computedAt`, message: "must be an ISO time" }), null);
  return { engine: o.engine, ...(o.validation ? { validation: o.validation as ElementProvenance["validation"] } : {}), ...(o.computedAt ? { computedAt: o.computedAt as string } : {}) };
}

/** A record of numbers (or null) under plain keys; anything else is an issue. */
function numbers(v: unknown, path: string, issues: SpecIssue[], max = 24): Record<string, number | null> | null {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o) return (issues.push({ path, message: "must be an object of numbers" }), null);
  const out: Record<string, number | null> = {};
  for (const [k, x] of Object.entries(o).slice(0, max)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(k)) return (issues.push({ path: `${path}.${k}`, message: "invalid key" }), null);
    if (x !== null && (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1e12)) return (issues.push({ path: `${path}.${k}`, message: "must be a finite number or null" }), null);
    out[k] = x as number | null;
  }
  return out;
}

function text(v: unknown, max: number, path: string, issues: SpecIssue[]): string | null {
  if (typeof v !== "string") return (issues.push({ path, message: "must be a string" }), null);
  const s = v.replace(/\s+/g, " ").trim();
  if (s.length > max) return (issues.push({ path, message: `longer than ${max} characters` }), null);
  if (BAD_TEXT.test(s)) return (issues.push({ path, message: "contains markup or code-like text" }), null);
  return s;
}

/**
 * Validates an untrusted spec (engine- or AI-produced). Returns the cleaned spec (only valid elements)
 * plus every issue found; callers decide whether any issue is fatal (the AI path drops the element).
 */
export function validateChartSpec(input: unknown, ctx: SpecContext): { spec: ChartSpec; issues: SpecIssue[] } {
  const issues: SpecIssue[] = [];
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const w = ctx.window;
  const lo = w.low * 0.5, hi = w.high * 1.5;
  const priceOk = (v: unknown, path: string) => {
    if (typeof v !== "number" || !Number.isFinite(v)) return (issues.push({ path, message: "must be a finite number" }), false);
    if (v <= 0 || v < lo || v > hi) return (issues.push({ path, message: `price ${v} outside the plausible range ${lo.toFixed(2)}–${hi.toFixed(2)}` }), false);
    return true;
  };
  const timeOk = (v: unknown, path: string, ahead = 0) => {
    if (typeof v !== "number" || !Number.isInteger(v)) return (issues.push({ path, message: "must be an integer epoch-seconds time" }), false);
    if (v < w.from || v > w.to + ahead) return (issues.push({ path, message: "time outside the chart's data window" }), false);
    return true;
  };
  const elements: Element[] = [];
  const raw = Array.isArray(o.elements) ? o.elements : (issues.push({ path: "elements", message: "must be an array" }), []);
  if (raw.length > MAX_ELEMENTS) issues.push({ path: "elements", message: `more than ${MAX_ELEMENTS} elements; extra elements dropped` });
  const ids = new Set<string>();
  raw.slice(0, MAX_ELEMENTS).forEach((e: unknown, i: number) => {
    const p = `elements[${i}]`;
    if (!e || typeof e !== "object") return issues.push({ path: p, message: "must be an object" });
    const x = e as Record<string, unknown>;
    const kind = x.kind as Element["kind"];
    if (!KEYS[kind]) return issues.push({ path: `${p}.kind`, message: `unknown element kind ${String(x.kind)}` });
    const extra = Object.keys(x).filter((k) => !KEYS[kind].includes(k));
    if (extra.length) return issues.push({ path: p, message: `unknown fields: ${extra.join(", ")}` });
    const n0 = issues.length;
    const id = typeof x.id === "string" && /^[a-z0-9][a-z0-9_.-]{0,40}$/i.test(x.id) && !ids.has(x.id) ? x.id : (issues.push({ path: `${p}.id`, message: "invalid or duplicate id" }), "");
    const source = x.source === "engine" || x.source === "ai" ? x.source : (issues.push({ path: `${p}.source`, message: "must be engine or ai" }), "engine");
    const label = text(x.label, 80, `${p}.label`, issues);
    const evidence = text(x.evidence, 240, `${p}.evidence`, issues);
    const prov = provenanceOf(x.provenance, `${p}.provenance`, issues);
    let el: Element | null = null;
    if (kind === "level") {
      if (!LEVEL_ROLES.includes(x.role as LevelRole)) issues.push({ path: `${p}.role`, message: "unknown level role" });
      if (priceOk(x.price, `${p}.price`)) el = { id, kind, source, label: label ?? "", evidence: evidence ?? "", role: x.role as LevelRole, price: x.price as number };
    } else if (kind === "zone") {
      if (!ZONE_ROLES.includes(x.role as ZoneRole)) issues.push({ path: `${p}.role`, message: "unknown zone role" });
      const okT = timeOk(x.from, `${p}.from`) && (x.to === null || timeOk(x.to, `${p}.to`, AHEAD_S));
      const okP = priceOk(x.low, `${p}.low`) && priceOk(x.high, `${p}.high`);
      if (okP && (x.low as number) >= (x.high as number)) issues.push({ path: p, message: "low must be below high" });
      if (okT && x.to !== null && (x.to as number) <= (x.from as number)) issues.push({ path: p, message: "to must be after from" });
      el = { id, kind, source, label: label ?? "", evidence: evidence ?? "", role: x.role as ZoneRole, from: x.from as number, to: x.to as number | null, low: x.low as number, high: x.high as number };
    } else if (kind === "marker") {
      if (!["aboveBar", "belowBar", "inBar"].includes(x.position as string)) issues.push({ path: `${p}.position`, message: "invalid position" });
      if (!["arrowUp", "arrowDown", "circle", "square"].includes(x.shape as string)) issues.push({ path: `${p}.shape`, message: "invalid shape" });
      timeOk(x.time, `${p}.time`);
      el = { id, kind, source, label: label ?? "", evidence: evidence ?? "", time: x.time as number, position: x.position as MarkerEl["position"], shape: x.shape as MarkerEl["shape"] };
    } else if (kind === "series") {
      if (typeof x.indicator !== "string" || !ctx.indicatorIds.includes(x.indicator)) issues.push({ path: `${p}.indicator`, message: "indicator not in the registry" });
      if (typeof x.output !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(x.output)) issues.push({ path: `${p}.output`, message: "invalid output name" });
      if (x.pane !== "main" && x.pane !== "separate") issues.push({ path: `${p}.pane`, message: "must be main or separate" });
      if (!prov) issues.push({ path: `${p}.provenance`, message: "a series must state its engine" });
      const pts = Array.isArray(x.points) ? x.points : [];
      if (!pts.length || pts.length > MAX_SERIES_POINTS) issues.push({ path: `${p}.points`, message: `1 to ${MAX_SERIES_POINTS} points` });
      let prev = -Infinity;
      for (let j = 0; j < pts.length && issues.length === n0; j++) {
        const pt = pts[j] as unknown;
        const [t, v] = Array.isArray(pt) && pt.length === 2 ? pt : [NaN, NaN];
        if (!Number.isInteger(t) || t < w.from || t > w.to || t <= prev) issues.push({ path: `${p}.points[${j}]`, message: "times must be ascending inside the data window" });
        else if (v !== null && (typeof v !== "number" || !Number.isFinite(v))) issues.push({ path: `${p}.points[${j}]`, message: "value must be finite or null" });
        else if (v !== null && x.pane === "main" && (v <= 0 || v < lo || v > hi)) issues.push({ path: `${p}.points[${j}]`, message: "main-pane value outside the plausible price range" });
        prev = t as number;
      }
      const params = (x.params && typeof x.params === "object" ? x.params : {}) as Record<string, unknown>;
      const clean = Object.fromEntries(Object.entries(params).filter(([k, v]) => /^[a-zA-Z][a-zA-Z0-9]{0,20}$/.test(k) && typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1000)) as Record<string, number>;
      if (Object.keys(clean).length !== Object.keys(params).length) issues.push({ path: `${p}.params`, message: "parameters must be finite numbers within ±1000" });
      el = { id, kind, source, label: label ?? "", evidence: evidence ?? "", indicator: x.indicator as string, params: clean, output: x.output as string, pane: x.pane as "main" | "separate", points: pts as [number, number | null][] };
    } else {
      if (typeof x.indicator !== "string" || !ctx.indicatorIds.includes(x.indicator)) issues.push({ path: `${p}.indicator`, message: "indicator not in the registry" });
      const params = (x.params && typeof x.params === "object" ? x.params : {}) as Record<string, unknown>;
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(params)) {
        if (!/^[a-zA-Z][a-zA-Z0-9]{0,20}$/.test(k) || typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1000) issues.push({ path: `${p}.params.${k}`, message: "parameter must be a finite number within ±1000" });
        else clean[k] = v;
      }
      el = { id, kind, source, label: label ?? "", evidence: evidence ?? "", indicator: x.indicator as string, params: clean };
    }
    if (issues.length === n0 && el) {
      ids.add(id);
      elements.push(prov ? { ...el, provenance: prov } : el);
    }
  });
  const notes = Array.isArray(o.notes) ? o.notes.slice(0, 10).map((n, i) => text(n, 300, `notes[${i}]`, issues)).filter((n): n is string => n !== null) : [];
  const analytics = o.analytics === undefined ? undefined : validateAnalytics(o.analytics, issues);
  return { spec: { version: SPEC_VERSION, instrument: typeof o.instrument === "string" ? o.instrument.slice(0, 40) : "", timeframe: "1D", window: w, elements, notes, ...(analytics ? { analytics } : {}) }, issues };
}

/** Each analytics block is kept only if it is entirely valid; a bad block is dropped with its issue. */
function validateAnalytics(v: unknown, issues: SpecIssue[]): Analytics | undefined {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o) return (issues.push({ path: "analytics", message: "must be an object" }), undefined);
  const out: Analytics = {};
  for (const k of Object.keys(o)) if (!["regime", "volatility", "risk", "statistical", "greeks", "payoff", "unavailable"].includes(k)) issues.push({ path: `analytics.${k}`, message: "unknown analytics block" });
  const block = (k: string) => (o[k] && typeof o[k] === "object" ? (o[k] as Record<string, unknown>) : null);
  const reg = block("regime");
  if (reg) {
    const n0 = issues.length;
    const label = text(reg.label, 60, "analytics.regime.label", issues);
    const confidence = reg.confidence === null || reg.confidence === undefined ? null : text(reg.confidence, 20, "analytics.regime.confidence", issues);
    const provenance = provenanceOf(reg.provenance, "analytics.regime.provenance", issues);
    if (issues.length === n0 && label && provenance) out.regime = { label, confidence, provenance };
  }
  for (const k of ["volatility", "risk", "statistical", "greeks"] as const) {
    const b = block(k);
    if (!b) continue;
    const n0 = issues.length;
    const values = numbers(b.values, `analytics.${k}.values`, issues);
    const provenance = provenanceOf(b.provenance, `analytics.${k}.provenance`, issues);
    const units = k === "greeks" ? text(b.units, 300, "analytics.greeks.units", issues) : "";
    if (issues.length !== n0 || !values || !provenance) continue;
    if (k === "greeks") out.greeks = { values, units: units ?? "", provenance };
    else out[k] = { values, provenance };
  }
  const pay = block("payoff");
  if (pay) {
    const n0 = issues.length;
    const pts = Array.isArray(pay.points) ? pay.points.slice(0, 401) : [];
    const ok = pts.length > 1 && pts.every((q: unknown) => { const r = q as { s?: unknown; pnl?: unknown }; return r && typeof r.s === "number" && Number.isFinite(r.s) && r.s > 0 && typeof r.pnl === "number" && Number.isFinite(r.pnl) && Object.keys(r).length === 2; });
    if (!ok) issues.push({ path: "analytics.payoff.points", message: "2 to 401 points of { s > 0, pnl } finite numbers" });
    const provenance = provenanceOf(pay.provenance, "analytics.payoff.provenance", issues);
    if (issues.length === n0 && provenance) out.payoff = { points: pts as { s: number; pnl: number }[], provenance };
  }
  if (Array.isArray(o.unavailable)) {
    out.unavailable = o.unavailable.slice(0, 12).flatMap((u: unknown, i: number) => {
      const r = u as { item?: unknown; reason?: unknown };
      const item = text(r?.item, 40, `analytics.unavailable[${i}].item`, issues), reason = text(r?.reason, 200, `analytics.unavailable[${i}].reason`, issues);
      return item && reason ? [{ item, reason }] : [];
    });
  }
  return Object.keys(out).length ? out : undefined;
}
