/**
 * XSignal Consensus builder model (S.04): starter rules, immutable tree edits and the saved list. Everything here edits
 * data; nothing evaluates code. Saved rules hold no instrument or timeframe, so one rule applies to every chart.
 */
import {
  LIBRARY, LIMITS, groupNode, leafNode, leaves, nodeId, nodeIds, sanitizeConsensusList, validateConsensus, type CNode, type ConsensusSpec, type GroupNode, type Leaf, type Outcome,
} from "./spec.ts";

export const CONSENSUS_STORE_KEY = "txp.xpro.consensus.v1";

const preset = (family: string, label: string): Leaf => {
  const p = LIBRARY.find((f) => f.id === family)?.presets.find((x) => x.label === label);
  if (!p) throw new Error(`consensus preset ${family}/${label} missing`);
  return structuredClone(p.leaf);
};

function uniqueId(base: string, taken: ReadonlySet<string>): string {
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "consensus";
  if (!taken.has(slug)) return slug;
  for (let k = 2; ; k++) if (!taken.has(`${slug}-${k}`)) return `${slug}-${k}`;
}

/** A new rule: BUY when close is above EMA(20) and RSI(14) is above 50; SELL mirrored. */
export function blankConsensus(taken: ReadonlySet<string> = new Set()): ConsensusSpec {
  return {
    id: uniqueId("my-consensus", taken), name: "My consensus", version: 1, revision: 1, description: "", enabled: true, confirmBars: 1, cooldownBars: 0, session: null,
    rules: {
      buy: groupNode("b0", "all", [leafNode(preset("ma", "Close above EMA(20)"), "b1"), leafNode(preset("rsi", "RSI(14) above 50"), "b2")]),
      sell: groupNode("s0", "all", [
        leafNode({ kind: "compare", op: "below", left: { kind: "field", field: "close" }, right: (preset("ma", "Close above EMA(20)") as Extract<Leaf, { kind: "compare" }>).right }, "s1"),
        leafNode({ ...(preset("rsi", "RSI(14) above 50") as Extract<Leaf, { kind: "compare" }>), op: "below" }, "s2"),
      ]),
    },
  };
}

type Template = { id: string; name: string; description: string; make(taken: ReadonlySet<string>): ConsensusSpec };
const mk = (id: string, name: string, description: string, rules: ConsensusSpec["rules"], extra: Partial<ConsensusSpec> = {}) =>
  (taken: ReadonlySet<string>): ConsensusSpec => ({ id: uniqueId(id, taken), name, version: 1, revision: 1, description, enabled: true, confirmBars: 1, cooldownBars: 0, session: null, rules: structuredClone(rules), ...extra });

