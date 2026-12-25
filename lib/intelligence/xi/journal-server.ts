import "server-only";
/**
 * XI.22 on the server (owner only): the research funnel, outcomes per category, breakdowns, the journal of reasons
 * and improvement proposals with the owner's review state (agent_settings.settings.xiJournal; no new table).
 */
import { db } from "../../db";
import { archiveReady, listArchive, runsBetween, type ArchiveEntry } from "../../agent/archive/store";
import { istDay, parseFilter, recCode } from "../../agent/archive/model";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";
import { listWatch } from "../monitoring/alerts";
import { paperAvailable } from "../paper/store";
import { detectRegime } from "../technical/regime.ts";
import { directionOf, horizonOf } from "./opportunity-centre.ts";
import { breakdown, CATEGORIES, directionalHit, forwardOutcome, FORWARD_COSTS, HORIZON_SESSIONS, metrics, proposals, type Category, type ForwardResult, type Metrics, type Outcome, type Proposal, type Session } from "./journal.ts";

export type Review = { status: "under evaluation" | "rejected" | "accepted for testing"; note: string; at: string };
export type JournalView = {
  from: string; to: string; generatedAt: string; archiveReady: boolean;
  funnel: { screened: number; runs: number; failedRuns: number; qualified: number; watchlist: number; triggered: number; neverTriggered: number; invalidated: number; open: number; closed: number };
  categories: { id: Category; label: string; note: string; m: Metrics | null; outcomes: Outcome[]; unavailable: string | null }[];
  forwardCounts: { triggered: number; neverTriggered: number };
  forwardOpen: { code: string; instrument: string; unrealizedPct: number; sessionsHeld: number }[];
  forwardUnavailable: { code: string; instrument: string; reason: string }[];
  directional: { sample: number; hits: number; byAsset: { asset: string; sample: number; hits: number }[] };
  breakdowns: { strategy: ReturnType<typeof breakdown>; asset: ReturnType<typeof breakdown>; regime: ReturnType<typeof breakdown> };
  proposals: (Proposal & { review: Review | null })[];
  assumptions: string[];
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const underlyingSeries = (u: string) => (UNDERLYING_INDEX[u] ? `NSEIDX:${UNDERLYING_INDEX[u]}` : `NSE:${u}`);
const assetOf = (a: string) => (a === "option" || a === "option_strategy" ? "options" : a === "future" ? "futures" : a);

async function bars(sql: Awaited<ReturnType<typeof db>>, series: string, from: string): Promise<(Session & { v: number })[]> {
  const rows = await sql<{ d: Date; o: number; h: number; l: number; c: number; v: number | null }[]>`SELECT d, o, h, l, c, v FROM candles WHERE series = ${series} AND d >= ${from}::date - 400 ORDER BY d LIMIT 1200`.catch(() => []);
  return rows.map((r) => ({ d: iso(r.d), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v ?? 0) }));
}

function regimeBefore(b: (Session & { v: number })[], d: string): string {
  const prior = b.filter((x) => x.d < d).slice(-250);
  if (prior.length < 60) return "Insufficient history";
  const g = detectRegime({ high: prior.map((x) => x.h!), low: prior.map((x) => x.l!), close: prior.map((x) => x.c), volume: prior.map((x) => x.v), periodsPerYear: 252 });
  return "primary" in g ? g.primary : "Insufficient history";
}

export async function loadReviews(userId: number): Promise<Record<string, Review>> {
  const sql = await db();
  const [r] = await sql<{ x: Record<string, Review> | null }[]>`SELECT settings->'xiJournal'->'reviews' AS x FROM agent_settings WHERE user_id = ${userId}`.catch(() => []);
  return r?.x ?? {};
}

