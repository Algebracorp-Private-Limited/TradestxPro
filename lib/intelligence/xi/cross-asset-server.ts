import "server-only";
/**
 * XI.14 cross-asset intelligence on the server (owner-only, research only). Loads the series each relationship
 * needs through the shared XI.04 sources (NSE daily bars, sector performance, futures, chain analytics) and the
 * Delta Exchange public candles, then computes the relationships in `cross-asset.ts`. Missing series are reported.
 */
import { db } from "../../db";
import { deltaCandles } from "../../delta";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";
import { provenance } from "../core/freshness.ts";
import type { Provenance } from "../core/types.ts";
import type { Bar } from "../market-data/data.ts";
import { ResearchContext, MARKET_SERIES, VIX_SERIES } from "./context.ts";
import { crossAsset, type CrossBrief, type CrossInput, type Member, BASKET_MAX } from "./cross-asset.ts";
import { contractRows, rollover } from "./futures-positioning.ts";
import { serverSources } from "./sources.ts";

export type { CrossBrief };

const VOLUME_SECTORS = ["NIFTY BANK", "NIFTY IT"];

export async function crossAssetIntelligence(userId: number, focusSymbol: string, basket: string[], now = new Date()): Promise<CrossBrief> {
  const sql = await db();
  const src = serverSources(userId, now);
  const soft = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const prov: Provenance[] = [];
  const bars = async (series: string): Promise<Bar[]> => {
    const b = await soft(src.dailyBars(series));
    if (b?.provenance && !prov.some((p) => p.source === b.provenance.source && p.exchangeTime === b.provenance.exchangeTime)) prov.push(b.provenance);
    return b?.value ?? [];
  };

  // Focus instrument: the shared research context gives the regime, futures and chain once.
  const sym = focusSymbol.trim().toUpperCase() || "NIFTY";
  const ctx = new ResearchContext({ symbol: sym, assetClass: UNDERLYING_INDEX[sym] ? "index" : "equity" }, src, now);
  const inst = await soft(ctx.instrument());
  let focus: CrossInput["focus"] = null;
  let atmIvPct: number | null = null;
  if (inst?.series) {
    const [reg, fut, ca] = await Promise.all([soft(ctx.regime(inst.series)), inst.underlying ? soft(ctx.futures()) : null, inst.underlying ? soft(ctx.chainAnalytics()) : null]);
    const regime = reg && "primary" in reg ? reg : null;
    const rows = fut?.value ?? [];
    const agg = inst.underlying && rows.length ? rollover(contractRows(inst.underlying, rows, ca?.spot ?? null, now.toISOString().slice(0, 10))).aggregate : null;
    focus = {
      symbol: inst.symbol, regime: regime?.primary ?? null, direction: regime ? regime.direction : null,
      futures: agg && agg.label !== "no change" ? { label: agg.label, lean: agg.lean } : null,
      options: ca ? { ceOiChange: ca.totals.ceOiChange, peOiChange: ca.totals.peOiChange, pcrOi: ca.totals.pcrOi } : null,
    };
    if (inst.underlying === "NIFTY" && ca?.expectedMove.atmIv) atmIvPct = ca.expectedMove.atmIv * 100;
    for (const p of ctx.provenance()) if (!prov.includes(p)) prov.push(p);
  }
  if (atmIvPct === null) {
    const nctx = new ResearchContext({ symbol: "NIFTY", assetClass: "index" }, src, now);
    const ca = await soft(nctx.chainAnalytics());
    if (ca?.expectedMove.atmIv) atmIvPct = ca.expectedMove.atmIv * 100;
  }

  const members = async (key: string): Promise<Member[]> => {
    const rows = await sql<{ symbol: string; industry: string | null }[]>`SELECT symbol, industry FROM index_constituents WHERE index_key = ${key} ORDER BY symbol LIMIT 30`.catch(() => []);
    return Promise.all(rows.map(async (r) => ({ symbol: r.symbol, industry: r.industry, bars: (await soft(src.dailyBars(`NSE:${r.symbol}`)))?.value ?? [] })));
  };
  const [nifty, vix, bankIdx, sectors, btcRaw, ...vol] = await Promise.all([
    bars(MARKET_SERIES), bars(VIX_SERIES), bars("NSEIDX:NIFTY BANK"), soft(src.sectorPerformance()),
    soft(deltaCandles("BTCUSD", "1d", 400)), ...VOLUME_SECTORS.map(members),
  ]);
  const btc = btcRaw ? btcRaw.filter((b) => b.t + 86400 <= now.getTime() / 1000) : null;
  if (btc?.length) prov.push(provenance({ source: "delta-exchange 1D", kind: "snapshot", exchangeTime: new Date((btc.at(-1)!.t + 86400) * 1000).toISOString(), entitlement: "public-api", now, maxAgeSeconds: 2 * 86400 }));

  // Portfolio: the basket given, else the owner's open stock positions and option underlyings.
  let held: { symbol: string; weight: number | null }[] = basket.map((s) => ({ symbol: s, weight: null }));
  if (!held.length) {
    const st = await sql<{ symbol: string; v: number }[]>`SELECT symbol, sum(qty * entry_price)::float8 AS v FROM agent_stock_positions WHERE user_id = ${userId} AND status = 'OPEN' GROUP BY symbol`.catch(() => []);
    const op = await sql<{ symbol: string }[]>`SELECT DISTINCT symbol FROM agent_positions WHERE user_id = ${userId} AND status = 'OPEN'`.catch(() => []);
    held = [...st.map((r) => ({ symbol: r.symbol, weight: r.v })), ...op.filter((o) => !st.some((s) => s.symbol === o.symbol)).map((o) => ({ symbol: o.symbol, weight: null }))];
  }
  const ind = held.length ? await sql<{ symbol: string; industry: string | null }[]>`SELECT DISTINCT ON (symbol) symbol, industry FROM index_constituents WHERE symbol IN ${sql(held.map((h) => h.symbol))} ORDER BY symbol, (index_key = 'NIFTY 500') DESC`.catch(() => []) : [];
  const portfolio: Member[] = await Promise.all(held.slice(0, BASKET_MAX).map(async (h) => {
    const idx = UNDERLYING_INDEX[h.symbol];
    return { symbol: h.symbol, weight: h.weight, industry: idx ? "Index" : ind.find((x) => x.symbol === h.symbol)?.industry ?? null, bars: (await soft(src.dailyBars(idx ? `NSEIDX:${idx}` : `NSE:${h.symbol}`)))?.value ?? [] };
  }));

  return crossAsset({
    focus, nifty, vix, atmIvPct,
    bank: { index: bankIdx, members: vol[0] ?? [] },
    sectors: sectors ? { benchmark: sectors.benchmark, asOf: sectors.asOf, rows: sectors.rows.map((r) => ({ key: r.key, w1: r.perf["1w"], m1: r.perf["1m"] })) } : null,
    sectorVolume: VOLUME_SECTORS.map((key, i) => ({ key, members: vol[i] ?? [] })).filter((x) => x.members.length),
    btc, portfolio, provenance: prov,
  }, now);
}