const ema = (length: number) => ({ kind: "indicator" as const, id: "ema", output: "value", params: { length } });
const close = { kind: "field" as const, field: "close" as const };
export const CONSENSUS_TEMPLATES: Template[] = [
  {
    id: "trend-momentum", name: "Trend and momentum",
    description: "Mandatory: close above (below) EMA(50). Then at least 2 of: EMA(20) above (below) EMA(50), MACD above (below) its signal, RSI(14) above (below) 50. The two moving-average conditions are one family and are counted once.",
    make: mk("trend-momentum", "Trend and momentum", "Close beyond EMA(50), then 2 of 3 independent families agreeing.", {
      buy: groupNode("b0", "all", [
        leafNode({ kind: "compare", op: "above", left: close, right: ema(50) }, "b1", "mandatory"),
        { ...groupNode("b2", "atLeast", [
          leafNode({ kind: "compare", op: "above", left: ema(20), right: ema(50) }, "b3"),
          leafNode(preset("macd", "MACD above its signal line"), "b4"),
          leafNode(preset("rsi", "RSI(14) above 50"), "b5"),
        ]), min: 2, distinctFamilies: true },
      ]),
      sell: groupNode("s0", "all", [
        leafNode({ kind: "compare", op: "below", left: close, right: ema(50) }, "s1", "mandatory"),
        { ...groupNode("s2", "atLeast", [
          leafNode({ kind: "compare", op: "below", left: ema(20), right: ema(50) }, "s3"),
          leafNode({ ...(preset("macd", "MACD above its signal line") as Extract<Leaf, { kind: "compare" }>), op: "below" }, "s4"),
          leafNode({ ...(preset("rsi", "RSI(14) above 50") as Extract<Leaf, { kind: "compare" }>), op: "below" }, "s5"),
        ]), min: 2, distinctFamilies: true },
      ]),
    }, { confirmBars: 1, cooldownBars: 5 }),
  },
  {
    id: "supertrend-volume", name: "Supertrend with volume",
    description: "Long entry: Supertrend up on 2 consecutive bars, relative volume ≥ 1.5 within the last 3 bars, and NOT RSI(14) above 75. Long exit: Supertrend down. NO TRADE while ATR(5) is below 0.7 × ATR(50), a quiet market (illustrates NOT, consecutive, within and NO TRADE).",
    make: mk("supertrend-volume", "Supertrend with volume", "Supertrend direction confirmed by volume, avoiding stretched RSI.", {
      longEntry: groupNode("e0", "all", [
        { ...leafNode(preset("supertrend", "Supertrend direction up"), "e1", "mandatory"), consecutive: 2 },
        { ...leafNode(preset("volume", "Relative volume ≥ 1.5"), "e2", "mandatory"), within: 3 },
        { ...leafNode({ kind: "compare", op: "above", left: { kind: "indicator", id: "rsi", output: "value", params: { length: 14 } }, right: { kind: "const", value: 75 } }, "e3", "mandatory"), negate: true },
      ]),
      longExit: groupNode("x0", "all", [leafNode(preset("supertrend", "Supertrend direction down"), "x1", "mandatory")]),
      noTrade: groupNode("n0", "all", [leafNode({ kind: "compare", op: "below", left: { kind: "indicator", id: "atr_ratio", output: "value", params: { fast: 5, slow: 50 } }, right: { kind: "const", value: 0.7 } }, "n1", "mandatory")]),
    }, { cooldownBars: 3 }),
  },
  {
    id: "signal-agreement", name: "Signal agreement across families",
    description: "BUY when bullish signals from at least 2 different families fire within the last 3 bars: MACD signal-line crossover, RSI leaving oversold, Supertrend flip, EMA(20) crossing above EMA(50), each on its own family. Higher-timeframe (4×) close above EMA(20) is mandatory. SELL mirrored.",
    make: mk("signal-agreement", "Signal agreement across families", "Bullish (bearish) signals from 2+ families within 3 bars, with a 4× timeframe filter.", {
      buy: groupNode("b0", "all", [
        { ...leafNode({ kind: "compare", op: "above", left: close, right: ema(20) }, "b1", "mandatory"), htf: 4 },
        { ...groupNode("b2", "atLeast", [
          { ...leafNode({ kind: "signal", ruleId: "macd.signal_cross", direction: "bullish" }, "b3"), within: 3 },
          { ...leafNode({ kind: "signal", ruleId: "rsi.level_exit", direction: "bullish" }, "b4"), within: 3 },
          { ...leafNode({ kind: "signal", ruleId: "supertrend.flip", direction: "bullish" }, "b5"), within: 3 },
          { ...leafNode(preset("ma", "EMA(20) crosses above EMA(50)"), "b6"), within: 3 },
        ]), min: 2, distinctFamilies: true },
      ]),
      sell: groupNode("s0", "all", [
        { ...leafNode({ kind: "compare", op: "below", left: close, right: ema(20) }, "s1", "mandatory"), htf: 4 },
        { ...groupNode("s2", "atLeast", [
          { ...leafNode({ kind: "signal", ruleId: "macd.signal_cross", direction: "bearish" }, "s3"), within: 3 },
          { ...leafNode({ kind: "signal", ruleId: "rsi.level_exit", direction: "bearish" }, "s4"), within: 3 },
          { ...leafNode({ kind: "signal", ruleId: "supertrend.flip", direction: "bearish" }, "s5"), within: 3 },
          { ...leafNode(preset("ma", "EMA(20) crosses below EMA(50)"), "s6"), within: 3 },
        ]), min: 2, distinctFamilies: true },
      ]),
    }, { cooldownBars: 5 }),
  },
];

// ---------------------------------------------------------------- tree edits (by node id)

