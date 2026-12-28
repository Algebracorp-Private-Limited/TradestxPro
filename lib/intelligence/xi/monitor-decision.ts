/**
 * XI.18 monitoring decision engine (pure). One action per monitored item, from the 14 the programme defines, with
 * a severity and every reason. Research only: an action is advice to the owner, never an order.
 *
 * Precedence (first match wins):
 *   1. data: stale or missing prices → DATA INTERRUPTED (nothing is inferred from old prices);
 *   2. hard risk: an exposure or loss-limit breach (L4) and a stop traded through (L3) act at once. They never wait
 *      for indicator or AI confirmation;
 *   3. targets: T2 → EXIT, T1 → PARTIAL EXIT, after T1 → TRAIL SL;
 *   4. reversal evidence: L3 confirmed invalidation on completed candles → REVERSAL CONFIRMED; L2 several groups
 *      deteriorating → REDUCE when in profit, otherwise REVERSAL WARNING; L1 one group, or only provisional
 *      (intrabar) evidence → REVERSAL WARNING. A provisional bar never confirms anything;
 *   5. otherwise HOLD, ADD (only in profit, with a separately qualified setup and no warning) or HEDGE (event risk).
 *
 * Never auto-reverses: an opposite trade needs its own qualification (RE-ENTRY WATCH only watches). Never adds to a
 * losing position.
 */

export const ACTIONS = ["ENTER", "HOLD", "ADD", "TRAIL SL", "PARTIAL EXIT", "REDUCE", "HEDGE", "EXIT", "REVERSAL WARNING", "REVERSAL CONFIRMED", "RE-ENTRY WATCH", "WAIT", "NO TRADE", "DATA INTERRUPTED"] as const;
export type MonitorAction = (typeof ACTIONS)[number];
export type Severity = "L1" | "L2" | "L3" | "L4";
export const SEVERITY_LABEL: Record<Severity, string> = { L1: "Early warning", L2: "Multiple evidence groups deteriorating", L3: "Confirmed invalidation", L4: "Emergency risk breach" };

/** Evidence groups the programme lists for reversals, mapped to the XI.06 groups that measure them. */
export const REVERSAL_GROUPS: Record<string, string> = {
  trend: "EMA / Supertrend", momentum: "MACD / RSI", structure: "Structure break, CHoCH, trendline or S/R breach", patterns: "Candlestick or chart pattern",
  volume: "Volume divergence", derivatives: "Futures positioning or OI", volatility: "IV / volatility", breadth: "Market or sector deterioration", news: "Verified news",
};

export type Lean = "bullish" | "bearish" | "neutral" | null;
export type Evidence = { group: string; lean: Lean; detail: string; completed: boolean };

export type MonitorInput = {
  state: "WATCHING" | "ACTIVE" | "CLOSED";
  side: "LONG" | "SHORT";
  entry: number | null; entryZone?: { low: number; high: number } | null; stop: number | null; targets: number[]; t1Hit: boolean;
  /** Latest price; `completed` when it is a completed candle's close, false for a live (provisional) price. */
  price: { value: number; high?: number; low?: number; at: string; completed: boolean } | null;
  dataAgeSeconds: number | null; maxAgeSeconds: number;
  /**
   * Daily-bar items: the trading date of the price's bar and the last completed NSE session at the time of the check.
   * When given, the price is current exactly when its bar is from that session (weekends and holidays never count as
   * a gap), and the age in seconds is not used.
   */
  session?: { bar: string; required: string };
  evidence: Evidence[];
  risk: { exposureBreach: string | null; lossLimitBreach: string | null };
  events: string[];
  /** A fresh setup in the same direction qualified separately (needed for ADD and ENTER). */
  qualifiedSetup: boolean;
};

export type MonitorDecision = {
  action: MonitorAction; severity: Severity | null; reasons: string[];
  deteriorating: { group: string; label: string; detail: string; completed: boolean }[];
  pnlPct: number | null; autoReverse: false; note: string;
};

const NOTE = "Monitoring advice only: no order is placed. An opposite trade is never opened automatically; it needs its own qualification.";
const r2 = (v: number) => Math.round(v * 100) / 100;

