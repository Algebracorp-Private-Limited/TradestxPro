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
import { asReplay, fromAsset, fromEquity, fromFutures, fromOptions, instrumentOutcome, LANE_FAILURE_BREAK, LANE_IDS, LANE_PACE_MS, LANES, laneSchedule, outcome, toRecommendation, type Candidate, type Lane, type Outcome } from "./discovery.ts";
import { acquireLease, blockRun, claimItems, discoveryReady, legacyCover, failItem, finishItem, heartbeat, openRun, refreshCounts, releaseLease, type RunRow } from "./discovery-store.ts";

const IST_DAY = (d: Date) => new Date(d.getTime() + 19_800_000).toISOString().slice(0, 10);

/** The instruments of a lane, from the platform's own masters. An empty universe blocks the run with the reason. */
export async function laneUniverse(lane: Lane): Promise<{ instruments: string[]; source: string; note: string | null }> {
  const L = LANES[lane];
  if (lane === "equity" || lane === "investment") {
    // XI.25A.09: NIFTY Total Market (NIFTY 500 + Microcap 250) holds every member of every NIFTY index the platform
    // lists; NIFTY 500 is the fallback when that file cannot be loaded.
    const total = await getConstituents("NIFTY TOTAL MARKET").catch(() => []);
    const c = total.length ? total : await getConstituents("NIFTY 500").catch(() => []);
    const source = total.length ? L.universe : "NIFTY 500 constituents (the NIFTY Total Market file is not loaded)";
    return { instruments: [...new Set(c.map((x) => x.symbol))], source, note: c.length ? null : "Neither the NIFTY Total Market nor the NIFTY 500 constituent file is loaded (Admin → Readiness)." };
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

export type LaneResult = { lane: Lane; run: RunRow | null; claimed: number; archived: number; covered: number; failed: number; note: string };
export type TickResult = { ok: boolean; missing: string[]; lanes: LaneResult[]; skipped: string | null };
export type DiscoveryRole = "scheduler" | "monitor" | "manual" | "replay";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One bounded discovery pass (XI.25A.05). Lanes take turns, one instrument each per round, so every asset class
 * advances in every tick; options and crypto are paced for their providers' rate limits, and a lane whose provider
 * fails three times in a row is paused for the rest of the tick. NSE lanes run on trading days only.
 * Qualified candidates are archived (deduplicated per day by the archive, and skipped when the legacy agent scan
 * already recorded the same idea today); every outcome is recorded on its item. Stops when `budgetMs` is used or
 * every lane is done; unclaimed items stay queued for the next tick. One worker at a time per owner (lease).
 */
export async function discoveryTick(userId: number, holder: string, o: { lanes?: Lane[]; perLane?: number; budgetMs?: number; now?: Date; role?: DiscoveryRole } = {}): Promise<TickResult> {
  const sql = await db();
  const ready = await discoveryReady(sql);
  if (ready.missing.length) return { ok: false, missing: ready.missing, lanes: [], skipped: `Apply migrations first: ${ready.missing.join(", ")} (Admin → Database).` };
  const now = o.now ?? new Date(), t0 = Date.now(), budget = o.budgetMs ?? 200_000, cap = o.perLane ?? Infinity;
  const lease = `xi-discovery:${userId}`;
  if (!(await acquireLease(sql, lease, holder, budget + 60_000, now))) return { ok: true, missing: [], lanes: [], skipped: "Another discovery worker holds the lease." };
  const results = new Map<Lane, LaneResult & { runId: number | null; strikes: number; lastAt: number; done: boolean }>();
  try {
    for (const lane of o.lanes ?? LANE_IDS) {
      const sch = laneSchedule(lane, now);
      if (!sch.open) { results.set(lane, { lane, run: null, runId: null, claimed: 0, archived: 0, covered: 0, failed: 0, note: sch.note ?? "Closed.", strikes: 0, lastAt: 0, done: true }); continue; }
      const u = await laneUniverse(lane);
      if (!u.instruments.length) {
        const run = await blockRun(sql, userId, lane, sch.sessionDate, u.source, u.note ?? "Empty universe.");
        results.set(lane, { lane, run, runId: run.id, claimed: 0, archived: 0, covered: 0, failed: 0, note: u.note ?? "Empty universe.", strikes: 0, lastAt: 0, done: true });
        continue;
      }
      const run = await openRun(sql, userId, lane, sch.sessionDate, u.source, u.instruments, [u.note, sch.note].filter(Boolean).join(" "));
      results.set(lane, { lane, run, runId: run.id, claimed: 0, archived: 0, covered: 0, failed: 0, note: "", strikes: 0, lastAt: 0, done: run.status !== "running" });
    }
    const day = (lane: Lane) => results.get(lane)!.run?.sessionDate ?? IST_DAY(now);
    while (Date.now() - t0 < budget) {
      const open = [...results.values()].filter((r) => !r.done && r.runId !== null);
      if (!open.length) break;
      let worked = false, wait = Infinity;
      for (const r of open) {
        if (Date.now() - t0 >= budget) break;
        const gap = LANE_PACE_MS[r.lane] - (Date.now() - r.lastAt);
        if (gap > 0) { wait = Math.min(wait, gap); continue; }
        if (r.claimed >= cap) { r.done = true; continue; }
        const [it] = await claimItems(sql, r.runId!, holder, 1, 300_000, now);
        if (!it) { r.done = true; continue; }
        r.claimed++; r.lastAt = Date.now(); worked = true;
        try {
          const { candidates, note } = await analyse(userId, r.lane, it.instrument, now);
          const recIds: number[] = [];
          let coverNote = "";
          for (const c of candidates) {
            if (outcome(c).outcome !== "qualified") continue;
            const cover = await legacyCover(sql, userId, { agent: LANES[c.lane].agent, underlying: c.underlying, action: c.action }, day(r.lane));
            if (cover !== null) { recIds.push(cover); r.covered++; coverNote = ` Already recorded today by the legacy agent scan (#${cover}); not recorded twice.`; continue; }
            const base = toRecommendation(c, c.priceAt);
            const rec = await recordRecommendation(sql, userId, o.role === "replay" ? asReplay(base, now) : base, { at: now });
            recIds.push(rec.id); if (rec.created) r.archived++;
          }
          const best: Outcome = candidates.length ? instrumentOutcome(candidates) : "insufficient";
          const top = candidates.find((c) => outcome(c).outcome === best);
          await finishItem(sql, r.runId!, it.instrument, { outcome: best, reason: (top ? outcome(top).reason : note ?? "No candidate.") + (best === "qualified" ? coverNote : ""), recIds, detail: { candidates: candidates.map((c) => ({ horizon: c.horizon, side: c.side, outcome: outcome(c).outcome, reason: outcome(c).reason })) } }, now);
          r.strikes = 0;
        } catch (e) {
          r.failed++; r.strikes++;
          await failItem(sql, r.runId!, it.instrument, ((e as Error).message || "failed").slice(0, 300), now);
          if (r.strikes >= LANE_FAILURE_BREAK) { r.done = true; r.note = `Paused for this tick after ${LANE_FAILURE_BREAK} consecutive failures (last: ${((e as Error).message || "failed").slice(0, 120)}).`; }
        }
      }
      if (!worked && wait !== Infinity) await sleep(Math.min(wait, Math.max(0, budget - (Date.now() - t0))));
    }
    for (const r of results.values()) {
      if (r.runId === null) continue;
      r.run = await refreshCounts(sql, r.runId, now);
      r.note = `${r.run.scanned}/${r.run.queued} scanned, ${r.run.qualified} qualified${r.covered ? `, ${r.covered} already recorded by the legacy scan` : ""}${r.note ? `. ${r.note}` : ""}`;
    }
    const lanes: LaneResult[] = [...results.values()].map((x) => ({ lane: x.lane, run: x.run, claimed: x.claimed, archived: x.archived, covered: x.covered, failed: x.failed, note: x.note }));
    await heartbeat(sql, `discovery:${o.role ?? "scheduler"}`, { holder, lanes: lanes.map((l) => ({ lane: l.lane, claimed: l.claimed, archived: l.archived, covered: l.covered, failed: l.failed, note: l.note })), ms: Date.now() - t0 }, now);
    return { ok: true, missing: [], lanes, skipped: null };
  } finally {
    await releaseLease(sql, lease, holder);
  }
}
