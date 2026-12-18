/**
 * Signal display settings (S.02): how each chart signal is shown, alerted and persisted.
 *
 * A `SignalConfig` links one registry rule (S.01) to the chart, optionally to an indicator instance whose parameters
 * the signal uses, so the drawn indicator and its signals always agree. Display modes decide whether the indicator is
 * drawn, whether markers are drawn and whether in-chart alerts fire; a hidden indicator keeps signalling.
 *
 * Labels are vocabulary only. A bearish rule labelled "SELL" or "Long exit" never opens a short position, and no
 * label places an order. Everything here is declarative data, sanitised on every load.
 */
import { CHART_INDICATOR_BY_ID } from "../../ta/chart-catalog.ts";
import { SIGNAL_RULE_BY_ID, type SignalRule } from "./registry.ts";
import type { Signal, SignalDirection } from "./evaluate.ts";

export const DISPLAY_MODES = ["indicator", "signals", "both", "alerts", "all"] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];
export const DISPLAY_MODE_LABELS: Record<DisplayMode, string> = {
  indicator: "Indicator only",
  signals: "Signals only",
  both: "Indicator + signals",
  alerts: "Alerts only",
  all: "Indicator + signals + alerts",
};
/** What a display mode shows. Signals are evaluated whenever markers or alerts are on, whether or not the indicator is drawn. */
export function modeShows(m: DisplayMode): { indicator: boolean; markers: boolean; alerts: boolean } {
  return { indicator: m === "indicator" || m === "both" || m === "all", markers: m === "signals" || m === "both" || m === "all", alerts: m === "alerts" || m === "all" };
}

/** Label vocabularies (B.05). Each maps the rule's bullish and bearish events to a word; none is an order. */
export const LABEL_KINDS = ["buy-sell", "bull-bear", "long", "short"] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];
export const LABEL_KIND_NAMES: Record<LabelKind, string> = {
  "buy-sell": "BUY / SELL",
  "bull-bear": "Bullish / Bearish",
  long: "Long entry / Long exit",
  short: "Short entry / Short exit",
};
const LABEL_TEXT: Record<LabelKind, Record<SignalDirection, string>> = {
  "buy-sell": { bullish: "BUY", bearish: "SELL" },
  "bull-bear": { bullish: "Bullish", bearish: "Bearish" },
  long: { bullish: "Long entry", bearish: "Long exit" },
  short: { bullish: "Short exit", bearish: "Short entry" },
};
/** What each label means, shown in the info panel so a label is never read as an order. */
export const LABEL_MEANING: Record<LabelKind, Record<SignalDirection, string>> = {
  "buy-sell": { bullish: "The rule's bullish condition was met. A label only; no order is placed.", bearish: "The rule's bearish condition was met. SELL does not mean opening a short position, and no order is placed." },
  "bull-bear": { bullish: "The rule's bullish condition was met.", bearish: "The rule's bearish condition was met." },
  long: { bullish: "Long-entry condition met (bullish). A label only; no order is placed.", bearish: "Long-exit condition met (bearish): closing an existing long, not opening a short." },
  short: { bullish: "Short-exit condition met (bullish): closing an existing short, not opening a long.", bearish: "Short-entry condition met (bearish). A label only; no order is placed." },
};

export const MARKER_SHAPES = ["arrow", "triangle", "circle", "label"] as const;
export type MarkerShape = (typeof MARKER_SHAPES)[number];
export const MARKER_SIZES = ["s", "m", "l"] as const;
export type MarkerSize = (typeof MARKER_SIZES)[number];
export const PLACEMENTS = ["auto", "above", "below"] as const;
export type Placement = (typeof PLACEMENTS)[number];

export type MarkerStyle = {
  shape: MarkerShape;
  size: MarkerSize;
  /** auto: bullish below the candle, bearish above. */
  placement: Placement;
  colors: { bullish: string; bearish: string };
  /** Custom label text; empty uses the label vocabulary. */
  texts: { bullish: string; bearish: string };
  showName: boolean;
  showPrice: boolean;
  showTime: boolean;
  /** Appends an ⓘ to the label as a cue that the info panel explains it. */
  showInfo: boolean;
};

export type SignalConfig = {
  id: string;
  ruleId: string;
  /** Indicator instance whose parameters the signal uses; when missing or removed, `params` (or the defaults) apply. */
  indicatorUid?: string;
  params?: Record<string, number>;
  enabled: boolean;
  mode: DisplayMode;
  labelKind: LabelKind;
  show: { bullish: boolean; bearish: boolean };
  marker: MarkerStyle;
  /** latest: only the most recent signal; all: every signal in the loaded history. */
  history: "latest" | "all";
  includeDeveloping: boolean;
  cooldownBars: number;
  suppressDuplicates: boolean;
  /** Minimum bars between two drawn markers of this signal (display only; signals are unchanged). */
  spacingBars: number;
};

