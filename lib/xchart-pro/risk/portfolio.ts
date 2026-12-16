/**
 * XPortfolio Risk Manager (B.65). Original, monitoring-only portfolio risk research: exposure and concentration,
 * historical-simulation and parametric VaR / ES, correlation-aware risk contributions, simple stress tests, and
 * user-set limits reported as breaches. It never places, changes or blocks orders.
 *
 * Definitions follow the quant engine (`services/quant-engine/app/derivatives/risk.py`, `var_es`), so the figures
 * can be reproduced from the inputs and are cross-checked against it in `validation/xportfolio_risk.py`:
 *   - P&L of day t (rupees) = Σ_i exposure_i · r_i,t, with r the simple daily close-to-close return and exposure
 *     = quantity × mark (long +, short −). Historical simulation on the last `window` common sessions.
 *   - Historical VaR = −q_α (linear-interpolation empirical quantile, NumPy's default), ES = −mean(P&L ≤ q_α).
 *   - Parametric normal VaR = −(μ + σ·z_α), ES = −(μ − σ·φ(z_α)/α), σ the sample standard deviation (ddof 1).
 *   - Covariance: sample (ddof 1) of daily returns. Risk contribution (Euler): e_i·(Σe)_i / eᵀΣe, summing to 1.
 * Losses are positive rupees. One-day horizon only. Futures use the underlying's daily closes (basis changes are
 * ignored). Options are non-linear: they are listed with their market value but left out of the return-based
 * figures (their Greeks are in XGamma Institutional). Results describe the past sample; they are not forecasts or
 * probabilities of loss.
 */
import type { Result } from "../contracts/provenance.ts";
import { ok, unavailable } from "../contracts/provenance.ts";
import { cdf, pdf } from "../../options/bs.ts";

export const XPORTFOLIO_VERSION = "xportfolio-risk-1";
export const MIN_RETURNS = 30;
export const MAX_HOLDINGS = 40;

export type HoldingKind = "equity" | "future" | "option";
export type Holding = {
  id: string;
  label: string;
  kind: HoldingKind;
  /** Signed quantity in units (shares, or lots × lot size). */
  qty: number;
  /** Latest price of the instrument itself (futures price, option premium). */
  mark: number | null;
  /** Chart symbol whose daily closes give the instrument's returns (the underlying for a future). */
  symbol: string | null;
  source: "paper" | "manual";
};
export type DailyBar = { t: number; c: number };
export type ExposureRow = { id: string; label: string; kind: HoldingKind; qty: number; mark: number | null; exposure: number; share: number; included: boolean; reason: string | null; source: Holding["source"] };
export type Tail = { confidence: number; var: number; es: number; varPct: number; esPct: number };
export type PortfolioRisk = {
  version: typeof XPORTFOLIO_VERSION;
  exposure: { gross: number; net: number; long: number; short: number; rows: ExposureRow[]; largestShare: number; effectiveN: number; excludedValue: number };
  window: { from: string; to: string; returns: number };
  pnl: { d: string; v: number }[];
  historical: Tail[];
  parametric: Tail[];
  daily: { mean: number; sd: number };
  assets: { id: string; label: string; exposure: number; dailyVol: number; annualVol: number; contribution: number }[];
  correlation: { ids: string[]; matrix: number[][] };
  topPairs: { a: string; b: string; rho: number }[];
  diversification: { actualSd: number; allCorrelatedSd: number; uncorrelatedSd: number; ratio: number | null };
  stress: { id: string; label: string; pnl: number }[];
  notes: string[];
};

const IST = 19_800;
export const dayOf = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** NumPy `quantile` with the default linear method. */
export function quantile(xs: readonly number[], a: number): number {
  const s = [...xs].sort((x, y) => x - y), h = (s.length - 1) * a, lo = Math.floor(h), hi = Math.ceil(h);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}
/** Inverse standard normal CDF: Acklam's rational approximation refined by two Halley steps on the
 * double-precision `cdf` of lib/options/bs.ts (absolute error about 1e-15). */