export function findNode(n: CNode, id: string): CNode | null {
  if (n.id === id) return n;
  if (n.type === "group") for (const c of n.children) { const x = findNode(c, id); if (x) return x; }
  return null;
}
export function updateNode(n: CNode, id: string, f: (x: CNode) => CNode): CNode {
  if (n.id === id) return f(n);
  if (n.type === "group") return { ...n, children: n.children.map((c) => updateNode(c, id, f)) };
  return n;
}
export function removeNode(n: GroupNode, id: string): GroupNode {
  if (n.id === id) return n;
  return { ...n, children: n.children.filter((c) => c.id !== id).map((c) => (c.type === "group" ? removeNode(c, id) : c)) };
}
export function appendChild(root: GroupNode, groupId: string, child: CNode): GroupNode {
  return updateNode(root, groupId, (g) => (g.type === "group" && g.children.length < LIMITS.children ? { ...g, children: [...g.children, child] } : g)) as GroupNode;
}
export const newLeaf = (root: GroupNode, leaf: Leaf): CNode => leafNode(leaf, nodeId(nodeIds(root)));
export const newGroup = (root: GroupNode): CNode => groupNode(nodeId(nodeIds(root)), "any", [], "optional");
export const emptyRule = (): GroupNode => groupNode("r0", "all", []);

/** Saves an edited rule: validated, revision increased when the rules changed. */
export function saveSpec(list: readonly ConsensusSpec[], next: ConsensusSpec): { list: ConsensusSpec[]; errors: string[] } {
  const prev = list.find((s) => s.id === next.id);
  const changed = !prev || JSON.stringify({ ...prev, revision: 0, enabled: false }) !== JSON.stringify({ ...next, revision: 0, enabled: false });
  const spec = { ...next, revision: prev && changed ? prev.revision + 1 : prev ? prev.revision : next.revision };
  const errors = validateConsensus(spec);
  if (errors.length) return { list: [...list], errors };
  if (!prev && list.length >= LIMITS.specs) return { list: [...list], errors: [`At most ${LIMITS.specs} consensus rules can be saved.`] };
  return { list: prev ? list.map((s) => (s.id === spec.id ? spec : s)) : [...list, spec], errors: [] };
}
export const removeSpec = (list: readonly ConsensusSpec[], id: string) => list.filter((s) => s.id !== id);
export const toggleSpec = (list: readonly ConsensusSpec[], id: string) => list.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s));
export function duplicateSpec(list: readonly ConsensusSpec[], id: string): ConsensusSpec | null {
  const s = list.find((x) => x.id === id);
  if (!s) return null;
  return { ...structuredClone(s), id: uniqueId(`${s.id}-copy`, new Set(list.map((x) => x.id))), name: `${s.name} (copy)`.slice(0, LIMITS.name), revision: 1 };
}
/** Restore defaults: the starter template it came from, or the blank rule, under the same id. */
export function restoreDefaults(s: ConsensusSpec): ConsensusSpec {
  const t = CONSENSUS_TEMPLATES.find((x) => s.id === x.id || s.id.startsWith(`${x.id}-`));
  const base = t ? t.make(new Set()) : blankConsensus();
  return { ...base, id: s.id, name: s.name, revision: s.revision };
}

export function loadConsensus(storage: Pick<Storage, "getItem"> | null): ConsensusSpec[] {
  try { return sanitizeConsensusList(JSON.parse(storage?.getItem(CONSENSUS_STORE_KEY) ?? "[]")); } catch { return []; }
}
export function persistConsensus(storage: Pick<Storage, "setItem"> | null, list: readonly ConsensusSpec[]): boolean {
  try { storage?.setItem(CONSENSUS_STORE_KEY, JSON.stringify(list)); return true; } catch { return false; }
}

export const OUTCOME_ORDER: Outcome[] = ["buy", "sell", "longEntry", "longExit", "shortEntry", "shortExit", "noTrade"];

/** Pattern types the enabled rules read (Auto Patterns runs them in the background without drawing them). */
export function consensusPatternTypes(specs: readonly ConsensusSpec[]): string[] {
  const out = new Set<string>();
  for (const s of specs) if (s.enabled) for (const r of Object.values(s.rules)) if (r) for (const l of leaves(r)) if (l.leaf.kind === "pattern") out.add(l.leaf.typeId);
  return [...out];
}
