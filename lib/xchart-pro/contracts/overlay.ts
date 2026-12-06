/**
 * Analytical overlay contract (B.03.8). Every automatically generated overlay — auto trendlines, zones,
 * study output, AI annotations — is one of these. `strength` is a documented score in [0, 100], never a
 * probability; the methodology string says how it is computed.
 */
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { Provenance } from "./provenance.ts";

export const LIFECYCLE = ["FORMING", "CONFIRMED", "TESTED", "WEAKENED", "INVALIDATED", "EXPIRED"] as const;
export type Lifecycle = (typeof LIFECYCLE)[number];

/** Allowed transitions. Terminal states (INVALIDATED, EXPIRED) never change. */
export const TRANSITIONS: Record<Lifecycle, Lifecycle[]> = {
  FORMING: ["CONFIRMED", "INVALIDATED", "EXPIRED"],
  CONFIRMED: ["TESTED", "WEAKENED", "INVALIDATED", "EXPIRED"],
  TESTED: ["TESTED", "WEAKENED", "INVALIDATED", "EXPIRED"],
  WEAKENED: ["TESTED", "INVALIDATED", "EXPIRED"],
  INVALIDATED: [],
  EXPIRED: [],
};

export type LifecycleEvent = { state: Lifecycle; time: number; reason: string };

export type AnalyticalOverlay = {
  id: string;
  module: string;
  instrument: string;
  timeframe: string;
  /** Identifier of the data snapshot the calculation used (e.g. last bar time + bar count). */
  sourceSnapshot: string;
  calculationVersion: string;
  /** Bar time at which the pattern started forming. */
  formationTime: number;
  /** Bar time at which it became confirmed (null while forming). Never earlier than the bar that confirmed it. */
  confirmationTime: number | null;
  drawings: DrawingSpec[];
  evidence: { label: string; value: number | string; time?: number }[];
  dataQuality: Provenance["quality"];
  methodology: string;
  /** Documented score 0–100 where the methodology defines one; not a probability. */
  strength: number | null;
  invalidation: { rule: string; price?: number; time?: number };
  lifecycle: LifecycleEvent[];
  expiry: number | null;
  visible: boolean;
  style?: Record<string, unknown>;
};

export function currentState(o: Pick<AnalyticalOverlay, "lifecycle">): Lifecycle {
  return o.lifecycle[o.lifecycle.length - 1]?.state ?? "FORMING";
}

/** Appends a lifecycle event; throws on an illegal or time-reversed transition. */
export function transition<T extends Pick<AnalyticalOverlay, "lifecycle">>(o: T, state: Lifecycle, time: number, reason: string): T {
  const cur = currentState(o);
  const last = o.lifecycle[o.lifecycle.length - 1];
  if (!TRANSITIONS[cur].includes(state)) throw new Error(`Illegal lifecycle transition ${cur} → ${state}`);
  if (last && time < last.time) throw new Error("Lifecycle events must be in time order");
  return { ...o, lifecycle: [...o.lifecycle, { state, time, reason }] };
}

export function validateOverlay(o: AnalyticalOverlay): string[] {
  const e: string[] = [];
  for (const k of ["id", "module", "instrument", "timeframe", "sourceSnapshot", "calculationVersion", "methodology"] as const) if (!o[k]) e.push(`${k} required`);
  if (o.strength !== null && !(o.strength >= 0 && o.strength <= 100)) e.push("strength must be a score in [0, 100] or null");
  if (o.confirmationTime !== null && o.confirmationTime < o.formationTime) e.push("confirmationTime precedes formationTime");
  if (!o.lifecycle.length || o.lifecycle[0].state !== "FORMING" && o.lifecycle[0].state !== "CONFIRMED") e.push("lifecycle must start FORMING or CONFIRMED");
  for (let i = 1; i < o.lifecycle.length; i++) {
    const a = o.lifecycle[i - 1], b = o.lifecycle[i];
    if (!TRANSITIONS[a.state].includes(b.state)) e.push(`illegal transition ${a.state} → ${b.state}`);
    if (b.time < a.time) e.push("lifecycle out of time order");
  }
  const conf = o.lifecycle.find((x) => x.state === "CONFIRMED");
  if (conf && o.confirmationTime !== null && conf.time !== o.confirmationTime) e.push("confirmationTime disagrees with lifecycle");
  if (/probab|chance|likelihood/i.test(o.methodology) && o.strength !== null) e.push("strength must not be described as a probability");
  return e;
}
