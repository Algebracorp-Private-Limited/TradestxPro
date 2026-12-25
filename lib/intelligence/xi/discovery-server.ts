import "server-only";
/**
 * XI.25A.03–04 autonomous discovery on the server: universe → existing specialist agent → candidates → qualification
 * → archive. Runs in bounded, resumable batches (the XI.25A.05 scheduler calls `discoveryTick`), with every
 * instrument a checkpoint in xi_scan_items, so coverage is reported as scanned / queued, never assumed.
 *
 * It needs migrations 017, 019 and 020; without them it does nothing and says which are missing. Research only:
 * no order is placed, and levels exist only where the specialist's own gate (actionable recommendations) allows.
 */
import { db } from "../../db";
import { getConstituents } from "../../constituents";
import { recordRecommendation } from "../../agent/archive/store.ts";
import { equityIntelligence } from "./equity-server.ts";
import { futuresIntelligence } from "./futures-server.ts";
import { optionsIntelligence } from "./options-server.ts";
import { commodityIntelligence } from "./commodity-server.ts";
import { forexIntelligence } from "./forex-server.ts";
import { cryptoIntelligence } from "./crypto-server.ts";
import { COMMODITIES } from "./commodity-research.ts";
import { PAIRS } from "./forex-research.ts";
import { CRYPTO_ASSETS } from "./crypto-research.ts";
import { fromAsset, fromEquity, fromFutures, fromOptions, instrumentOutcome, LANE_IDS, LANES, outcome, toRecommendation, type Candidate, type Lane, type Outcome } from "./discovery.ts";
import { acquireLease, blockRun, claimItems, releaseItem, discoveryReady, failItem, finishItem, heartbeat, openRun, refreshCounts, releaseLease, type RunRow } from "./discovery-store.ts";

const IST_DAY = (d: Date) => new Date(d.getTime() + 19_800_000).toISOString().slice(0, 10);

/** The instruments of a lane, from the platform's own masters. An empty universe blocks the run with the reason. */
export async function laneUniverse(lane: Lane): Promise<{ instruments: string[]; source: string; note: string | null }> {
  const L = LANES[lane];
  if (lane === "equity" || lane === "investment") {
    const c = await getConstituents("NIFTY 500").catch(() => []);
    return { instruments: c.map((x) => x.symbol), source: L.universe, note: c.length ? null : "The NIFTY 500 constituent file is not loaded (Admin → Readiness)." };
  }
  if (lane === "index_option" || lane === "index_future" || lane === "stock_option" || lane === "stock_future") {
    // Every underlying with a current contract of the lane's type. The XI futures and options agents research NSE (NFO)
    // contracts; BSE (BFO) underlyings are left out and counted, not silently dropped.
    const type = { index_option: "OPTIDX", stock_option: "OPTSTK", index_future: "FUTIDX", stock_future: "FUTSTK" }[lane];
    const sql = await db();
    const rows = await sql<{ underlying: string; exchange: string }[]>`SELECT DISTINCT underlying, exchange FROM derivative_contracts
      WHERE instrument_type = ${type} AND expiry >= (now() AT TIME ZONE 'Asia/Kolkata')::date ORDER BY underlying`.catch(() => []);
    const nfo = [...new Set(rows.filter((r) => r.exchange === "NFO").map((r) => r.underlying))];
    const other = [...new Set(rows.filter((r) => r.exchange !== "NFO").map((r) => r.underlying))].filter((u) => !nfo.includes(u));
    const note = !nfo.length ? "No current NFO contracts in the contract master (the instruments cron loads them)." : other.length ? `${other.length} BSE (BFO) underlying${other.length === 1 ? "" : "s"} not covered by the NSE agents: ${other.join(", ")}.` : null;
    return { instruments: nfo, source: `${L.universe} (NFO ${type})`, note };
  }
  if (lane === "commodity") return { instruments: COMMODITIES.map((c) => c.symbol), source: L.universe, note: null };
  if (lane === "forex") return { instruments: PAIRS.map((p) => p.pair), source: L.universe, note: null };
  return { instruments: CRYPTO_ASSETS.map((c) => c.asset), source: L.universe, note: null };
}

