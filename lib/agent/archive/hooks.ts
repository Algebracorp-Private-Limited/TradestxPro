/**
 * XI.20: where the agents write to the recommendation archive. Every function is best effort: when migration 017 is not
 * applied, or a write fails, the agent carries on exactly as before (the error is logged, never thrown). The archive
 * only records what the agent and the owner already did; it never changes a scan, a position or a notification.
 */
import { legacyCover } from "../../intelligence/xi/discovery-store.ts";
import { db } from "../../db";
import type { ScanRow } from "../service.ts";
import type { StoredPosition } from "../store.ts";
import { chart, equityRowRec, ideaKeyOf, optionsRowRecs, type EqRow } from "./build.ts";
import {
  EQUITY_RULES_VERSION, OPTIONS_RULES_VERSION, activeLogged, exitOutcome, followUp, istDay, optionInstrument, positionRef, runStatus,
  type Levels, type NewRecommendation, type Notification,
} from "./model.ts";
import { appendEvent, archiveReady, chronology, linkPosition, recForPosition, recordRecommendation, recordRun, sweepUntriggered } from "./store.ts";

let ready: { ok: boolean; at: number } | null = null;
/** Migration 017 applied? Cached: a positive answer for the process lifetime, a negative one for five minutes. */
async function on(): Promise<boolean> {
  if (ready && (ready.ok || Date.now() - ready.at < 300_000)) return ready.ok;
  const sql = await db();
  ready = { ok: await archiveReady(sql).catch(() => false), at: Date.now() };
  return ready.ok;
}

async function safely(what: string, fn: () => Promise<unknown>) {
  try {
    if (!(await on())) return;
    await fn();
  } catch (e) {
    console.error(`[archive] ${what}: ${(e as Error).message}`);
  }
}

export type ScanNotices = { telegram: boolean; signalSent: Map<string, boolean>; ideasSent: boolean | null; ideaKeys: Set<string> };

/** Archives a finished options scan: the run (even with no ideas) and every recommendation in it. */
export function archiveOptionsScan(userId: number, job: { scheduled: boolean; total: number; startedAt: number }, rows: ScanRow[], n: ScanNotices, model: string | null) {
  return safely("options scan", async () => {
    const sql = await db();
    const at = new Date();
    let recs = 0;
    for (const r of rows) {
      for (const rec of optionsRowRecs(r, model)) {
        let notification: Notification = !n.telegram ? "disabled" : "not_sent";
        if (n.telegram && rec.source === "scan_signal" && n.signalSent.has(`${r.symbol}|${r.style}`)) notification = n.signalSent.get(`${r.symbol}|${r.style}`) ? "sent" : "failed";
        if (n.telegram && n.ideasSent !== null && ideaKeyOf(rec) && n.ideaKeys.has(ideaKeyOf(rec)!)) notification = n.ideasSent ? "sent" : "failed";
        const res = await recordRecommendation(sql, userId, rec, { notification, at });
        if (res.created) recs++;
      }
    }
    const errors = rows.filter((r) => r.error).length;
    await recordRun(sql, userId, {
      agent: "options", status: runStatus(rows.length, errors), scheduled: job.scheduled, total: job.total, errors,
      signals: rows.filter((r) => r.signal).length, recommendations: recs, at, note: runNote(rows.length, errors),
      summary: { durationMs: at.getTime() - job.startedAt, stages: countBy(rows.map((r) => r.stage ?? (r.error ? "error" : "unknown"))) },
    });
  });
}

const runNote = (rows: number, errors: number) => (rows > 0 && errors >= rows ? `All ${rows} instrument(s) failed to load; nothing was analysed.` : "");

const countBy = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});

