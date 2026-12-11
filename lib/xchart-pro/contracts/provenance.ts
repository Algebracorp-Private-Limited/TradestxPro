/**
 * Provenance carried by every analytical data object (B.03.6). Observed and modelled values are never mixed
 * without this record; missing inputs are listed rather than filled.
 */
export type DataQuality = "verified" | "provider" | "approximation" | "stale" | "missing";
export type Provenance = {
  provider: string;
  instrument: string;
  exchange: string;
  /** Exchange timestamp of the observation (UTC seconds); null when the provider gives none. */
  exchangeTime: number | null;
  /** When TradestXPro received it (UTC seconds). */
  receiptTime: number;
  sequence?: number;
  quality: DataQuality;
  freshness: "live" | "delayed" | "eod" | "historical" | "frozen";
  /** `user-file`: data from a file the user loaded into their own browser; shown only to them, never stored or shared. */
  entitlement: "public-eod" | "user-broker-session" | "licensed" | "user-file" | "none";
  /** Observed market data, a model output, or an approximation of an observable quantity. */
  nature: "observed" | "modelled" | "approximated";
  calculationVersion?: string;
  missing: string[];
};

/** Explicit unavailability: what is missing, and which package unblocks it. Never a silent substitute. */
export type Unavailable = { status: "unavailable"; missing: string[]; blocker: string; reason: string };
export type Available<T> = { status: "ok"; value: T };
export type Result<T> = Available<T> | Unavailable;
export const unavailable = (missing: string[], blocker: string, reason: string): Unavailable => ({ status: "unavailable", missing, blocker, reason });
export const ok = <T>(value: T): Available<T> => ({ status: "ok", value });

export function validateProvenance(p: unknown): string[] {
  const e: string[] = [];
  const o = (p ?? {}) as Record<string, unknown>;
  for (const k of ["provider", "instrument", "exchange"]) if (typeof o[k] !== "string" || !(o[k] as string).length) e.push(`${k} required`);
  if (!(o.exchangeTime === null || Number.isFinite(o.exchangeTime))) e.push("exchangeTime must be a number or null");
  if (!Number.isFinite(o.receiptTime)) e.push("receiptTime required");
  if (!["verified", "provider", "approximation", "stale", "missing"].includes(o.quality as string)) e.push("quality invalid");
  if (!["observed", "modelled", "approximated"].includes(o.nature as string)) e.push("nature invalid");
  if (o.nature === "approximated" && o.quality !== "approximation") e.push("approximated data must have quality 'approximation'");
  if (!Array.isArray(o.missing)) e.push("missing must be an array");
  return e;
}
