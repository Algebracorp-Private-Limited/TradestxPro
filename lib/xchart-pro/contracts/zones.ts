/**
 * Integration contracts for the later XSmart Zones and XFrame engines (B.06 prepares; the engines are separate
 * packages). Analytical tools that produce price zones or reference levels publish them through these shapes so the
 * engines can consume them without re-implementing the study. Contracts only: no engine is implemented here.
 */
import type { LifecycleEvent } from "./overlay.ts";

export type ZoneKind = "fibonacci" | "fibonacci-cluster" | "support" | "resistance" | "supply" | "demand" | "channel" | "gamma" | "vwap";

/** A price zone with provenance of the calculation and its lifecycle. `score` is a 0–100 rank, never a probability. */
export type SmartZone = {
  id: string;
  kind: ZoneKind;
  low: number;
  high: number;
  instrument: string;
  timeframe: string;
  /** Producing module/tool and calculation version (for reproducibility). */
  source: { module: string; tool: string; calculationVersion: string };
  formationTime: number;
  /** Bar time at which the zone became knowable; null while forming. */
  confirmationTime: number | null;
  lifecycle: LifecycleEvent[];
  evidence: { label: string; value: number | string; time?: number }[];
  score: number | null;
  /** Ratios / members that formed the zone (e.g. Fibonacci ratios of each leg). */
  members?: { ratio?: number; price: number; label: string }[];
};

/** XSmart Zones engine input: providers return zones known at `asOf` (no later bar may be read). */
export interface SmartZoneProvider {
  readonly id: string;
  zones(bars: readonly { t: number; o: number; h: number; l: number; c: number; v?: number; oi?: number }[], asOf: number): SmartZone[];
}

/** XFrame reference level (a single price) published by a tool for multi-frame alignment. */
export type FrameLevel = { price: number; label: string; kind: string; timeframe: string; source: string; time: number };
export interface FrameLevelSource {
  readonly id: string;
  levels(bars: readonly { t: number; o: number; h: number; l: number; c: number }[], asOf: number): FrameLevel[];
}

export function validateSmartZone(z: unknown): string[] {
  const e: string[] = [];
  const o = (z ?? {}) as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) e.push("id required");
  if (!Number.isFinite(o.low) || !Number.isFinite(o.high) || (o.low as number) > (o.high as number)) e.push("low ≤ high required");
  if (!Number.isFinite(o.formationTime)) e.push("formationTime required");
  if (!(o.confirmationTime === null || (Number.isFinite(o.confirmationTime) && (o.confirmationTime as number) >= (o.formationTime as number)))) e.push("confirmationTime must be null or ≥ formationTime");
  const src = o.source as Record<string, unknown> | undefined;
  if (!src || typeof src.module !== "string" || typeof src.tool !== "string" || typeof src.calculationVersion !== "string") e.push("source {module, tool, calculationVersion} required");
  if (!(o.score === null || (Number.isFinite(o.score) && (o.score as number) >= 0 && (o.score as number) <= 100))) e.push("score must be null or 0–100");
  if (!Array.isArray(o.lifecycle)) e.push("lifecycle array required");
  if (!Array.isArray(o.evidence)) e.push("evidence array required");
  return e;
}