/** A scan that did not finish (expired, cancelled or failed) is archived too. */
export function archiveFailedRun(userId: number, agent: "options" | "equity", status: "failed" | "expired" | "cancelled", job: { id?: number; scheduled: boolean; total: number; queue?: unknown[] } | null, note: string) {
  return safely(`${agent} run ${status}`, async () => {
    const sql = await db();
    // Deduplicated by job identity: one job's retried failure, or a cancellation seen twice (the control that cleared
    // it and the batch that was running), is archived once, while a separate job is always its own run.
    const jobId = job?.id !== undefined ? String(job.id) : null;
    if (jobId !== null && (status === "failed" || status === "cancelled")) {
      const [dup] = await sql`SELECT 1 FROM agent_research_runs WHERE user_id = ${userId} AND agent = ${agent} AND status = ${status}
        AND summary->>'jobId' = ${jobId} AND at > now() - interval '2 days' LIMIT 1`;
      if (dup) return;
    } else if (status === "failed" || status === "cancelled") {
      // No job to identify it: a failing batch retried every minute is archived once per 30 minutes.
      const [dup] = await sql`SELECT 1 FROM agent_research_runs WHERE user_id = ${userId} AND agent = ${agent} AND status = ${status} AND note = ${note.slice(0, 500)}
        AND at > now() - ${status === "failed" ? 30 : 5}::int * interval '1 minute' LIMIT 1`;
      if (dup) return;
    }
    // Only instruments the job actually reached count as analysed; the rest of its selection was never looked at.
    const analysed = job && Array.isArray(job.queue) ? Math.max(0, job.total - job.queue.length) : 0;
    await recordRun(sql, userId, { agent, status, scheduled: job?.scheduled ?? true, total: job?.total ?? 0, analysed, errors: 0, signals: 0, recommendations: 0, note: note.slice(0, 500), summary: jobId !== null ? { jobId } : {} });
  });
}

const posLevels = (p: { entryPrice: number; stopLoss: number; target1: number; target2: number; underlyingStop?: number | null }): Levels =>
  ({ entry: p.entryPrice, stopLoss: p.stopLoss, targets: [p.target1, p.target2], underlyingStop: p.underlyingStop ?? null });

export function archiveOpenPosition(userId: number, p: StoredPosition) {
  return safely("position logged", async () => {
    const instrument = optionInstrument(p.symbol, p.expiry, p.strike, p.right);
    const owner: NewRecommendation = {
      agent: "options", source: "owner_position", dedupeKey: `owner|${positionRef("options", p.id)}#${instrument}`, assetClass: "option", instrument,
      underlying: p.symbol, strategy: p.right === "CE" ? "long_call" : "long_put", strategyVersion: OPTIONS_RULES_VERSION, horizon: p.style, action: "BUY",
      entry: p.entryPrice, stopLoss: p.stopLoss, targets: [p.target1, p.target2], underlyingStop: p.underlyingStop ?? null, conviction: null,
      reason: p.notes ? `Logged by the owner: ${p.notes}` : "Logged by the owner (no agent recommendation for this contract).",
      original: { positionId: p.id, qty: p.qty }, dataSnapshot: { entryIv: p.entryIv ?? null, entryCtx: p.entryCtx ?? null },
      chartSnapshot: chart(instrument, [{ label: "Entry", price: p.entryPrice }, { label: "Stop", price: p.stopLoss }, { label: "T1", price: p.target1 }, { label: "T2", price: p.target2 }]),
    };
    await linkPosition(await db(), userId, { ref: positionRef("options", p.id), instrument, owner, levels: posLevels(p), qty: p.qty, price: p.entryPrice, at: new Date(p.entryTime) });
  });
}

/** The owner edited a logged option position's levels (PATCH /api/agent/positions/[id]). */
export function archivePositionEdit(userId: number, before: StoredPosition, after: StoredPosition) {
  return safely("position edited", async () => {
    const a = posLevels(before), b = posLevels(after);
    if (a.stopLoss === b.stopLoss && a.targets![0] === b.targets![0] && a.targets![1] === b.targets![1] && a.underlyingStop === b.underlyingStop && before.qty === after.qty) return;
    const sql = await db();
    const recId = await recForPosition(sql, userId, positionRef("options", before.id));
    if (!recId) return;
    await appendEvent(sql, userId, recId, {
      kind: "LEVELS_EDITED", reason: `Owner edited the position${before.qty !== after.qty ? ` (quantity ${before.qty} → ${after.qty})` : ""}.`,
      prevLevels: a, newLevels: b, positionRef: positionRef("options", before.id), details: before.qty !== after.qty ? { prevQty: before.qty, qty: after.qty } : null,
    });
  });
}

/**
 * The owner deleted an open position or holding (web delete, Telegram /undo): it was entered in error. Recorded as an
 * append-only POSITION_RETRACTED, so the recommendation is no longer counted as traded; a recommendation that existed
 * only because of that entry is cancelled. A closed position is history and is never retracted.
 */
