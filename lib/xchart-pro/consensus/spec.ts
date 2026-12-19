/**
 * XSignal Consensus (S.04; corrective work for B.21, B.23, B.24, B.25, B.47 and B.69): a no-code rule that combines
 * conditions from several analytical families into BUY / SELL, entry / exit, WAIT, NO TRADE, conflict and
 * insufficient-data outcomes.
 *
 * A consensus rule is typed JSON, nothing else. Leaves read existing engines only:
 * - `compare`, `trend` and `change` read the strategy indicator resolver (B.19, `strategy/indicators.ts`), which wraps
 *   the shared TA engine, the advanced XChart studies and the order-flow indicators; or a price, volume or OI field;
 * - `signal` reads the indicator signal registry and evaluator (S.01);
 * - `pattern` reads the XPattern AutoDraw detections (S.03).
 * There is no code field and no expression language: `validateConsensus` rejects any key the contract does not define,
 * at every depth, and the evaluator (`evaluate.ts`) interprets the fixed node kinds.
 *
 * Agreement is a count of conditions (and of independent families), never a probability of profit.
 */
import type { DataCapability } from "../contracts/market-data.ts";
import { AUTO_PATTERN_BY_ID, CATEGORY_LABELS } from "../patterns/autodraw.ts";
import { SIGNAL_RULE_BY_ID } from "../signals/registry.ts";
import { STRATEGY_INDICATORS, indicatorParams } from "../strategy/indicators.ts";

export const CONSENSUS_ENGINE_VERSION = 1;

// ---------------------------------------------------------------- outcomes (C.03)

