/**
 * XCycle (XA.06b): the dominant cycle, tested against red noise, and the next turning window.
 *
 * Reuses the dominant-cycle detector (lib/xchart-pro/analytics/cycle.ts: dominantCycle), which tests the strongest
 * periodogram peak of the detrended log closes against seeded AR(1) surrogates (a global test across periods). A
 * cycle is reported only when that test rejects red noise. The turning window projects the fitted trough one period
 * ahead, plus or minus a sixth of the period; it is a time range to watch, not a prediction. On daily bars a calendar
 * month table describes the past seasonality with counts.
 */
import { dominantCycle } from "../../xchart-pro/analytics/cycle.ts";
import { FINANCIAL_COLORS } from "../../xchart-pro/tokens.ts";
import { day, empty, meta, num, pct, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XCYCLE_VERSION = "xcycle-1";
export const XC_DEFAULTS = { window: 512, alpha: 0.05 };
export type XCParams = typeof XC_DEFAULTS;
export const XC_MIN_BARS = 96;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IST = 19_800;

const LIMITATIONS = [
  "A turning window is a time range to watch, not a prediction; cycles in prices drift and disappear.",
  "The test is against AR(1) red noise on this window; a significant cycle can still be a feature of this sample only.",
  "Seasonality is a description of past calendar months with their counts; it is not a forecast.",
];

/** Mean close-to-close return by calendar month (daily bars), with the number of years and the share of up months. */
export function monthTable(input: ModuleInput) {
  const by = new Map<string, { first: number; last: number; month: number }>();
  for (const b of input.bars) {
    const d = new Date((b.t + IST) * 1000), key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    const e = by.get(key);
    if (!e) by.set(key, { first: b.c, last: b.c, month: d.getUTCMonth() }); else e.last = b.c;
  }
  const keys = [...by.keys()];
  const rets: number[][] = MONTHS.map(() => []);
  // A month's return is from the previous month's last close to its own last close; the first and the forming
  // (last) month are left out so every month counted is complete.
  for (let k = 1; k < keys.length - 1; k++) {
    const prev = by.get(keys[k - 1])!, cur = by.get(keys[k])!;
    if (prev.last > 0) rets[cur.month].push(cur.last / prev.last - 1);
  }
  return MONTHS.map((name, i) => ({ name, n: rets[i].length, mean: rets[i].length ? rets[i].reduce((a, x) => a + x, 0) / rets[i].length : NaN, up: rets[i].length ? rets[i].filter((x) => x > 0).length / rets[i].length : NaN }));
}

export function runXCycle(input: ModuleInput, params: Partial<XCParams> = {}): ModuleOutput {
  const o = { ...XC_DEFAULTS, ...params };
  const bars = input.bars, n = bars.length, asOf = n - 1;
  const method = `Periodogram of the detrended log closes over the last ${Math.round(o.window)} completed bars; the strongest peak is tested against 199 seeded AR(1) red-noise surrogates (global test over periods, significance ${o.alpha}). The fitted sinusoid gives the last trough; the next turning window is that trough plus one period, ± a sixth of the period.`;
  if (n < XC_MIN_BARS) return empty(meta(input, "XCycle", XCYCLE_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XCycle needs at least ${XC_MIN_BARS}.`);
  const c = dominantCycle(bars, asOf, { window: Math.round(o.window), surrogates: 199 });
  if (!c) return empty(meta(input, "XCycle", XCYCLE_VERSION, method, o, "unavailable", [...LIMITATIONS, "A close in the window is not positive."]), "unavailable", "The cycle test needs positive closes throughout the window.");
  const m = meta(input, "XCycle", XCYCLE_VERSION, method, o, "validated", LIMITATIONS);
  const significant = c.pValue <= o.alpha;
  const spacing = (() => { const d = bars.slice(-60).map((b, i, a) => (i ? b.t - a[i - 1].t : 0)).slice(1).sort((a, b) => a - b); return d.length ? d[Math.floor(d.length / 2)] : 86400; })();
  const metrics = [
    { label: "Strongest period", value: `${num(c.period, 1)} bars`, note: `${c.window[1] - c.window[0] + 1}-bar window` },
    { label: "Against red noise", value: `p = ${c.pValue.toFixed(3)}`, note: significant ? "significant" : `not significant (needs ≤ ${o.alpha})` },
    { label: "Amplitude", value: pct(c.amplitude, 1), note: "of price, fitted sinusoid" },
  ];
  const tables = [];
  const observations: Observation[] = [];
  const drawings = [];
  let headline: string;
  if (significant && c.troughs) {
    const [prev, last] = c.troughs, next = last + c.period, w = c.period / 6;
    const from = Math.round(next - w), to = Math.round(next + w);
    const when = (i: number) => (i <= asOf ? day(bars[i].t) : `≈${day(bars[asOf].t + (i - asOf) * spacing)}`);
    const ahead = (i: number) => (i <= asOf ? `${asOf - i} bars ago` : `in ${i - asOf} bars`);
    metrics.push({ label: "Next turning window", value: `${when(from)} to ${when(to)}`, note: `${ahead(from)} – ${ahead(to)}` });
    headline = `A ${num(c.period, 1)}-bar cycle stands out from red noise (p = ${c.pValue.toFixed(3)}); its next turning window is ${when(from)} to ${when(to)}, a range to watch, not a prediction.`;
    observations.push({ t: bars[prev].t, state: "fitted trough", text: `Fitted trough at ${num(bars[prev].c)}.` }, { t: bars[last].t, state: "fitted trough", text: `Fitted trough at ${num(bars[last].c)}, one period later.` });
    drawings.push({ type: "text", points: [{ time: bars[last].t, price: bars[last].l }], style: { color: FINANCIAL_COLORS.neutral }, text: `cycle trough · next window ${when(from)}–${when(to)}` });
  } else {
    headline = significant ? `A ${num(c.period, 1)}-bar cycle stands out from red noise (p = ${c.pValue.toFixed(3)}), but no complete fitted trough lies in the window.` : `No cycle stands out from red noise: the strongest period is ${num(c.period, 1)} bars with p = ${c.pValue.toFixed(3)}, so no turning window is given.`;
  }
  if (input.timeframe === "1D") {
    const mt = monthTable(input);
    if (mt.some((r) => r.n > 0)) tables.push({ title: "Calendar months (past, complete months only)", head: ["Month", "Mean return", "Up share", "Years"], rows: mt.map((r) => [r.name, r.n ? pct(r.mean, 1) : "—", r.n ? pct(r.up) : "—", String(r.n)]), note: "A description of past months with their counts; few years make these figures unstable." });
  }
  return { meta: m, status: "ok", headline, metrics, tables, observations, drawings };
}
