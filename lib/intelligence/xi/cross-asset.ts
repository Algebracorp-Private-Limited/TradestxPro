/**
 * XI.14 cross-asset intelligence (pure; the series are injected). The asset agents share verified research here:
 * each relationship of the programme is computed from the series the platform actually has, with rolling
 * correlations on aligned dates (`returnsCorrelation`, with a stability check), and every relationship whose inputs
 * are missing says which source it needs. A correlation describes its window only: it is never a predictive rule.
 */
import type { Provenance } from "../core/types.ts";
import { relativeTo } from "../../ta/rotation.ts";
import type { Bar } from "../market-data/data.ts";
import { verify } from "./master.ts";
import { daily, r2, returnsCorrelation, sourceGap, type Correlation } from "./asset-core.ts";
import type { Lean } from "./mtf.ts";

/** Most basket members in one correlation matrix (the owner page; the matrix grows with the square of this). */
export const BASKET_MAX = 50;

export type RelStatus = "computed" | "partial" | "unavailable";
export type Relationship = {
  id: string; title: string; question: string; status: RelStatus;
  correlations: { a: string; b: string; window: number; result: Correlation }[];
  rows: { label: string; value: string; tone?: "up" | "down" | "warn" | "info" }[];
  conclusion: string; unavailable: string[];
};

export type Member = { symbol: string; industry?: string | null; bars: Bar[]; weight?: number | null };

export type CrossInput = {
  focus: {
    symbol: string; regime: string | null; direction: number | null;
    futures: { label: string; lean: Lean } | null;
    options: { ceOiChange: number; peOiChange: number; pcrOi: number | null } | null;
  } | null;
  nifty: Bar[];
  bank: { index: Bar[]; members: Member[] };
  vix: Bar[];
  atmIvPct: number | null;
  sectors: { benchmark: string; asOf: string | null; rows: { key: string; w1: number | null; m1: number | null }[] } | null;
  sectorVolume: { key: string; members: Member[] }[];
  btc: Bar[] | null;
  portfolio: Member[];
  provenance: Provenance[];
};

const pct = (a: number | undefined, b: number | undefined) => (a && b ? ((b - a) / a) * 100 : null);
const ret = (bars: readonly Bar[], n: number) => (bars.length > n ? pct(bars[bars.length - 1 - n].c, bars[bars.length - 1].c) : null);
const leanOf = (x: number | null, band: number): Lean | null => (x === null ? null : x > band ? "bullish" : x < -band ? "bearish" : "neutral");
const TONE: Record<Lean, "up" | "down" | "info"> = { bullish: "up", bearish: "down", neutral: "info" };

/** Equity + futures + options: do the three views of one instrument agree on direction? */
export function directionalAgreement(f: CrossInput["focus"]): Relationship {
  const base = { id: "equity-fo", title: "Equity + Futures + Options", question: "Do the cash, futures and options views agree on direction?", correlations: [] };
  if (!f) return { ...base, status: "unavailable", rows: [], conclusion: "No focus instrument.", unavailable: ["focus instrument"] };
  const eq = leanOf(f.direction, 0.3);
  const fut = f.futures?.lean ?? null;
  const oi = f.options ? f.options.peOiChange - f.options.ceOiChange : null;
  const opt: Lean | null = !f.options ? null : f.options.peOiChange > 0 && oi! > 0 ? "bullish" : f.options.ceOiChange > 0 && oi! < 0 ? "bearish" : "neutral";
  const views = [["Equity (regime)", eq], ["Futures (positioning)", fut], ["Options (OI change)", opt]] as const;
  const dir = views.map(([, l]) => l).filter((l): l is "bullish" | "bearish" => l === "bullish" || l === "bearish");
  const status: RelStatus = views.every(([, l]) => l !== null) ? "computed" : views.some(([, l]) => l !== null) ? "partial" : "unavailable";
  const conclusion = dir.length < 2 ? "Insufficient agreement: fewer than two views take a direction."
    : new Set(dir).size === 1 ? `Aligned ${dir[0]}: ${dir.length} of 3 views agree.` : "Conflicting: the views disagree, so a directional opportunity is not validated.";
  return {
    ...base, status,
    rows: [
      { label: "Equity (regime)", value: f.regime ? `${f.regime}, direction ${r2(f.direction)}` : "—", tone: eq ? TONE[eq] : undefined },
      { label: "Futures (positioning)", value: f.futures ? `${f.futures.label} (inference)` : "—", tone: fut ? TONE[fut] : undefined },
      { label: "Options (OI change)", value: f.options ? `put OI ${f.options.peOiChange >= 0 ? "+" : ""}${f.options.peOiChange.toLocaleString("en-IN")}, call OI ${f.options.ceOiChange >= 0 ? "+" : ""}${f.options.ceOiChange.toLocaleString("en-IN")}, PCR ${f.options.pcrOi ?? "—"} (inference)` : "—", tone: opt ? TONE[opt] : undefined },
    ],
    conclusion: `${f.symbol}: ${conclusion}`,
    unavailable: views.filter(([, l]) => l === null).map(([k]) => k),
  };
}

