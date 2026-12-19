/**
 * Send to Paper Trading (S.06; corrective work for B.28/B.29). A source event becomes a prefilled paper order ticket
 * for the existing paper account (migration 007, `lib/intelligence/paper`): the user reviews the quantity and places
 * it. Nothing is placed automatically and nothing ever reaches a broker.
 *
 * Rules:
 * - Only an event on the last completed bar can be sent: a paper order placed now fills after the latest stored
 *   session, so sending an older event would misstate its timing.
 * - BUY / Long entry → BUY. SELL / Long exit → SELL of the paper position you already hold (cash equities cannot be
 *   sold short; the paper account enforces it again). Short entry / Short exit → refused: live and simulated short
 *   orders are not opened from a chart reading.
 * - Cash equities (NSE:SYMBOL) only; indices cannot be traded.
 */
import type { ConsensusEvent } from "../consensus/evaluate.ts";
import { OUTCOME_LABEL } from "../consensus/spec.ts";

export type PaperTicket = { ok: true; instrument: string; side: "BUY" | "SELL"; qty: number; type: "MARKET"; note: string } | { ok: false; reason: string };

export function paperTicket(ev: ConsensusEvent | null, ctx: { symbol: string; isIndex: boolean; lastCompleted: number; heldQty: number | null; suggestedQty?: number }): PaperTicket {
  if (ctx.isIndex) return { ok: false, reason: "Indices cannot be traded in the paper account; send a stock's signal instead." };
  if (!/^[A-Z0-9&.-]{1,30}$/.test(ctx.symbol)) return { ok: false, reason: "This instrument is not an NSE cash equity." };
  if (!ev) return { ok: false, reason: "No outcome on the last completed bar to send." };
  if (ev.index !== ctx.lastCompleted) return { ok: false, reason: "Only an outcome on the last completed bar can be sent: a paper order placed now fills after the latest session, not at an older signal's time." };
  if (ev.outcome === "conflict" || ev.outcome === "noTrade") return { ok: false, reason: "Conflicting or NO TRADE readings do not make an order." };
  if (ev.outcome === "shortEntry" || ev.outcome === "shortExit") return { ok: false, reason: `${OUTCOME_LABEL[ev.outcome]} readings are not turned into orders; short positions are not opened from a chart reading.` };
  const instrument = `NSE:${ctx.symbol}`;
  const note = "Paper order only: it fills at a later session's open from end-of-day data. Nothing is sent to a broker.";
  if (ev.outcome === "buy" || ev.outcome === "longEntry") return { ok: true, instrument, side: "BUY", qty: Math.max(1, Math.floor(ctx.suggestedQty ?? 1)), type: "MARKET", note };
  if (ctx.heldQty === null) return { ok: false, reason: "Your paper position could not be loaded, so a SELL cannot be prepared." };
  if (ctx.heldQty <= 0) return { ok: false, reason: "SELL closes a paper position you hold; you hold none in this stock. A SELL reading never opens a short position." };
  return { ok: true, instrument, side: "SELL", qty: ctx.heldQty, type: "MARKET", note: `${note} Closes your paper position of ${ctx.heldQty}.` };
}
