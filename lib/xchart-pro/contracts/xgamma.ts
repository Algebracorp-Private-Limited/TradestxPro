/**
 * XGamma contracts (B.03.9). Exposure figures are MODELLED from option-chain OI and Greeks under an explicit
 * position-sign assumption. They are never "dealer positioning" unless the source is verified participant
 * data, and the sign of gamma carries no bullish/bearish meaning in this contract.
 */
import type { Provenance } from "./provenance.ts";

export type ExposureKind = "gamma" | "delta" | "vanna" | "charm" | "vega";
export type ExposureSource = "observed-chain" | "modelled-greeks" | "unsigned-aggregate" | "signed-scenario" | "verified-participant";
/** Who is assumed short/long the options when turning OI into signed exposure. */
export type SignAssumption = "unsigned" | "customers-long-calls-short-puts" | "customers-long-all" | "custom";

export type ExposureUnits = {
  /** e.g. "INR per 1% underlying move" for GEX, "underlying units" for DEX. */
  unit: string;
  contractMultiplier: number;
  /** Underlying price used for scaling. */
  spot: number;
};

export type StrikeExposure = { strike: number; expiry: string; callOI: number; putOI: number; value: number };

export type ExposureResult = {
  kind: ExposureKind;
  source: ExposureSource;
  signAssumption: SignAssumption;
  units: ExposureUnits;
  modelInputs: { model: string; rate: number; dividendYield?: number; ivSource: "provider" | "computed"; valuationTime: number };
  provenance: Provenance;
  byStrike: StrikeExposure[];
  total: number;
  label: string;
};

export type GammaLevels = { flip: number | null; callWall: number | null; putWall: number | null; method: string };
export type ExposureTermPoint = { expiry: string; total: number };
export type HedgingScenario = { spotShiftPct: number; estimatedHedgeUnits: number; assumption: SignAssumption };

const FORBIDDEN = /dealer (position|book|inventor)|market[- ]maker position|bullish|bearish/i;

/** Contract checks every XGamma result must pass before display. */
export function validateExposure(r: ExposureResult): string[] {
  const e: string[] = [];
  if (!r.units.unit) e.push("units required");
  if (!(r.units.contractMultiplier > 0)) e.push("contract multiplier (lot size) required");
  if (!(r.units.spot > 0)) e.push("spot required");
  if (!r.modelInputs.model) e.push("model inputs required");
  if (r.source !== "verified-participant" && FORBIDDEN.test(r.label)) e.push("label must not claim dealer positioning or a directional meaning");
  if (r.source === "unsigned-aggregate" && r.signAssumption !== "unsigned") e.push("unsigned aggregate cannot carry a sign assumption");
  if (r.source === "signed-scenario" && r.signAssumption === "unsigned") e.push("signed scenario needs an explicit sign assumption");
  if (r.provenance.nature === "observed" && (r.source === "modelled-greeks" || r.source === "signed-scenario")) e.push("modelled exposure cannot be labelled observed");
  const sum = r.byStrike.reduce((s, x) => s + x.value, 0);
  if (r.byStrike.length && Math.abs(sum - r.total) > 1e-6 * Math.max(1, Math.abs(r.total))) e.push("total does not equal the strike sum");
  return e;
}

/**
 * Standard textbook gamma exposure of one option position, per 1% move of the underlying:
 * GEX = Γ · OI · multiplier · S² · 0.01. Sign is applied by the caller's documented assumption.
 */
export function gammaExposurePerPct(gamma: number, oi: number, multiplier: number, spot: number): number {
  return gamma * oi * multiplier * spot * spot * 0.01;
}