export function normInv(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error("normInv: p must be in (0, 1)");
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let x: number;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  else if (p <= 1 - pl) { const q = p - 0.5, r = q * q; x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  else { const q = Math.sqrt(-2 * Math.log(1 - p)); x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  for (let k = 0; k < 2; k++) { const u = (cdf(x) - p) / pdf(x); x -= u / (1 + (x * u) / 2); }
  return x;
}

function tails(pnl: number[], gross: number, levels: number[]) {
  const n = pnl.length, mu = pnl.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(pnl.reduce((s, v) => s + (v - mu) ** 2, 0) / (n - 1));
  const hist: Tail[] = [], par: Tail[] = [];
  for (const conf of levels) {
    const a = 1 - conf, q = quantile(pnl, a), below = pnl.filter((v) => v <= q);
    const hv = -q, he = -(below.reduce((s, v) => s + v, 0) / below.length);
    const z = normInv(a), pv = -(mu + sd * z), pe = -(mu - (sd * pdf(z)) / a);
    hist.push({ confidence: conf, var: hv, es: he, varPct: hv / gross, esPct: he / gross });
    par.push({ confidence: conf, var: pv, es: pe, varPct: pv / gross, esPct: pe / gross });
  }
  return { hist, par, mu, sd };
}

/** Exposure and return-based risk of the holdings over the last `window` common daily sessions. */
export function portfolioRisk(holdings: readonly Holding[], history: Readonly<Record<string, readonly DailyBar[]>>, o: { window?: number; levels?: number[] } = {}): Result<PortfolioRisk> {
  const window = o.window ?? 250, levels = o.levels ?? [0.95, 0.99];
  if (!(Number.isInteger(window) && window >= MIN_RETURNS && window <= 1000)) throw new Error(`portfolioRisk: window must be ${MIN_RETURNS}…1000`);
  if (!holdings.length) return unavailable(["positions"], "B.65", "There are no positions.");
  if (holdings.length > MAX_HOLDINGS) return unavailable(["positions"], "B.65", `At most ${MAX_HOLDINGS} positions.`);
  // Closes by IST date for each symbol (last bar of a date wins).
  const closes = new Map<string, Map<string, number>>();
  for (const [sym, bars] of Object.entries(history)) {
    const m = new Map<string, number>();
    for (const b of bars) if (finite(b.c) && b.c > 0) m.set(dayOf(b.t), b.c);
    closes.set(sym, m);
  }
  const rows: ExposureRow[] = holdings.map((h) => {
    const exposure = finite(h.mark) ? h.qty * h.mark : 0;
    const base = { id: h.id, label: h.label, kind: h.kind, qty: h.qty, mark: h.mark, exposure, share: 0, source: h.source };
    if (!finite(h.mark) || h.mark <= 0) return { ...base, included: false, reason: "No current price." };
    if (h.kind === "option") return { ...base, included: false, reason: "Option: non-linear, left out of the return-based figures (see XGamma Institutional for its Greeks)." };
    const c = h.symbol ? closes.get(h.symbol) : undefined;
    if (!c || c.size < MIN_RETURNS + 1) return { ...base, included: false, reason: "Not enough daily price history." };
    return { ...base, included: true, reason: null };
  });
  const inc = rows.filter((r) => r.included);
  const long = inc.filter((r) => r.exposure > 0).reduce((s, r) => s + r.exposure, 0), short = inc.filter((r) => r.exposure < 0).reduce((s, r) => s + r.exposure, 0);
  const gross = long - short, net = long + short;
  for (const r of rows) r.share = r.included && gross ? Math.abs(r.exposure) / gross : 0;
  const excludedValue = rows.filter((r) => !r.included).reduce((s, r) => s + Math.abs(r.exposure), 0);
  if (!inc.length || !gross) return unavailable(["prices"], "B.65", "No position has both a current price and enough daily history.");
  const hhi = inc.reduce((s, r) => s + r.share ** 2, 0);
  // Common dates across the included instruments.
  const syms = inc.map((r) => holdings.find((h) => h.id === r.id)!.symbol!);
  let dates = [...closes.get(syms[0])!.keys()];
  for (const s of syms.slice(1)) { const m = closes.get(s)!; dates = dates.filter((d) => m.has(d)); }
  dates.sort();
  dates = dates.slice(-(window + 1));
  if (dates.length < MIN_RETURNS + 1) return unavailable(["prices"], "B.65", `The positions share only ${Math.max(0, dates.length - 1)} daily returns; at least ${MIN_RETURNS} are needed.`);
  const R = syms.map((s) => { const m = closes.get(s)!; return dates.slice(1).map((d, k) => m.get(d)! / m.get(dates[k])! - 1); });
  const e = inc.map((r) => r.exposure), T = dates.length - 1, n = e.length;
  const pnl = Array.from({ length: T }, (_, t) => e.reduce((s, ei, i) => s + ei * R[i][t], 0));
  const { hist, par, mu, sd } = tails(pnl, gross, levels);
  // Sample covariance (ddof 1) and correlation.
  const means = R.map((r) => r.reduce((s, v) => s + v, 0) / T);
  const cov = R.map((ri, i) => R.map((rj, j) => ri.reduce((s, v, t) => s + (v - means[i]) * (rj[t] - means[j]), 0) / (T - 1)));
  const vol = cov.map((row, i) => Math.sqrt(row[i]));
  const corr = cov.map((row, i) => row.map((v, j) => (vol[i] && vol[j] ? v / (vol[i] * vol[j]) : 0)));
  const se = cov.map((row) => row.reduce((s, v, j) => s + v * e[j], 0));
  const variance = e.reduce((s, ei, i) => s + ei * se[i], 0);
  const assets = inc.map((r, i) => ({ id: r.id, label: r.label, exposure: r.exposure, dailyVol: vol[i], annualVol: vol[i] * Math.sqrt(252), contribution: variance ? (e[i] * se[i]) / variance : 0 }));
  const pairs: PortfolioRisk["topPairs"] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push({ a: inc[i].id, b: inc[j].id, rho: corr[i][j] });
  pairs.sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho));
  const actualSd = Math.sqrt(Math.max(0, variance)), allCorrelatedSd = Math.abs(e.reduce((s, ei, i) => s + ei * vol[i], 0)), uncorrelatedSd = Math.sqrt(e.reduce((s, ei, i) => s + (ei * vol[i]) ** 2, 0));
  const worst = pnl.reduce((w, v, t) => (v < w.v ? { v, t } : w), { v: Infinity, t: 0 });
  const stress = [
    ...[-0.1, -0.05, 0.05, 0.1].map((x) => ({ id: `uniform${x > 0 ? "+" : ""}${x * 100}`, label: `Every included price ${x > 0 ? "+" : "−"}${Math.abs(x * 100)}% (linear)`, pnl: net * x })),
    { id: "worst-day", label: `Worst day in the sample (${dates[worst.t + 1]}) replayed`, pnl: worst.v },
    { id: "two-sd", label: "Two daily standard deviations against the portfolio (parametric)", pnl: -2 * sd },
  ];
  const notes = [
    "Historical figures replay the sample's daily moves on today's positions; they are limited to what happened in that window and are not forecasts or probabilities of loss.",
    "One-day horizon. Futures use the underlying's closes (basis changes ignored). Options are left out of the return-based figures.",
    "Monitoring only: limits are reported as breaches. Nothing here places, changes or blocks an order.",
  ];
  if (excludedValue) notes.push(`₹${Math.round(excludedValue).toLocaleString("en-IN")} of position value is not in the return-based figures (see the reasons by position).`);
  return ok({
    version: XPORTFOLIO_VERSION,
    exposure: { gross, net, long, short, rows, largestShare: Math.max(...inc.map((r) => r.share)), effectiveN: 1 / hhi, excludedValue },
    window: { from: dates[1], to: dates[dates.length - 1], returns: T },
    pnl: pnl.map((v, t) => ({ d: dates[t + 1], v })),
    historical: hist, parametric: par, daily: { mean: mu, sd },
    assets, correlation: { ids: inc.map((r) => r.id), matrix: corr }, topPairs: pairs.slice(0, 3),
    diversification: { actualSd, allCorrelatedSd, uncorrelatedSd, ratio: actualSd ? allCorrelatedSd / actualSd : null },
    stress, notes,
  });
}

