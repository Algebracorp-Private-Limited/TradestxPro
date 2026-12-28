/**
 * XI.09 futures intelligence for one index or stock underlying, on the shared XI.04 research context.
 * Reused, not rebuilt:
 *  - basis, annualised carry, roll spread, the conditional plan, sizing and costs come from `futures/analyze.ts`;
 *  - the directional confirmation comes from the XI.06 profile of the horizon (swing and positional);
 *  - support and resistance come from the XI.06 readings of the underlying, translated to the futures by the basis
 *    (futures price history is not stored: `fo_futures` holds the latest session only).
 * Added here: the price/OI positioning matrix per contract (an inference, not proof of who traded), rollover share,
 * basis expansion or contraction against the previous session, per-lot P&L and the reversal conditions.
 * Margin is not available from any configured source, so it is never estimated or shown as verified.
 */
import type { Provenance } from "../core/types.ts";
import { redactAll, redactLevels } from "./redact.ts";
import type { FuturesAnalysis } from "../futures/analyze.ts";
import { estimateCosts } from "../risk/costs.ts";
import { verify } from "./master.ts";
import { basisChange, contractRows, POSITIONING_NOTE, rollover, type ContractRow } from "./futures-positioning.ts";
export { basisChange, contractRows, positioning, POSITIONING_NOTE, rollover, type ContractRow, type Positioning } from "./futures-positioning.ts";
import type { ResearchContext } from "./context.ts";
import { profileResearch, type TechnicalBrief } from "./mtf-research.ts";
import type { Reading } from "./mtf.ts";

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

export type FuturesStatus = "qualified" | "watch" | "not-qualified" | "insufficient";

export type FuturesOpportunity = {
  horizon: "swing" | "positional";
  label: string;
  status: FuturesStatus;
  side: "LONG" | "SHORT" | null;
  contract: { id: string; expiry: string; daysToExpiry: number; lot: number; exchange: "NFO" } | null;
  thesis: string;
  entryTrigger: number | null;
  entryZone: { low: number; high: number } | null;
  stop: number | null;
  targets: { label: string; price: number }[];
  trailing: string | null;
  holding: string;
  perLot: { notional: number | null; lossAtStop: number | null; profitT1: number | null; profitT2: number | null; costs: number | null } | null;
  sizing: { lots: number | null; quantity: number | null; plannedRisk: number | null } | null;
  margin: { verified: false; note: string };
  rewardRisk: number | null;
  reversal: string[];
  risk: string[];
  supporting: string[];
  contradicting: string[];
  unmet: string[];
  /** The near contract's price/OI positioning for the session (an inference, not proof of who traded). */
  positioning: { label: string; lean: string; text: string } | null;
  /** The verdict in one line, led by the positioning: never a bare "watch". */
  outcome: string;
  /** For a setup awaiting confirmation: each condition still to be met. */
  pending: string[];
};

const HOLD = { swing: 10, positional: 30 } as const;

/**
 * One futures opportunity for a horizon. Qualifies only when the futures engine has a plan, the horizon's profile
 * qualifies the same direction, and the session's positioning does not oppose it. End-of-day data keeps the engine on
 * WATCHLIST, so it is watched, never qualified.
 */
