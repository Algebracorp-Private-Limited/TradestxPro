/**
 * XFlow (XA.06c): order flow from the owner's recorded broker feed, and plain bar-volume facts otherwise.
 *
 * Order flow comes only from recorded feed minutes (lib/xchart-pro/microstructure/tick-flow.ts: each cell is
 * [price, bid-side (seller-aggressor) volume, ask-side (buyer-aggressor) volume, unknown-side volume]). Volume whose
 * side the feed did not show stays "unknown" and is never split; coverage = sided / total is shown with every figure.
 * When no recorded minutes cover the chart, no order-flow figure is produced: nothing is simulated or inferred from
 * candles. The bar-volume section uses each bar's actual volume only (relative volume, volume on up and down closes,
 * the busiest close-price zone) and is labelled as not order flow.
 */
import type { FlowMinute } from "../../xchart-pro/microstructure/tick-flow.ts";
import type { FlowInput } from "./envelope.ts";
import { day, empty, meta, num, pct, type ModuleInput, type ModuleOutput, type Observation, type Table } from "./envelope.ts";

export const XFLOW_VERSION = "xflow-1";
export const XFL_DEFAULTS = { lookback: 20, minCoverage: 0.5 };
export type XFLParams = typeof XFL_DEFAULTS;
export const XFL_MIN_BARS = 60;

export type { FlowInput };

const LIMITATIONS = [
  "Order flow is shown only from recorded broker feed updates; volume whose side the feed did not show stays unknown and is never split.",
  "A feed sends quote updates, not every trade: coverage (sided volume / total volume) is shown with each figure.",
  "Bar-volume figures use each bar's total volume only; they are not order flow and say nothing about who traded.",
  "Delta and cumulative delta describe the past; a divergence is an observation, not a signal to trade.",
];

type BarFlow = { t: number; buy: number; sell: number; unknown: number; total: number; delta: number; coverage: number; minutes: number };

/** Recorded minutes aggregated into the chart's completed bars (each minute goes to the last bar starting at or before it). */
export function flowByBar(bars: readonly { t: number }[], minutes: readonly FlowMinute[], barSeconds: number): BarFlow[] {
  if (!bars.length) return [];
  const starts = bars.map((b) => b.t);
  const end = starts[starts.length - 1] + barSeconds;
  const by = new Map<number, BarFlow>();
  for (const m of minutes) {
    if (m.t0 < starts[0] || m.t0 >= end) continue;
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= m.t0) lo = mid; else hi = mid - 1; }
    const t = starts[lo];
    const e = by.get(t) ?? { t, buy: 0, sell: 0, unknown: 0, total: 0, delta: 0, coverage: 0, minutes: 0 };
    for (const [, bid, ask, unk] of m.cells) { e.sell += bid; e.buy += ask; e.unknown += unk; }
    e.minutes++;
    by.set(t, e);
  }
  return [...by.values()].sort((a, b) => a.t - b.t).map((e) => { const total = e.buy + e.sell + e.unknown; return { ...e, total, delta: e.buy - e.sell, coverage: total ? (e.buy + e.sell) / total : 0 }; });
}

const SECONDS: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14_400, "1D": 86_400, "1W": 604_800 };

function barVolumeTables(input: ModuleInput, lookback: number): { tables: Table[]; metrics: { label: string; value: string; note?: string }[]; have: boolean } {
  const b = input.bars.filter((x) => typeof x.v === "number" && x.v! >= 0);
  if (b.length < lookback + 1) return { tables: [], metrics: [], have: false };
  const recent = b.slice(-lookback), prior = b.slice(-lookback - 1, -1);
  const vols = b.slice(-lookback - 1, -1).map((x) => x.v!).sort((x, y) => x - y);
  const med = vols[Math.floor(vols.length / 2)] || 0;
  const lastV = b[b.length - 1].v!;
  let up = 0, down = 0, flat = 0;
  recent.forEach((x, i) => { const pc = (i ? recent[i - 1] : prior[0]).c; if (x.c > pc) up += x.v!; else if (x.c < pc) down += x.v!; else flat += x.v!; });
  const lo = Math.min(...recent.map((x) => x.l)), hi = Math.max(...recent.map((x) => x.h));
  const bins = 10, w = (hi - lo) / bins || 1;
  const hist = Array.from({ length: bins }, () => 0);
  for (const x of recent) hist[Math.min(bins - 1, Math.floor((x.c - lo) / w))] += x.v!;
  const topBin = hist.indexOf(Math.max(...hist));
  return {
    have: true,
    metrics: [
      { label: "Relative volume", value: med ? `${num(lastV / med, 2)}×` : "—", note: `last bar vs the median of the previous ${lookback}` },
      { label: `Volume on up closes (${lookback})`, value: pct(up / (up + down + flat || 1)), note: `down closes ${pct(down / (up + down + flat || 1))}` },
    ],
    tables: [{
      title: `Bar volume (last ${lookback} bars) — not order flow`,
      head: ["Measure", "Value"],
      rows: [
        ["Volume on bars that closed up", up.toLocaleString("en-IN")],
        ["Volume on bars that closed down", down.toLocaleString("en-IN")],
        ["Busiest close-price zone", `${num(lo + topBin * w)} – ${num(lo + (topBin + 1) * w)} (${pct(hist[topBin] / (hist.reduce((a, x) => a + x, 0) || 1))} of the volume)`],
      ],
      note: "Each bar's whole volume is counted by how the bar closed; this does not say who bought or sold.",
    }],
  };
}