export const MAX_SIGNAL_CONFIGS = 24;
const MAX_TEXT = 24;

export const DEFAULT_MARKER: MarkerStyle = {
  shape: "arrow", size: "m", placement: "auto",
  colors: { bullish: "#22c55e", bearish: "#ef4444" },
  texts: { bullish: "", bearish: "" },
  showName: true, showPrice: false, showTime: false, showInfo: true,
};
export const COLORBLIND_COLORS = { bullish: "#3b82f6", bearish: "#f59e0b" };

export function defaultConfig(ruleId: string, id: string, indicatorUid?: string): SignalConfig {
  return {
    id, ruleId, ...(indicatorUid ? { indicatorUid } : {}), enabled: true, mode: "both", labelKind: "buy-sell",
    show: { bullish: true, bearish: true }, marker: { ...DEFAULT_MARKER, colors: { ...DEFAULT_MARKER.colors }, texts: { ...DEFAULT_MARKER.texts } },
    history: "all", includeDeveloping: false, cooldownBars: 0, suppressDuplicates: true, spacingBars: 0,
  };
}

/** Resets the display settings of a config to defaults, keeping its rule, link, parameters and on/off state. */
export function restoreDefaults(c: SignalConfig): SignalConfig {
  const d = defaultConfig(c.ruleId, c.id, c.indicatorUid);
  return { ...d, enabled: c.enabled, ...(c.params ? { params: { ...c.params } } : {}) };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const text = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, MAX_TEXT).trim() : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Indicator parameters clamped to the catalogue's ranges; unknown keys dropped. */
export function sanitizeParams(indicator: string, raw: unknown): Record<string, number> | undefined {
  const def = CHART_INDICATOR_BY_ID[indicator];
  const r = obj(raw);
  if (!def || !Object.keys(r).length) return undefined;
  const out: Record<string, number> = {};
  for (const p of def.params) {
    const v = r[p.key];
    if (typeof v === "number" && Number.isFinite(v)) out[p.key] = Math.max(p.min, Math.min(p.max, v));
  }
  return Object.keys(out).length ? out : undefined;
}

/** One config from untrusted JSON, or null when its rule is unknown. */
export function sanitizeConfig(raw: unknown): SignalConfig | null {
  const r = obj(raw);
  const rule = typeof r.ruleId === "string" ? SIGNAL_RULE_BY_ID[r.ruleId] : undefined;
  if (!rule || typeof r.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(r.id)) return null;
  const m = obj(r.marker), colors = obj(m.colors), texts = obj(m.texts), show = obj(r.show);
  const uid = typeof r.indicatorUid === "string" && r.indicatorUid.length <= 64 ? r.indicatorUid : undefined;
  const params = sanitizeParams(rule.indicator, r.params);
  return {
    id: r.id, ruleId: rule.id, ...(uid ? { indicatorUid: uid } : {}), ...(params ? { params } : {}),
    enabled: bool(r.enabled, true), mode: pick(r.mode, DISPLAY_MODES, "both"), labelKind: pick(r.labelKind, LABEL_KINDS, "buy-sell"),
    show: { bullish: bool(show.bullish, true), bearish: bool(show.bearish, true) },
    marker: {
      shape: pick(m.shape, MARKER_SHAPES, DEFAULT_MARKER.shape), size: pick(m.size, MARKER_SIZES, DEFAULT_MARKER.size), placement: pick(m.placement, PLACEMENTS, "auto"),
      colors: { bullish: typeof colors.bullish === "string" && HEX.test(colors.bullish) ? colors.bullish : DEFAULT_MARKER.colors.bullish, bearish: typeof colors.bearish === "string" && HEX.test(colors.bearish) ? colors.bearish : DEFAULT_MARKER.colors.bearish },
      texts: { bullish: text(texts.bullish), bearish: text(texts.bearish) },
      showName: bool(m.showName, DEFAULT_MARKER.showName), showPrice: bool(m.showPrice, false), showTime: bool(m.showTime, false), showInfo: bool(m.showInfo, true),
    },
    history: r.history === "latest" ? "latest" : "all", includeDeveloping: bool(r.includeDeveloping, false),
    cooldownBars: int(r.cooldownBars, 0, 500, 0), suppressDuplicates: bool(r.suppressDuplicates, true), spacingBars: int(r.spacingBars, 0, 500, 0),
  };
}

