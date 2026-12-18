/**
 * Advanced-study strategies (B.69). Six declarative strategies on the B.19 engine whose entries read the original
 * TradestXPro studies through `study-indicators.ts`: XFrame acceptance, XReversal confirmation, XMarket Radar
 * pressure, XEffort absorption proxy, XSmart Zones tests and XVolume Tracker tests. Each is an original TradestXPro
 * rule set written for this package; none reproduces a third-party strategy.
 *
 * They run on ordinary chart bars (OHLCV with volume), so they sit in the main strategy registry: the Strategies menu,
 * the chart signals, the tester, the optimiser, walk-forward, comparison and "Copy and edit" in the builder all work
 * on them unchanged. Execution and causality are the engine's (rules at a bar's close, fills at the next open), and
 * the study operands publish only what each study knows at that bar (tested on prefixes).
 *
 * Study scores used as filters (zone strength, reversal groups) are documented ranks, not probabilities. Backtest
 * results describe the loaded sample; they are not forecasts.
 */
import type { IndicatorRef, Num, ParamDef, StrategySpec, TCondition, TOperand } from "./spec.ts";

export const STUDY_STRATEGY_VERSION = "xstudy-strategies-1";

type Op = TOperand;
const P = (key: string) => ({ param: key });
const I = (id: string, output: string, params?: Record<string, Num>): Op => ({ kind: "indicator", id, output, ...(params ? { params } : {}) });
const K = (v: Num): Op => ({ kind: "const", value: v });
const c = (op: "gt" | "gte" | "lt" | "lte" | "crossesAbove" | "crossesBelow") => (a: Op, b: Op): TCondition => ({ op, left: a, right: b });
const gt = c("gt"), gte = c("gte"), lt = c("lt"), lte = c("lte"), xa = c("crossesAbove"), xb = c("crossesBelow");
const and = (...args: TCondition[]): TCondition => ({ op: "and", args });
const prm = (key: string, label: string, def: number, min: number, max: number, integer = true): ParamDef => ({ key, label, default: def, min, max, integer });
const ref = (id: string, output: string, params?: Record<string, Num>): IndicatorRef => ({ id, output, ...(params ? { params } : {}) });
const close: Op = { kind: "field", field: "close" };
const yes = (op: Op) => gt(op, K(0.5));
const S = (id: string, name: string, description: string, rest: Omit<StrategySpec, "id" | "name" | "category" | "description" | "version" | "origin">): StrategySpec =>
  ({ id, name, category: "Advanced Studies", description, version: 1, origin: "B.69 advanced-study strategies (original)", ...rest });