export function archivePositionRetracted(userId: number, agent: "options" | "equity", id: number, how: string) {
  return safely("position retracted", async () => {
    const sql = await db();
    const ref = positionRef(agent, id);
    const recId = await recForPosition(sql, userId, ref);
    if (!recId) return;
    const ev = await appendEvent(sql, userId, recId, { kind: "POSITION_RETRACTED", reason: `Owner deleted the logged position (${how}); it was entered in error and is not counted as a trade.`, positionRef: ref });
    if (!ev) return;
    const c = await chronology(sql, userId, recId);
    if (c && c.rec.source.startsWith("owner_") && !activeLogged(c.events).length) {
      await appendEvent(sql, userId, recId, { kind: "CANCELLED", outcome: "cancelled", reason: "This entry existed only because of the deleted position; it was not an agent recommendation or a trade." });
    }
  });
}

/** A monitor tick on a logged position: records the decision when it changed, and Claude's review when there was one. */
export function archiveTick(userId: number, before: StoredPosition, after: StoredPosition, reasons: string[], llm: { action: string; headline: string; rationale?: string[] } | null, model: string | null) {
  return safely("monitor decision", async () => {
    const sql = await db();
    const recId = await recForPosition(sql, userId, positionRef("options", before.id));
    if (!recId) return;
    // The AI review is recorded on its own; a monitor follow-up needs the monitor's advice.
    const ev = after.advice && followUp(before.advice ? { action: before.advice.action, stopLoss: before.stopLoss } : null, { action: after.advice.action, stopLoss: after.stopLoss }, reasons);
    if (ev) await appendEvent(sql, userId, recId, { ...ev, positionRef: positionRef("options", before.id), indicatorSnapshot: { ltp: after.lastLtp, spot: after.lastSpot, iv: after.lastIv, pnlPct: after.advice!.pnlPct, t1Hit: after.t1Hit }, marketDataAt: after.lastUpdate });
    if (llm) await appendEvent(sql, userId, recId, { kind: "AI_REVIEW", reason: `${llm.action.replace("_", " ")}: ${llm.headline}`, aiProvider: "anthropic", aiModel: model, positionRef: positionRef("options", before.id), details: { rationale: llm.rationale ?? [] } });
  });
}

export function archiveClosePosition(userId: number, p: StoredPosition, exitPrice: number) {
  return safely("position closed", async () => {
    const sql = await db();
    const recId = await recForPosition(sql, userId, positionRef("options", p.id));
    if (!recId) return;
    await appendEvent(sql, userId, recId, {
      kind: "POSITION_CLOSED", reason: `Owner logged the exit @ ${exitPrice}.`, execution: "owner_recorded", positionRef: positionRef("options", p.id),
      outcome: exitOutcome(p.entryPrice, exitPrice), fills: [{ side: "SELL", qty: p.qty, price: exitPrice, at: new Date().toISOString(), source: "owner_recorded" }],
      details: { exitPrice, entryPrice: p.entryPrice, qty: p.qty, pnl: Math.round((exitPrice - p.entryPrice) * p.qty) },
    });
  });
}

export function archiveSweep(userId: number) {
  return safely("sweep", async () => { await sweepUntriggered(await db(), userId); });
}

// ------------------------------------------------------------------ equity agent

export function archiveEquityScan(userId: number, job: { scheduled: boolean; total: number; startedAt: number }, rows: EqRow[], sentSymbols: Set<string>, telegram: boolean, model: string | null) {
  return safely("equity scan", async () => {
    const sql = await db();
    const at = new Date();
    let recs = 0;
    for (const x of rows) {
      const rec = equityRowRec(x, model);
      if (!rec) continue;
      const sent = telegram && sentSymbols.has(x.symbol);
      // XI.25A.05: autonomous discovery already archived the same idea today; record it again only when this scan
      // alerted it on Telegram, so every alert stays traceable to an archived recommendation.
      if (!sent && (await legacyCover(sql, userId, { agent: "equity", underlying: rec.underlying, action: rec.action }, istDay(at), ["xi_discovery"]).catch(() => null)) !== null) continue;
      const res = await recordRecommendation(sql, userId, rec, { notification: !telegram ? "disabled" : sent ? "sent" : "not_sent", at });
      if (res.created) recs++;
    }
    const errors = rows.filter((x) => x.action === "ERROR").length;
    await recordRun(sql, userId, {
      agent: "equity", status: runStatus(rows.length, errors), scheduled: job.scheduled, total: job.total, errors, signals: rows.filter((x) => x.action === "BUY").length,
      recommendations: recs, at, note: runNote(rows.length, errors), summary: { durationMs: at.getTime() - job.startedAt, actions: countBy(rows.map((x) => x.action)) },
    });
  });
}

