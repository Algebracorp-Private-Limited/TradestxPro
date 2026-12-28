/**
 * XMatrix (XA.06c): the correlation and relationship matrix of the main instrument and its compared instruments.
 *
 * Computed only on aligned, fresh data: every series is matched on identical daily bar times (engines/align.ts) and,
 * when any series is stale or the common history is too short, no correlation is reported at all. On the common bars
 * the engine takes daily log returns over the last `window` returns and reports, for each pair, the Pearson
 * correlation with a 95% interval (Fisher z, n − 3), the correlation over the most recent `recent` returns beside it,
 * and the beta of each instrument on the main one. Correlation describes how returns moved together in the past; it
 * is not causation and not a forecast.
 */
import { alignSeries, alignedCloses } from "./align.ts";
import { empty, meta, num, type ModuleInput, type ModuleOutput, type Table } from "./envelope.ts";

export const XMATRIX_VERSION = "xmatrix-1";
export const XM_DEFAULTS = { window: 120, recent: 20 };
export type XMParams = typeof XM_DEFAULTS;

const LIMITATIONS = [
  "Correlation is how daily returns moved together over the window; it changes over time and is not causation or a forecast.",
  "Only bar times present in every series are used; a holiday in one market removes that day for all.",
  "The 95% interval assumes independent returns; volatility clustering makes the true uncertainty wider.",
  "Nothing is computed when any series is stale or the common history is shorter than the minimum.",
];

const logRets = (c: readonly number[]) => c.slice(1).map((x, i) => (x > 0 && c[i] > 0 ? Math.log(x / c[i]) : NaN));