export async function saveReview(userId: number, id: string, status: Review["status"], note: string, now = new Date()): Promise<Record<string, Review>> {
  const reviews = { ...(await loadReviews(userId)), [id]: { status, note: note.slice(0, 500), at: now.toISOString() } };
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ xiJournal: { reviews } } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET settings = agent_settings.settings || EXCLUDED.settings, updated_at = now()`;
  return reviews;
}

export async function journal(userId: number, days = 180, now = new Date()): Promise<JournalView> {
  const sql = await db();
  const to = istDay(now), from = istDay(new Date(now.getTime() - days * 86_400_000));
  const ready = await archiveReady(sql).catch(() => false);
  const [entries, runs, watch, reviews] = await Promise.all([
    ready ? listArchive(sql, userId, { ...parseFilter({}, to), from, to }, 2000).catch((): ArchiveEntry[] => []) : Promise.resolve([] as ArchiveEntry[]),
    ready ? runsBetween(sql, userId, from, to).catch(() => []) : Promise.resolve([]),
    listWatch(sql, userId).catch(() => []),
    loadReviews(userId),
  ]);

  const cache = new Map<string, Promise<(Session & { v: number })[]>>();
  const barsOf = (s: string) => cache.get(s) ?? cache.set(s, bars(sql, s, from)).get(s)!;
  const forward: Outcome[] = [], owner: Outcome[] = [], verified: Outcome[] = [];
  const forwardOpen: JournalView["forwardOpen"] = [], forwardUnavailable: JournalView["forwardUnavailable"] = [];
  const dir: { asset: string; hit: boolean }[] = [];
  let fwdTriggered = 0, fwdNever = 0;

  for (const e of entries) {
    const r = e.rec, code = recCode(r.id, r.researchDate), dirn = directionOf(r), horizon = r.horizon in HORIZON_SESSIONS ? r.horizon : horizonOf(r);
    const asset = assetOf(r.assetClass);
    const under = await barsOf(underlyingSeries(r.underlying));
    const regime = regimeBefore(under, r.researchDate);
    const hit = dirn === "neutral" ? null : directionalHit(dirn === "bullish" ? "long" : "short", under, r.researchDate, horizon);
    if (hit !== null) dir.push({ asset, hit });
    const lastReason = [...e.events].reverse().find((x) => x.reason)?.reason ?? r.reason;
    const common = { recId: r.id, code, instrument: r.instrument, strategy: r.strategy, asset, regime, direction: hit };

    // Forward test: the recommendation as recorded, replayed on later sessions (equities have full OHLC).
    let f: ForwardResult;
    if (r.assetClass === "equity") f = forwardOutcome({ side: dirn === "bearish" ? "short" : "long", entry: r.entry, stop: r.stopLoss, target: r.targets[0] ?? null, recordedD: r.researchDate, horizon }, await barsOf(r.instrument.toUpperCase()));
    else f = { status: "unavailable", reason: r.assetClass.startsWith("option") ? "only the latest session of each option contract is stored, so the contract's path cannot be replayed (direction is scored on the underlying)" : "no stored price history for this contract" };
    if (f.status === "closed") { fwdTriggered++; forward.push({ ...common, category: "forward", value: f.netPct, unit: "%", costs: f.costsPct, slippage: f.slippagePct, holding: f.sessionsHeld, mae: f.maePct, mfe: f.mfePct, exit: f.exit, reason: `${f.exit} on ${f.exitD}. ${lastReason}`, exitD: f.exitD }); }
    else if (f.status === "open") { fwdTriggered++; forwardOpen.push({ code, instrument: r.instrument, unrealizedPct: f.unrealizedPct, sessionsHeld: f.sessionsHeld }); }
    else if (f.status === "not_triggered") fwdNever++;
    else forwardUnavailable.push({ code, instrument: r.instrument, reason: f.reason });

    // Execution categories come from the archive's own record of what was done, never from the forward replay.
    if (e.d.status === "closed" && e.d.pnlPct !== null) {
      const o: Outcome = { ...common, category: e.d.execution === "verified" ? "verified" : "owner", value: e.d.pnlPct, unit: "%", costs: null, slippage: null, holding: null, mae: null, mfe: null, exit: e.d.outcome ?? "closed", reason: lastReason, exitD: e.d.latestAt.slice(0, 10) };
      if (e.d.execution === "verified") verified.push(o); else if (e.d.execution === "owner_recorded") owner.push(o);
    }
  }

  // Paper trading: realised P&L of closing fills, in rupees.
  const paper: Outcome[] = [];
  let paperNote: string | null = null;
  if (await paperAvailable(sql).catch(() => false)) {
    const fills = await sql<{ instrument: string; realized: number; costs: number; d: Date; kind: string }[]>`SELECT instrument, realized, costs, d, kind FROM paper_fills WHERE user_id = ${userId} AND realized <> 0 AND d >= ${from} ORDER BY d`.catch(() => []);
    for (const x of fills) paper.push({ category: "paper", recId: null, code: null, instrument: x.instrument, strategy: "paper order", asset: x.instrument.startsWith("OPT:") ? "options" : x.instrument.startsWith("FUT:") ? "futures" : "equity", regime: "—", value: Number(x.realized), unit: "₹", costs: Number(x.costs), slippage: null, holding: null, mae: null, mfe: null, direction: null, exit: x.kind.toLowerCase(), reason: `${x.kind === "SETTLEMENT" ? "Expiry settlement" : "Closing fill"} on ${iso(x.d)}`, exitD: iso(x.d) });
  } else paperNote = "Paper trading (migration 007) is not set up on this database.";

  const statuses = entries.map((e) => e.d.status);
  const cat = (id: Category, outs: Outcome[], unavailable: string | null) => {
    const [, label, note] = CATEGORIES.find((c) => c[0] === id)!;
    return { id, label, note, m: outs.length ? metrics(outs) : null, outcomes: outs, unavailable };
  };
  const byAsset = new Map<string, { sample: number; hits: number }>();
  for (const d of dir) { const x = byAsset.get(d.asset) ?? { sample: 0, hits: 0 }; x.sample++; if (d.hit) x.hits++; byAsset.set(d.asset, x); }

  return {
    from, to, generatedAt: now.toISOString(), archiveReady: ready,
    funnel: {
      screened: runs.reduce((a, r) => a + (r.analysed ?? r.total - r.errors), 0), runs: runs.length, failedRuns: runs.filter((r) => r.status !== "completed").length,
      qualified: entries.length, watchlist: watch.length,
      triggered: entries.filter((e) => e.d.execution !== "none").length, neverTriggered: statuses.filter((s) => s === "not_triggered" || s === "expired").length,
      invalidated: statuses.filter((s) => s === "cancelled" || s === "failed" || s === "superseded").length,
      open: statuses.filter((s) => s === "open" || s === "triggered").length, closed: statuses.filter((s) => s === "closed").length,
    },
    categories: [
      cat("backtest", [], "Backtests are run on demand in XStrategy and are not stored with live results. Agent strategies (option buying, equity trend) are evaluated by forward testing."),
      cat("forward", forward, entries.length ? null : "No recorded recommendations in range."),
      cat("paper", paper, paperNote),
      cat("owner", owner, owner.length ? null : "No closed owner-recorded positions in range."),
      cat("verified", verified, "No broker-verified fills: broker reconciliation arrives with XAlgo (XI.23) and live execution is disabled."),
    ],
    forwardCounts: { triggered: fwdTriggered, neverTriggered: fwdNever }, forwardOpen, forwardUnavailable,
    directional: { sample: dir.length, hits: dir.filter((d) => d.hit).length, byAsset: [...byAsset].map(([asset, x]) => ({ asset, ...x })) },
    breakdowns: { strategy: breakdown(forward, "strategy"), asset: breakdown(forward, "asset"), regime: breakdown(forward, "regime") },
    proposals: proposals(forward).map((p) => ({ ...p, review: reviews[p.id] ?? null })),
    assumptions: [
      `Forward tests: entry on the first session after the recorded date whose range reaches the entry (5 sessions to trigger), stop before target when one session reaches both, gap-through stops at the open, otherwise closed at the last close of the horizon (${Object.entries({ swing: 10, positional: 20, "3m": 63, "12m": 252 }).map(([k, v]) => `${k} ${v}`).join(", ")} sessions).`,
      `Assumed costs ${FORWARD_COSTS.costPctPerSide}% and slippage ${FORWARD_COSTS.slippagePctPerSide}% of price per side.`,
      "Directional accuracy: the underlying's close after the horizon against its close on the research date.",
      "Regime: classified on the underlying's bars before the research date only.",
      "Recorded outcomes are research results, not validated or audited performance, and they stay private.",
    ],
  };
}
