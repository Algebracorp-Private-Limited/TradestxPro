/**
 * XIndicator Signals as AI facts (S.07, addendum G: B.28–B.29 AI intelligence integration). TradeVision and the
 * Multi-AI readings receive the chart's enabled signal rules, evaluated on the server on the series an end-of-day chart
 * shows (the stored candles, cleaned, up to 2,500). The browser sends rule ids only, and only when its chart is served
 * from those files; it never sends signal results, so the facts cannot be fabricated by the client. Rules the chart runs
 * with settings other than the registry's are not sent (the chart decides that with `signalConfigDiff`).
 *
 * The facts report rule events on completed bars. They are not probabilities, not trade instructions, and a SELL
 * (bearish) event does not mean opening a short position.
 */
import { evaluateSignals } from "./evaluate.ts";
import { SIGNAL_RULE_BY_ID } from "./registry.ts";
import { completedCount } from "../pattern-markers.ts";

export const MAX_AI_SIGNAL_RULES = 12;
/**
 * `source` of a chart served from the stored end-of-day files (lib/chart-data.ts). Only such a chart sends its signals:
 * the route evaluates them on that same series, while a broker's history can differ in length and values.
 */
export const EOD_FILES_SOURCE = "NSE end-of-day files";
export const BROKER_SIGNALS_NOTE = "Chart signals are not in the AI facts: this chart uses your broker's history, and TradeVision reads the stored end-of-day bars, so the signals could differ.";
const ID_RE = /^[a-z0-9_.:-]{1,64}$/i;

/** The `signals` query value: comma-separated rule ids, deduplicated, unknown ids dropped, at most 12. */
export function parseSignalIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const id of raw.split(",")) {
    const s = id.trim();
    if (ID_RE.test(s) && SIGNAL_RULE_BY_ID[s] && !out.includes(s)) out.push(s);
    if (out.length >= MAX_AI_SIGNAL_RULES) break;
  }
  return out.sort();
}

type B = { t: number; o: number; h: number; l: number; c: number; v: number };
export type AiSignalRule =
  | { ruleId: string; name: string; indicator: string; latest: { direction: "bullish" | "bearish"; date: string; barsAgo: number; referenceClose: number } | null; bullishInWindow: number; bearishInWindow: number }
  | { ruleId: string; name: string; indicator: string; unavailable: string };
export type AiSignalFacts = { evaluatedOn: string; window: { from: string; to: string; bars: number }; note: string; rules: AiSignalRule[] };

const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/**
 * Evaluates the rules on daily bars with the registry settings, no cooldown and no duplicate suppression: the
 * configuration `signalConfigDiff` treats as unchanged. Completion uses the chart's own cutoff (`completedCount` for
 * "1D" at `now`, as `useChartSignals` does): a session's candle counts from the next UTC day, so an event on today's
 * candle stored by the evening loader is not reported before the chart confirms it. Counts cover the last `windowBars`
 * completed bars. Returns null when no rules are requested or no bar is complete.
 */
export function signalFacts(ruleIds: readonly string[], bars: readonly B[], windowBars = 300, now = Math.floor(Date.now() / 1000)): AiSignalFacts | null {
  const n = completedCount(bars.map((b) => b.t), "1D", now);
  if (!ruleIds.length || !n) return null;
  const from = Math.max(0, n - windowBars);
  const rules: AiSignalRule[] = [];
  for (const id of ruleIds) {
    const rule = SIGNAL_RULE_BY_ID[id];
    if (!rule) continue;
    const r = evaluateSignals(rule, bars, { completed: n, barSeconds: 86_400, includeDeveloping: false, cooldownBars: 0, suppressDuplicates: false, now });
    if (r.status !== "ok") { rules.push({ ruleId: id, name: rule.name, indicator: rule.indicator, unavailable: r.reason }); continue; }
    const shown = r.value.signals.filter((s) => s.index >= from && s.status === "confirmed");
    const last = shown[shown.length - 1];
    rules.push({
      ruleId: id, name: rule.name, indicator: rule.indicator,
      latest: last ? { direction: last.direction, date: day(last.time), barsAgo: n - 1 - last.index, referenceClose: Math.round(last.referencePrice * 100) / 100 } : null,
      bullishInWindow: shown.filter((s) => s.direction === "bullish").length,
      bearishInWindow: shown.filter((s) => s.direction === "bearish").length,
    });
  }
  return {
    evaluatedOn: "end-of-day bars, registry settings, confirmed at bar close",
    window: { from: day(bars[from].t), to: day(bars[n - 1].t), bars: n - from },
    note: "Rule events on completed bars: not probabilities, not trade instructions. A bearish event does not mean opening a short position. referenceClose is the signal bar's close, not an execution price.",
    rules,
  };
}

/** One line for the panels: which chart signals the AI facts carry, so the reading is never read as covering more. */
export function aiSignalsLine(f: AiSignalFacts | null | undefined): string | null {
  if (!f?.rules.length) return null;
  const parts = f.rules.map((r) => ("unavailable" in r ? `${r.name}: unavailable (${r.unavailable})` : r.latest ? `${r.name}: last ${r.latest.direction} ${r.latest.date}` : `${r.name}: none in window`));
  return `AI facts include ${f.rules.length} chart signal${f.rules.length === 1 ? "" : "s"} (end-of-day, registry settings): ${parts.join(" · ")}. Rule events, not probabilities.`;
}