/** Banking stocks + BANKNIFTY: correlation of each member with the index, and how broad the move is. */
export function bankParticipation(index: Bar[], members: Member[]): Relationship {
  const base = { id: "banks-banknifty", title: "Banking stocks + BANKNIFTY", question: "Is the index move broad across its banks, or carried by a few?" };
  if (index.length < 30 || !members.length) return { ...base, status: "unavailable", correlations: [], rows: [], conclusion: "Needs NIFTY BANK and its constituents' daily bars.", unavailable: ["NIFTY BANK daily bars", "constituent daily bars"] };
  const di = daily(index);
  const correlations = members.map((m) => ({ a: m.symbol, b: "NIFTY BANK", window: 60, result: returnsCorrelation(daily(m.bars), di, 60) }));
  const idx20 = ret(index, 20);
  const r20 = members.map((m) => ({ s: m.symbol, r: ret(m.bars, 20) })).filter((x): x is { s: string; r: number } => x.r !== null);
  const up = r20.filter((x) => x.r > 0).length, beat = idx20 === null ? 0 : r20.filter((x) => x.r > idx20).length;
  const share = r20.length ? up / r20.length : null;
  const idxUp = (idx20 ?? 0) > 0;
  const aligned = share === null ? null : idxUp ? share : 1 - share;
  const conclusion = aligned === null ? "No member returns." : aligned >= 0.7 ? `Broad participation: ${Math.round(aligned * 100)}% of banks move with the index.` : aligned < 0.4 ? `Narrow participation: only ${Math.round(aligned * 100)}% of banks move with the index; the move is carried by a few heavyweights.` : `Mixed participation (${Math.round(aligned * 100)}% move with the index).`;
  const corrs = correlations.map((c) => c.result.corr).filter((x): x is number => x !== null);
  return {
    ...base, status: "computed", correlations,
    rows: [
      { label: "NIFTY BANK, 20 sessions", value: `${r2(idx20)}%`, tone: idxUp ? "up" : "down" },
      { label: "Banks up over 20 sessions", value: `${up} of ${r20.length}`, tone: share !== null && share >= 0.5 ? "up" : "down" },
      { label: "Banks beating the index", value: `${beat} of ${r20.length}`, tone: "info" },
      { label: "Median correlation with the index (60 sessions)", value: corrs.length ? String(r2([...corrs].sort((a, b) => a - b)[Math.floor(corrs.length / 2)])) : "—", tone: "info" },
    ],
    conclusion, unavailable: [],
  };
}

const gapRel = (id: string, title: string, question: string, needs: string[]): Relationship => ({ id, title, question, status: "unavailable", correlations: [], rows: [], conclusion: "Not computed: the inputs are not available on the platform.", unavailable: needs });