export function decide(i: MonitorInput): MonitorDecision {
  const want = i.side === "LONG" ? "bullish" : "bearish";
  const out = (action: MonitorAction, severity: Severity | null, reasons: string[]): MonitorDecision => ({ action, severity, reasons, deteriorating, pnlPct, autoReverse: false, note: NOTE });
  const pnlPct = i.price && i.entry ? r2(((i.price.value - i.entry) / i.entry) * 100 * (i.side === "LONG" ? 1 : -1)) : null;
  const deteriorating = i.evidence.filter((e) => e.lean && e.lean !== "neutral" && e.lean !== want).map((e) => ({ group: e.group, label: REVERSAL_GROUPS[e.group] ?? e.group, detail: e.detail, completed: e.completed }));

  // 1. data
  if (i.price && i.session) {
    if (i.session.bar < i.session.required) return out("DATA INTERRUPTED", "L2", [`The latest completed daily bar is from ${i.session.bar}, but the session of ${i.session.required} has closed: nothing is inferred until its bar is loaded.`]);
  } else if (!i.price || i.dataAgeSeconds === null || i.dataAgeSeconds > i.maxAgeSeconds)
    return out("DATA INTERRUPTED", "L2", [i.price ? `The latest price is ${Math.round((i.dataAgeSeconds ?? 0) / 60)} min old (limit ${Math.round(i.maxAgeSeconds / 60)} min): nothing is inferred from stale prices.` : "No price is available."]);
  const p = i.price, hi = p.high ?? p.value, lo = p.low ?? p.value;
  const through = (level: number, adverse: boolean) => (i.side === "LONG") === adverse ? lo <= level : hi >= level;

  if (i.state === "WATCHING") {
    if (i.risk.exposureBreach || i.risk.lossLimitBreach) return out("NO TRADE", "L4", [i.risk.lossLimitBreach ?? i.risk.exposureBreach!]);
    if (i.stop !== null && through(i.stop, true)) return out("NO TRADE", "L3", ["The stop traded before the entry: the setup is invalidated."]);
    const zone = i.entryZone ?? (i.entry !== null ? { low: i.entry, high: i.entry } : null);
    const inZone = zone !== null && lo <= zone.high && hi >= zone.low;
    if (deteriorating.length >= 2) return out("WAIT", "L2", [`${deteriorating.length} evidence groups oppose the setup: wait.`]);
    if (inZone && p.completed && i.qualifiedSetup) return out("ENTER", null, ["A completed candle traded into the entry zone and the setup is qualified."]);
    if (inZone && !p.completed) return out("WAIT", null, ["Price is in the entry zone intrabar: wait for the candle to complete."]);
    return out("WAIT", deteriorating.length ? "L1" : null, [inZone ? "The setup is not qualified." : "The entry has not been reached."]);
  }

  if (i.state === "CLOSED") {
    return i.qualifiedSetup && deteriorating.length === 0
      ? out("RE-ENTRY WATCH", null, ["The setup still qualifies in the same direction: watch for a fresh entry (a new recommendation is required)."])
      : out("NO TRADE", null, ["The position is closed and no setup qualifies."]);
  }

  // ACTIVE
  // 2. hard risk
  if (i.risk.lossLimitBreach) return out("EXIT", "L4", [i.risk.lossLimitBreach]);
  if (i.risk.exposureBreach) return out("REDUCE", "L4", [i.risk.exposureBreach]);
  if (i.stop !== null && through(i.stop, true)) return out("EXIT", "L3", [`Price traded through the stop ${i.stop}${p.completed ? "" : " (intrabar)"}: the stop is a hard rule and does not wait for confirmation.`]);
  // 3. targets
  const [t1, t2] = i.targets;
  if (t2 !== undefined && through(t2, false)) return out("EXIT", null, [`Target 2 (${t2}) reached.`]);
  if (t1 !== undefined && !i.t1Hit && through(t1, false)) return out("PARTIAL EXIT", null, [`Target 1 (${t1}) reached: book part and trail the rest.`]);
  // 4. reversal evidence
  const confirmed = deteriorating.filter((d) => d.completed);
  const structural = confirmed.some((d) => d.group === "structure");
  if (confirmed.length >= 3 || (structural && confirmed.length >= 2))
    return out("REVERSAL CONFIRMED", "L3", [`Confirmed on completed candles: ${confirmed.map((d) => d.label).join("; ")}. Exit the position; an opposite trade needs its own qualification.`]);
  if (confirmed.length >= 2) return out(pnlPct !== null && pnlPct > 0 ? "REDUCE" : "REVERSAL WARNING", "L2", [`${confirmed.length} evidence groups deteriorating: ${confirmed.map((d) => d.label).join("; ")}.`, ...(pnlPct !== null && pnlPct <= 0 ? ["Do not add to a losing position."] : [])]);
  if (deteriorating.length) return out("REVERSAL WARNING", "L1", [`Early warning: ${deteriorating.map((d) => `${d.label}${d.completed ? "" : " (provisional, intrabar)"}`).join("; ")}.`]);
  if (i.t1Hit) return out("TRAIL SL", null, ["Target 1 was reached: trail the stop (at least to the entry)."]);
  // 5. the rest
  if (i.events.length && pnlPct !== null && pnlPct > 0) return out("HEDGE", "L1", [`Event risk: ${i.events.join("; ")}. Consider a hedge or a smaller size before it.`]);
  if (i.qualifiedSetup && pnlPct !== null && pnlPct > 0) return out("ADD", null, ["In profit, no deteriorating evidence and a fresh setup qualified in the same direction (size it with XRisk)."]);
  return out("HOLD", null, [pnlPct !== null && pnlPct <= 0 ? "No invalidation. Do not add to a losing position." : "No invalidation and no target reached."]);
}
