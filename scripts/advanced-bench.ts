/**
 * Advanced-study micro-benchmark (B.70): time of each Milestone 9 bar-based study, the six strategy operands and the
 * six study strategies on 5-minute and daily bars, in Node.
 *
 *   node --experimental-strip-types --no-warnings scripts/advanced-bench.ts [--quick]
 *
 * SYNTHETIC: every bar is built here from a deterministic random walk; nothing is market data. Numbers are
 * single-thread CPU time on this machine only (median of several runs). They say nothing about network, provider
 * latency or production load, and runs on different hardware are not comparable.
 */
import os from "node:os";
import { xframe } from "../lib/xchart-pro/studies/xframe.ts";
import { xreversal } from "../lib/xchart-pro/studies/xreversal.ts";
import { xsmartzones } from "../lib/xchart-pro/studies/xsmartzones.ts";
import { xvtracker } from "../lib/xchart-pro/studies/xvtracker.ts";
import { xeffort } from "../lib/xchart-pro/studies/xeffort.ts";
import { radarFeatures } from "../lib/xchart-pro/studies/xradar.ts";
import { STUDY_INDICATORS, studyBars } from "../lib/xchart-pro/strategy/study-indicators.ts";
import { STUDY_STRATEGIES } from "../lib/xchart-pro/strategy/study-strategies.ts";
import type { StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";

const QUICK = process.argv.includes("--quick");
const RUNS = QUICK ? 3 : 7;
const SIZES = { intraday: QUICK ? 3_000 : 15_000, daily: QUICK ? 750 : 2_500 };

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function series(kind: "intraday" | "daily", n: number): StrategyBars {
  const r = rng(11), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 1000, t = Date.UTC(2024, 0, 1, 3, 45) / 1000, k = 0;
  for (let i = 0; i < n; i++) {
    const o = p * (1 + (r() - 0.5) * 0.002), c = o * (1 + (r() - 0.5) * 0.012 + Math.sin(i / 40) * 0.002);
    b.time.push(t); b.open.push(o); b.high.push(Math.max(o, c) * (1 + r() * 0.004)); b.low.push(Math.min(o, c) * (1 - r() * 0.004)); b.close.push(c);
    b.volume.push(Math.round(1e5 * (0.3 + r() * (r() < 0.05 ? 6 : 1.4))));
    p = c;
    if (kind === "intraday") { k++; if (k === 75) { k = 0; t += 86400 - 74 * 300; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; } else t += 300; }
    else { t += 86400; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; }
  }
  return b;
}

function time(f: () => unknown): number {
  const xs: number[] = [];
  f(); // warm-up run, not counted
  for (let i = 0; i < RUNS; i++) { const t0 = performance.now(); f(); xs.push(performance.now() - t0); }
  xs.sort((a, c) => a - c);
  return xs[xs.length >> 1];
}

const rows: [string, string, number, number][] = [];
for (const kind of ["intraday", "daily"] as const) {
  const b = series(kind, SIZES[kind]), bars = studyBars(b), n = b.close.length;
  const period = kind === "intraday" ? "session" : "week", zp = kind === "intraday" ? "session" : "month";
  const add = (name: string, f: () => unknown) => rows.push([kind, name, n, time(f)]);
  add("XFrame", () => xframe(bars, { period }));
  add("XReversal", () => xreversal(bars, {}, {}));
  add("XSmart Zones", () => xsmartzones(bars, { period: zp }));
  add("XVolume Tracker", () => xvtracker(bars, { period: zp }, { maxPeriods: 100_000 }));
  add("XEffort", () => xeffort(bars));
  add("XMarket Radar (one instrument)", () => radarFeatures("SYN", "Synthetic", bars, { intraday: kind === "intraday" }));
  for (const d of STUDY_INDICATORS) add(`operand ${d.id}`, () => d.compute(b, Object.fromEntries(d.params.map((x) => [x.key, x.default]))));
  for (const s of STUDY_STRATEGIES) {
    const r = resolveStrategy(s);
    if (r.ok) add(`strategy ${s.id}`, () => runStrategy(r.value, b, { intraday: kind === "intraday" }));
  }
}

console.log(`Advanced-study benchmark (SYNTHETIC bars; median of ${RUNS} runs after one warm-up) — Node ${process.version}, ${os.cpus()[0]?.model ?? "unknown CPU"}`);
console.log("| Bars | Calculation | Bars in series | Median ms |");
console.log("|---|---|---:|---:|");
for (const [k, name, n, ms] of rows) console.log(`| ${k === "intraday" ? "5-minute" : "daily"} | ${name} | ${n.toLocaleString("en-IN")} | ${ms.toFixed(1)} |`);