export const OUTCOMES = ["buy", "sell", "longEntry", "longExit", "shortEntry", "shortExit", "noTrade"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_LABEL: Record<Outcome, string> = {
  buy: "BUY", sell: "SELL", longEntry: "Long entry", longExit: "Long exit", shortEntry: "Short entry", shortExit: "Short exit", noTrade: "NO TRADE",
};
/** Short marker text. */
export const OUTCOME_TAG: Record<Outcome, string> = { buy: "BUY", sell: "SELL", longEntry: "L-IN", longExit: "L-OUT", shortEntry: "S-IN", shortExit: "S-OUT", noTrade: "NO TRADE" };
export const OUTCOME_MEANING: Record<Outcome, string> = {
  buy: "Bullish consensus: the BUY conditions hold. An analytical reading, not an order.",
  sell: "Bearish consensus: the SELL conditions hold. It does not mean opening a short position.",
  longEntry: "The conditions you set for entering a long position hold. An analytical reading, not an order.",
  longExit: "The conditions you set for leaving a long position hold.",
  shortEntry: "The conditions you set for a short entry hold. Bearish conditions are not authorisation to sell short; live execution is disabled.",
  shortExit: "The conditions you set for leaving a short position hold.",
  noTrade: "A NO TRADE condition holds: BUY, SELL and entries are withheld on these bars (exits still show).",
};
/** The rule whose satisfied conditions count as conflicting evidence. */
export const OPPOSITE: Partial<Record<Outcome, Outcome>> = { buy: "sell", sell: "buy", longEntry: "shortEntry", shortEntry: "longEntry", longExit: "longEntry", shortExit: "shortEntry" };
/** Bar states (C.03): an outcome, or one of the derived states. */
export type BarState = Outcome | "wait" | "conflict" | "insufficient";
export const STATE_LABEL: Record<BarState, string> = { ...OUTCOME_LABEL, wait: "WAIT", conflict: "Conflicting signals", insufficient: "Insufficient data" };

// ---------------------------------------------------------------- nodes

export const FIELDS = ["open", "high", "low", "close", "volume", "oi"] as const;
export type CField = (typeof FIELDS)[number];
export type COperand =
  | { kind: "const"; value: number }
  | { kind: "field"; field: CField }
  | { kind: "indicator"; id: string; output: string; params: Record<string, number> };

export const COMPARE_OPS = ["above", "below", "crossesAbove", "crossesBelow"] as const;
export type CompareOp = (typeof COMPARE_OPS)[number];
export const COMPARE_LABEL: Record<CompareOp, string> = { above: "is above", below: "is below", crossesAbove: "crosses above", crossesBelow: "crosses below" };

export type Leaf =
  | { kind: "compare"; op: CompareOp; left: COperand; right: COperand }
  /** Value now against its value `bars` bars ago. */
  | { kind: "trend"; op: "rising" | "falling"; operand: COperand; bars: number }
  /** Percentage change over `bars` bars at least (or at most) `pct`. */
  | { kind: "change"; op: "atLeast" | "atMost"; operand: COperand; bars: number; pct: number }
  /** An indicator signal rule (S.01) fires in this direction on the bar. */
  | { kind: "signal"; ruleId: string; direction: "bullish" | "bearish" }
  /** An Auto Patterns detection (S.03) of this type becomes known on the bar. */
  | { kind: "pattern"; typeId: string; direction: "bullish" | "bearish" | "any"; confirmedOnly: boolean };

export const GROUP_OPS = ["all", "any", "atLeast", "weighted"] as const;
export type GroupOp = (typeof GROUP_OPS)[number];
export const GROUP_LABEL: Record<GroupOp, string> = { all: "All of (AND)", any: "Any of (OR)", atLeast: "At least N of", weighted: "Weighted score at least" };

type NodeBase = {
  /** Stable id within the rule (editing and evidence lists). */
  id: string;
  /** Mandatory children must hold for their group to hold; optional ones are counted by the group's operator. */
  role: "mandatory" | "optional";
  /** Weight in a weighted group (1–10). */
  weight: number;
  /** NOT: the node holds when its condition does not (missing data stays missing). */
  negate: boolean;
};
export type LeafNode = NodeBase & {
  type: "leaf";
  leaf: Leaf;
  /** The condition must hold on this many consecutive completed bars (1 = this bar). */
  consecutive: number;
  /** The condition held on at least one of the last `within` completed bars (1 = this bar). */
  within: number;
  /** Multi-timeframe: evaluated on completed bars of `htf` × the chart timeframe (1 = chart timeframe). */
  htf: number;
};
export type GroupNode = NodeBase & {
  type: "group";
  op: GroupOp;
  /** Threshold for atLeast (count) and weighted (sum of weights). */
  min: number;
  /** Count each analytical family once (correlated conditions are not independent evidence). */
  distinctFamilies: boolean;
  children: CNode[];
};
export type CNode = LeafNode | GroupNode;

export type ConsensusSpec = {
  id: string;
  name: string;
  version: 1;
  /** Increases on every saved edit; shown with each signal as the rule version. */
  revision: number;
  description: string;
  enabled: boolean;
  rules: Partial<Record<Outcome, GroupNode>>;
  /** An outcome is reported after its rule has held on this many consecutive completed bars. */
  confirmBars: number;
  /** Completed bars after an outcome before the same outcome can be reported again. */
  cooldownBars: number;
  /** Intraday only: outcomes are reported only on bars opening inside this IST window. */
  session: { from: string; to: string } | null;
};

export const LIMITS = { specs: 20, nodesPerRule: 40, depth: 4, children: 12, bars: 500, htf: 24, weight: 10, name: 60, description: 300, specBytes: 40_000 } as const;
const ID = /^[a-z0-9-]{1,40}$/;
const NODE_ID = /^[a-z0-9]{1,12}$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

// ---------------------------------------------------------------- families (correlation, C.04)

/**
 * Analytical family of each strategy indicator. Conditions in one family read the same underlying information
 * (e.g. RSI, Stochastic and Williams %R are all bounded momentum oscillators of price), so they are reported as
 * correlated and can be counted once. Names follow the signal registry's families where they overlap.
 */
const INDICATOR_FAMILY: Record<string, string> = {
  sma: "moving-average", ema: "moving-average", wma: "moving-average", hma: "moving-average", ma_dev: "moving-average", heikin_ashi: "moving-average",
  rsi: "oscillator", rsi_sma: "oscillator", stoch: "oscillator", stoch_rsi: "oscillator", willr: "oscillator", cci: "oscillator", ibs: "oscillator",
  roc: "momentum", trix: "momentum", streak: "momentum", linreg: "momentum",
  macd: "macd", adx: "adx", aroon: "aroon", ichimoku: "ichimoku",
  supertrend: "trailing-stop", psar: "trailing-stop", chandelier: "trailing-stop",
  atr: "volatility", atr_ratio: "volatility", bb_stats: "volatility", bar_range: "volatility", atr_band: "volatility",
  bb: "bollinger", keltner: "keltner", zscore: "mean-reversion",
  donchian: "price-channel", highest_high: "price-channel", lowest_low: "price-channel", close_extremes: "price-channel",
  obv: "volume-flow", obv_sma: "volume-flow", cmf: "volume-flow", mfi: "volume-flow", vol_sma: "volume", rel_volume: "volume",
  vwap: "vwap", vwap_bands: "vwap", session_range: "session-levels", prev_day: "session-levels", candle: "candle-geometry",
};
const operandFamily = (o: COperand): string | null =>
  o.kind === "const" ? null : o.kind === "field" ? (o.field === "volume" ? "volume" : o.field === "oi" ? "open-interest" : "price") : INDICATOR_FAMILY[o.id] ?? (o.id.startsWith("xs_") ? `study:${o.id}` : o.id.startsWith("flow_") || o.id.startsWith("of_") ? "order-flow" : o.id);

export function leafFamily(l: Leaf): string {
  switch (l.kind) {
    case "compare": {
      // An indicator compared with price is evidence about the indicator; price against a constant is price.
      const a = operandFamily(l.left), b = operandFamily(l.right);
      return (a && a !== "price" ? a : b && b !== "price" ? b : a ?? b) ?? "price";
    }
    case "trend": case "change": return operandFamily(l.operand) ?? "price";
    case "signal": return SIGNAL_RULE_BY_ID[l.ruleId]?.family ?? l.ruleId;
    case "pattern": return `pattern:${AUTO_PATTERN_BY_ID[l.typeId]?.categories[0] ?? (l.typeId.startsWith("custom:") ? "custom" : "unknown")}`;
  }
}
export const FAMILY_LABEL = (f: string) => (f.startsWith("pattern:") ? `${CATEGORY_LABELS[f.slice(8) as keyof typeof CATEGORY_LABELS] ?? f.slice(8)} patterns` : f.startsWith("study:") ? `study ${f.slice(6)}` : f.replace(/-/g, " "));

// ---------------------------------------------------------------- data needs and availability (C.01)

export const leafNeeds = (l: Leaf): DataCapability[] => {
  const set = new Set<DataCapability>(["ohlcv"]);
  const op = (o: COperand) => {
    if (o.kind === "field") { if (o.field === "volume") set.add("volume"); if (o.field === "oi") set.add("oi"); }
    if (o.kind === "indicator") (STRATEGY_INDICATORS[o.id]?.needs ?? []).forEach((c) => set.add(c));
  };
  if (l.kind === "compare") { op(l.left); op(l.right); }
  if (l.kind === "trend" || l.kind === "change") op(l.operand);
  if (l.kind === "signal") (SIGNAL_RULE_BY_ID[l.ruleId]?.needs ?? []).forEach((c) => set.add(c));
  return [...set];
};
const isIntradayOnly = (l: Leaf) => {
  const ops = l.kind === "compare" ? [l.left, l.right] : l.kind === "trend" || l.kind === "change" ? [l.operand] : [];
  return ops.some((o) => o.kind === "indicator" && STRATEGY_INDICATORS[o.id]?.intradayOnly) || (l.kind === "signal" && SIGNAL_RULE_BY_ID[l.ruleId]?.timeframes === "intraday");
};

export type DataContext = {
  have: ReadonlySet<DataCapability>;
  intraday: boolean;
  /** Pattern detection state: null when the detector family is available, otherwise the reason. */
  patterns: (typeId: string) => string | null;
};
const CAPABILITY_REASON: Partial<Record<DataCapability, string>> = {
  volume: "this series has no volume",
  oi: "no open-interest history is loaded for this instrument",
  trades: "needs a licensed trade feed (order flow), which is not connected",
  "classified-trades": "needs a licensed trade feed with aggressor side (order flow), which is not connected",
  depth: "needs market depth, which is not connected",
  basis: "no per-bar futures basis series is loaded on the chart",
  iv: "no per-bar implied-volatility history is loaded on the chart",
  greeks: "no per-bar Greeks history is loaded on the chart",
};
/** Null when the leaf can be evaluated on this chart, otherwise why not. */
export function leafAvailability(l: Leaf, ctx: DataContext): string | null {
  if (l.kind === "signal" && !SIGNAL_RULE_BY_ID[l.ruleId]) return "unknown signal rule";
  if (l.kind === "pattern") return AUTO_PATTERN_BY_ID[l.typeId] || l.typeId.startsWith("custom:") ? ctx.patterns(l.typeId) : "unknown pattern";
  const missing = leafNeeds(l).filter((c) => !ctx.have.has(c));
  if (missing.length) return `Unavailable: ${CAPABILITY_REASON[missing[0]] ?? `needs ${missing.join(", ")}`}.`;
  if (isIntradayOnly(l) && !ctx.intraday) return "Unavailable: needs intraday bars.";
  return null;
}

/**
 * The condition library of the addendum (C.01), by family. Each family lists the sources the builder offers and the
 * data it needs; a family whose data or engine is not present on the chart is shown with the reason and cannot be added.
 */
export type LibraryFamily = { id: string; label: string; needs: DataCapability[]; presets: { label: string; leaf: Leaf }[]; unavailableReason?: string; note?: string };
const ind = (id: string, output = "value", params: Record<string, number> = {}): COperand => ({ kind: "indicator", id, output, params: { ...Object.fromEntries((STRATEGY_INDICATORS[id]?.params ?? []).map((p) => [p.key, p.default])), ...params } });
const close: COperand = { kind: "field", field: "close" };
const cnst = (value: number): COperand => ({ kind: "const", value });
export const LIBRARY: LibraryFamily[] = [
  { id: "ma", label: "Moving averages", needs: ["ohlcv"], presets: [
    { label: "Close above EMA(20)", leaf: { kind: "compare", op: "above", left: close, right: ind("ema", "value", { length: 20 }) } },
    { label: "EMA(20) crosses above EMA(50)", leaf: { kind: "compare", op: "crossesAbove", left: ind("ema", "value", { length: 20 }), right: ind("ema", "value", { length: 50 }) } },
    { label: "EMA(20) crosses below EMA(50)", leaf: { kind: "compare", op: "crossesBelow", left: ind("ema", "value", { length: 20 }), right: ind("ema", "value", { length: 50 }) } },
    { label: "SMA(200) rising over 5 bars", leaf: { kind: "trend", op: "rising", operand: ind("sma", "value", { length: 200 }), bars: 5 } },
  ] },
  { id: "macd", label: "MACD", needs: ["ohlcv"], presets: [
    { label: "MACD above its signal line", leaf: { kind: "compare", op: "above", left: ind("macd", "macd"), right: ind("macd", "signal") } },
    { label: "MACD histogram above zero", leaf: { kind: "compare", op: "above", left: ind("macd", "hist"), right: cnst(0) } },
    { label: "MACD signal-line crossover (bullish)", leaf: { kind: "signal", ruleId: "macd.signal_cross", direction: "bullish" } },
    { label: "MACD signal-line crossover (bearish)", leaf: { kind: "signal", ruleId: "macd.signal_cross", direction: "bearish" } },
  ] },
  { id: "rsi", label: "RSI", needs: ["ohlcv"], presets: [
    { label: "RSI(14) above 50", leaf: { kind: "compare", op: "above", left: ind("rsi", "value", { length: 14 }), right: cnst(50) } },
    { label: "RSI(14) below 70", leaf: { kind: "compare", op: "below", left: ind("rsi", "value", { length: 14 }), right: cnst(70) } },
    { label: "RSI(14) rising over 3 bars", leaf: { kind: "trend", op: "rising", operand: ind("rsi", "value", { length: 14 }), bars: 3 } },
    { label: "RSI leaves oversold (bullish signal)", leaf: { kind: "signal", ruleId: "rsi.level_exit", direction: "bullish" } },
  ] },
  { id: "supertrend", label: "Supertrend", needs: ["ohlcv"], presets: [
    { label: "Supertrend direction up", leaf: { kind: "compare", op: "above", left: ind("supertrend", "dir"), right: cnst(0) } },
    { label: "Supertrend direction down", leaf: { kind: "compare", op: "below", left: ind("supertrend", "dir"), right: cnst(0) } },
    { label: "Supertrend flips up (signal)", leaf: { kind: "signal", ruleId: "supertrend.flip", direction: "bullish" } },
  ] },
  { id: "vwap", label: "VWAP", needs: ["ohlcv", "volume"], note: "Session VWAP needs intraday bars with volume.", presets: [
    { label: "Close above session VWAP", leaf: { kind: "compare", op: "above", left: close, right: ind("vwap") } },
    { label: "Close below session VWAP", leaf: { kind: "compare", op: "below", left: close, right: ind("vwap") } },
  ] },
  { id: "volume", label: "Volume", needs: ["ohlcv", "volume"], presets: [
    { label: "Relative volume ≥ 1.5", leaf: { kind: "compare", op: "above", left: ind("rel_volume", "value", { length: 20 }), right: cnst(1.5) } },
    { label: "OBV above its SMA(20)", leaf: { kind: "compare", op: "above", left: ind("obv_sma", "obv"), right: ind("obv_sma", "sma") } },
    { label: "Up-bar volume climax (XVolume event)", leaf: { kind: "pattern", typeId: "volume:climax-up", direction: "any", confirmedOnly: false } },
  ] },
  { id: "oi", label: "Open interest", needs: ["ohlcv", "oi"], presets: [
    { label: "OI rising over 3 bars", leaf: { kind: "trend", op: "rising", operand: { kind: "field", field: "oi" }, bars: 3 } },
    { label: "OI change ≥ 2% over 5 bars", leaf: { kind: "change", op: "atLeast", operand: { kind: "field", field: "oi" }, bars: 5, pct: 2 } },
  ] },
  { id: "basis", label: "Futures basis", needs: ["basis"], presets: [], unavailableReason: CAPABILITY_REASON.basis },
  { id: "chart", label: "Chart patterns", needs: ["ohlcv"], presets: [], note: "Any chart or harmonic pattern from Auto Patterns (needs the pattern engine)." },
  { id: "candlestick", label: "Candlestick patterns", needs: ["ohlcv"], presets: [], note: "Any of the 72 candlestick patterns from Auto Patterns (needs the pattern engine)." },
  { id: "structure", label: "Market structure", needs: ["ohlcv"], presets: [], note: "Break of structure and change of character detections from Auto Patterns (needs the pattern engine)." },
  { id: "order-flow", label: "Order flow", needs: ["trades", "classified-trades"], presets: [], unavailableReason: CAPABILITY_REASON["classified-trades"] },
  { id: "liquidity", label: "Liquidity", needs: ["ohlcv"], presets: [], note: "Stop-run sweeps from Auto Patterns (run in the browser on OHLC bars)." },
  { id: "gex", label: "Gamma exposure", needs: ["option-chain", "greeks"], presets: [], unavailableReason: "Only the current option-chain snapshot exists; there is no per-bar gamma-exposure history, so past bars cannot be evaluated." },
  { id: "iv", label: "Implied volatility", needs: ["iv"], presets: [], unavailableReason: CAPABILITY_REASON.iv },
  { id: "greeks", label: "Options Greeks", needs: ["greeks"], presets: [], unavailableReason: CAPABILITY_REASON.greeks },
  { id: "studies", label: "Advanced original studies", needs: ["ohlcv"], note: "XChart studies with per-bar outputs (XFrame, XReversal, XMarket Radar, XEffort, XSmart Zones, XVolume Tracker); some need volume.", presets: [
    { label: "XMarket Radar buying pressure ≥ 0.6", leaf: { kind: "compare", op: "above", left: ind("xs_radar", "buy"), right: cnst(0.6) } },
    { label: "XSmart Zones support test", leaf: { kind: "compare", op: "above", left: ind("xs_zones", "supportTest"), right: cnst(0) } },
    { label: "XReversal bottom confirmed", leaf: { kind: "compare", op: "above", left: ind("xs_reversal", "bottomConfirmed"), right: cnst(0) } },
  ] },
];
export const PATTERN_LIBRARY_CATEGORY: Record<string, string> = { chart: "chart", candlestick: "candlestick", structure: "structure", liquidity: "liquidity" };

// ---------------------------------------------------------------- constructors

let seq = 0;
/** A short node id not used in `taken`. */
export function nodeId(taken: ReadonlySet<string> = new Set()): string {
  for (;;) { const id = (Date.now().toString(36).slice(-5) + (seq++).toString(36)).slice(-10); if (!taken.has(id)) return id; }
}
export const leafNode = (leaf: Leaf, id: string, role: "mandatory" | "optional" = "optional"): LeafNode => ({ id, type: "leaf", role, weight: 1, negate: false, leaf, consecutive: 1, within: 1, htf: 1 });
export const groupNode = (id: string, op: GroupOp = "all", children: CNode[] = [], role: "mandatory" | "optional" = "mandatory"): GroupNode => ({ id, type: "group", role, weight: 1, negate: false, op, min: 1, distinctFamilies: false, children });

export function nodeIds(n: CNode, out = new Set<string>()): Set<string> {
  out.add(n.id);
  if (n.type === "group") n.children.forEach((c) => nodeIds(c, out));
  return out;
}
export function leaves(n: CNode, out: LeafNode[] = []): LeafNode[] {
  if (n.type === "leaf") out.push(n); else n.children.forEach((c) => leaves(c, out));
  return out;
}
const countNodes = (n: CNode): number => 1 + (n.type === "group" ? n.children.reduce((s, c) => s + countNodes(c), 0) : 0);
const depth = (n: CNode): number => (n.type === "group" && n.children.length ? 1 + Math.max(...n.children.map(depth)) : 0);

// ---------------------------------------------------------------- strict validation

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 1e12;
function onlyKeys(x: Obj, allowed: readonly string[], where: string, e: string[]) {
  for (const k of Object.keys(x)) if (!allowed.includes(k)) e.push(`${where}: unknown field ${k} (consensus rules are declarative; code is not accepted)`);
}

function checkOperand(o: unknown, where: string, e: string[]) {
  if (!isObj(o)) return e.push(`${where}: operand must be an object`);
  if (o.kind === "const") { onlyKeys(o, ["kind", "value"], where, e); if (!isNum(o.value)) e.push(`${where}: constant must be a finite number`); return; }
  if (o.kind === "field") { onlyKeys(o, ["kind", "field"], where, e); if (!FIELDS.includes(o.field as CField)) e.push(`${where}: unknown field ${String(o.field)}`); return; }
  if (o.kind === "indicator") {
    onlyKeys(o, ["kind", "id", "output", "params"], where, e);
    const def = typeof o.id === "string" ? STRATEGY_INDICATORS[o.id] : undefined;
    if (!def) return e.push(`${where}: unknown indicator ${String(o.id)}`);
    if (typeof o.output !== "string" || !def.outputs.includes(o.output)) e.push(`${where}: ${def.id} has no output ${String(o.output)}`);
    if (!isObj(o.params) || !Object.values(o.params).every(isNum)) return e.push(`${where}: parameters must be numbers`);
    const p = indicatorParams(def.id, o.params as Record<string, number>);
    if (typeof p === "string") e.push(`${where}: ${p}`);
    return;
  }
  e.push(`${where}: operand kind invalid`);
}

function checkLeaf(l: unknown, where: string, e: string[]) {
  if (!isObj(l)) return e.push(`${where}: condition must be an object`);
  switch (l.kind) {
    case "compare":
      onlyKeys(l, ["kind", "op", "left", "right"], where, e);
      if (!COMPARE_OPS.includes(l.op as CompareOp)) e.push(`${where}: comparison invalid`);
      checkOperand(l.left, `${where} left`, e); checkOperand(l.right, `${where} right`, e);
      if (isObj(l.left) && isObj(l.right) && l.left.kind === "const" && l.right.kind === "const") e.push(`${where}: compare at least one series`);
      return;
    case "trend":
      onlyKeys(l, ["kind", "op", "operand", "bars"], where, e);
      if (l.op !== "rising" && l.op !== "falling") e.push(`${where}: trend must be rising or falling`);
      if (isObj(l.operand) && l.operand.kind === "const") e.push(`${where}: a constant cannot rise or fall`);
      checkOperand(l.operand, where, e);
      if (!isInt(l.bars, 1, LIMITS.bars)) e.push(`${where}: bars must be an integer in [1, ${LIMITS.bars}]`);
      return;
    case "change":
      onlyKeys(l, ["kind", "op", "operand", "bars", "pct"], where, e);
      if (l.op !== "atLeast" && l.op !== "atMost") e.push(`${where}: change must be atLeast or atMost`);
      if (isObj(l.operand) && l.operand.kind === "const") e.push(`${where}: a constant has no change`);
      checkOperand(l.operand, where, e);
      if (!isInt(l.bars, 1, LIMITS.bars)) e.push(`${where}: bars must be an integer in [1, ${LIMITS.bars}]`);
      if (!(isNum(l.pct) && Math.abs(l.pct) <= 1000)) e.push(`${where}: percentage must be in [−1000, 1000]`);
      return;
    case "signal":
      onlyKeys(l, ["kind", "ruleId", "direction"], where, e);
      if (typeof l.ruleId !== "string" || !SIGNAL_RULE_BY_ID[l.ruleId]) e.push(`${where}: unknown signal rule ${String(l.ruleId)}`);
      if (l.direction !== "bullish" && l.direction !== "bearish") e.push(`${where}: direction must be bullish or bearish`);
      return;
    case "pattern":
      onlyKeys(l, ["kind", "typeId", "direction", "confirmedOnly"], where, e);
      if (typeof l.typeId !== "string" || !(AUTO_PATTERN_BY_ID[l.typeId] || /^custom:[a-z0-9-]{1,48}$/.test(l.typeId))) e.push(`${where}: unknown pattern ${String(l.typeId)}`);
      if (!["bullish", "bearish", "any"].includes(l.direction as string)) e.push(`${where}: direction must be bullish, bearish or any`);
      if (typeof l.confirmedOnly !== "boolean") e.push(`${where}: confirmedOnly must be true or false`);
      return;
    default:
      e.push(`${where}: condition kind invalid`);
  }
}

function checkNode(n: unknown, where: string, e: string[], d: number, ids: Set<string>) {
  if (!isObj(n)) return e.push(`${where}: node must be an object`);
  if (typeof n.id !== "string" || !NODE_ID.test(n.id)) e.push(`${where}: node id invalid`);
  else if (ids.has(n.id)) e.push(`${where}: node id ${n.id} repeated`);
  else ids.add(n.id);
  if (n.role !== "mandatory" && n.role !== "optional") e.push(`${where}: role must be mandatory or optional`);
  if (!isInt(n.weight, 1, LIMITS.weight)) e.push(`${where}: weight must be an integer in [1, ${LIMITS.weight}]`);
  if (typeof n.negate !== "boolean") e.push(`${where}: negate must be true or false`);
  if (n.type === "leaf") {
    onlyKeys(n, ["id", "type", "role", "weight", "negate", "leaf", "consecutive", "within", "htf"], where, e);
    if (!isInt(n.consecutive, 1, LIMITS.bars)) e.push(`${where}: consecutive bars must be in [1, ${LIMITS.bars}]`);
    if (!isInt(n.within, 1, LIMITS.bars)) e.push(`${where}: within bars must be in [1, ${LIMITS.bars}]`);
    if (!isInt(n.htf, 1, LIMITS.htf)) e.push(`${where}: timeframe multiple must be in [1, ${LIMITS.htf}]`);
    if (isObj(n.leaf) && n.leaf.kind === "pattern" && n.htf !== 1) e.push(`${where}: pattern conditions use the Auto Patterns detection timeframe`);
    checkLeaf(n.leaf, where, e);
    return;
  }
  if (n.type === "group") {
    onlyKeys(n, ["id", "type", "role", "weight", "negate", "op", "min", "distinctFamilies", "children"], where, e);
    if (!GROUP_OPS.includes(n.op as GroupOp)) e.push(`${where}: group operator invalid`);
    if (typeof n.distinctFamilies !== "boolean") e.push(`${where}: distinctFamilies must be true or false`);
    if (!Array.isArray(n.children) || !n.children.length) return e.push(`${where}: a group needs at least one condition`);
    if (n.children.length > LIMITS.children) e.push(`${where}: at most ${LIMITS.children} conditions per group`);
    if (d >= LIMITS.depth) return e.push(`${where}: groups nest at most ${LIMITS.depth} deep`);
    const maxMin = n.op === "weighted" ? LIMITS.weight * LIMITS.children : LIMITS.children;
    if (!isInt(n.min, 1, maxMin)) e.push(`${where}: threshold must be an integer in [1, ${maxMin}]`);
    n.children.forEach((c, i) => checkNode(c, `${where}.${i + 1}`, e, d + 1, ids));
    return;
  }
  e.push(`${where}: node type invalid`);
}

/** Every problem with a consensus rule, or an empty list. Unknown keys are errors at every depth. */
export function validateConsensus(x: unknown): string[] {
  const e: string[] = [];
  if (!isObj(x)) return ["consensus rule must be an object"];
  let size = 0;
  try { size = JSON.stringify(x).length; } catch { return ["consensus rule must be plain data"]; }
  if (size > LIMITS.specBytes) return [`consensus rule larger than ${LIMITS.specBytes} bytes`];
  onlyKeys(x, ["id", "name", "version", "revision", "description", "enabled", "rules", "confirmBars", "cooldownBars", "session"], "rule", e);
  if (typeof x.id !== "string" || !ID.test(x.id)) e.push("id must be 1–40 lowercase letters, digits or hyphens");
  if (typeof x.name !== "string" || !x.name.trim() || x.name.length > LIMITS.name) e.push(`name must be 1–${LIMITS.name} characters`);
  if (x.version !== 1) e.push("version must be 1");
  if (!isInt(x.revision, 1, 1_000_000)) e.push("revision must be a positive integer");
  if (typeof x.description !== "string" || x.description.length > LIMITS.description) e.push(`description must be at most ${LIMITS.description} characters`);
  if (typeof x.enabled !== "boolean") e.push("enabled must be true or false");
  if (!isInt(x.confirmBars, 1, 50)) e.push("confirmation bars must be an integer in [1, 50]");
  if (!isInt(x.cooldownBars, 0, LIMITS.bars)) e.push(`cooldown must be an integer in [0, ${LIMITS.bars}]`);
  if (x.session !== null) {
    if (!isObj(x.session)) e.push("session must be null or { from, to }");
    else {
      onlyKeys(x.session, ["from", "to"], "session", e);
      if (typeof x.session.from !== "string" || !HHMM.test(x.session.from) || typeof x.session.to !== "string" || !HHMM.test(x.session.to)) e.push("session times must be HH:MM (IST)");
      else if (x.session.from >= x.session.to) e.push("session must end after it starts");
    }
  }
  if (!isObj(x.rules)) return [...e, "rules must be an object"];
  onlyKeys(x.rules, OUTCOMES, "rules", e);
  const present = OUTCOMES.filter((k) => (x.rules as Obj)[k] !== undefined);
  if (!present.some((k) => k !== "noTrade")) e.push("define at least one BUY, SELL, entry or exit rule");
  for (const k of present) {
    const r = (x.rules as Obj)[k];
    if (!isObj(r) || r.type !== "group") { e.push(`${OUTCOME_LABEL[k]}: the rule must be a group`); continue; }
    const ids = new Set<string>();
    checkNode(r, OUTCOME_LABEL[k], e, 0, ids);
    if (!e.length && countNodes(r as GroupNode) > LIMITS.nodesPerRule) e.push(`${OUTCOME_LABEL[k]}: at most ${LIMITS.nodesPerRule} nodes`);
  }
  return e;
}

/** Valid saved rules only (at most LIMITS.specs, unique ids); anything else is dropped. */
export function sanitizeConsensusList(raw: unknown): ConsensusSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: ConsensusSpec[] = [], seen = new Set<string>();
  for (const s of raw) {
    if (out.length >= LIMITS.specs) break;
    if (validateConsensus(s).length) continue;
    const spec = structuredClone(s) as ConsensusSpec;
    if (seen.has(spec.id)) continue;
    seen.add(spec.id);
    out.push(spec);
  }
  return out;
}

export { countNodes as consensusNodeCount, depth as consensusDepth };