/** One instrument through its specialist. Returns the candidates, or the specialist's own reason for none. */
export async function analyse(userId: number, lane: Lane, instrument: string, now: Date): Promise<{ candidates: Candidate[]; note: string | null }> {
  const err = (r: unknown) => (r && typeof r === "object" && "error" in r ? String((r as { error: string }).error) : null);
  if (lane === "equity" || lane === "investment") {
    const b = await equityIntelligence(userId, instrument, now);
    if (err(b)) return { candidates: [], note: err(b) };
    return { candidates: fromEquity(b as Exclude<typeof b, { error: string }>).filter((c) => c.lane === lane), note: null };
  }
  if (lane === "index_future" || lane === "stock_future") {
    const b = await futuresIntelligence(userId, instrument, now);
    return err(b) ? { candidates: [], note: err(b) } : { candidates: fromFutures(b as Exclude<typeof b, { error: string }>), note: null };
  }
  if (lane === "index_option" || lane === "stock_option") {
    const out: Candidate[] = [];
    let note: string | null = null;
    for (const h of ["positional", "intraday"] as const) {
      const b = await optionsIntelligence(userId, instrument, h, now);
      if (err(b)) { note = err(b); continue; }
      out.push(...fromOptions(b as Exclude<typeof b, { error: string }>));
    }
    return { candidates: out, note };
  }
  if (lane === "commodity") {
    const b = await commodityIntelligence(instrument, now);
    if (err(b)) return { candidates: [], note: err(b) };
    const x = b as Exclude<typeof b, { error: string }>;
    if (!x.available) return { candidates: [], note: `No data source: ${x.unavailable.join("; ") || "not configured"}.` };
    return { candidates: fromAsset("commodity", instrument, x.opportunities, x.verification.blocking, x.chart.url, x.price, x.priceTime), note: null };
  }
  if (lane === "forex") {
    const b = await forexIntelligence(instrument, now);
    if (err(b)) return { candidates: [], note: err(b) };
    const x = b as Exclude<typeof b, { error: string }>;
    if (!x.available || !x.research) return { candidates: [], note: `No data source: ${x.unavailable.join("; ") || "not configured"}.` };
    return { candidates: fromAsset("forex", instrument, x.research.opportunities, x.verification.blocking, null, x.research.price, x.research.priceTime), note: null };
  }
  const b = await cryptoIntelligence(instrument, now);
  if (err(b)) return { candidates: [], note: err(b) };
  const x = b as Exclude<typeof b, { error: string }>;
  if (!x.available || !x.research) return { candidates: [], note: `No data source: ${x.unavailable.join("; ") || "not configured"}.` };
  return { candidates: fromAsset("crypto", instrument, x.research.opportunities, x.verification.blocking, x.chart, x.price, x.priceTime), note: null };
}

export type LaneResult = { lane: Lane; run: RunRow | null; claimed: number; archived: number; failed: number; note: string };
export type TickResult = { ok: boolean; missing: string[]; lanes: LaneResult[]; skipped: string | null };

/**
 * One bounded discovery pass: for each lane, opens (or resumes) today's run, claims a page of due instruments and
 * analyses them. Qualified candidates are archived (deduplicated per day by the archive); every outcome is recorded
 * on its item. Stops when `budgetMs` is used; unclaimed items stay queued for the next tick.
 */
export async function discoveryTick(userId: number, holder: string, o: { lanes?: Lane[]; perLane?: number; budgetMs?: number; now?: Date } = {}): Promise<TickResult> {
  const sql = await db();
  const ready = await discoveryReady(sql);
  if (ready.missing.length) return { ok: false, missing: ready.missing, lanes: [], skipped: `Apply migrations first: ${ready.missing.join(", ")} (Admin → Database).` };
  const now = o.now ?? new Date(), t0 = Date.now(), budget = o.budgetMs ?? 200_000, perLane = o.perLane ?? 4;
  const lease = `xi-discovery:${userId}`;
  if (!(await acquireLease(sql, lease, holder, budget + 60_000, now))) return { ok: true, missing: [], lanes: [], skipped: "Another discovery worker holds the lease." };
  const lanes: LaneResult[] = [];
  try {
    const day = IST_DAY(now);
    for (const lane of o.lanes ?? LANE_IDS) {
      if (Date.now() - t0 > budget) break;
      const u = await laneUniverse(lane);
      if (!u.instruments.length) { lanes.push({ lane, run: await blockRun(sql, userId, lane, day, u.source, u.note ?? "Empty universe."), claimed: 0, archived: 0, failed: 0, note: u.note ?? "Empty universe." }); continue; }
      let run = await openRun(sql, userId, lane, day, u.source, u.instruments, u.note ?? "");
      const items = await claimItems(sql, run.id, holder, perLane, 300_000, now);
      let archived = 0, failed = 0;
      for (const it of items) {
        if (Date.now() - t0 > budget) { await releaseItem(sql, run.id, it.instrument); continue; }
        try {
          const { candidates, note } = await analyse(userId, lane, it.instrument, now);
          const recIds: number[] = [];
          for (const c of candidates) {
            if (outcome(c).outcome !== "qualified") continue;
            const r = await recordRecommendation(sql, userId, toRecommendation(c, c.priceAt), { at: now });
            recIds.push(r.id); if (r.created) archived++;
          }
          const best: Outcome = candidates.length ? instrumentOutcome(candidates) : "insufficient";
          const top = candidates.find((c) => outcome(c).outcome === best);
          await finishItem(sql, run.id, it.instrument, { outcome: best, reason: top ? outcome(top).reason : note ?? "No candidate.", recIds, detail: { candidates: candidates.map((c) => ({ horizon: c.horizon, side: c.side, outcome: outcome(c).outcome, reason: outcome(c).reason })) } }, now);
        } catch (e) {
          failed++;
          await failItem(sql, run.id, it.instrument, ((e as Error).message || "failed").slice(0, 300), now);
        }
      }
      run = await refreshCounts(sql, run.id, now);
      lanes.push({ lane, run, claimed: items.length, archived, failed, note: `${run.scanned}/${run.queued} scanned, ${run.qualified} qualified` });
    }
    await heartbeat(sql, holder, { kind: "discovery", lanes: lanes.map((l) => ({ lane: l.lane, claimed: l.claimed, archived: l.archived, failed: l.failed })) }, now);
  } finally {
    await releaseLease(sql, lease, holder);
  }
  return { ok: true, missing: [], lanes, skipped: null };
}
