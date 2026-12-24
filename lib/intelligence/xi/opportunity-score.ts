/**
 * XI.17 opportunity scoring (pure, versioned). A research score is a weighted sum of named components, each 0–1
 * with its reason, under a model chosen by trading category. The weights are the programme's initial research
 * parameters: they are NOT calibrated, validated or predictive, and a score is never a probability of profit.
 *
 * Rules:
 *   - stale, synthetic or invalid data blocks the score (classification "blocked");
 *   - a component without data scores 0 and is listed; when more than 30% of the model's weight has no data the
 *     score is blocked as insufficient;
 *   - a high score never bypasses risk: `withRisk` caps the classification when XRisk blocks or reduces the trade.
 */
import type { MtfResult } from "./mtf.ts";

export type ComponentId = "technical" | "futures" | "positioning" | "volume" | "volatility" | "rewardRisk" | "regime" | "fundamentals" | "liquidity" | "macro" | "derivatives";
export type ModelId = "equity-investment" | "equity-intraday" | "scalping" | "futures" | "options" | "commodity" | "forex" | "crypto";

export const COMPONENT_LABEL: Record<ComponentId, string> = {
  technical: "Technical confirmation", futures: "Futures analysis", positioning: "OI and market positioning", volume: "Volume participation",
  volatility: "Volatility and instrument suitability", rewardRisk: "Risk-to-reward and contract quality", regime: "Market regime and sector strength",
  fundamentals: "Fundamentals and valuation", liquidity: "Liquidity and spread", macro: "Macro and event drivers", derivatives: "Funding, basis and derivatives",
};

type Model = { id: ModelId; label: string; version: string; weights: Partial<Record<ComponentId, number>> };
/** Initial research weights (sum 100 each). The futures model is the programme's proposed directional model. */
export const SCORING_MODELS: Record<ModelId, Model> = {
  futures: { id: "futures", label: "Futures", version: "1", weights: { technical: 25, futures: 15, positioning: 15, volume: 10, volatility: 10, rewardRisk: 15, regime: 10 } },
  "equity-investment": { id: "equity-investment", label: "Long-term equity investment", version: "1", weights: { fundamentals: 35, technical: 15, regime: 15, rewardRisk: 15, volatility: 10, liquidity: 10 } },
  "equity-intraday": { id: "equity-intraday", label: "Intraday equity", version: "1", weights: { technical: 30, volume: 20, volatility: 10, rewardRisk: 15, regime: 10, liquidity: 15 } },
  scalping: { id: "scalping", label: "Scalping", version: "1", weights: { technical: 25, volume: 20, liquidity: 25, volatility: 10, rewardRisk: 20 } },
  options: { id: "options", label: "Options", version: "1", weights: { technical: 20, positioning: 15, futures: 10, volatility: 20, rewardRisk: 20, regime: 15 } },
  commodity: { id: "commodity", label: "Commodity", version: "1", weights: { technical: 25, futures: 15, positioning: 15, volume: 10, volatility: 10, rewardRisk: 15, macro: 10 } },
  forex: { id: "forex", label: "Forex", version: "1", weights: { technical: 30, macro: 20, positioning: 10, volatility: 15, rewardRisk: 15, regime: 10 } },
  crypto: { id: "crypto", label: "Crypto", version: "1", weights: { technical: 25, derivatives: 15, positioning: 15, volume: 10, liquidity: 10, volatility: 10, rewardRisk: 15 } },
};

export const SCORE_BANDS = [
  { min: 90, id: "exceptional", label: "Exceptional research setup" },
  { min: 80, id: "qualified", label: "Qualified research setup" },
  { min: 70, id: "awaiting", label: "Awaiting confirmation" },
  { min: 60, id: "developing", label: "Developing opportunity" },
  { min: 0, id: "weak", label: "Weak or unsuitable setup" },
] as const;
export type Band = (typeof SCORE_BANDS)[number]["id"] | "blocked";

export const SCORE_NOTE = "Research score: a weighted count of evidence under initial, uncalibrated weights. It ranks setups; it is not a probability of profit and has not been validated. Thresholds are to be calibrated with historical validation and paper trading.";

export type Part = { value: number; reason: string } | { unavailable: string };
export type ScoreResult = {
  model: ModelId; modelVersion: string; total: number | null; band: Band; label: string;
  components: { id: ComponentId; label: string; weight: number; value: number | null; points: number; reason: string }[];
  missingWeight: number; blockedReasons: string[]; calibrated: false; note: string;
};

export function scoreOpportunity(model: ModelId, parts: Partial<Record<ComponentId, Part>>, data: { blocking: string[] } = { blocking: [] }): ScoreResult {
  const m = SCORING_MODELS[model];
  const components: ScoreResult["components"] = [];
  let total = 0, missing = 0;
  for (const [id, weight] of Object.entries(m.weights) as [ComponentId, number][]) {
    const p = parts[id];
    if (!p || "unavailable" in p) {
      missing += weight;
      components.push({ id, label: COMPONENT_LABEL[id], weight, value: null, points: 0, reason: p && "unavailable" in p ? p.unavailable : "no data for this component" });
      continue;
    }
    const v = Math.max(0, Math.min(1, Number.isFinite(p.value) ? p.value : 0));
    const pts = Math.round(v * weight * 10) / 10;
    total += pts;
    components.push({ id, label: COMPONENT_LABEL[id], weight, value: Math.round(v * 100) / 100, points: pts, reason: p.reason });
  }
  const blockedReasons = [...data.blocking];
  if (missing > 30) blockedReasons.push(`${missing} of 100 points have no data: research blocked as insufficient.`);
  const t = Math.round(total);
  const band: Band = blockedReasons.length ? "blocked" : SCORE_BANDS.find((b) => t >= b.min)!.id;
  return {
    model, modelVersion: `${model}@${m.version}`, total: blockedReasons.length ? null : t, band,
    label: band === "blocked" ? "Research blocked" : SCORE_BANDS.find((b) => b.id === band)!.label,
    components, missingWeight: missing, blockedReasons, calibrated: false, note: SCORE_NOTE,
  };
}