/** Sector rotation + equity volume: leadership by relative performance, and whether members' volume confirms it. */
export function rotationWithVolume(s: CrossInput["sectors"], vol: CrossInput["sectorVolume"]): Relationship {
  const base = { id: "rotation-volume", title: "Sector rotation + Equity volume", question: "Which sectors are emerging as leaders, and does volume confirm it?", correlations: [] };
  if (!s || !s.rows.length) return { ...base, status: "unavailable", rows: [], conclusion: "No sector performance.", unavailable: ["sectoral index performance"] };
  const bm = s.rows.find((r) => r.key === s.benchmark);
  const rel = s.rows.filter((r) => r.key !== s.benchmark && r.m1 !== null && r.w1 !== null).map((r) => ({ key: r.key, m1: relativeTo(r.m1, bm?.m1 ?? 0)!, w1: relativeTo(r.w1, bm?.w1 ?? 0)! }));
  const byM = [...rel].sort((a, b) => b.m1 - a.m1), byW = [...rel].sort((a, b) => b.w1 - a.w1);
  const rankM = new Map(byM.map((r, i) => [r.key, i])), rankW = new Map(byW.map((r, i) => [r.key, i]));
  const emerging = rel.filter((r) => rankM.get(r.key)! - rankW.get(r.key)! >= 3 && r.w1 > 0).map((r) => r.key);
  const volRows = vol.map((v) => {
    const rv = v.members.map((m) => {
      const xs = m.bars.map((b) => b.v).filter((x) => x > 0);
      if (xs.length < 60) return null;
      const a20 = xs.slice(-20).reduce((p, q) => p + q, 0) / 20, a60 = xs.slice(-60).reduce((p, q) => p + q, 0) / 60;
      return a60 ? a20 / a60 : null;
    }).filter((x): x is number => x !== null);
    return { key: v.key, rv: rv.length ? r2(rv.reduce((p, q) => p + q, 0) / rv.length) : null, n: rv.length };
  });
  const rows = [
    ...byM.slice(0, 3).map((r) => ({ label: `Leader: ${r.key}`, value: `1M ${r2(r.m1)}% / 1W ${r2(r.w1)}% vs ${s.benchmark}`, tone: "up" as const })),
    ...byM.slice(-2).map((r) => ({ label: `Laggard: ${r.key}`, value: `1M ${r2(r.m1)}% / 1W ${r2(r.w1)}% vs ${s.benchmark}`, tone: "down" as const })),
    ...volRows.map((v) => ({ label: `Volume: ${v.key}`, value: v.rv === null ? "no member volume" : `20-session volume ${v.rv}× the 60-session average (${v.n} members)`, tone: (v.rv ?? 1) >= 1.2 ? "up" as const : "info" as const })),
  ];
  const conf = emerging.filter((k) => (volRows.find((v) => v.key === k)?.rv ?? 0) >= 1.2);
  return {
    ...base, status: vol.length ? "computed" : "partial", rows,
    conclusion: emerging.length ? `Emerging leadership (1-week rank well above 1-month rank): ${emerging.join(", ")}${conf.length ? `; volume confirms ${conf.join(", ")}` : "; volume confirmation is available only for sectors with stored constituents"}.` : "No sector is climbing the relative-strength ranking this week.",
    unavailable: vol.length ? ["volume for sectors without stored constituents"] : ["sector constituents' volume"],
  };
}