export function runXFlow(input: ModuleInput, params: Partial<XFLParams> = {}): ModuleOutput {
  const o = { ...XFL_DEFAULTS, ...params };
  const lookback = Math.max(5, Math.min(Math.round(o.lookback), 200)), minCoverage = Math.max(0, Math.min(1, Number(o.minCoverage)));
  const p = { lookback, minCoverage };
  const flow = input.flow ?? null;
  const method = `Order flow: recorded feed minutes are summed into the chart's completed bars; buy = ask-side (buyer-aggressor) volume, sell = bid-side volume, delta = buy − sell, cumulative delta from the first recorded bar; unknown-side volume is kept apart and coverage = sided / total. A bar with coverage below ${pct(minCoverage)} is listed but not used for divergences. Bar volume: each bar's total volume over the last ${lookback} bars, by up or down close, and the busiest of 10 close-price bands.`;
  const bv = barVolumeTables(input, lookback);
  const bars = input.bars;
  if (bars.length < XFL_MIN_BARS) return empty(meta(input, "XFlow", XFLOW_VERSION, method, p, "insufficient", LIMITATIONS), "insufficient", `${bars.length} completed bars; XFlow needs at least ${XFL_MIN_BARS}.`);
  const sec = SECONDS[input.timeframe] ?? (bars.length > 1 ? bars[bars.length - 1].t - bars[bars.length - 2].t : 60);
  const fb = flow ? flowByBar(bars, flow.minutes, sec) : [];
  if (!fb.length) {
    const daily = /^(1D|1W|1M)$/.test(input.timeframe);
    const why = daily ? "order flow is recorded per minute, so it is shown on intraday timeframes (1m to 1h); this chart is " + input.timeframe
      : !flow ? "no recorded broker feed is available to this account (only the owner's feed recorder records trades)" : flow.note || "the recorded feed has no minutes in this chart's range";
    const m = meta(input, "XFlow", XFLOW_VERSION, method, p, bv.have ? "historical-only" : "unavailable", [...LIMITATIONS, `No order flow: ${why}.`]);
    return { meta: m, status: bv.have ? "ok" : "unavailable", headline: `No order flow is shown: ${why}. Nothing is simulated from candles; only bar-volume facts are listed.`, metrics: bv.metrics, tables: bv.tables, observations: [], drawings: [] };
  }
  let cvd = 0;
  const rows = fb.map((f) => { cvd += f.delta; return { ...f, cvd }; });
  const idx = new Map(bars.map((b, i) => [b.t, i]));
  const observations: Observation[] = [];
  for (let k = 1; k < rows.length; k++) {
    const r = rows[k], q = rows[k - 1];
    if (r.coverage < minCoverage || q.coverage < minCoverage) continue;
    const i = idx.get(r.t)!, j = idx.get(q.t)!;
    const dp = bars[i].c - bars[j].c;
    if (dp > 0 && r.delta < 0) observations.push({ t: r.t, state: "divergence", text: `Price closed higher (${num(bars[i].c)}) while sellers were the aggressors (delta ${r.delta.toLocaleString("en-IN")}, coverage ${pct(r.coverage)}).` });
    if (dp < 0 && r.delta > 0) observations.push({ t: r.t, state: "divergence", text: `Price closed lower (${num(bars[i].c)}) while buyers were the aggressors (delta +${r.delta.toLocaleString("en-IN")}, coverage ${pct(r.coverage)}).` });
  }
  const last = rows[rows.length - 1];
  const totals = rows.reduce((a, r) => ({ buy: a.buy + r.buy, sell: a.sell + r.sell, unk: a.unk + r.unknown }), { buy: 0, sell: 0, unk: 0 });
  const cov = (totals.buy + totals.sell) / (totals.buy + totals.sell + totals.unk || 1);
  const m = meta(input, "XFlow", XFLOW_VERSION, method, p, "historical-only", [...LIMITATIONS, `Recorded by ${flow!.provider} (${flow!.source}); ${rows.length} bar(s) covered.`]);
  return {
    meta: m, status: "ok",
    headline: `Recorded order flow on ${rows.length} bar(s): cumulative delta ${cvd >= 0 ? "+" : ""}${cvd.toLocaleString("en-IN")} (buyers ${totals.buy.toLocaleString("en-IN")} vs sellers ${totals.sell.toLocaleString("en-IN")}), coverage ${pct(cov)}; ${observations.length} price/delta divergence(s).`,
    metrics: [
      { label: "Cumulative delta", value: `${cvd >= 0 ? "+" : ""}${cvd.toLocaleString("en-IN")}`, note: `from ${day(rows[0].t)}` },
      { label: "Last bar delta", value: `${last.delta >= 0 ? "+" : ""}${last.delta.toLocaleString("en-IN")}`, note: `coverage ${pct(last.coverage)}` },
      { label: "Coverage", value: pct(cov), note: "sided volume / total recorded volume" },
      ...bv.metrics,
    ],
    tables: [
      { title: "Recorded order flow by bar", head: ["Bar", "Buy (ask)", "Sell (bid)", "Unknown", "Delta", "Cum. delta", "Coverage"], rows: rows.slice(-lookback).reverse().map((r) => [new Date(r.t * 1000).toISOString().slice(0, 16).replace("T", " "), r.buy.toLocaleString("en-IN"), r.sell.toLocaleString("en-IN"), r.unknown.toLocaleString("en-IN"), r.delta.toLocaleString("en-IN"), r.cvd.toLocaleString("en-IN"), pct(r.coverage)]), note: "Times are UTC bar starts. Unknown-side volume is never assigned to buyers or sellers." },
      ...bv.tables,
    ],
    observations, drawings: [],
  };
}