/* ------------------------------------------------------------------- limits */

export type Limits = {
  /** Gross exposure, rupees. */
  maxGross?: number | null;
  /** Largest single position as a share of gross (0…1). */
  maxPositionShare?: number | null;
  /** Historical 1-day 95% VaR, rupees. */
  maxVar95?: number | null;
  /** Loss under the uniform −10% stress, rupees. */
  maxStress10?: number | null;
  /** Correlation above which two included positions are flagged. */
  maxPairCorrelation?: number | null;
};
export type Breach = { id: keyof Limits; label: string; value: number; limit: number; state: "breach" | "near" };
export const LIMIT_LABEL: Record<keyof Limits, string> = {
  maxGross: "Gross exposure", maxPositionShare: "Largest position share", maxVar95: "Historical 1-day VaR 95%", maxStress10: "Loss if every price falls 10%", maxPairCorrelation: "Correlation between two positions",
};

/** Limits compared with the figures: a breach at or above the limit, "near" at 90% of it. Monitoring only. */
export function checkLimits(r: PortfolioRisk, l: Limits): Breach[] {
  const v95 = r.historical.find((t) => t.confidence === 0.95)?.var ?? null;
  const s10 = r.stress.find((s) => s.id === "uniform-10")!.pnl;
  const vals: [keyof Limits, number | null][] = [
    ["maxGross", r.exposure.gross], ["maxPositionShare", r.exposure.largestShare], ["maxVar95", v95], ["maxStress10", Math.max(0, -s10)],
    ["maxPairCorrelation", r.topPairs.length ? Math.max(...r.topPairs.map((p) => p.rho)) : null],
  ];
  const out: Breach[] = [];
  for (const [id, value] of vals) {
    const limit = l[id];
    if (value === null || !finite(limit) || limit <= 0) continue;
    if (value >= limit) out.push({ id, label: LIMIT_LABEL[id], value, limit, state: "breach" });
    else if (value >= 0.9 * limit) out.push({ id, label: LIMIT_LABEL[id], value, limit, state: "near" });
  }
  return out;
}

