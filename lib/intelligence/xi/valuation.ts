/**
 * XI.07 fundamental and valuation intelligence (pure). Builds on the existing investment engine
 * (`fundamentals/analysis.ts`: quality, multiples, two-stage DCF with bear/base/bull growth, reverse DCF) and adds:
 * the statements over time, relative valuation from peers and the company's own history, cash-flow capitalisation,
 * a dividend discount model where dividends make it appropriate, bear/base/bull valuation scenarios, peer
 * comparison, industry growth, ownership, governance indicators and announcements. Every method reports its
 * assumptions or why it does not apply. Only statements published on or before the research date are read.
 *
 * Fundamentals decide the thesis; a short-term technical signal only changes timing (`combineWithTechnical`).
 * Units: ₹ crore for monetary values, ₹ per share, shares in crore.
 */
import { multiples, quality, type InvestmentAnalysis, type Multiples, type Quality } from "../fundamentals/analysis.ts";
import { periodsKnownAt, type Company, type Period } from "../fundamentals/dataset.ts";
import { isInsufficient, type Provenance } from "../core/types.ts";
import { provenance } from "../core/freshness.ts";
import type { StoredCompany } from "../fundamentals/store.ts";

const r2 = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const pctTxt = (v: number | null, d = 1) => (v === null ? "—" : `${(v * 100).toFixed(d)}%`);

export type Scenario = { bear: number | null; base: number | null; bull: number | null };
export type MethodId = "dcf" | "cash-flow" | "dividend" | "pe-peers" | "pb-peers" | "ev-ebitda-peers" | "pe-history" | "pb-history" | "ev-ebitda-history";
export type Family = "intrinsic" | "relative";
export type Method = { id: MethodId; name: string; family: Family; applicable: boolean; reason: string; values: Scenario | null; assumptions: string[] };

