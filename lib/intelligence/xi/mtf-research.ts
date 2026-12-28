/**
 * XI.06 multi-timeframe technical research for one instrument and horizon, on a ResearchContext (research only).
 * `mtf-server.ts` builds the server context; the XI.04 Technical agent runs it on the orchestrator's context.
 *
 * One XI.04 ResearchContext loads each timeframe once (broker intraday when a session is connected, otherwise the
 * NSE end-of-day daily / weekly / monthly bars), the option chain, futures, breadth and fundamentals; the pure
 * module `mtf.ts` reads the frames; the master verification checks every source loaded.
 */
import type { ResearchContext } from "./context.ts";
import { verify } from "./master.ts";
import { analyzeFrame, breadthLean, combineProfile, PROFILES, type ExternalVote, type FrameResult, type Horizon, type MtfResult, type Profile } from "./mtf.ts";
import type { Provenance } from "../core/types.ts";
import type { Bar } from "../market-data/data.ts";
import type { AssetClass } from "./types.ts";

/** Broad indices whose market breadth is the index's own backdrop. */
const BREADTH_INDICES = new Set(["NIFTY 50", "NIFTY 500", "NIFTY NEXT 50", "NIFTY 100", "NIFTY 200"]);

export type PatternRow = { pattern: string; direction: string; status: "developing" | "confirmed" | "failed"; detected: string; confirmation: unknown; invalidation: unknown; target: unknown };

export type TechnicalBrief = MtfResult & {
  instrument: { symbol: string; name: string; assetClass: AssetClass; series: string } | null;
  generatedAt: string;
  patterns: { available: true; rows: PatternRow[]; note: string } | { available: false; reason: string };
  fundamentals: { available: boolean; note: string } | null;
  verification: { blocking: string[]; warnings: string[] };
  provenance: Provenance[];
  durationMs: number;
};

const STATUS: Record<string, PatternRow["status"]> = { forming: "developing", confirmed: "confirmed", invalidated: "failed" };