/** A saved list of configs: invalid entries dropped, ids unique, at most MAX_SIGNAL_CONFIGS. */
export function sanitizeConfigs(raw: unknown): SignalConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: SignalConfig[] = [];
  for (const x of raw.slice(0, MAX_SIGNAL_CONFIGS * 2)) {
    const c = sanitizeConfig(x);
    if (c && !out.some((o) => o.id === c.id) && out.length < MAX_SIGNAL_CONFIGS) out.push(c);
  }
  return out;
}

/** Minimal indicator instance shape (structurally compatible with ActiveIndicator). */
export type IndicatorRef = { uid: string; id: string; params: Record<string, number>; hidden?: boolean };

/** Parameters a signal is evaluated with: the linked indicator's when it is on the chart, else its own. */
export function effectiveParams(c: SignalConfig, indicators: readonly IndicatorRef[]): Record<string, number> {
  const rule = SIGNAL_RULE_BY_ID[c.ruleId];
  const linked = c.indicatorUid ? indicators.find((i) => i.uid === c.indicatorUid && i.id === rule?.indicator) : undefined;
  return { ...(linked?.params ?? c.params ?? {}) };
}

/**
 * Applies display modes to indicator visibility: an indicator linked to signals is drawn when any enabled linked
 * config's mode shows the indicator, hidden when every enabled linked config hides it, and left alone otherwise.
 * Hiding never disables signals.
 */
export function applyModes<I extends IndicatorRef>(indicators: readonly I[], configs: readonly SignalConfig[]): I[] {
  return indicators.map((ind) => {
    const linked = configs.filter((c) => c.enabled && c.indicatorUid === ind.uid);
    if (!linked.length) return ind;
    const hidden = !linked.some((c) => modeShows(c.mode).indicator);
    return !!ind.hidden === hidden ? ind : { ...ind, hidden };
  });
}

/**
 * Adds a signal for `ruleId`, linking it to the first instance of its indicator on the chart or adding one.
 * Returns the new lists (unchanged when the limit is reached or the rule is unknown).
 */
export function addSignal<I extends IndicatorRef>(indicators: readonly I[], configs: readonly SignalConfig[], ruleId: string, newUid: string, newId: string, make: (id: string, uid: string) => I): { indicators: I[]; configs: SignalConfig[] } {
  const rule = SIGNAL_RULE_BY_ID[ruleId];
  if (!rule || configs.length >= MAX_SIGNAL_CONFIGS) return { indicators: [...indicators], configs: [...configs] };
  const existing = indicators.find((i) => i.id === rule.indicator);
  const inds = existing ? [...indicators] : [...indicators, make(rule.indicator, newUid)];
  const cfg = defaultConfig(ruleId, newId, existing?.uid ?? newUid);
  return { indicators: applyModes(inds, [...configs, cfg]), configs: [...configs, cfg] };
}

/**
 * Copies signal configs onto another saved layout ("apply to other instruments"): each config is re-linked to that
 * layout's first instance of the indicator, or one is added with the source parameters. Existing configs for the same
 * rule are replaced.
 */
export function applyToLayout<I extends IndicatorRef>(target: { indicators: readonly I[]; signals?: readonly SignalConfig[] }, source: readonly SignalConfig[], sourceIndicators: readonly IndicatorRef[], make: (id: string, uid: string, params: Record<string, number>) => I, stamp: string): { indicators: I[]; signals: SignalConfig[] } {
  let inds = [...target.indicators];
  const keep = (target.signals ?? []).filter((c) => !source.some((s) => s.ruleId === c.ruleId));
  const added: SignalConfig[] = [];
  source.forEach((s, k) => {
    const rule = SIGNAL_RULE_BY_ID[s.ruleId];
    if (!rule || keep.length + added.length >= MAX_SIGNAL_CONFIGS) return;
    const params = effectiveParams(s, sourceIndicators);
    let ind = inds.find((i) => i.id === rule.indicator);
    if (!ind) {
      ind = make(rule.indicator, `sg${stamp}${k}`, params);
      inds = [...inds, ind];
    }
    added.push({ ...s, id: `${s.id}`.slice(0, 40), indicatorUid: ind.uid, ...(Object.keys(params).length ? { params } : {}) });
  });
  const signals = [...keep.filter((c) => !added.some((a) => a.id === c.id)), ...added];
  return { indicators: applyModes(inds, signals), signals };
}