export function futuresOpportunity(h: "swing" | "positional", a: FuturesAnalysis | null, t: TechnicalBrief | null, near: ContractRow | null, today: string): FuturesOpportunity {
  const label = h === "swing" ? "Swing (futures)" : "Positional (futures)";
  const margin = { verified: false as const, note: "No SPAN or exposure margin source is configured: required margin is not shown. Notional is not margin, and margin is not the maximum loss." };
  const base: FuturesOpportunity = {
    horizon: h, label, status: "insufficient", side: null, contract: null, thesis: "No futures data.", entryTrigger: null, entryZone: null, stop: null, targets: [], trailing: null,
    holding: `up to ${HOLD[h]} sessions, and exit or roll at least 2 sessions before expiry`, perLot: null, sizing: null, margin, rewardRisk: null, reversal: [], risk: [], supporting: [], contradicting: [], unmet: [],
    positioning: null, outcome: "Insufficient data: no futures contract data.", pending: [],
  };
  if (!a || !a.near || !near) {
    const unmet = a?.missing.length ? a.missing : ["end-of-day futures (migration 004)"];
    return { ...base, unmet, outcome: `Insufficient data: needs ${unmet.join(", ")}.` };
  }
  const dte = a.near.daysToExpiry;
  const contract = { id: near.id, expiry: near.expiry, daysToExpiry: dte, lot: near.lot, exchange: "NFO" as const };
  const p = a.plan;
  const side = p.side;
  const want = side === "LONG" ? "bullish" : side === "SHORT" ? "bearish" : null;
  const q = t?.qualification ?? null;
  const pos = near.positioning;
  const supporting: string[] = [], contradicting: string[] = [], unmet: string[] = [];
  for (const v of t?.votes ?? []) {
    if (!v.directional || !v.lean || v.lean === "neutral") continue;
    (want && v.lean === want ? supporting : contradicting).push(`${v.label}${v.tf ? ` (${v.tf})` : ""}: ${v.lean}`);
  }
  if (pos && pos.label !== "no change" && want) (pos.lean === want ? supporting : contradicting).push(`Positioning: ${pos.label} (inference)`);
  if (a.basisPct !== null && side) {
    if (side === "LONG" ? a.basisPct >= 0 : a.basisPct <= 0) supporting.push(`Basis ${a.basisPct}% (${a.basisPct >= 0 ? "premium" : "discount"})`);
    else contradicting.push(`Basis ${a.basisPct}% against a ${side.toLowerCase()}`);
  }
  if (a.status === "INSUFFICIENT DATA") unmet.push(...a.missing.map((m) => `Futures engine: needs ${m}`));
  else if (!side) unmet.push(`Futures engine: ${a.status} — ${a.reasons[0] ?? "no directional plan"}`);
  else if (a.status !== "ENTER IF CONFIRMED" && a.status !== "WAIT FOR CONFIRMATION") unmet.push(`Futures engine: ${a.status} — ${a.reasons.find((r) => /confirm the live|sizing|reward/.test(r)) ?? a.reasons[0] ?? ""}`.replace(/ — $/, ""));
  if (q && want && !(q.status === "qualified" && q.direction === want)) unmet.push(`Multi-timeframe: ${q.summary}`);
  if (dte <= 3) unmet.push(a.rollNote ?? "Near month expires within 3 days: use the next month.");
  const opposed = q?.status === "qualified" && want !== null && q.direction !== want;
  const posOpposes = pos !== null && want !== null && (pos.label === "long buildup" || pos.label === "short buildup") && pos.lean !== want;
  if (posOpposes) unmet.push(`Positioning: ${pos!.label} opposes a ${side!.toLowerCase()}`);
  const status: FuturesStatus = a.status === "INSUFFICIENT DATA" || !q || q.status === "insufficient" && !side ? "insufficient"
    : !side || opposed || a.status === "AVOID" || a.status === "NO TRADE" ? "not-qualified"
      : (a.status === "ENTER IF CONFIRMED" || a.status === "WAIT FOR CONFIRMATION") && q.status === "qualified" && q.direction === want && !posOpposes && dte > 3 ? "qualified"
        : "watch";
  const sg = side === "SHORT" ? -1 : 1;
  const entry = p.entryTrigger, stop = p.stop;
  const zone = entry !== null && stop !== null ? { low: r2(Math.min(entry, entry + sg * 0.25 * Math.abs(entry - stop)))!, high: r2(Math.max(entry, entry + sg * 0.25 * Math.abs(entry - stop)))! } : null;
  const lot = near.lot;
  const oneLotCosts = side && entry !== null && p.target !== null
    ? estimateCosts([{ segment: "futures", side: side === "LONG" ? "BUY" : "SELL", price: entry, quantity: lot }, { segment: "futures", side: side === "LONG" ? "SELL" : "BUY", price: p.target, quantity: lot }], { tradeDate: today }).total
    : null;
  const perLot = side && entry !== null && stop !== null ? {
    notional: r2(entry * lot), lossAtStop: r2(Math.abs(entry - stop) * lot), profitT1: p.target === null ? null : r2(Math.abs(p.target - entry) * lot),
    profitT2: p.target2 === null ? null : r2(Math.abs(p.target2 - entry) * lot), costs: r2(oneLotCosts),
  } : null;
  const reversal = side ? [
    `A daily close ${side === "LONG" ? "below" : "above"} the stop ${stop ?? "—"}.`,
    `Positioning turns to ${side === "LONG" ? "short buildup or long unwinding" : "long buildup or short covering"} on a ${side === "LONG" ? "falling" : "rising"} price.`,
    `The ${h} profile qualifies ${side === "LONG" ? "bearish" : "bullish"}, or the underlying regime flips.`,
    ...(a.basisPct !== null ? [`The basis swings to a ${side === "LONG" ? "discount" : "premium"} without a dividend or corporate action to explain it.`] : []),
  ] : [];
  const risk = [
    ...a.disclosures,
    ...(perLot?.notional ? [`Notional per lot ₹${perLot.notional.toLocaleString("en-IN")} (${lot} units): exposure, not capital at risk.`] : []),
    ...(a.annualisedCarryPct !== null && Math.abs(a.annualisedCarryPct) > 20 ? [`Unusual annualised carry ${a.annualisedCarryPct}%.`] : []),
    "A stop-loss is not a guarantee against a larger loss: futures can gap through it.",
  ];
  const pending: string[] = [];
  if (status === "watch" && side) {
    if (entry !== null) pending.push(`A ${side === "LONG" ? "close above" : "close below"} the entry trigger ${entry} on the near contract.`);
    if (a.status !== "ENTER IF CONFIRMED" && a.status !== "WAIT FOR CONFIRMATION") pending.push(`Futures engine ${a.status}: ${a.reasons[0] ?? "plan not ready"}.`);
    if (q && !(q.status === "qualified" && q.direction === want)) pending.push(`Multi-timeframe (${h}) to qualify ${want}: ${q.unmet[0] ?? q.summary}`);
    if (posOpposes) pending.push(`Positioning to stop opposing: today it is ${pos!.label}.`);
    if (dte <= 3) pending.push(a.rollNote ?? "Roll to the next month: the near month expires within 3 days.");
  }
  const posText = pos ? `${pos.label[0].toUpperCase()}${pos.label.slice(1)} (${pos.text.replace(/: [a-z ]+\.$/, "")})` : "Positioning unavailable (no OI change)";
  const outcome = status === "qualified" ? `${posText}. ${side === "LONG" ? "Long" : "Short"} qualified: engine, multi-timeframe and positioning agree. Enter only on the trigger ${entry ?? "—"}.`
    : status === "watch" ? `${posText}. ${side === "LONG" ? "Long" : "Short"} setup, not yet confirmed. Waiting for: ${pending.map((x) => x.replace(/\.$/, "")).join("; ")}.`
      : status === "insufficient" ? `${posText}. Insufficient data: ${unmet[0] ?? "the research could not run"}`
        : `${posText}. No trade: ${unmet[0] ?? (side ? "the evidence opposes the plan" : `no directional plan (${a.status})`)}.`;
  return {
    ...base, status, side, contract, positioning: pos ?? null, outcome, pending,
    thesis: side ? `${side === "LONG" ? "Long" : "Short"} ${near.id.split(":").slice(2).join(" ")}: ${a.reasons[0] ?? a.status}` : `No directional plan (${a.status}).`,
    entryTrigger: entry, entryZone: zone, stop, targets: [p.target, p.target2].flatMap((x, i) => (x === null ? [] : [{ label: `Target ${i + 1}`, price: x }])),
    trailing: side ? "After Target 1, move the stop to the entry; then trail one ATR behind the close." : null,
    perLot, sizing: p.sizing ? { lots: p.sizing.lots, quantity: p.sizing.quantity, plannedRisk: p.sizing.plannedRisk } : null,
    rewardRisk: p.rewardRisk, reversal, risk, supporting, contradicting, unmet,
  };
}