export async function profileResearch(ctx: ResearchContext, horizon: Horizon, now: Date, custom?: Profile): Promise<TechnicalBrief> {
  const t0 = Date.now();
  const profile = custom ?? PROFILES[horizon];
  const inst = await ctx.instrument();

  const frames: FrameResult[] = await Promise.all(profile.frames.map(async ({ tf, role }) => {
    const f = await ctx.frame(tf).catch((e: Error) => ({ bars: [], source: null, provenance: null, unavailable: `the bar source failed: ${e.message}` }));
    if (f.unavailable || !f.bars.length) return { tf, role, source: f.source, analysis: null, unavailable: f.unavailable ?? "no bars" };
    const a = analyzeFrame(f.bars, tf);
    return "insufficient" in a ? { tf, role, source: f.source, analysis: null, unavailable: a.insufficient } : { tf, role, source: f.source, analysis: a, unavailable: null };
  }));
  const exec = frames.find((f) => f.role === "execution")!;
  const execFrame = exec.analysis ? await ctx.frame(exec.tf).catch(() => null) : null;
  const execBars: Bar[] = execFrame?.bars ?? [];
  const publicEod = execFrame?.provenance?.entitlement === "public-eod";

  // Optional inputs fail soft: a failing futures, chain, breadth or pattern source never stops the frames' research.
  const soft = <T,>(p: Promise<T>, onError: T) => p.catch(() => onError);
  const [pat, breadth, futures, chainA, fund] = await Promise.all([
    execBars.length ? soft(ctx.patterns(exec.tf, execBars, publicEod), { available: false as const, reason: "the pattern source failed" }) : Promise.resolve({ available: false as const, reason: "the execution timeframe has no bars" }),
    inst?.assetClass === "index" && BREADTH_INDICES.has(inst.symbol) ? soft(ctx.breadth(), null) : Promise.resolve(null),
    inst?.underlying ? soft(ctx.futures(), null) : Promise.resolve(null),
    inst?.underlying ? soft(ctx.chainAnalytics(), null) : Promise.resolve(null),
    profile.fundamentals ? soft(ctx.fundamentals(), null) : Promise.resolve(null),
  ]);

  const external: ExternalVote[] = [];
  // Patterns: confirmed patterns vote by direction; developing and failed ones are listed, not counted.
  let patterns: TechnicalBrief["patterns"];
  if (pat.available) {
    const rows: PatternRow[] = pat.recent.map((d) => ({ pattern: d.pattern, direction: d.direction, status: STATUS[d.status] ?? "developing", detected: d.date, confirmation: d.confirmationLevel, invalidation: d.invalidationLevel, target: d.target }));
    const conf = rows.filter((r) => r.status === "confirmed");
    const bull = conf.filter((r) => /bull/i.test(r.direction)), bear = conf.filter((r) => /bear/i.test(r.direction));
    const line = (r: PatternRow) => `${r.pattern} (${r.status}, ${r.detected})`;
    external.push({ group: "patterns", lean: bull.length > bear.length ? "bullish" : bear.length > bull.length ? "bearish" : "neutral", supporting: (bull.length >= bear.length ? bull : bear).map(line), contradicting: (bull.length >= bear.length ? bear : bull).map(line), note: `${conf.length} confirmed of ${rows.length} recent detections on ${exec.tf}; developing and failed patterns do not vote.` });
    patterns = { available: true, rows, note: pat.note };
  } else {
    external.push({ group: "patterns", lean: null, supporting: [], contradicting: [], note: `Not evaluated: ${pat.reason.replace(/\.$/, "")}.` });
    patterns = { available: false, reason: pat.reason };
  }
  // Breadth: the backdrop of a broad index only.
  if (breadth?.asOf) {
    const k = breadth.counts, { lean, ratio } = breadthLean(k.advances, k.declines);
    external.push({ group: "breadth", lean, supporting: lean === null || lean === "neutral" ? [] : [`Advance / decline ${k.advances} / ${k.declines} on ${breadth.asOf}`], contradicting: [], note: lean === null ? `No advances or declines on ${breadth.asOf}.` : `A/D ratio ${ratio === null ? `${k.advances} / 0` : ratio.toFixed(2)} (1.2 / 0.8 thresholds), session ${breadth.asOf}.` });
  } else external.push({ group: "breadth", lean: null, supporting: [], contradicting: [], note: inst?.assetClass === "index" ? "No breadth snapshot for this index." : "Market breadth is a market-wide measure; it is not a vote for a single instrument." });
  // Derivatives: context only.
  const fut = futures?.value.filter((r) => r.inst === (inst?.assetClass === "index" ? "IDF" : "STF")).sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
  const dLines: string[] = [];
  if (fut) {
    const basis = fut.underlyingPx ? fut.close - fut.underlyingPx : null;
    const dp = fut.prevClose ? fut.close - fut.prevClose : null;
    const build = dp === null || !fut.oiChange ? "—" : dp > 0 && fut.oiChange > 0 ? "long build-up" : dp < 0 && fut.oiChange > 0 ? "short build-up" : dp > 0 ? "short covering" : "long unwinding";
    dLines.push(`Near futures ${fut.expiry}: ${fut.close.toLocaleString("en-IN")}${basis === null ? "" : `, basis ${basis.toFixed(2)}`}; OI ${fut.oi.toLocaleString("en-IN")} (${fut.oiChange >= 0 ? "+" : ""}${fut.oiChange.toLocaleString("en-IN")}); price-OI reading: ${build} (${fut.d}).`);
  }
  if (chainA) dLines.push(`Option chain ${chainA.expiry}: PCR (OI) ${chainA.totals.pcrOi ?? "—"}, PCR (volume) ${chainA.totals.pcrVolume ?? "—"}.`);
  external.push({ group: "derivatives", lean: dLines.length ? "neutral" : null, supporting: dLines, contradicting: [], note: dLines.length ? "" : inst?.underlying ? "No futures or chain data for this session." : "Not an F&O underlying." });

  const result = combineProfile(profile, frames, external);
  const fundamentals = profile.fundamentals
    ? fund ? { available: true, note: `Stored fundamentals for ${inst?.symbol}: the Investment AI page runs the quality, valuation and DCF analysis.` } : { available: false, note: inst?.assetClass === "equity" ? "No stored fundamentals for this company; fundamental research is unavailable." : "Fundamental research applies to companies, not to indices or derivatives." }
    : null;
  const prov = ctx.provenance();
  const v = verify([], prov);
  // Stale, synthetic or invalid data never qualifies a direction: the readings stay visible, the verdict is withheld.
  if (v.blocking.length && result.qualification.status === "qualified") {
    result.qualification = { ...result.qualification, status: "not-qualified", direction: null, unmet: [`Verification blocks the data: ${v.blocking.join(" ")}`, ...result.qualification.unmet], summary: `Not qualified: the groups lean ${result.qualification.direction}, but verification blocks the data (${v.blocking.length} issue${v.blocking.length === 1 ? "" : "s"}).` };
  }
  return {
    ...result,
    instrument: inst ? { symbol: inst.symbol, name: inst.name, assetClass: inst.assetClass, series: inst.series } : null,
    generatedAt: now.toISOString(), patterns, fundamentals, verification: { blocking: v.blocking, warnings: v.warnings }, provenance: prov, durationMs: Date.now() - t0,
  };
}