/** India VIX + option IV: volatility regime and what it means for option strategy choice. */
export function volatilityRegime(vix: Bar[], nifty: Bar[], atmIvPct: number | null): Relationship {
  const base = { id: "vix-iv", title: "India VIX + Option IV", question: "Is volatility rich or cheap, and which option structures suit it?" };
  if (vix.length < 120) return { ...base, status: "unavailable", correlations: [], rows: [], conclusion: "Needs 120 sessions of India VIX.", unavailable: ["India VIX daily bars"] };
  const last = vix[vix.length - 1].c;
  const yr = vix.slice(-250).map((b) => b.c);
  const pctile = r2((yr.filter((x) => x <= last).length / yr.length) * 100)!;
  const corr = returnsCorrelation(daily(vix), daily(nifty), 60);
  const suit = pctile >= 70 ? "Volatility is high for the year: premiums are rich. Defined-risk premium-selling structures suit it better than long options, which need larger moves to pay."
    : pctile <= 30 ? "Volatility is low for the year: premiums are cheap. Long options and debit spreads cost less; selling premium earns little for its risk."
      : "Volatility is mid-range for the year: no structural edge for buying or selling premium.";
  return {
    ...base, status: atmIvPct === null ? "partial" : "computed",
    correlations: [{ a: "INDIA VIX", b: "NIFTY 50", window: 60, result: corr }],
    rows: [
      { label: "India VIX", value: `${r2(last)} (${pctile}th percentile of ${yr.length} sessions)`, tone: pctile >= 70 ? "warn" : "info" },
      { label: "NIFTY ATM IV (near expiry)", value: atmIvPct === null ? "—" : `${r2(atmIvPct)}%`, tone: "info" },
      ...(atmIvPct !== null ? [{ label: "ATM IV − VIX", value: `${r2(atmIvPct - last)} points`, tone: "info" as const }] : []),
    ],
    conclusion: suit, unavailable: ["IV history (only the current chain is stored), so IV and VIX are compared at one point, not correlated", ...(atmIvPct === null ? ["NIFTY option chain IV"] : [])],
  };
}

/** Crypto + risk sentiment: Bitcoin against NIFTY on common dates; global liquidity needs its own source. */
export function cryptoRisk(btc: Bar[] | null, nifty: Bar[]): Relationship {
  const base = { id: "crypto-liquidity", title: "Crypto + Global liquidity", question: "Does crypto move with equity risk sentiment?" };
  if (!btc?.length || nifty.length < 30) return { ...base, status: "unavailable", correlations: [], rows: [], conclusion: "Needs Bitcoin and NIFTY daily bars.", unavailable: ["Bitcoin daily bars (Delta Exchange)", "NIFTY daily bars"] };
  const c60 = returnsCorrelation(daily(btc), daily(nifty), 60), c120 = returnsCorrelation(daily(btc), daily(nifty), 120);
  const c = c60.corr;
  return {
    ...base, status: "partial",
    correlations: [{ a: "BTC", b: "NIFTY 50", window: 60, result: c60 }, { a: "BTC", b: "NIFTY 50", window: 120, result: c120 }],
    rows: [{ label: "Bitcoin, 20 days", value: `${r2(ret(btc, 20))}%`, tone: (ret(btc, 20) ?? 0) >= 0 ? "up" : "down" }, { label: "NIFTY, 20 sessions", value: `${r2(ret(nifty, 20))}%`, tone: (ret(nifty, 20) ?? 0) >= 0 ? "up" : "down" }],
    conclusion: c === null ? c60.note : Math.abs(c) < 0.2 ? `Bitcoin and NIFTY have moved largely independently over the last ${c60.n} common sessions (correlation ${c}).` : `Bitcoin and NIFTY moved ${c > 0 ? "together" : "oppositely"} over the last ${c60.n} common sessions (correlation ${c})${c60.stable === false ? ", but the relationship is unstable" : ""}.`,
    unavailable: ["global liquidity series (central-bank balance sheets, money supply)"],
  };
}