/** Label text of a signal under a config (custom text, else the vocabulary), plus the optional name, price and time. */
export function labelFor(c: SignalConfig, rule: SignalRule, s: Signal, fmtTime: (t: number) => string): string {
  const base = c.marker.texts[s.direction] || LABEL_TEXT[c.labelKind][s.direction];
  const parts = [base];
  if (c.marker.showName) parts.push(CHART_INDICATOR_BY_ID[rule.indicator]?.name.split(" (")[0].slice(0, 18) ?? rule.indicator);
  if (c.marker.showPrice) parts.push(fmtNum(s.referencePrice));
  if (c.marker.showTime) parts.push(fmtTime(s.time));
  let t = parts.join(" · ");
  if (s.status === "developing") t = `${t} (developing)`;
  if (c.marker.showInfo) t = `${t} ⓘ`;
  return t;
}
export const labelWord = (c: SignalConfig, d: SignalDirection) => c.marker.texts[d] || LABEL_TEXT[c.labelKind][d];

function fmtNum(v: number) {
  const a = Math.abs(v);
  return v.toFixed(a >= 1000 ? 1 : a >= 1 ? 2 : 4);
}

/**
 * Which signals are drawn: direction toggles, then latest-only or every signal, then display spacing (a marker closer
 * than `spacingBars` to the previously drawn one of this config is skipped). Signals stay unchanged for alerts and
 * the info panel; this only thins markers.
 */
export function visibleSignals(c: SignalConfig, signals: readonly Signal[]): Signal[] {
  const shown = signals.filter((s) => c.show[s.direction]);
  if (c.history === "latest") return shown.length ? [shown[shown.length - 1]] : [];
  if (!c.spacingBars) return [...shown];
  const out: Signal[] = [];
  for (const s of shown) if (!out.length || s.index - out[out.length - 1].index >= c.spacingBars) out.push(s);
  return out;
}

/** Key of one alert so the same confirmed signal is never alerted twice. */
export const alertKey = (scope: string, c: SignalConfig, s: Signal) => `${scope}|${c.id}|${c.ruleId}|${s.time}|${s.direction}`;

/**
 * Confirmed signals that should alert now: only on the latest completed bar and only when that bar closed within
 * `maxAgeSec` of `now` (a signal from history never alerts when a chart opens), only directions shown, never
 * developing signals, never a key already alerted.
 */
export function newAlerts(scope: string, c: SignalConfig, signals: readonly Signal[], lastCompletedIndex: number, seen: ReadonlySet<string>, now: number, maxAgeSec: number): Signal[] {
  if (!c.enabled || !modeShows(c.mode).alerts) return [];
  return signals.filter((s) => s.status === "confirmed" && s.index === lastCompletedIndex && s.availableAt !== null && now - s.availableAt <= maxAgeSec && now >= s.availableAt && c.show[s.direction] && !seen.has(alertKey(scope, c, s)));
}

/**
 * Alert baseline: the first evaluation of an alerting config on a chart only records the latest completed bar, so
 * signals already loaded (when a chart opens or alerts are switched on) never alert. Later evaluations alert only for
 * signals on bars after the baseline.
 */
export function baselineAlerts(prev: number | undefined, lastCompletedTime: number, fresh: readonly Signal[]): { baseline: number; alerts: Signal[] } {
  if (prev === undefined) return { baseline: lastCompletedTime, alerts: [] };
  return { baseline: Math.max(prev, lastCompletedTime), alerts: fresh.filter((s) => s.time > prev) };
}

/** Snapshots each linked indicator's parameters into its configs, so a signal keeps its settings if the indicator is removed. */
export function syncParams(configs: readonly SignalConfig[], indicators: readonly IndicatorRef[]): SignalConfig[] {
  return configs.map((c) => {
    const rule = SIGNAL_RULE_BY_ID[c.ruleId];
    const linked = c.indicatorUid ? indicators.find((i) => i.uid === c.indicatorUid && i.id === rule?.indicator) : undefined;
    if (!linked || !rule) return c;
    const params = sanitizeParams(rule.indicator, linked.params);
    if (JSON.stringify(params ?? null) === JSON.stringify(c.params ?? null)) return c;
    const { params: _old, ...rest } = c;
    void _old;
    return params ? { ...rest, params } : rest;
  });
}

/** Configs for "use for new charts": parameters resolved, indicator links dropped (re-linked when applied). */
export function portableConfigs(configs: readonly SignalConfig[], indicators: readonly IndicatorRef[]): SignalConfig[] {
  return configs.map((c) => {
    const { indicatorUid: _u, ...rest } = c;
    void _u;
    const rule = SIGNAL_RULE_BY_ID[c.ruleId];
    const params = rule ? sanitizeParams(rule.indicator, effectiveParams(c, indicators)) : undefined;
    const { params: _p, ...base } = rest;
    void _p;
    return params ? { ...base, params } : base;
  });
}