/** Linear-interpolated quantile of finite values; null when empty. */
export function quantile(xs: readonly (number | null)[], q: number): number | null {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

// ---------- statements ----------

export type StatementRow = {
  period: string; periodEnd: string; reportedAt: string;
  income: { revenue: number; ebitda: number; ebit: number; netProfit: number; eps: number; dps: number | null };
  balance: { equity: number; totalDebt: number; cash: number; netDebt: number; workingCapital: number | null; bookValuePerShare: number | null };
  cashFlow: { operating: number; capex: number; free: number };
  ratios: { revenueGrowth: number | null; epsGrowth: number | null; ebitdaMargin: number | null; netMargin: number | null; roe: number | null; roce: number | null; debtToEquity: number | null; interestCoverage: number | null };
};

/** Income statement, balance sheet, cash flow and ratios for every published period (ratios from `quality`). */
export function statements(periods: readonly Period[]): StatementRow[] {
  return periods.map((p, i) => {
    const q = quality(periods.slice(0, i + 1) as Period[]) as Quality;
    return {
      period: p.period, periodEnd: p.periodEnd, reportedAt: p.reportedAt,
      income: { revenue: p.revenue, ebitda: p.ebitda, ebit: p.operatingProfit, netProfit: p.netProfit, eps: p.eps, dps: p.dividendsPerShare ?? null },
      balance: { equity: p.equity, totalDebt: p.totalDebt, cash: p.cash, netDebt: r2(p.totalDebt - p.cash)!, workingCapital: q.balance.workingCapital, bookValuePerShare: r2(p.equity / p.sharesOutstanding) },
      cashFlow: { operating: p.operatingCashFlow, capex: p.capex, free: r2(p.operatingCashFlow - p.capex)! },
      ratios: {
        revenueGrowth: q.growth.revenueYoY, epsGrowth: q.growth.epsYoY, ebitdaMargin: q.margins.ebitda, netMargin: q.margins.net,
        roe: q.returns.roe, roce: q.returns.roce, debtToEquity: q.balance.debtToEquity, interestCoverage: q.balance.interestCoverage,
      },
    };
  });
}

// ---------- valuation methods ----------

export type ValuationInput = {
  company: Company;
  asOf: string;
  price: number;
  analysis: InvestmentAnalysis;
  peers: { symbol: string; company: Company; price: number }[];
  /** Closes at past period ends (₹), keyed by period end. */
  historicalPrices: Record<string, number>;
};

type MultipleKey = "pe" | "pb" | "evEbitda";
const MULT_NAME: Record<MultipleKey, string> = { pe: "P/E", pb: "P/B", evEbitda: "EV/EBITDA" };
export const MIN_PEERS = 3;
export const MIN_HISTORY = 3;

/** Value per share implied by a multiple applied to the latest period's metric; null when the metric is not positive. */
export function valueFromMultiple(key: MultipleKey, m: number | null, p: Period): number | null {
  if (m === null || !Number.isFinite(m) || m <= 0) return null;
  if (key === "pe") return p.eps > 0 ? m * p.eps : null;
  if (key === "pb") return p.equity > 0 ? (m * p.equity) / p.sharesOutstanding : null;
  if (p.ebitda <= 0) return null;
  const v = (m * p.ebitda - (p.totalDebt - p.cash)) / p.sharesOutstanding;
  return v > 0 ? v : null;
}

function relative(key: MultipleKey, basis: "peers" | "history", sample: (number | null)[], p: Period): Method {
  const id = `${key === "evEbitda" ? "ev-ebitda" : key}-${basis}` as MethodId;
  const name = `${MULT_NAME[key]} — ${basis === "peers" ? "peer" : "own history"} range`;
  const n = sample.filter((x) => x !== null && Number.isFinite(x) && x > 0).length;
  const need = basis === "peers" ? MIN_PEERS : MIN_HISTORY;
  const metric = key === "pe" ? `EPS ₹${r2(p.eps)}` : key === "pb" ? `book value ₹${r2(p.equity / p.sharesOutstanding)} per share` : `EBITDA ₹${r2(p.ebitda)} cr less net debt ₹${r2(p.totalDebt - p.cash)} cr`;
  const base: Method = { id, name, family: "relative", applicable: false, reason: "", values: null, assumptions: [] };
  if (n < need) return { ...base, reason: `${n} positive ${MULT_NAME[key]} value${n === 1 ? "" : "s"} from ${basis === "peers" ? "industry peers" : "past period ends"}; at least ${need} are needed.` };
  const pos = sample.filter((x): x is number => x !== null && Number.isFinite(x) && x > 0);
  const q = { bear: quantile(pos, 0.25), base: quantile(pos, 0.5), bull: quantile(pos, 0.75) };
  const values = { bear: r2(valueFromMultiple(key, q.bear, p)), base: r2(valueFromMultiple(key, q.base, p)), bull: r2(valueFromMultiple(key, q.bull, p)) };
  if (values.base === null) return { ...base, reason: `The latest ${key === "pe" ? "EPS" : key === "pb" ? "book value" : "EBITDA"} is not positive, so ${MULT_NAME[key]} gives no value.` };
  return {
    ...base, applicable: true, values,
    reason: `${n} ${basis === "peers" ? "peers" : "period ends"}: 25th / median / 75th percentile ${MULT_NAME[key]} ${r2(q.bear, 1)} / ${r2(q.base, 1)} / ${r2(q.bull, 1)}× applied to ${metric}.`,
    assumptions: [
      basis === "peers" ? "Peers are the imported companies in the same industry, valued at their latest close and latest published year." : "The company's own multiple at past period ends, from end-of-day closes (not adjusted for corporate actions).",
      "Bear, base and bull use the 25th percentile, median and 75th percentile multiple.",
      "Relative value assumes the comparison set is fairly valued on average.",
    ],
  };
}

/** Single-stage capitalisation of free cash flow to the firm, net of debt. */
export function capitalise(fcf: number, r: number, g: number, netDebt: number, shares: number): number | null {
  if (!(r > g) || fcf <= 0 || shares <= 0) return null;
  // Limited liability: when net debt exceeds the capitalised value the equity is worth nil, not a negative amount.
  return Math.max(0, (fcf * (1 + g) / (r - g) - netDebt) / shares);
}

/** Gordon dividend discount value per share. */
export function gordon(dps: number, r: number, g: number): number | null {
  return r > g && dps > 0 ? (dps * (1 + g)) / (r - g) : null;
}

export function dividendMethod(periods: readonly Period[], r: number): Method {
  const m: Method = { id: "dividend", name: "Dividend discount (Gordon growth)", family: "intrinsic", applicable: false, reason: "", values: null, assumptions: [] };
  const last3 = periods.slice(-3);
  if (last3.length < 3 || last3.some((p) => !(p.dividendsPerShare && p.dividendsPerShare > 0))) return { ...m, reason: "Not appropriate: dividends were not paid in each of the last three published years." };
  const p = last3[2];
  if (p.eps <= 0) return { ...m, reason: "Not appropriate: latest EPS is not positive." };
  const payout = p.dividendsPerShare! / p.eps;
  if (payout < 0.3 || payout > 0.9) return { ...m, reason: `Not appropriate: payout ratio ${pctTxt(payout, 0)} is outside 30–90%, so dividends do not reflect earnings capacity.` };
  const q = quality(periods as Period[]) as Quality;
  const roe = q.returns.roe ?? 0;
  const cap = Math.min(0.08, r - 0.02);
  const g = Math.max(0, Math.min(cap, roe * (1 - payout)));
  const gs = { bear: Math.max(0, g - 0.02), base: g, bull: Math.min(r - 0.01, g + 0.01) };
  return {
    ...m, applicable: true,
    values: { bear: r2(gordon(p.dividendsPerShare!, r, gs.bear)), base: r2(gordon(p.dividendsPerShare!, r, gs.base)), bull: r2(gordon(p.dividendsPerShare!, r, gs.bull)) },
    reason: `Dividend ₹${r2(p.dividendsPerShare!)} per share, payout ${pctTxt(payout, 0)}; growth ${pctTxt(gs.bear)} / ${pctTxt(gs.base)} / ${pctTxt(gs.bull)}.`,
    assumptions: [
      `Cost of equity ${pctTxt(r)} (the DCF discount rate).`,
      `Base growth is the sustainable rate ROE × retention (${pctTxt(roe)} × ${pctTxt(1 - payout, 0)}), capped at ${pctTxt(cap)}; bear −2 points, bull +1 point.`,
      "Assumes a stable payout policy.",
    ],
  };
}

export type ValuationResult = {
  methods: Method[];
  /** Median of each family, then the average of the families present. */
  families: Record<Family, Scenario & { methods: number }>;
  scenarios: Scenario | null;
  sufficient: boolean;
  insufficientReason: string | null;
  verdict: { label: "below base value" | "near base value" | "above base value" | "insufficient"; deviation: number | null; note: string };
  assumptions: string[];
};

export const MIN_METHODS = 2;

export function valuation(i: ValuationInput): ValuationResult {
  const periods = periodsKnownAt(i.company, i.asOf);
  const p = periods.at(-1)!;
  const a = i.analysis;
  const methods: Method[] = [];
  const dcf = a.dcf;
  methods.push(dcf
    ? {
      id: "dcf", name: "Discounted cash flow (two-stage FCFF)", family: "intrinsic", applicable: dcf.scenarios.base !== null, values: dcf.scenarios,
      reason: `Free cash flow ₹${r2(dcf.assumptions.fcf0)} cr growing ${pctTxt(dcf.growth.bear)} / ${pctTxt(dcf.growth.base)} / ${pctTxt(dcf.growth.bull)} for ${dcf.assumptions.years} years.`,
      assumptions: [
        `Discount rate ${pctTxt(dcf.assumptions.discountRate)}, terminal growth ${pctTxt(dcf.assumptions.terminalGrowth)}, ${dcf.assumptions.years} years.`,
        "Base growth is the three-year revenue CAGR (or last year's growth), capped at 20%; bear −6 points, bull +5 points.",
        `Net debt ₹${r2(dcf.assumptions.netDebt)} cr and ${dcf.assumptions.shares} cr shares from the latest year.`,
        dcf.impliedGrowth === null ? "The price implies a growth rate outside −50% to 100%." : `The current price implies ${pctTxt(dcf.impliedGrowth)} growth (reverse DCF).`,
      ],
    }
    : { id: "dcf", name: "Discounted cash flow (two-stage FCFF)", family: "intrinsic", applicable: false, reason: "Free cash flow is not positive, so a DCF value is not computed.", values: null, assumptions: [] });

  const rate = dcf?.assumptions.discountRate ?? 0.12, tg = dcf?.assumptions.terminalGrowth ?? 0.05;
  const fcf = p.operatingCashFlow - p.capex, nd = p.totalDebt - p.cash;
  const cf: Scenario = { bear: r2(capitalise(fcf, rate, tg - 0.01, nd, p.sharesOutstanding)), base: r2(capitalise(fcf, rate, tg, nd, p.sharesOutstanding)), bull: r2(capitalise(fcf, rate, tg + 0.01, nd, p.sharesOutstanding)) };
  methods.push(cf.bear !== null && cf.base !== null && cf.bull !== null && cf.base > 0
    ? {
      id: "cash-flow", name: "Cash-flow capitalisation (single stage)", family: "intrinsic", applicable: true, values: cf,
      reason: `Free cash flow ₹${r2(fcf)} cr capitalised at ${pctTxt(rate)} with perpetual growth ${pctTxt(tg - 0.01)} / ${pctTxt(tg)} / ${pctTxt(tg + 0.01)}.`,
      assumptions: ["Assumes the latest free cash flow is sustainable and grows at the terminal rate from now on.", "Uses the same cash flow as the DCF, so it is counted with the DCF in the intrinsic family, not as separate evidence."],
    }
    : { id: "cash-flow", name: "Cash-flow capitalisation (single stage)", family: "intrinsic", applicable: false, reason: "Free cash flow is not positive, or net debt exceeds the capitalised value at the base case.", values: null, assumptions: [] });
  methods.push(dividendMethod(periods, rate));

  const peerMs: Multiples[] = i.peers.flatMap((x) => {
    const pp = periodsKnownAt(x.company, i.asOf).at(-1);
    return pp && Number.isFinite(x.price) && x.price > 0 ? [multiples(pp, x.price, null)] : [];
  });
  const histMs: Multiples[] = periods.slice(0, -1).flatMap((pp) => {
    const hp = i.historicalPrices[pp.periodEnd];
    return hp !== undefined && hp > 0 ? [multiples(pp, hp, null)] : [];
  });
  for (const k of ["pe", "pb", "evEbitda"] as const) methods.push(relative(k, "peers", peerMs.map((m) => m[k]), p));
  for (const k of ["pe", "pb", "evEbitda"] as const) methods.push(relative(k, "history", histMs.map((m) => m[k]), p));

  // Every method contributes a complete, ordered bear/base/bull triple, so all three scenarios use the same sample.
  // Per-share equity values are floored at nil (an equity shortfall after net debt is not a negative price), and a
  // method missing any scenario value is left out of all three.
  for (const m of methods) {
    if (!m.applicable || !m.values) continue;
    const t = [m.values.bear, m.values.base, m.values.bull];
    if (t.some((x) => x === null || !Number.isFinite(x))) { m.applicable = false; m.reason = `${m.reason} Left out: a scenario value is missing.`; m.values = null; continue; }
    const [bear, base, bull] = (t as number[]).map((x) => Math.max(0, x)).sort((x, y) => x - y);
    m.values = { bear: r2(bear), base: r2(base), bull: r2(bull) };
  }
  const fam = (f: Family) => {
    const ms = methods.filter((m) => m.family === f && m.applicable && m.values);
    const pick = (k: keyof Scenario) => r2(quantile(ms.map((m) => m.values![k]), 0.5));
    return { bear: pick("bear"), base: pick("base"), bull: pick("bull"), methods: ms.length };
  };
  const families = { intrinsic: fam("intrinsic"), relative: fam("relative") };
  const applicable = methods.filter((m) => m.applicable).length;
  const present = (["intrinsic", "relative"] as const).filter((f) => families[f].methods > 0 && families[f].base !== null);
  const sufficient = applicable >= MIN_METHODS && present.length > 0;
  const avg = (k: keyof Scenario) => {
    const xs = present.map((f) => families[f][k]).filter((x): x is number => x !== null);
    return xs.length ? r2(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
  };
  const scenarios = sufficient ? { bear: avg("bear"), base: avg("base"), bull: avg("bull") } : null;
  const insufficientReason = sufficient ? null : `${applicable} valuation method${applicable === 1 ? "" : "s"} applied; at least ${MIN_METHODS} are needed for bear, base and bull scenarios.`;
  const nilBase = scenarios !== null && scenarios.base !== null && scenarios.base <= 0;
  const dev = scenarios?.base && scenarios.base > 0 ? (i.price - scenarios.base) / scenarios.base : null;
  const verdict: ValuationResult["verdict"] = nilBase
    ? { label: "above base value", deviation: null, note: `The base case leaves no equity value after net debt; the price ₹${i.price} is above it.` }
    : dev === null
    ? { label: "insufficient", deviation: null, note: insufficientReason ?? "No base value." }
    : dev <= -0.15 ? { label: "below base value", deviation: r2(dev, 4), note: `Price ₹${i.price} is ${pctTxt(-dev)} below the base value ₹${scenarios!.base}.` }
      : dev >= 0.15 ? { label: "above base value", deviation: r2(dev, 4), note: `Price ₹${i.price} is ${pctTxt(dev)} above the base value ₹${scenarios!.base}.` }
        : { label: "near base value", deviation: r2(dev, 4), note: `Price ₹${i.price} is within 15% of the base value ₹${scenarios!.base}.` };
  return {
    methods, families, scenarios, sufficient, insufficientReason, verdict,
    assumptions: [
      `Valued from the ${p.period} statements published ${p.reportedAt}, and the close of ₹${i.price}.`,
      "Each scenario takes the median of the methods in a family (intrinsic and relative), then averages the families present, so correlated methods do not outvote the others.",
      "Values are research estimates from imported statements, not price targets or probabilities.",
    ],
  };
}

// ---------- peers, industry, ownership, governance, announcements ----------

export type PeerRow = { symbol: string; name: string; isSubject: boolean; period: string | null; pe: number | null; pb: number | null; evEbitda: number | null; roe: number | null; revenueGrowth: number | null; debtToEquity: number | null };

export function peerTable(subject: { symbol: string; company: Company; price: number }, peers: { symbol: string; company: Company; price: number }[], asOf: string): PeerRow[] {
  return [subject, ...peers].map((x, i) => {
    const ps = periodsKnownAt(x.company, asOf);
    const p = ps.at(-1);
    const q = ps.length ? quality(ps) : null;
    const m = p && Number.isFinite(x.price) && x.price > 0 ? multiples(p, x.price, null) : null;
    const qq = q && !isInsufficient(q) ? q : null;
    return { symbol: x.symbol, name: x.company.name, isSubject: i === 0, period: p?.period ?? null, pe: m?.pe ?? null, pb: m?.pb ?? null, evEbitda: m?.evEbitda ?? null, roe: qq?.returns.roe ?? null, revenueGrowth: qq?.growth.revenueYoY ?? null, debtToEquity: qq?.balance.debtToEquity ?? null };
  });
}

export type IndustryGrowth = { industry: string; companies: number; revenueGrowth: number | null; medianRevenueCagr3y: number | null; note: string };

/** Aggregate revenue growth of the industry's imported companies (latest published year against the previous one). */
export function industryGrowth(industry: string, companies: Company[], asOf: string): IndustryGrowth {
  let cur = 0, prev = 0, n = 0;
  const cagrs: number[] = [];
  for (const c of companies) {
    const ps = periodsKnownAt(c, asOf);
    if (ps.length < 2) continue;
    cur += ps.at(-1)!.revenue;
    prev += ps.at(-2)!.revenue;
    n++;
    const q = quality(ps);
    if (!isInsufficient(q) && q.growth.revenueCagr3y !== null) cagrs.push(q.growth.revenueCagr3y);
  }
  if (n < MIN_PEERS) return { industry, companies: n, revenueGrowth: null, medianRevenueCagr3y: null, note: `${n} imported compan${n === 1 ? "y" : "ies"} in ${industry} with two published years; at least ${MIN_PEERS} are needed for an industry growth figure.` };
  return { industry, companies: n, revenueGrowth: r2(prev > 0 ? cur / prev - 1 : null, 4), medianRevenueCagr3y: r2(quantile(cagrs, 0.5), 4), note: `Aggregate revenue of ${n} imported companies; covers only the companies in the dataset, not the whole industry.` };
}

export type Indicator = { name: string; value: string; status: "ok" | "caution" | "unknown"; note: string };

export function ownership(c: Company, asOf: string): { asOf: string | null; indicators: Indicator[] } {
  const h = c.shareholding && c.shareholding.asOf <= asOf ? c.shareholding : null;
  if (!h) return { asOf: null, indicators: [{ name: "Shareholding pattern", value: "—", status: "unknown", note: "Not in the imported dataset." }] };
  const hist = (c.shareholdingHistory ?? []).filter((x) => x.asOf <= asOf && x.asOf < h.asOf);
  const prior = hist.at(-1) ?? null;
  const chg = (now: number | null | undefined, then: number | null | undefined) => (now === null || now === undefined || then === null || then === undefined ? null : Math.round((now - then) * 100) / 100);
  const pc = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v}%`);
  const since = prior ? ` (${chg(h.promoterPct, prior.promoterPct)! >= 0 ? "+" : ""}${chg(h.promoterPct, prior.promoterPct)} pts since ${prior.asOf})` : "";
  const pd = prior ? chg(h.promoterPct, prior.promoterPct) : null;
  const inst = (k: "fiiPct" | "diiPct", label: string): Indicator => {
    const v = h[k];
    if (v === null || v === undefined) return { name: label, value: "—", status: "unknown", note: "Not in the imported dataset." };
    const d = prior ? chg(v, prior[k]) : null;
    return { name: label, value: pc(v), status: "ok", note: d === null ? "No earlier holding to compare." : `${d >= 0 ? "+" : ""}${d} pts since ${prior!.asOf}.` };
  };
  return {
    asOf: h.asOf,
    indicators: [
      { name: "Promoter holding", value: `${pc(h.promoterPct)}${since}`, status: pd !== null && pd <= -2 ? "caution" : "ok", note: pd !== null && pd <= -2 ? "Promoters reduced their holding by 2 points or more." : "From the filed shareholding pattern." },
      { name: "Promoter pledge", value: h.pledgedPct === null ? "—" : `${h.pledgedPct}% of promoter holding`, status: h.pledgedPct === null ? "unknown" : h.pledgedPct > 10 ? "caution" : "ok", note: h.pledgedPct !== null && h.pledgedPct > 10 ? "Pledges above 10% can force selling if the price falls." : "" },
      inst("fiiPct", "Foreign institutional holding"),
      inst("diiPct", "Domestic institutional holding"),
    ],
  };
}

export function governance(c: Company, periods: readonly Period[]): Indicator[] {
  const g = c.governance;
  const q = periods.length ? quality(periods as Period[]) : null;
  const qq = q && !isInsufficient(q) ? q : null;
  const p = periods.at(-1);
  const out: Indicator[] = [];
  if (!g) out.push({ name: "Auditor observations", value: "—", status: "unknown", note: "Governance disclosures are not in the imported dataset." });
  else {
    out.push({ name: "Auditor observations", value: String(g.auditorObservations.length), status: g.auditorObservations.length ? "caution" : "ok", note: g.auditorObservations.join("; ") || "None reported." });
    const ratio = g.contingentLiabilities !== null && p && p.equity > 0 ? g.contingentLiabilities / p.equity : null;
    out.push({ name: "Contingent liabilities / equity", value: ratio === null ? "—" : pctTxt(ratio, 0), status: ratio === null ? "unknown" : ratio > 0.25 ? "caution" : "ok", note: ratio !== null && ratio > 0.25 ? "Above 25% of equity." : "" });
  }
  if (qq) {
    const acc = qq.cash.accrualRatio;
    out.push({ name: "Accrual ratio (profit not backed by operating cash)", value: acc === null ? "—" : pctTxt(acc, 0), status: acc === null ? "unknown" : acc > 0.3 ? "caution" : "ok", note: acc !== null && acc > 0.3 ? "Over 30% of net profit is not backed by operating cash flow." : "" });
    out.push({ name: "Cash conversion", value: qq.cash.cashConversion === null ? "—" : pctTxt(qq.cash.cashConversion, 0), status: qq.cash.cashConversion === null ? "unknown" : qq.cash.cashConversion < 0.7 ? "caution" : "ok", note: "Operating cash flow as a share of net profit." });
  }
  return out;
}

export function announcements(c: Company, asOf: string, n = 10): { available: boolean; items: NonNullable<Company["announcements"]>; note: string } {
  if (!c.announcements) return { available: false, items: [], note: "Corporate announcements are not in the imported dataset; there is no live announcements feed." };
  const items = c.announcements.filter((a) => a.date <= asOf).slice(0, n);
  return { available: true, items, note: `${items.length} most recent imported announcement${items.length === 1 ? "" : "s"} on or before ${asOf}.` };
}

// ---------- combining with technical analysis ----------

export type Thesis = "supportive" | "mixed" | "unsupportive" | "insufficient";
export type Timing = "favourable" | "unfavourable" | "neutral" | "not available";
export type Combined = { thesis: Thesis; thesisReason: string; timing: Timing; timingReason: string; summary: string; rule: string };
export type TechnicalView = { status: "qualified" | "not-qualified" | "insufficient"; direction: "bullish" | "bearish" | null; summary: string } | null;

export const COMBINE_RULE = "Fundamentals decide the thesis; a short-term technical signal changes only the timing. The thesis is invalidated only by its fundamental invalidation conditions.";

/** The thesis comes from fundamentals alone; technicals set timing. A bearish technical signal never invalidates the thesis. */
export function combineWithTechnical(f: { status: InvestmentAnalysis["status"]; verdict: ValuationResult["verdict"]; flags: string[] }, t: TechnicalView): Combined {
  let thesis: Thesis, thesisReason: string;
  if (f.status !== "ANALYSED" || f.verdict.label === "insufficient") { thesis = "insufficient"; thesisReason = f.verdict.note; }
  else if (f.verdict.label === "above base value" || f.flags.length >= 3) { thesis = "unsupportive"; thesisReason = f.verdict.label === "above base value" ? f.verdict.note : `${f.flags.length} quality flags: ${f.flags.join("; ")}.`; }
  else if (f.verdict.label === "below base value" && f.flags.length <= 1) { thesis = "supportive"; thesisReason = `${f.verdict.note}${f.flags.length ? ` One quality flag: ${f.flags[0]}.` : " No quality flags."}`; }
  else { thesis = "mixed"; thesisReason = `${f.verdict.note}${f.flags.length ? ` Quality flags: ${f.flags.join("; ")}.` : ""}`; }
  let timing: Timing, timingReason: string;
  if (!t) { timing = "not available"; timingReason = "The technical research did not run."; }
  else if (t.status === "qualified" && t.direction === "bullish") { timing = "favourable"; timingReason = t.summary; }
  else if (t.status === "qualified" && t.direction === "bearish") { timing = "unfavourable"; timingReason = `${t.summary} This affects entry timing (wait or stagger), not the thesis.`; }
  else { timing = "neutral"; timingReason = t.summary; }
  const summary = thesis === "insufficient" ? `Thesis: insufficient data. ${thesisReason}`
    : `Thesis ${thesis} on fundamentals; technical timing ${timing}.${thesis === "supportive" && timing === "unfavourable" ? " The thesis stands; the technical picture argues for patience on entry." : ""}`;
  return { thesis, thesisReason, timing, timingReason, summary, rule: COMBINE_RULE };
}

export const LIMITATIONS = [
  "Statements come only from imported datasets (licensed provider or company filings); there is no live fundamentals feed, and gaps are never estimated.",
  "Only annual statements are supported; quarterly results are not read.",
  "Prices are end-of-day closes and are not adjusted for splits or bonuses, which can distort historical multiples.",
  "Peers are the imported companies tagged with the same industry, which may not be the closest competitors.",
  "DCF and dividend values are sensitive to the discount rate and growth assumptions shown; small changes move them materially.",
  "Valuations are research estimates, not price targets, and agreement between methods is not a probability.",
];

/** Annual statements count as current for 15 months after their publication (a new annual report is due by then). */
export const STATEMENTS_MAX_AGE_S = 456 * 86400;

/** Provenance of an imported dataset: synthetic providers are marked synthetic (verification blocks them). */
export function datasetProvenance(stored: Pick<StoredCompany, "company" | "provider">, asOf: string, now: Date): Provenance {
  const synthetic = /^synthetic/i.test(stored.provider.id);
  const last = periodsKnownAt(stored.company, asOf).at(-1);
  return provenance({
    source: `${stored.provider.name} (${stored.provider.source.name})`, kind: synthetic ? "synthetic" : "snapshot",
    exchangeTime: last ? `${last.reportedAt}T00:00:00Z` : null, entitlement: synthetic ? "synthetic" : "licensed-feed",
    maxAgeSeconds: STATEMENTS_MAX_AGE_S, now, missing: last ? [] : ["published annual statements"],
  });
}

export type PeerInput = { symbol: string; company: Company; price: number; provider: StoredCompany["provider"]; priceProvenance: Provenance };

/**
 * Peers usable for relative valuation: their statements must not be synthetic, stale or invalid, and their close must
 * not be stale or invalid. Unusable peers are left out (and listed with the reason) so they cannot move the thesis.
 */
export function usablePeers(peers: readonly PeerInput[], asOf: string, now: Date): { usable: PeerInput[]; excluded: { symbol: string; reason: string }[] } {
  const usable: PeerInput[] = [], excluded: { symbol: string; reason: string }[] = [];
  for (const p of peers) {
    const d = datasetProvenance(p, asOf, now), q = p.priceProvenance;
    const reason = d.entitlement === "synthetic" ? "synthetic statements"
      : d.validation === "invalid" || d.missing.length ? "no published statements"
        : d.freshness === "stale" ? `statements are stale (last published ${d.exchangeTime?.slice(0, 10) ?? "—"})`
          : q.entitlement === "synthetic" || q.source === "synthetic" ? "synthetic price"
            : q.validation === "invalid" ? `price failed validation (${q.source})`
              : q.freshness === "stale" || q.freshness === "unknown" ? `price is ${q.freshness} (${q.exchangeTime?.slice(0, 10) ?? "—"})`
                : !(Number.isFinite(p.price) && p.price > 0) ? "no close" : null;
    if (reason) excluded.push({ symbol: p.symbol, reason });
    else usable.push(p);
  }
  return { usable, excluded };
}