/** Portfolio + correlated exposures: pairwise correlation and industry concentration of the held assets. */
export function concentration(members: Member[]): Relationship & { matrix: { symbols: string[]; corr: (number | null)[][] } } {
  const base = { id: "portfolio", title: "Portfolio assets + Correlated exposures", question: "Is the portfolio concentrated in assets that move together?" };
  const ms = members.filter((m) => m.bars.length >= 31).slice(0, BASKET_MAX);
  if (ms.length < 2) return { ...base, status: "unavailable", correlations: [], rows: [], conclusion: members.length ? "Needs at least two holdings with 30 sessions of history." : "No open positions or basket to assess.", unavailable: ["two or more holdings with daily bars"], matrix: { symbols: ms.map((m) => m.symbol), corr: [] } };
  const d = ms.map((m) => daily(m.bars));
  const corr = ms.map((_, i) => ms.map((__, j) => (i === j ? 1 : returnsCorrelation(d[i], d[j], 60).corr)));
  const pairs: { a: string; b: string; c: number }[] = [];
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) if (corr[i][j] !== null) pairs.push({ a: ms[i].symbol, b: ms[j].symbol, c: corr[i][j]! });
  const avg = pairs.length ? r2(pairs.reduce((s, p) => s + p.c, 0) / pairs.length) : null;
  const high = pairs.filter((p) => p.c >= 0.7).sort((a, b) => b.c - a.c);
  const w = ms.map((m) => (m.weight && m.weight > 0 ? m.weight : 1));
  const tot = w.reduce((s, x) => s + x, 0);
  const ind = new Map<string, number>();
  ms.forEach((m, i) => ind.set(m.industry ?? "Unclassified", (ind.get(m.industry ?? "Unclassified") ?? 0) + w[i] / tot));
  const top = [...ind].sort((a, b) => b[1] - a[1]);
  const weighted = members.some((m) => m.weight);
  return {
    ...base, status: "computed", correlations: [],
    rows: [
      { label: "Average pairwise correlation (60 sessions)", value: String(avg ?? "—"), tone: (avg ?? 0) >= 0.6 ? "warn" : "info" },
      ...high.slice(0, 5).map((p) => ({ label: `Highly correlated: ${p.a} / ${p.b}`, value: String(r2(p.c)), tone: "warn" as const })),
      ...top.slice(0, 4).map(([k, v]) => ({ label: `Industry: ${k}`, value: `${r2(v * 100)}% of ${weighted ? "position value" : "holdings"}`, tone: v >= 0.4 ? "warn" as const : "info" as const })),
    ],
    conclusion: high.length || (top[0]?.[1] ?? 0) >= 0.4 ? `Concentration risk: ${high.length} highly correlated pair${high.length === 1 ? "" : "s"}${(top[0]?.[1] ?? 0) >= 0.4 ? `, and ${r2(top[0][1] * 100)}% in ${top[0][0]}` : ""}. Correlated holdings tend to fall together.` : "No pair is highly correlated and no industry dominates.",
    unavailable: ms.length < members.length ? [`${members.length - ms.length} holding(s) without 30 sessions of history, or beyond the first ${BASKET_MAX}`] : [],
    matrix: { symbols: ms.map((m) => m.symbol), corr: corr.map((r) => r.map((x) => (x === null ? null : r2(x)))) },
  };
}

export type CrossBrief = {
  focus: string | null; relationships: Relationship[]; matrix: { symbols: string[]; corr: (number | null)[][] };
  note: string; verification: { blocking: string[]; warnings: string[] }; provenance: Provenance[]; generatedAt: string;
};

export const CROSS_NOTE = "Correlations are computed on daily returns over common dates and describe their window only. They change over time and are not permanent or predictive rules.";

export function crossAsset(i: CrossInput, now: Date): CrossBrief {
  const com = sourceGap("commodities").gaps, fx = sourceGap("forex").gaps;
  const port = concentration(i.portfolio);
  const { matrix, ...portRel } = port;
  const relationships: Relationship[] = [
    directionalAgreement(i.focus),
    bankParticipation(i.bank.index, i.bank.members),
    gapRel("gold-dxy-rates", "Gold + Dollar Index + Interest rates", "How do gold, the dollar and rates relate?", ["gold prices (MCX or a global benchmark)", "Dollar Index (DXY)", "interest-rate series", ...com.slice(0, 1)]),
    gapRel("crude-usdinr", "Crude oil + USD/INR", "How exposed is the rupee to crude oil?", ["crude oil prices (MCX or a global benchmark)", "USD/INR series", ...com.slice(0, 1), ...fx.slice(0, 1)]),
    rotationWithVolume(i.sectors, i.sectorVolume),
    volatilityRegime(i.vix, i.nifty, i.atmIvPct),
    cryptoRisk(i.btc, i.nifty),
    portRel,
  ];
  const v = verify([], i.provenance);
  return { focus: i.focus?.symbol ?? null, relationships, matrix, note: CROSS_NOTE, verification: { blocking: v.blocking, warnings: v.warnings }, provenance: i.provenance, generatedAt: now.toISOString() };
}