type Holding = { id: number; symbol: string; qty: number; entryPrice: number; entryDate: string; horizon: string; stopLoss: number; target1: number; target2: number; notes: string };

export function archiveBuyStock(userId: number, h: Holding) {
  return safely("holding logged", async () => {
    const instrument = `NSE:${h.symbol}`;
    const owner: NewRecommendation = {
      agent: "equity", source: "owner_holding", dedupeKey: `owner|${positionRef("equity", h.id)}#${instrument}`, assetClass: "equity", instrument, underlying: h.symbol,
      strategy: "equity_trend", strategyVersion: EQUITY_RULES_VERSION, horizon: h.horizon, action: "BUY", entry: h.entryPrice, stopLoss: h.stopLoss,
      targets: [h.target1, h.target2], underlyingStop: null, conviction: null,
      reason: h.notes ? `Logged by the owner: ${h.notes}` : "Logged by the owner (no agent recommendation for this stock).",
      original: { holdingId: h.id, qty: h.qty, entryDate: h.entryDate }, dataSnapshot: {},
      chartSnapshot: chart(instrument, [{ label: "Entry", price: h.entryPrice }, { label: "Stop", price: h.stopLoss }, { label: "T1", price: h.target1 }, { label: "T2", price: h.target2 }]),
    };
    await linkPosition(await db(), userId, { ref: positionRef("equity", h.id), instrument, owner, levels: posLevels(h), qty: h.qty, price: h.entryPrice,
      // Bought today: the logging time. An earlier date: the date only, with no invented time of day.
      ...(h.entryDate === istDay(new Date()) ? { at: new Date() } : { entryDate: h.entryDate }) }, 30);
  });
}

export function archiveHoldingEdit(userId: number, before: Holding, after: Holding) {
  return safely("holding edited", async () => {
    if (before.stopLoss === after.stopLoss && before.target1 === after.target1 && before.target2 === after.target2) return;
    const sql = await db();
    const recId = await recForPosition(sql, userId, positionRef("equity", before.id));
    if (recId) await appendEvent(sql, userId, recId, { kind: "LEVELS_EDITED", reason: "Owner edited the levels.", prevLevels: posLevels(before), newLevels: posLevels(after), positionRef: positionRef("equity", before.id) });
  });
}

export function archiveStockDecision(userId: number, before: Holding & { advice: { action: string; stopLoss: number } | null }, adv: { action: string; stopLoss: number; pnlPct: number }, price: number, reasons: string[]) {
  return safely("stock decision", async () => {
    const sql = await db();
    const recId = await recForPosition(sql, userId, positionRef("equity", before.id));
    if (!recId) return;
    const ev = followUp(before.advice ? { action: before.advice.action, stopLoss: before.stopLoss } : null, adv, reasons);
    if (ev) await appendEvent(sql, userId, recId, { ...ev, positionRef: positionRef("equity", before.id), indicatorSnapshot: { price, pnlPct: adv.pnlPct } });
  });
}

export function archiveSellStock(userId: number, h: Holding, exitPrice: number) {
  return safely("holding closed", async () => {
    const sql = await db();
    const recId = await recForPosition(sql, userId, positionRef("equity", h.id));
    if (!recId) return;
    await appendEvent(sql, userId, recId, {
      kind: "POSITION_CLOSED", reason: `Owner logged the sale @ ₹${exitPrice}.`, execution: "owner_recorded", positionRef: positionRef("equity", h.id),
      outcome: exitOutcome(h.entryPrice, exitPrice), fills: [{ side: "SELL", qty: h.qty, price: exitPrice, at: new Date().toISOString(), source: "owner_recorded" }],
      details: { exitPrice, entryPrice: h.entryPrice, qty: h.qty, pnl: Math.round((exitPrice - h.entryPrice) * h.qty), exitDate: istDay() },
    });
  });
}