export const STUDY_STRATEGIES: StrategySpec[] = [
  S("xs-frame-acceptance", "XFrame value-area acceptance",
    "Frames each session (intraday) or week (daily) against the previous one's value area. Long once price is accepted above the previous VAH (consecutive closes beyond it) after opening in or above value; short on the mirror below VAL. Stop at the previous POC, R-multiple target, time exit.", {
      direction: "both",
      params: [prm("acceptBars", "Acceptance (closes beyond)", 2, 1, 10), prm("target", "Target (R)", 2, 0.5, 6, false), prm("hold", "Time exit (bars)", 24, 1, 500)],
      entryLong: and(xa(I("xs_frame", "acceptAbove", { acceptBars: P("acceptBars") }), K(0.5)), gte(I("xs_frame", "openLoc", { acceptBars: P("acceptBars") }), K(0))),
      entryShort: and(xa(I("xs_frame", "acceptBelow", { acceptBars: P("acceptBars") }), K(0.5)), lte(I("xs_frame", "openLoc", { acceptBars: P("acceptBars") }), K(0))),
      stop: { kind: "level", long: ref("xs_frame", "prevPoc", { acceptBars: P("acceptBars") }), short: ref("xs_frame", "prevPoc", { acceptBars: P("acceptBars") }) },
      target: { kind: "rMultiple", value: P("target") }, timeExitBars: P("hold"),
    }),
  S("xs-reversal-confirmed", "XReversal confirmed reversal",
    "Long when an XReversal bottom is confirmed (a close beyond its trigger after at least the minimum number of independent evidence groups agreed); short when a top is confirmed. Stop beyond the formation extreme, R-multiple target, time exit.", {
      direction: "both",
      params: [prm("minGroups", "Evidence groups (min)", 2, 1, 6), prm("confirmBars", "Confirm within (bars)", 5, 1, 20), prm("target", "Target (R)", 2, 0.5, 6, false), prm("hold", "Time exit (bars)", 20, 1, 500)],
      entryLong: yes(I("xs_reversal", "bottomConfirmed", { minGroups: P("minGroups"), confirmBars: P("confirmBars") })),
      entryShort: yes(I("xs_reversal", "topConfirmed", { minGroups: P("minGroups"), confirmBars: P("confirmBars") })),
      stop: { kind: "level", long: ref("xs_reversal", "extreme", { minGroups: P("minGroups"), confirmBars: P("confirmBars") }), short: ref("xs_reversal", "extreme", { minGroups: P("minGroups"), confirmBars: P("confirmBars") }) },
      target: { kind: "rMultiple", value: P("target") }, timeExitBars: P("hold"),
    }),
  S("xs-radar-pressure", "XMarket Radar pressure shift",
    "Long when buying pressure (close-location-weighted volume) crosses above selling pressure on abnormally high volume; short on the mirror. Exit when pressure crosses back. ATR stop.", {
      direction: "both",
      params: [prm("window", "Pressure window (bars)", 20, 5, 100), prm("z", "Abnormal volume (robust z)", 2, 0, 6, false), prm("atrMult", "Stop (ATR)", 2, 0.5, 6, false)],
      entryLong: and(xa(I("xs_radar", "buy", { window: P("window") }), I("xs_radar", "sell", { window: P("window") })), gt(I("xs_radar", "abnormal", { window: P("window") }), K(P("z")))),
      entryShort: and(xa(I("xs_radar", "sell", { window: P("window") }), I("xs_radar", "buy", { window: P("window") })), gt(I("xs_radar", "abnormal", { window: P("window") }), K(P("z")))),
      exitLong: xb(I("xs_radar", "buy", { window: P("window") }), I("xs_radar", "sell", { window: P("window") })),
      exitShort: xb(I("xs_radar", "sell", { window: P("window") }), I("xs_radar", "buy", { window: P("window") })),
      stop: { kind: "atr", mult: P("atrMult"), length: 14 },
    }),
  S("xs-effort-absorption", "XEffort absorption proxy",
    "Long after an XEffort absorption proxy (top-decile volume on a narrow bar) that closes in the upper part of its range; short when it closes in the lower part. Labelled OHLCV proxy, not observed absorption. ATR stop, short time exit.", {
      direction: "both",
      params: [prm("lookback", "History (bars)", 50, 20, 300), prm("closeHi", "Long: close location ≥", 0.7, 0.5, 1, false), prm("closeLo", "Short: close location ≤", 0.3, 0, 0.5, false), prm("atrMult", "Stop (ATR)", 1.5, 0.5, 5, false), prm("hold", "Time exit (bars)", 10, 1, 200)],
      entryLong: and(yes(I("xs_effort", "proxy", { lookback: P("lookback") })), gte(I("xs_effort", "proxyClose", { lookback: P("lookback") }), K(P("closeHi")))),
      entryShort: and(yes(I("xs_effort", "proxy", { lookback: P("lookback") })), lte(I("xs_effort", "proxyClose", { lookback: P("lookback") }), K(P("closeLo")))),
      stop: { kind: "atr", mult: P("atrMult"), length: 14 }, timeExitBars: P("hold"),
    }),
  S("xs-smart-zone-bounce", "XSmart Zones bounce",
    "Long when price returns to an active XSmart zone from above and closes back above it, if the zone's strength rank is at least the minimum; short on the mirror at a zone tested from below. Stop on the far side of the zone, R-multiple target, time exit.", {
      direction: "both",
      params: [prm("minScore", "Zone strength (min rank)", 29, 0, 100), prm("target", "Target (R)", 2, 0.5, 6, false), prm("hold", "Time exit (bars)", 20, 1, 500)],
      entryLong: and(yes(I("xs_zones", "supportTest")), gte(I("xs_zones", "score"), K(P("minScore"))), gt(close, I("xs_zones", "hi"))),
      entryShort: and(yes(I("xs_zones", "resistanceTest")), gte(I("xs_zones", "score"), K(P("minScore"))), lt(close, I("xs_zones", "lo"))),
      stop: { kind: "level", long: ref("xs_zones", "lo"), short: ref("xs_zones", "hi") },
      target: { kind: "rMultiple", value: P("target") }, timeExitBars: P("hold"),
    }),
  S("xs-volume-zone-bounce", "XVolume Tracker zone bounce",
    "Long when price returns to a confirmed XVolume Tracker zone (a persistent high-volume cluster) from above and closes back above it; short on the mirror. Requires at least the minimum number of clusters known. Stop on the far side of the zone, R-multiple target, time exit.", {
      direction: "both",
      params: [prm("minClusters", "Clusters (min)", 2, 2, 10), prm("target", "Target (R)", 2, 0.5, 6, false), prm("hold", "Time exit (bars)", 20, 1, 500)],
      entryLong: and(yes(I("xs_vzones", "supportTest")), gte(I("xs_vzones", "clusters"), K(P("minClusters"))), gt(close, I("xs_vzones", "hi"))),
      entryShort: and(yes(I("xs_vzones", "resistanceTest")), gte(I("xs_vzones", "clusters"), K(P("minClusters"))), lt(close, I("xs_vzones", "lo"))),
      stop: { kind: "level", long: ref("xs_vzones", "lo"), short: ref("xs_vzones", "hi") },
      target: { kind: "rMultiple", value: P("target") }, timeExitBars: P("hold"),
    }),
];
