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
import { getCompany } from "../fundamentals/store.ts";
import { dailyBars, eodFutures, resolveInstrument } from "../market-data/data.ts";
import { chainFor } from "../options/server.ts";
import type { ContextSources } from "./context.ts";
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
