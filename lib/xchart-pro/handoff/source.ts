/**
 * Send-to sources (S.06; corrective work for B.22, B.27, B.28 and B.29).
 *
 * A source is one of the three analytical outputs of the addendum: an indicator signal rule (S.01), an Auto Patterns
 * detector (S.03) or an XSignal Consensus rule (S.04). Every source is normalised to a consensus rule (`sourceSpec`):
 * a signal becomes "BUY when the rule's bullish signal fires, SELL when its bearish signal fires", and a pattern
 * becomes "BUY on a bullish detection, SELL on a bearish one". All targets then read the same causal events from the
 * one consensus evaluator, so a signal sent to the backtester, an alert, a scan or the archive is the same signal the
 * chart marks, dated at the bar close where it became known (its detection time, not its formation time).
 *
 * Sources are plain data checked by a strict shape check; nothing here evaluates code.
 */
import { groupNode, leafNode, validateConsensus, type ConsensusSpec, type Leaf, type Outcome } from "../consensus/spec.ts";
import { AUTO_PATTERN_BY_ID } from "../patterns/autodraw.ts";
import { SIGNAL_RULE_BY_ID } from "../signals/registry.ts";
import { PRESENTATION_ONLY } from "../signals/evaluate.ts";
import { CHART_INDICATOR_BY_ID } from "../../ta/chart-catalog.ts";

export type HandoffSource =
  | { kind: "signal"; ruleId: string }
  | { kind: "pattern"; typeId: string; confirmedOnly: boolean }
  | { kind: "consensus"; spec: ConsensusSpec };

export const HANDOFF_TARGETS = ["builder", "backtest", "optimizer", "scan", "replay", "paper", "alerts", "archive"] as const;
export type HandoffTarget = (typeof HANDOFF_TARGETS)[number];
export const TARGET_LABEL: Record<HandoffTarget, string> = {
  builder: "XStrategy Builder", backtest: "XBacktest", optimizer: "XOptimizer", scan: "MarketScan", replay: "XReplay",
  paper: "Paper Trading", alerts: "Alert Monitoring", archive: "Research Archive",
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).filter((k) => !keys.includes(k));