export function checkLimitsInput(x: unknown): { ok: true; limits: Limits } | { ok: false; error: string } {
  if (!x || typeof x !== "object" || Array.isArray(x)) return { ok: false, error: "expected an object" };
  const out: Limits = {};
  for (const [k, v] of Object.entries(x)) {
    if (!(k in LIMIT_LABEL)) return { ok: false, error: `unknown limit ${k}` };
    if (v === null) continue;
    if (!finite(v) || v <= 0) return { ok: false, error: `${k} must be a positive number` };
    if ((k === "maxPositionShare" || k === "maxPairCorrelation") && v > 1) return { ok: false, error: `${k} must be at most 1` };
    out[k as keyof Limits] = v;
  }
  return { ok: true, limits: out };
}

/** Paper-trading instrument (NSE:X, FUT:U:date, OPT:U:date:K:R) → holding. */
export function holdingFromPaper(p: { instrument: string; qty: number; mark: number | null }): Holding | null {
  if (!p.qty) return null;
  let m = /^NSE:([A-Z0-9&.-]+)$/.exec(p.instrument);
  if (m) return { id: p.instrument, label: m[1], kind: "equity", qty: p.qty, mark: p.mark, symbol: p.instrument, source: "paper" };
  m = /^FUT:([A-Z0-9&.-]+):(\d{4}-\d{2}-\d{2})$/.exec(p.instrument);
  if (m) return { id: p.instrument, label: `${m[1]} ${m[2]} FUT`, kind: "future", qty: p.qty, mark: p.mark, symbol: `NSE:${m[1]}`, source: "paper" };
  m = /^OPT:([A-Z0-9&.-]+):(\d{4}-\d{2}-\d{2}):([\d.]+):(CE|PE)$/.exec(p.instrument);
  if (m) return { id: p.instrument, label: `${m[1]} ${m[2]} ${m[3]} ${m[4]}`, kind: "option", qty: p.qty, mark: p.mark, symbol: null, source: "paper" };
  return null;
}

/* ------------------------------------------------------------------ journal */

export type PaperFill = { instrument: string; side: string; qty: number; price: number; costs: number; realized: number; kind: string; d: string };
export type JournalSummary = {
  fills: number;
  closing: number;
  wins: number;
  losses: number;
  realized: number;
  costs: number;
  averageWin: number | null;
  averageLoss: number | null;
  byInstrument: { instrument: string; fills: number; realized: number; costs: number }[];
  note: string;
};
/**
 * Descriptive summary of recorded paper fills. A fill is "closing" when it realised P&L (non-zero `realized`);
 * wins and losses count closing fills only. Counts of past simulated fills, not a hit rate or a forecast.
 */
export function journalSummary(fills: readonly PaperFill[]): JournalSummary {
  const closing = fills.filter((f) => finite(f.realized) && f.realized !== 0);
  const wins = closing.filter((f) => f.realized > 0), losses = closing.filter((f) => f.realized < 0);
  const sum = (xs: readonly PaperFill[], k: "realized" | "costs") => xs.reduce((s, f) => s + (finite(f[k]) ? f[k] : 0), 0);
  const by = new Map<string, { instrument: string; fills: number; realized: number; costs: number }>();
  for (const f of fills) {
    const x = by.get(f.instrument) ?? { instrument: f.instrument, fills: 0, realized: 0, costs: 0 };
    x.fills++; x.realized += finite(f.realized) ? f.realized : 0; x.costs += finite(f.costs) ? f.costs : 0;
    by.set(f.instrument, x);
  }
  return {
    fills: fills.length, closing: closing.length, wins: wins.length, losses: losses.length, realized: sum(fills, "realized"), costs: sum(fills, "costs"),
    averageWin: wins.length ? sum(wins, "realized") / wins.length : null, averageLoss: losses.length ? sum(losses, "realized") / losses.length : null,
    byInstrument: [...by.values()].sort((a, b) => Math.abs(b.realized) - Math.abs(a.realized)),
    note: "Simulated paper fills on end-of-day data (the latest 100). Counts of past fills, not a hit rate, a probability or a forecast.",
  };
}