/** A high score never bypasses risk: a blocked trade is blocked; a trade XRisk reduces cannot rank above "awaiting". */
export function withRisk(s: ScoreResult, verdict: "approved" | "reduce" | "blocked"): ScoreResult & { riskVerdict: string; riskCapped: boolean } {
  if (verdict === "blocked") return { ...s, band: "blocked", label: "Blocked by XRisk", blockedReasons: [...s.blockedReasons, "XRisk blocks this trade."], riskVerdict: verdict, riskCapped: true };
  if (verdict === "reduce" && (s.band === "exceptional" || s.band === "qualified")) return { ...s, band: "awaiting", label: "Awaiting confirmation (XRisk requires a smaller size)", riskVerdict: verdict, riskCapped: true };
  return { ...s, riskVerdict: verdict, riskCapped: false };
}

/** Points alone never qualify a setup: unless the agent qualified it, the band is capped at "awaiting". */
export function withStatus<T extends ScoreResult>(s: T, agentQualified: boolean): T {
  if (agentQualified || (s.band !== "exceptional" && s.band !== "qualified")) return s;
  return { ...s, band: "awaiting", label: "Awaiting confirmation (the agent has not qualified the setup)" };
}

// ---------------------------------------------------------------- adapter for the XI.06 profiles

const DIRECTIONAL_GROUPS = new Set(["trend", "momentum", "structure", "alignment", "statistical"]);
const leanValue = (lean: string | null | undefined, side: "bullish" | "bearish") => (lean === side ? 1 : lean === "neutral" || lean === null || lean === undefined ? 0.5 : 0);

/**
 * Components from the XI.06 multi-timeframe result of an opportunity, plus the numbers the asset agents already
 * compute. Only measured evidence is used; anything not supplied is unavailable.
 */
export function partsFromProfile(mtf: MtfResult, side: "LONG" | "SHORT", x: {
  rewardRisk: number | null; atrPct: number | null; atrBand?: [number, number];
  positioning?: { lean: string } | null; futures?: { value: number; reason: string } | null; regimeLean?: string | null;
  liquidity?: { value: number; reason: string } | null; macro?: Part; derivatives?: Part; fundamentals?: Part;
}): Partial<Record<ComponentId, Part>> {
  const dir = side === "LONG" ? "bullish" : "bearish";
  const votes = mtf.votes.filter((v) => DIRECTIONAL_GROUPS.has(v.group) && v.directional);
  const withSide = votes.filter((v) => v.lean === dir).length, against = votes.filter((v) => v.lean && v.lean !== dir && v.lean !== "neutral").length;
  const vol = mtf.votes.find((v) => v.group === "volume");
  const [lo, hi] = x.atrBand ?? [0.5, 4];
  const parts: Partial<Record<ComponentId, Part>> = {
    technical: votes.length ? { value: Math.max(0, (withSide - against * 0.5) / votes.length), reason: `${withSide} of ${votes.length} directional groups ${dir}${against ? `, ${against} against` : ""}` } : { unavailable: "no technical groups evaluated" },
    volume: vol ? { value: leanValue(vol.lean, dir), reason: `volume group ${vol.lean ?? "no lean"}` } : { unavailable: "no volume group" },
    volatility: x.atrPct === null ? { unavailable: "no ATR" } : { value: x.atrPct >= lo && x.atrPct <= hi ? 1 : x.atrPct < lo ? x.atrPct / lo : Math.max(0, 1 - (x.atrPct - hi) / hi), reason: `daily ATR ${x.atrPct}% (suitable band ${lo}–${hi}%)` },
    rewardRisk: x.rewardRisk === null ? { unavailable: "no plan levels" } : { value: x.rewardRisk >= 2 ? 1 : x.rewardRisk >= 1.5 ? 0.75 : x.rewardRisk >= 1 ? 0.4 : 0, reason: `reward-to-risk ${x.rewardRisk}` },
  };
  if (x.positioning !== undefined) parts.positioning = x.positioning ? { value: leanValue(x.positioning.lean, dir), reason: `positioning ${x.positioning.lean} (inference)` } : { unavailable: "no OI change data" };
  if (x.futures !== undefined) parts.futures = x.futures ?? { unavailable: "no futures data" };
  if (x.regimeLean !== undefined) parts.regime = x.regimeLean ? { value: leanValue(x.regimeLean, dir), reason: `market regime ${x.regimeLean}` } : { unavailable: "no regime reading" };
  if (x.liquidity !== undefined) parts.liquidity = x.liquidity ?? { unavailable: "no liquidity data" };
  for (const k of ["macro", "derivatives", "fundamentals"] as const) if (x[k]) parts[k] = x[k];
  return parts;
}