export function pearson(x: readonly number[], y: readonly number[]): number | null {
  const n = x.length;
  if (n < 3 || y.length !== n || x.some((v) => !Number.isFinite(v)) || y.some((v) => !Number.isFinite(v))) return null;
  const mx = x.reduce((a, v) => a + v, 0) / n, my = y.reduce((a, v) => a + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/** 95% interval of a correlation from n paired observations (Fisher z). */
export function corrInterval(r: number, n: number): [number, number] | null {
  if (n < 4 || !(Math.abs(r) < 1)) return null;
  const z = Math.atanh(r), se = 1 / Math.sqrt(n - 3);
  return [Math.tanh(z - 1.96 * se), Math.tanh(z + 1.96 * se)];
}

export function beta(y: readonly number[], x: readonly number[]): number | null {
  const n = x.length;
  if (n < 3) return null;
  const mx = x.reduce((a, v) => a + v, 0) / n, my = y.reduce((a, v) => a + v, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
  return sxx > 0 ? sxy / sxx : null;
}

const strength = (r: number) => { const a = Math.abs(r); return `${a >= 0.7 ? "strong" : a >= 0.4 ? "moderate" : a >= 0.2 ? "weak" : "little"} ${r >= 0 ? "positive" : "negative"}`; };

export function runXMatrix(input: ModuleInput, params: Partial<XMParams> = {}): ModuleOutput {
  const o = { ...XM_DEFAULTS, ...params };
  const window = Math.max(30, Math.round(o.window)), recent = Math.max(10, Math.min(Math.round(o.recent), window - 1));
  const method = `Daily bars of every series are matched on identical bar times. On the last ${window} common daily log returns: Pearson correlation for every pair with a 95% interval (Fisher z), the correlation over the last ${recent} returns, and the beta of each compared instrument on ${input.instrument}. Nothing is computed when any series is stale or the common history is too short.`;
  const base = (v: "historical-only" | "insufficient" | "unavailable", extra: string[] = []) => meta(input, "XMatrix", XMATRIX_VERSION, method, { window, recent }, v, [...LIMITATIONS, ...extra]);
  if (input.bars.length < window + 1) return empty(base("insufficient"), "insufficient", `${input.bars.length} completed bars; this needs at least ${window + 1}.`);
  if (input.timeframe !== "1D") return empty(base("unavailable", ["XMatrix uses daily bars."]), "unavailable", "XMatrix uses daily bars: switch the timeframe to 1D.");
  const others = (input.compare ?? []).filter((c) => c.symbol !== input.instrument);
  if (!others.length) return empty(base("unavailable", ["No compared instrument."]), "unavailable", "Add at least one instrument in Comparison to build the matrix.");
  const series = [{ symbol: input.instrument, bars: input.bars }, ...others.map((c) => ({ symbol: c.symbol, bars: c.bars }))];
  const al = alignSeries(series, window + 1);
  if (!al.ok) return empty(base("insufficient", al.reasons), "insufficient", `No correlation is shown: ${al.reasons.join("; ")}.`);
  const { times, closes } = alignedCloses(series);
  const rets = closes.map((c) => logRets(c).slice(-window));
  const syms = series.map((s) => s.symbol);
  const n = rets[0].length;
  const R: (number | null)[][] = syms.map((_, i) => syms.map((__, j) => (i === j ? 1 : pearson(rets[i], rets[j]))));
  const pairs: { a: string; b: string; r: number; ci: [number, number] | null; rec: number | null }[] = [];
  for (let i = 0; i < syms.length; i++) for (let j = i + 1; j < syms.length; j++) {
    const r = R[i][j];
    if (r === null) continue;
    pairs.push({ a: syms[i], b: syms[j], r, ci: corrInterval(r, n), rec: pearson(rets[i].slice(-recent), rets[j].slice(-recent)) });
  }
  const m = meta(input, "XMatrix", XMATRIX_VERSION, method, { window, recent }, "historical-only", LIMITATIONS);
  const label = (s: string) => s.replace(/^(NSE|NSEIDX|BSE|BSEIDX|NFO|DELTA):/, "");
  const tables: Table[] = [
    { title: `Correlation matrix (${n} daily returns)`, head: ["", ...syms.map(label)], rows: syms.map((s, i) => [label(s), ...R[i].map((v) => (v === null ? "—" : num(v, 2)))]), note: `Common bars ${times.length}, last common ${new Date((al.lastCommon ?? 0) * 1000).toISOString().slice(0, 10)}.` },
    { title: "Pairs", head: ["Pair", "Correlation", "95% interval", `Last ${recent}`, "Reading"], rows: [...pairs].sort((x, y) => Math.abs(y.r) - Math.abs(x.r)).map((p) => [`${label(p.a)} / ${label(p.b)}`, num(p.r, 2), p.ci ? `${num(p.ci[0], 2)} to ${num(p.ci[1], 2)}` : "—", p.rec === null ? "—" : num(p.rec, 2), strength(p.r)]), note: "A recent value far from the full-window value means the relationship has been changing." },
    { title: `Beta on ${label(input.instrument)}`, head: ["Instrument", "Beta", "Correlation"], rows: others.map((c) => { const i = syms.indexOf(c.symbol); const b = beta(rets[i], rets[0]); return [label(c.symbol), b === null ? "—" : num(b, 2), R[0][i] === null ? "—" : num(R[0][i]!, 2)]; }), note: "Beta: the average move of the instrument per 1% move of the main one, over the window." },
  ];
  const top = [...pairs].sort((x, y) => Math.abs(y.r) - Math.abs(x.r))[0];
  const changed = pairs.filter((p) => p.rec !== null && Math.abs(p.rec - p.r) >= 0.3);
  const headline = top
    ? `Over ${n} aligned daily returns, the closest relationship is ${label(top.a)} / ${label(top.b)} at ${num(top.r, 2)} (${strength(top.r)})${changed.length ? `; ${changed.length} pair(s) have moved by 0.3 or more over the last ${recent} returns` : ""}.`
    : "No pair had enough valid returns for a correlation.";
  return {
    meta: m, status: top ? "ok" : "insufficient", headline,
    metrics: [
      { label: "Aligned returns", value: String(n), note: `${syms.length} instruments` },
      { label: "Pairs", value: String(pairs.length) },
      { label: "Changing pairs", value: String(changed.length), note: `last ${recent} vs full window, |Δ| ≥ 0.3` },
    ],
    tables, observations: [], drawings: [],
  };
}
