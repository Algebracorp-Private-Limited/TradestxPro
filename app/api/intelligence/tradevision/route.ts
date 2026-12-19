import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { recordAnalysis } from "@/lib/intelligence/audit/store";
import { analyzeEquity, type Horizon } from "@/lib/intelligence/equity/setup";
import { requireFlag, symbolParam, rateLimit } from "@/lib/intelligence/http";
import { dailyBars, resolveInstrument } from "@/lib/intelligence/market-data/data";
import { HORIZONS } from "@/lib/intelligence/market-scan/config";
import { gate, presentQuant, RESTRICTED_NOTICE } from "@/lib/intelligence/present";
import { intelligenceAI, intelligenceConsensus } from "@/lib/intelligence/server";
import { consensusRoster } from "@/lib/intelligence/ai-providers/consensus";
import { providerStatus } from "@/lib/intelligence/ai-providers/config";
import { chartConsensus, type ChartConsensus } from "@/lib/intelligence/tradevision/consensus";
import { acceptAnnotation, annotateChart, annotationFacts } from "@/lib/intelligence/tradevision/annotate";
import { validateChartSpec } from "@/lib/intelligence/tradevision/spec";
import { buildEquitySpec } from "@/lib/intelligence/tradevision/zones";
import { listIndicators } from "@/lib/xchart-sdk/indicators/index";
import { equityQuantEvidence } from "@/lib/intelligence/equity/quant-evidence";
import { patternElements, quantAnalytics } from "@/lib/intelligence/tradevision/quant-elements";
import { router } from "@/lib/quant/router";
import { parseSignalIds, signalFacts } from "@/lib/xchart-pro/signals/ai-context";
import { getBars } from "@/lib/chart-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * TradeVision chart for one NSE stock: daily bars plus a validated chart spec (levels, zones, plan) from
 * the deterministic engines, and optionally an AI annotation layer (one request per explicit user
 * action, cached by the AI client; never on hover). `consensus=1` (B.29) asks every configured provider for an
 * independent reading of the same validated spec; readings are compared, never merged.
 */
export const GET = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("tradevision", user.id);
  if (limited) return limited;
  const off = await requireFlag("MARKET_ANALYTICS");
  if (off) return off;
  const p = new URL(req.url).searchParams;
  const symbol = symbolParam(p.get("symbol"));
  if (!symbol) return fail("symbol is required");
  const horizon = (HORIZONS as string[]).includes(p.get("horizon") ?? "") ? (p.get("horizon") as Horizon) : "swing";
  const sql = await db();
  const inst = await resolveInstrument(sql, `NSE:${symbol}`);
  if (!inst) return fail("Unknown NSE equity.", 404);
  const bars = await dailyBars(sql, `NSE:${symbol}`, 400);
  const b = bars.value;
  if (b.length < 30) return json({ ok: true, symbol, bars: b, spec: null, insufficient: ["at least 30 daily bars"], provenance: bars.provenance });
  const g = gate();
  const setup = g.research ? analyzeEquity({ symbol, name: inst.name, sector: inst.industry, bars: b, provenance: bars.provenance, horizon, constraints: { capital: 500_000, maxRiskPerTrade: 5_000, maxCapitalPerTrade: 100_000, minRewardRisk: 1.5, minLiquidity: 0 } }) : null;
  const raw = buildEquitySpec(symbol, b.slice(-300), setup);
  // Contract 1.1 (4.1A.4.7): engine pattern overlays and analytics panels, with provenance; unavailable items listed.
  // Pattern levels are plan levels: withheld before they become chart elements when actionable output is off.
  const quant = presentQuant(await equityQuantEvidence(router(), `NSE:${symbol}`, b, []), g);
  const shownTimes = b.slice(-300).map((x) => x.t);
  const withQuant = { ...raw, elements: [...raw.elements, ...patternElements(quant, shownTimes)], analytics: quantAnalytics(quant, setup && setup.regime ? setup.regime : null) };
  const indicatorIds = listIndicators().map((d) => d.id);
  // The engine spec goes through the same validator as AI output.
  const { spec, issues } = validateChartSpec(withQuant, { window: raw.window, indicatorIds });
  const notices: string[] = [];
  if (!g.actionable) {
    const before = spec.elements.length;
    spec.elements = spec.elements.filter((e) => !e.id.startsWith("plan-"));
    if (spec.elements.length < before) notices.push(RESTRICTED_NOTICE);
  }
  // S.07 (B.28–B.29): the chart's enabled XIndicator Signals, evaluated here on the series an end-of-day chart shows
  // (getBars without a user: the stored candles, cleaned, up to 2,500), so warm-up and multi-timeframe grouping match
  // the chart's markers. The browser sends rule ids only, and only from an end-of-day chart.
  const signalIds = g.research ? parseSignalIds(p.get("signals")) : [];
  const chartSignals = signalIds.length ? signalFacts(signalIds, (await getBars(`NSE:${symbol}`, "1D"))?.bars ?? []) : null;
  const extra = { setupStatus: setup?.status ?? null, ...(chartSignals ? { chartSignals } : {}) };
  let annotation = null;
  let promptUsed: { id: string; version: string } | undefined;
  if (p.get("annotate") === "1" && g.research) {
    const lim = await rateLimit("annotate", user.id);
    if (lim) return lim;
    const r = await annotateChart(intelligenceAI(), spec, user.id, extra);
    const acc = acceptAnnotation(r.value, spec, annotationFacts(spec, extra), indicatorIds);
    annotation = { ...acc, source: r.source, model: r.model, prompt: `${r.promptId}@${r.promptVersion}`, fallbackReason: r.fallbackReason ?? null };
    promptUsed = { id: r.promptId, version: r.promptVersion };
  }
  let consensus: (ChartConsensus & { roster: ReturnType<typeof consensusRoster> }) | null = null;
  if (p.get("consensus") === "1" && g.research) {
    const lim = await rateLimit("consensus", user.id);
    if (lim) return lim;
    const roster = consensusRoster(providerStatus());
    const c = await chartConsensus(intelligenceConsensus(), spec, user.id, extra, p.get("fresh") === "1");
    consensus = { ...c, roster };
    promptUsed ??= { id: c.promptId, version: c.promptVersion };
  }
  await recordAnalysis(sql, { userId: user.id, kind: "tradevision", target: `NSE:${symbol}`, versions: { engine: "tradevision.spec", engineVersion: "1", dataVersion: bars.provenance.exchangeTime ?? "none", promptId: promptUsed?.id, promptVersion: promptUsed?.version }, input: { horizon, provenance: bars.provenance, signals: chartSignals?.rules.map((r) => r.ruleId) ?? [] }, output: { elements: spec.elements.length, issues, annotation, consensus: consensus ? { snapshotHash: consensus.snapshotHash, prompt: `${consensus.promptId}@${consensus.promptVersion}`, reading: consensus.reading, members: consensus.members.map((m) => ({ provider: m.provider, model: m.model, status: m.status, reading: m.reading, reason: m.reason, drawings: m.drawings.length, rejected: m.rejected.length })) } : null } }).catch(() => null);
  return json({ ok: true, symbol, name: inst.name, bars: b.slice(-300), spec, specIssues: issues, annotation, consensus, consensusAllowed: g.research, chartSignals, setupStatus: setup?.status ?? null, notices, provenance: bars.provenance });
});