export type FuturesBrief = {
  underlying: string; name: string; assetClass: "equity" | "index"; series: string; spot: number | null; spotTime: string | null;
  contracts: ContractRow[];
  rollover: ReturnType<typeof rollover>;
  basis: ReturnType<typeof basisChange> & { pct: number | null; annualisedCarryPct: number | null; rollSpread: number | null; rollNote: string | null };
  levels: { support: number[]; resistance: number[]; note: string } | null;
  structure: { label: string; value: string; lean: string | null }[];
  opportunities: FuturesOpportunity[];
  engineStatus: string | null;
  positioningNote: string;
  chartUrls: { underlying: string; derivatives: string };
  verification: { blocking: string[]; warnings: string[] };
  provenance: Provenance[];
  generatedAt: string;
  durationMs: number;
};

const read = (b: TechnicalBrief | null, id: string): Reading | null => b?.frames.find((f) => f.role === "execution")?.analysis?.readings.find((r) => r.id === id) ?? null;
const nums = (s: string) => [...s.matchAll(/(\d[\d,]*\.?\d*)/g)].map((m) => Number(m[1].replace(/,/g, ""))).filter((x) => Number.isFinite(x));

/** Research the futures of one underlying. `actionable` false hides entry, stop, targets and per-lot plans. */
/** `actionable` false hides levels; `personalized` false hides sizing, as `presentFutures` does. */
export async function futuresResearch(ctx: ResearchContext, actionable: boolean, personalized = true): Promise<FuturesBrief | { error: string }> {
  const t0 = Date.now();
  const inst = await ctx.instrument();
  if (!inst || (inst.assetClass !== "equity" && inst.assetClass !== "index")) return { error: `${ctx.request.symbol} is not a known NSE stock or index.` };
  if (!inst.underlying) return { error: `${inst.symbol} has no NSE futures (not in the F&O segment).` };
  const soft = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const today = ctx.now.toISOString().slice(0, 10);
  const [f, a, bars] = await Promise.all([soft(ctx.futures()), soft(ctx.futuresAnalysis()), ctx.bars(inst.series)]);
  const rows = f?.value ?? [];
  const spot = a?.spot ?? rows[0]?.underlyingPx ?? bars.value.at(-1)?.c ?? null;
  const contracts = contractRows(inst.underlying, rows, spot, today);
  const nearRow = rows.filter((r) => r.underlying === inst.underlying && r.expiry >= today).sort((x, y) => (x.expiry < y.expiry ? -1 : 1))[0] ?? null;
  // The underlying's close of the session before the futures session gives the previous basis.
  const sessionT = nearRow ? Date.parse(nearRow.d + "T00:00:00Z") / 1000 : null;
  const prevSpot = sessionT === null ? null : [...bars.value].reverse().find((b) => b.t < sessionT)?.c ?? null;
  const bc = basisChange(nearRow ? { price: nearRow.close, prevClose: nearRow.prevClose } : null, spot, prevSpot);

  const profiles = { swing: await soft(profileResearch(ctx, "swing", ctx.now)), positional: await soft(profileResearch(ctx, "positional", ctx.now)) };
  const sw = profiles.swing;
  const sr = read(sw, "sr-zones");
  const shift = bc.now ?? 0;
  const levels = sr ? (() => {
    const [sup, res] = sr.value.split("·").map((x) => nums(x));
    return { support: (sup ?? []).map((x) => r2(x + shift)!), resistance: (res ?? []).map((x) => r2(x + shift)!), note: `Underlying support and resistance shifted by the current basis (${shift >= 0 ? "+" : ""}${shift}); futures price history is not stored.` };
  })() : null;
  const STRUCT: Record<string, string> = { "ema-stack": "Trend stack (EMA 9/20/50/200)", supertrend: "Trend continuation (Supertrend)", breakout: "Breakout / breakdown", "bos-choch": "Market structure (BOS / CHoCH)", "rel-volume": "Volume confirmation" };
  const structure = Object.entries(STRUCT).flatMap(([id, label]) => {
    const r = read(sw, id);
    return r ? [{ label, value: `${r.value} — ${r.note}`, lean: r.lean }] : [];
  });

  const opportunities = (["swing", "positional"] as const).map((h) => futuresOpportunity(h, a, profiles[h], contracts[0] ?? null, today));
  const prov = ctx.provenance();
  const ver = verify([], prov);
  for (const o of opportunities) {
    if (ver.blocking.length && (o.status === "qualified" || o.status === "watch")) { o.status = "not-qualified"; o.unmet.unshift(`Verification blocks the data (${ver.blocking.length} issue${ver.blocking.length === 1 ? "" : "s"}).`); o.outcome = `Not qualified: verification blocks the data (${ver.blocking.join("; ")}). Before that check: ${o.outcome}`; o.pending = []; }
    if (!actionable || ver.blocking.length) {
      o.entryTrigger = null; o.entryZone = null; o.stop = null; o.targets = []; o.perLot = o.perLot ? { ...o.perLot, lossAtStop: null, profitT1: null, profitT2: null } : null; o.sizing = null;
      // The level-bearing narrative goes with the structured levels.
      if (o.side) o.reversal[0] = `A daily close ${o.side === "LONG" ? "below" : "above"} the stop (level withheld).`;
      o.thesis = redactLevels(o.thesis); o.unmet = redactAll(o.unmet); o.supporting = redactAll(o.supporting); o.contradicting = redactAll(o.contradicting); o.reversal = redactAll(o.reversal);
    } else if (!personalized) o.sizing = null;
  }
  return {
    underlying: inst.underlying, name: inst.name, assetClass: inst.assetClass, series: inst.series, spot: r2(spot), spotTime: nearRow?.d ?? (bars.value.at(-1) ? new Date(bars.value.at(-1)!.t * 1000).toISOString().slice(0, 10) : null),
    contracts, rollover: rollover(contracts),
    basis: { ...bc, pct: a?.basisPct ?? null, annualisedCarryPct: a?.annualisedCarryPct ?? null, rollSpread: a?.rollSpread ?? null, rollNote: a?.rollNote ?? null },
    levels, structure, opportunities, engineStatus: a?.status ?? null, positioningNote: POSITIONING_NOTE,
    chartUrls: { underlying: `/charts?symbol=${encodeURIComponent(inst.series)}`, derivatives: `/derivatives/${encodeURIComponent(inst.underlying)}` },
    verification: ver, provenance: prov, generatedAt: ctx.now.toISOString(), durationMs: Date.now() - t0,
  };
}
