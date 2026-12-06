// Engine evidence → TradeVision contract (4.1A.4.7). Chart-pattern overlays become elements; volatility, risk,
// statistical trend and regime become analytics panels. Everything carries its provenance, and what the engine could
// not provide is listed as unavailable (never drawn as a placeholder). The output goes through validateChartSpec.
import type { EquityQuantEvidence } from "../equity/quant-evidence.ts";
import type { Regime } from "../technical/regime.ts";
import type { Analytics, Element, ElementProvenance } from "./spec.ts";

const PY = (computedAt?: string | null): ElementProvenance => ({ engine: "python-quant-engine", validation: "cross-validated", ...(computedAt ? { computedAt } : {}) });
const TS: ElementProvenance = { engine: "typescript", validation: "cross-validated" };
const MAX_PATTERNS = 3;
const ROLE_ID = { confirmation: "conf", invalidation: "inv", target: "tgt" } as const;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "pattern";

/** Pattern overlays: a marker where the last swing was confirmed and its confirmation / invalidation / target lines. */
export function patternElements(q: EquityQuantEvidence, barTimes: number[]): Element[] {
  if (!q.patterns.available) return [];
  const times = new Set(barTimes);
  const out: Element[] = [];
  [...q.patterns.recent].reverse().slice(0, MAX_PATTERNS).forEach((p, i) => {
    const t = Date.parse(`${p.date}T00:00:00Z`) / 1000;
    if (!times.has(t)) return; // anchored on a bar we draw, never earlier than its detection
    const base = `pat-${i}-${slug(p.pattern)}`;
    const name = `${p.pattern} (${p.status})`;
    const evidence = "Rule-based pattern from the quant engine; supporting evidence, not a trade signal.";
    const bullish = p.direction === "bullish";
    out.push({ id: `${base}-m`, kind: "marker", source: "engine", label: p.pattern.slice(0, 12), evidence, time: t, position: bullish ? "belowBar" : "aboveBar", shape: bullish ? "arrowUp" : p.direction === "bearish" ? "arrowDown" : "circle", provenance: PY() });
    // Ids stay within the validator's 41 characters: base is at most 30 ("pat-N-" + a 24-character slug), suffixes at
    // most 8. A neutral formation (rectangle, symmetrical triangle, broadening) has no direction until it breaks, so the
    // engine gives both boundaries as { bullish, bearish }; both are drawn.
    const line = (role: "confirmation" | "invalidation" | "target", v: unknown, what: string) => {
      const id = `${base}-${ROLE_ID[role]}`;
      const level = (suffix: string, price: number, label: string) => out.push({ id: id + suffix, kind: "level", source: "engine", role, price, label, evidence, provenance: PY() });
      if (finite(v)) level("", v, `${name}: ${what}`);
      else if (v && typeof v === "object") {
        const b = v as { bullish?: unknown; bearish?: unknown };
        if (finite(b.bullish)) level("-up", b.bullish, `${name}: upper ${what}`);
        if (finite(b.bearish)) level("-dn", b.bearish, `${name}: lower ${what}`);
      }
    };
    line("confirmation", p.confirmationLevel, "confirmation");
    line("invalidation", p.invalidationLevel, "invalidation");
    line("target", p.target, "measured move");
  });
  return out;
}

/** Analytics panels for the chart: regime (TypeScript engine) and the engine's statistical evidence. */
export function quantAnalytics(q: EquityQuantEvidence | null, regime: Regime | null): Analytics {
  const a: Analytics = {};
  const unavailable: { item: string; reason: string }[] = [];
  if (regime) a.regime = { label: regime.primary, confidence: regime.confidence, provenance: TS };
  if (q) {
    const v = q.volatility;
    if (v.available) a.volatility = { values: { rv20AnnualPct: v.rv20AnnualPct, rv60AnnualPct: v.rv60AnnualPct, rv20Percentile: v.rv20Percentile, garchNextAnnualPct: v.garchNextAnnualPct, garchLongRunAnnualPct: v.garchLongRunAnnualPct, markovProbability: v.markovProbability }, provenance: PY(v.provenance.computedAt) };
    else unavailable.push({ item: "volatility", reason: v.reason });
    const r = q.risk;
    if (r.available) a.risk = { values: { historicalVarPct: r.historicalVarPct, historicalEsPct: r.historicalEsPct, parametricVarPct: r.parametricVarPct, confidence: r.confidence, observations: r.observations }, provenance: PY(r.provenance.computedAt) };
    else unavailable.push({ item: "risk", reason: r.reason });
    const t = q.trend;
    if (t.available) a.statistical = { values: { slopePctPerYear: t.slopePctPerYear, tStat: t.tStat, pValue: t.pValue, rSquared: t.rSquared, sessions: t.sessions }, provenance: PY(t.provenance.computedAt) };
    else unavailable.push({ item: "statistical trend", reason: t.reason });
    if (!q.patterns.available) unavailable.push({ item: "chart patterns", reason: q.patterns.reason });
  }
  if (unavailable.length) a.unavailable = unavailable;
  return a;
}
