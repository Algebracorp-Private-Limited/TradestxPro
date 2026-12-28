import "server-only";
/**
 * Server data sources of the XIntelligence orchestrator: the platform's existing market-data access, nothing new.
 * Daily bars, futures and fundamentals come from the database; the option chain comes from the owner's broker
 * session when connected, otherwise from the NSE bhavcopy (`chainFor`); recommendations come from the archive.
 */
import { db } from "../../db";
import { archiveReady, recsForUnderlying } from "../../agent/archive/store";
import { breadthSnapshot } from "../../market/breadth.ts";
import { indexPerformance, perfAnchors, RS_BENCHMARK } from "../../market/indices.ts";
import { SECTORAL_INDICES } from "../../index-groups.ts";
import { getCompany, peersOf } from "../fundamentals/store.ts";
import { dailyBars, eodFutures, resolveInstrument } from "../market-data/data.ts";
import { chainFor } from "../options/server.ts";
import type { ContextSources } from "./context.ts";
import { clampSession } from "../core/freshness.ts";
import { getBars } from "../../chart-data";
import { bucketMinutes } from "../../brokers/time.ts";
import { EOD_FILES_SOURCE } from "../../xchart-pro/signals/ai-context.ts";
import { CalcRouter } from "../../quant/router.ts";
import { patternEvidence } from "../market-scan/patterns.ts";
import { provenance } from "../core/freshness.ts";
import { barCloseTime, completedBars, DERIVED_FROM, isIntraday, sessionDate, type Timeframe } from "./mtf.ts";

const PATTERN_BUDGET_MS = 6000;
import { resolveRequest } from "./resolve.ts";

/** `now` is the research evaluation time: freshness is judged against it, the same clock as the ResearchContext. */
export function serverSources(userId: number, now = new Date()): ContextSources {
  const sqlP = db();
  return {
    async instrument(req) {
      const sql = await sqlP;
      return resolveRequest(req, async (id) => {
        const i = await resolveInstrument(sql, id);
        return i ? { id: i.id, name: i.name, industry: i.industry, foEligible: i.foEligible } : null;
      });
    },
    async dailyBars(series) {
      return dailyBars(await sqlP, series, 400, now);
    },
    async breadth() {
      return breadthSnapshot(await sqlP, {}).catch(() => null);
    },
    async sectorPerformance() {
      const sql = await sqlP;
      const anchors = await perfAnchors(sql);
      if (!anchors) return null;
      const keys = [...SECTORAL_INDICES, RS_BENCHMARK];
      const perf = await indexPerformance(sql, keys, anchors);
      return { asOf: anchors.asOf, benchmark: RS_BENCHMARK, rows: [...perf].map(([key, p]) => ({ key, perf: p })) };
    },
    async chain(underlying) {
      return chainFor(userId, underlying);
    },
    async futures(underlying) {
      return eodFutures(await sqlP, [underlying], now);
    },
    async fundamentals(symbol) {
      return getCompany(await sqlP, symbol).catch(() => null);
    },
    async peers(symbol, industry) {
      const sql = await sqlP;
      const cut = now.getTime() / 1000;
      const rows = await peersOf(sql, symbol, industry).catch(() => []);
      const out = await Promise.all(rows.map(async (x) => {
        const res = await dailyBars(sql, `NSE:${x.symbol}`, 10, now);
        return { symbol: x.symbol, company: x.company, provider: x.provider, priceProvenance: res.provenance, price: res.value.filter((b) => b.t <= cut).at(-1)?.c ?? NaN };
      }));
      return out.filter((x) => Number.isFinite(x.price));
    },
    async frameBars(series, tf) {
      const fetchTf: Timeframe = DERIVED_FROM[tf]?.tf ?? tf;
      const res = await getBars(series, fetchTf, userId).catch((e: Error) => ({ error: e.message }) as const);
      if (!res || "error" in res) return { bars: [], source: null, provenance: null, unavailable: res && "error" in res ? res.error : "no bars for this instrument" };
      // getBars falls back to end-of-day daily bars when no broker serves the frame: that is not the frame asked for.
      if (res.tf !== fetchTf) return { bars: [], source: res.source, provenance: null, unavailable: isIntraday(tf) ? `${tf} bars need a connected broker (only end-of-day files are available)` : `${tf} bars are not available from ${res.source}` };
      const raw = DERIVED_FROM[tf] ? bucketMinutes(res.bars, DERIVED_FROM[tf]!.minutes) : res.bars;
      if (!raw.length) return { bars: [], source: res.source, provenance: null, unavailable: res.notice ?? "the source returned no bars" };
      const eod = res.source === EOD_FILES_SOURCE;
      const lastRaw = raw[raw.length - 1].t;
      const lastClose = Math.min(Math.floor(now.getTime() / 1000), barCloseTime(lastRaw, tf));
      // Daily and higher frames are judged by trading session (a completed Friday bar is current over the weekend),
      // whether they come from the end-of-day files or the broker; intraday broker bars are judged as quotes.
      const bySession = eod || !isIntraday(tf);
      const exchangeTime = !bySession ? lastClose
        : eod && tf === "1D" ? new Date(lastRaw * 1000).toISOString().slice(0, 10)
        : eod ? await sqlP.then((sql) => sql<{ d: Date }[]>`SELECT max(d) AS d FROM candles WHERE series = ${series}`).then((r) => r[0]?.d?.toISOString().slice(0, 10) ?? sessionDate(lastClose))
        : clampSession(sessionDate(lastClose), now);
      const p = provenance({ source: `${res.source} ${tf}`, kind: bySession ? "eod-file" : "broker-quote", exchangeTime, entitlement: eod ? "public-eod" : "user-broker-session", now });
      // An end-of-day weekly or monthly bar is complete only once the period's final session is in the files.
      const done = completedBars(raw, tf, now, eod && (tf === "1W" || tf === "1M") ? String(exchangeTime) : null);
      return { bars: done.bars, source: res.source, provenance: p, unavailable: done.bars.length ? null : "no completed bars yet" };
    },
    async patterns(bars, instrument, tf, publicEod) {
      const router = CalcRouter.fromEnv();
      const timeout = new Promise<{ available: false; reason: string }>((r) => setTimeout(() => r({ available: false, reason: `the pattern engine did not answer within ${PATTERN_BUDGET_MS / 1000} s` }), PATTERN_BUDGET_MS));
      // Only public end-of-day daily bars go to the shared engine cache (keyed as public EOD); broker-session bars and
      // other frames are not cached, so a broker-derived result never reaches public research.
      const cacheAs = tf === "1D" && publicEod ? instrument : undefined;
      return Promise.race([patternEvidence(router, bars, 20, cacheAs, ["forming", "confirmed", "invalidated"]), timeout]).catch((e: Error) => ({ available: false as const, reason: e.message }));
    },
    async recommendations(underlying) {
      const sql = await sqlP;
      if (!(await archiveReady(sql))) return { ready: false, recs: [] };
      const entries = await recsForUnderlying(sql, userId, underlying, 50);
      return {
        ready: true,
        recs: entries.map((e) => ({ id: e.rec.id, instrument: e.rec.instrument, action: e.rec.action, researchDate: e.rec.researchDate, status: e.d.status, latestKind: e.d.latestKind, latestAt: e.d.latestAt })),
      };
    },
  };
}