/** Errors (empty when the source is valid). Strict keys at the top level; a consensus rule is checked by `validateConsensus`. */
export function validateSource(x: unknown): string[] {
  if (!isObj(x)) return ["source must be an object"];
  if (x.kind === "signal") {
    const extra = onlyKeys(x, ["kind", "ruleId"]);
    if (extra.length) return [`unknown key ${extra[0]}`];
    if (typeof x.ruleId !== "string" || !SIGNAL_RULE_BY_ID[x.ruleId]) return ["unknown signal rule"];
    return [];
  }
  if (x.kind === "pattern") {
    const extra = onlyKeys(x, ["kind", "typeId", "confirmedOnly"]);
    if (extra.length) return [`unknown key ${extra[0]}`];
    if (typeof x.confirmedOnly !== "boolean") return ["confirmedOnly must be true or false"];
    if (typeof x.typeId !== "string") return ["unknown pattern"];
    if (x.typeId.startsWith("custom:")) return /^custom:[A-Za-z0-9_-]{1,64}$/.test(x.typeId) ? [] : ["unknown pattern"];
    const t = AUTO_PATTERN_BY_ID[x.typeId];
    if (!t) return ["unknown pattern"];
    if (t.bias === "indecision") return [`${t.name} has no direction (indecision); use it inside a consensus rule instead`];
    return [];
  }
  if (x.kind === "consensus") {
    const extra = onlyKeys(x, ["kind", "spec"]);
    if (extra.length) return [`unknown key ${extra[0]}`];
    return validateConsensus(x.spec);
  }
  return ["source kind must be signal, pattern or consensus"];
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const one = (id: string, leaf: Leaf) => groupNode(`${id}0`, "all", [leafNode(leaf, `${id}1`, "mandatory")]);

/**
 * Bias of a pattern source: custom patterns carry it on the source label (`customBias`), built-in types in the
 * catalogue. A neutral custom pattern only makes neutral detections, so like a built-in indecision pattern it has no
 * BUY or SELL reading (unknown bias, e.g. on the server, which never evaluates custom patterns: either).
 */
export function patternBias(typeId: string, customBias?: "bullish" | "bearish" | "neutral"): "bullish" | "bearish" | "either" | "indecision" {
  if (typeId.startsWith("custom:")) return customBias === "neutral" ? "indecision" : customBias ?? "either";
  return AUTO_PATTERN_BY_ID[typeId]?.bias ?? "indecision";
}

/**
 * The source as a consensus rule (validated). `customBias`: the XPattern Builder bias of a custom pattern source.
 * Signals and patterns get BUY and SELL rules only: SELL is a bearish reading, never a short entry.
 */
export function sourceSpec(s: HandoffSource, customBias?: "bullish" | "bearish" | "neutral"): ConsensusSpec {
  // An explicitly selected rule is evaluated whatever its on-chart toggle (`enabled` only controls chart markers).
  if (s.kind === "consensus") return { ...s.spec, enabled: true };
  const base = { version: 1 as const, revision: 1, enabled: true, confirmBars: 1, cooldownBars: 0, session: null };
  if (s.kind === "signal") {
    const r = SIGNAL_RULE_BY_ID[s.ruleId];
    return {
      ...base, id: `sig-${slug(s.ruleId)}`.slice(0, 40), name: r.name.slice(0, 60), description: `Indicator signal rule ${r.id} (${r.indicator}).`.slice(0, 300),
      rules: { buy: one("b", { kind: "signal", ruleId: s.ruleId, direction: "bullish" }), sell: one("s", { kind: "signal", ruleId: s.ruleId, direction: "bearish" }) },
    };
  }
  const name = AUTO_PATTERN_BY_ID[s.typeId]?.name ?? s.typeId.slice(7);
  const bias = patternBias(s.typeId, customBias);
  const rules: Partial<Record<Outcome, ReturnType<typeof one>>> = {};
  if (bias === "bullish" || bias === "either") rules.buy = one("b", { kind: "pattern", typeId: s.typeId, direction: "bullish", confirmedOnly: s.confirmedOnly });
  if (bias === "bearish" || bias === "either") rules.sell = one("s", { kind: "pattern", typeId: s.typeId, direction: "bearish", confirmedOnly: s.confirmedOnly });
  return { ...base, id: `pat-${slug(s.typeId)}`.slice(0, 40), name: name.slice(0, 60), description: `Auto Patterns detector ${s.typeId}${s.confirmedOnly ? " (confirmed detections only)" : ""}.`.slice(0, 300), rules };
}

export function sourceLabel(s: HandoffSource, customName?: string): string {
  if (s.kind === "signal") return `Signal · ${SIGNAL_RULE_BY_ID[s.ruleId]?.name ?? s.ruleId}`;
  if (s.kind === "pattern") return `Pattern · ${AUTO_PATTERN_BY_ID[s.typeId]?.name ?? customName ?? s.typeId}${s.confirmedOnly ? " (confirmed)" : ""}`;
  return `Consensus · ${s.spec.name} (rev ${s.spec.revision})`;
}

/** Pattern types a source reads (for loading detections). */
export function sourcePatternTypes(spec: ConsensusSpec): string[] {
  const out = new Set<string>();
  const walk = (n: unknown) => {
    const x = n as { type: string; leaf?: Leaf; children?: unknown[] };
    if (x.type === "leaf" && x.leaf?.kind === "pattern") out.add(x.leaf.typeId);
    x.children?.forEach(walk);
  };
  Object.values(spec.rules).forEach((r) => r && walk(r));
  return [...out];
}

/**
 * Pattern types that can be evaluated away from the chart (server scan and durable alerts): the detectors that run on
 * the bar series alone (volume events, stop-run sweeps). Engine patterns need the Python engine, OI events need an
 * aligned OI series and custom patterns live in the user's browser, so sources using them stay on the chart.
 */
export const SERVER_PATTERN_ENGINES: ReadonlySet<string> = new Set(["volume", "liquidity"]);
export function serverPatternReason(typeId: string): string | null {
  if (typeId.startsWith("custom:")) return "custom XPattern Builder patterns are stored in your browser, so they run on the chart only";
  const t = AUTO_PATTERN_BY_ID[typeId];
  if (!t) return "unknown pattern";
  if (SERVER_PATTERN_ENGINES.has(t.engine)) return null;
  if (t.engine === "oi") return "open-interest events need the chart's aligned OI series, so they run on the chart only";
  return "engine patterns need the Python quant engine, which is not hosted (Phase 4.1A owner action)";
}

/** Serialised size cap for a source stored in an alert or the archive. */
export const MAX_SOURCE_BYTES = 42_000;

/**
 * How a chart's signal configuration differs from what a signal source evaluates: the registry rule with its default
 * parameters, every confirmed signal (no cooldown, no duplicate suppression). Empty when they are the same, so the
 * chart's markers and the source agree; otherwise the differences are shown and the source is not presented as the
 * chart's signal.
 */
export function signalConfigDiff(ruleId: string, effective: Readonly<Record<string, number>>, cfg: { cooldownBars: number; suppressDuplicates: boolean }): string[] {
  const rule = SIGNAL_RULE_BY_ID[ruleId], def = rule ? CHART_INDICATOR_BY_ID[rule.indicator] : undefined;
  if (!rule || !def) return [];
  const out: string[] = [];
  const presentation = PRESENTATION_ONLY[rule.indicator] ?? {};
  for (const [k, v] of Object.entries(effective)) {
    if (k in presentation) continue;
    const d = rule.params?.[k] ?? def.params.find((x) => x.key === k)?.default;
    if (d !== undefined && v !== d) out.push(`${def.params.find((x) => x.key === k)?.label ?? k} ${v} (source: ${d})`);
  }
  if (cfg.cooldownBars > 0) out.push(`cooldown ${cfg.cooldownBars} bars`);
  if (cfg.suppressDuplicates) out.push("repeated same-direction signals hidden");
  return out;
}
