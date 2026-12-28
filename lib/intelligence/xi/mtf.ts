/**
 * XI.06 — multi-timeframe technical intelligence (pure).
 *
 * Every value comes from engines that already exist: the XChart strategy indicator resolver
 * (`xchart-pro/strategy/indicators.ts`, which wraps the shared TA engine `lib/ta/indicators.ts`), the causal swing
 * pivots and support/resistance zones (`xchart-pro/analytics`), and the volume profile. This module only reads the
 * last completed bar of each timeframe, interprets it, and groups the readings into independent evidence families.
 *
 * No look-ahead: a timeframe is analysed on completed bars only (`completedBars`), every reading is taken at the
 * last of them, and a swing pivot counts only once the bars that confirm it have closed. Nothing repaints: the
 * reading for a bar never changes when later bars arrive (tested).
 *
 * Correlated indicators are not independent evidence: EMA, SMA, Supertrend, ADX and Ichimoku are one trend vote;
 * RSI, MACD, Stochastic, CCI and ROC are one momentum vote; and so on. A directional setup qualifies only when at
 * least five independent groups were evaluated. Agreement is a count of groups, not a probability of profit.
 */
import { STRATEGY_INDICATORS, type StrategyBars } from "../../xchart-pro/strategy/indicators.ts";
import { pivots, type OBar } from "../../xchart-pro/analytics/core.ts";
import { srZones } from "../../xchart-pro/analytics/trend.ts";
import { volumeProfile, MIN_VOLUME_SHARE } from "../../xchart-pro/analytics/volume-profile.ts";
import type { Bar } from "../market-data/data.ts";

// ---------------------------------------------------------------- profiles

export const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export type Horizon = "scalping" | "intraday" | "positional" | "swing" | "investment";
export type FrameRole = "execution" | "confirmation" | "higher";
export type Profile = { horizon: Horizon; label: string; frames: { tf: Timeframe; role: FrameRole }[]; fundamentals: boolean; note: string };

const P = (horizon: Horizon, label: string, exec: Timeframe, confirm: Timeframe[], higher: Timeframe, note: string, fundamentals = false): Profile => ({
  horizon, label, fundamentals, note,
  frames: [{ tf: exec, role: "execution" }, ...confirm.map((tf) => ({ tf, role: "confirmation" as const })), { tf: higher, role: "higher" }],
});

/** The programme's research profile for each horizon. */
export const PROFILES: Record<Horizon, Profile> = {
  scalping: P("scalping", "Scalping", "1m", ["3m", "5m"], "15m", "Needs intraday bars from a connected broker."),
  intraday: P("intraday", "Intraday", "5m", ["15m", "30m"], "1h", "Needs intraday bars from a connected broker."),
  positional: P("positional", "Positional", "1h", ["4h"], "1D", "The hourly and 4-hour frames need a connected broker."),
  swing: P("swing", "Swing", "1D", ["1W"], "1M", "Daily, weekly and monthly bars from the broker or the NSE end-of-day files."),
  investment: P("investment", "Investment", "1D", ["1W"], "1M", "Daily, weekly and monthly technical research, with the stored fundamentals and valuation.", true),
};
export const HORIZONS = Object.keys(PROFILES) as Horizon[];

export type FrameChoice = { exec?: string | null; confirm?: string | null; higher?: string | null };
const tfOf = (v: string | null | undefined): Timeframe | null => ((TIMEFRAMES as readonly string[]).includes(String(v)) ? (v as Timeframe) : null);

/**
 * The horizon's profile with the owner's own timeframes. Each choice replaces that role's frame; unset choices keep
 * the horizon's. The frames must run strictly from finer to coarser (execution < confirmation < higher), so the
 * evidence rule (higher frames must not oppose) keeps its meaning. Returns the reason when the choice is invalid.
 */
export function chooseFrames(horizon: Horizon, c: FrameChoice): { profile: Profile; custom: boolean } | { error: string } {
  const base = PROFILES[horizon];
  const exec = tfOf(c.exec) ?? base.frames.find((f) => f.role === "execution")!.tf;
  const higher = tfOf(c.higher) ?? base.frames.find((f) => f.role === "higher")!.tf;
  const confirm = c.confirm === "none" ? [] : tfOf(c.confirm) ? [tfOf(c.confirm)!] : base.frames.filter((f) => f.role === "confirmation").map((f) => f.tf);
  const custom = !!(tfOf(c.exec) || tfOf(c.higher) || tfOf(c.confirm) || c.confirm === "none");
  const order = [exec, ...confirm, higher];
  for (let i = 1; i < order.length; i++) if (TF_SECONDS[order[i]] <= TF_SECONDS[order[i - 1]]) {
    return { error: `Timeframes must run from finer to coarser: ${order.join(" → ")} does not (execution, then confirmation, then higher).` };
  }
  if (!custom) return { profile: base, custom };
  const intraday = order.some((tf) => TF_SECONDS[tf] < 86400);
  return {
    custom,
    profile: {
      ...base,
      frames: [{ tf: exec, role: "execution" }, ...confirm.map((tf) => ({ tf, role: "confirmation" as const })), { tf: higher, role: "higher" }],
      note: `Custom frames ${order.join(" → ")} on the ${base.label.toLowerCase()} rules.${intraday ? " Intraday frames need a connected broker." : ""}`,
    },
  };
}

export const TF_SECONDS: Record<Timeframe, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1D": 86400, "1W": 7 * 86400, "1M": 31 * 86400 };
/** Frames built from a finer frame the brokers serve (bucketed from the 09:15 IST open). */
export const DERIVED_FROM: Partial<Record<Timeframe, { tf: Timeframe; minutes: number }>> = { "3m": { tf: "1m", minutes: 3 }, "4h": { tf: "1h", minutes: 240 } };
export const isIntraday = (tf: Timeframe) => TF_SECONDS[tf] < 86400;

const SESSION_CLOSE_UTC = 10 * 3600; // 15:30 IST
const dayStart = (t: number) => Math.floor(t / 86400) * 86400;

/** When a bar starting at `t` closes. Intraday bars close at their end or at the session close, whichever is first. */
export function barCloseTime(t: number, tf: Timeframe): number {
  const ist = t + 19800;
  if (isIntraday(tf)) return Math.min(t + TF_SECONDS[tf], dayStart(ist) - 19800 + 15.5 * 3600); // 15:30 IST that session
  const d = new Date(dayStart(t) * 1000);
  if (tf === "1D") return dayStart(t) + SESSION_CLOSE_UTC;
  if (tf === "1W") {
    const monday = dayStart(t) - ((d.getUTCDay() + 6) % 7) * 86400;
    return monday + 4 * 86400 + SESSION_CLOSE_UTC; // Friday close
  }
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  while (lastDay.getUTCDay() === 0 || lastDay.getUTCDay() === 6) lastDay.setUTCDate(lastDay.getUTCDate() - 1);
  return lastDay.getTime() / 1000 + SESSION_CLOSE_UTC;
}

/**
 * The latest trading session a daily-or-higher bar series includes, judged at `at` (seconds): that day if its session
 * has closed, otherwise the previous weekday; weekends fall back to Friday. Used to judge broker daily, weekly and
 * monthly history by session, like the end-of-day files.
 */
export function sessionDate(at: number): string {
  let d = dayStart(at);
  if (at < d + SESSION_CLOSE_UTC) d -= 86400;
  while ([0, 6].includes(new Date(d * 1000).getUTCDay())) d -= 86400;
  return new Date(d * 1000).toISOString().slice(0, 10);
}

/**
 * Completed bars only: a bar still forming at `now` is left out, so nothing is read from an unfinished candle.
 * `dataThrough` (YYYY-MM-DD) is the latest daily session in the data behind an aggregated weekly or monthly bar: the
 * last period counts as complete only once its final session is in the data (or a later period has begun), so a week
 * resampled before Friday's file arrives is not read as the finished week.
 */
export function completedBars<T extends { t: number }>(bars: readonly T[], tf: Timeframe, now: Date, dataThrough?: string | null): { bars: T[]; dropped: number } {
  const n = now.getTime() / 1000;
  let end = bars.length;
  const done = (i: number) => {
    const close = barCloseTime(bars[i].t, tf);
    if (close > n) return false;
    if (i < bars.length - 1 || !dataThrough || (tf !== "1W" && tf !== "1M")) return true;
    return new Date(close * 1000).toISOString().slice(0, 10) <= dataThrough;
  };
  while (end > 0 && !done(end - 1)) end--;
  return { bars: bars.slice(0, end), dropped: bars.length - end };
}

// ---------------------------------------------------------------- indicator catalogue

export const INDICATOR_CLASSES = ["Leading", "Lagging", "Trend", "Momentum", "Volume", "Volatility", "Breadth", "OI and derivatives", "Market structure", "Statistical"] as const;
export type IndicatorClass = (typeof INDICATOR_CLASSES)[number];
/** The independent evidence families. Indicators in one family are correlated and give one vote together. */
export const GROUPS = ["trend", "momentum", "volume", "volatility", "structure", "statistical", "alignment", "derivatives", "breadth", "patterns"] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_LABEL: Record<Group, string> = {
  trend: "Trend", momentum: "Momentum", volume: "Volume", volatility: "Volatility", structure: "Market structure", statistical: "Statistical",
  alignment: "Timeframe alignment", derivatives: "OI and derivatives", breadth: "Market breadth", patterns: "Chart patterns",
};
/** Groups that describe conditions rather than direction: evaluated and shown, never counted as a directional vote. */
export const CONTEXT_GROUPS: ReadonlySet<Group> = new Set(["volatility", "statistical", "derivatives"]);
export const CONTEXT_REASON: Partial<Record<Group, string>> = {
  volatility: "Volatility sets stop distance and position size; it has no direction.",
  statistical: "Stretch and regression slope restate the trend and the volatility already counted; context only.",
  derivatives: "Open interest does not reveal who holds long or short positions, so no stance is taken from positioning.",
};

type IndicatorDef = { id: string; name: string; group: Group; classes: IndicatorClass[]; limitation?: string };
export const INDICATORS: IndicatorDef[] = [
  { id: "ema-stack", name: "EMA 9 / 20 / 50 / 200", group: "trend", classes: ["Trend", "Lagging"], limitation: "Lags turning points by design." },
  { id: "sma-50-200", name: "SMA 50 / 200", group: "trend", classes: ["Trend", "Lagging"] },
  { id: "supertrend", name: "Supertrend (10, 3)", group: "trend", classes: ["Trend", "Lagging"] },
  { id: "adx", name: "ADX 14 with +DI / −DI", group: "trend", classes: ["Trend", "Lagging"], limitation: "Below 20 the trend reading is weak and is treated as neutral." },
  { id: "ichimoku", name: "Ichimoku cloud (9, 26, 52)", group: "trend", classes: ["Trend", "Lagging"] },
  { id: "rsi", name: "RSI 14", group: "momentum", classes: ["Momentum", "Leading"] },
  { id: "macd", name: "MACD (12, 26, 9)", group: "momentum", classes: ["Momentum", "Lagging"] },
  { id: "stoch", name: "Stochastic (14, 3, 3)", group: "momentum", classes: ["Momentum", "Leading"] },
  { id: "cci", name: "CCI 20", group: "momentum", classes: ["Momentum", "Leading"] },
  { id: "roc", name: "ROC 12", group: "momentum", classes: ["Momentum", "Leading"] },
  { id: "rel-volume", name: "Relative volume (20)", group: "volume", classes: ["Volume", "Leading"] },
  { id: "obv", name: "OBV vs its 20-bar average", group: "volume", classes: ["Volume", "Leading"] },
  { id: "mfi", name: "MFI 14", group: "volume", classes: ["Volume", "Momentum", "Leading"] },
  { id: "cmf", name: "Chaikin money flow 20", group: "volume", classes: ["Volume", "Leading"] },
  { id: "vwap", name: "Session VWAP", group: "volume", classes: ["Volume", "Lagging"], limitation: "Intraday frames only." },
  { id: "volume-profile", name: "Volume profile point of control (100 bars)", group: "volume", classes: ["Volume", "Market structure"] },
  { id: "atr", name: "ATR 14 (% of price)", group: "volatility", classes: ["Volatility", "Lagging"] },
  { id: "bollinger", name: "Bollinger Bands (20, 2): %B and bandwidth", group: "volatility", classes: ["Volatility", "Statistical"] },
  { id: "keltner", name: "Keltner Channels (20, 2) and squeeze", group: "volatility", classes: ["Volatility"] },
  { id: "hv", name: "Historical volatility (20, annualised)", group: "volatility", classes: ["Volatility", "Statistical"] },
  { id: "swings", name: "Swing highs and lows", group: "structure", classes: ["Market structure", "Lagging"], limitation: "A swing is known only 3 bars after it, so the latest swing appears late." },
  { id: "bos-choch", name: "Break of structure / change of character", group: "structure", classes: ["Market structure", "Leading"] },
  { id: "breakout", name: "20-bar breakout / breakdown and retest", group: "structure", classes: ["Market structure", "Leading"] },
  { id: "sr-zones", name: "Support and resistance (demand / supply) zones", group: "structure", classes: ["Market structure", "Leading"], limitation: "Zones are clusters of confirmed swings, not order-book demand or supply." },
  { id: "fibonacci", name: "Fibonacci retracement of the last swing", group: "structure", classes: ["Market structure", "Leading"] },
  { id: "zscore", name: "Z-score of close vs SMA 20", group: "statistical", classes: ["Statistical"] },
  { id: "linreg", name: "Linear regression slope (50)", group: "statistical", classes: ["Statistical", "Trend"] },
];
export const INDICATOR_BY_ID = Object.fromEntries(INDICATORS.map((d) => [d.id, d]));

// ---------------------------------------------------------------- readings

export type Lean = "bullish" | "bearish" | "neutral";
export type Reading = { id: string; name: string; group: Group; classes: IndicatorClass[]; tf: Timeframe; value: string; lean: Lean | null; note: string; limitation?: string };
export type Level = { kind: string; price: number; note: string };
export type FrameAnalysis = { tf: Timeframe; bars: number; asOf: number; close: number; readings: Reading[]; levels: Level[] };

const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : NaN);
const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: 0 }) : "—");
const sign = (x: number, eps = 0): Lean => (x > eps ? "bullish" : x < -eps ? "bearish" : "neutral");

/** Minimum bars before a frame is analysed at all. */
export const MIN_FRAME_BARS = 60;

/**
 * One frame read at its last completed bar `asOf` (default: the last bar). Only bars[0..asOf] are used.
 */
export function analyzeFrame(all: readonly Bar[], tf: Timeframe, asOf = all.length - 1): FrameAnalysis | { tf: Timeframe; insufficient: string } {
  const bars = all.slice(0, asOf + 1);
  const n = bars.length;
  if (n < MIN_FRAME_BARS) return { tf, insufficient: `${n} completed bars; at least ${MIN_FRAME_BARS} are needed` };
  const sb: StrategyBars = { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) };
  const last = n - 1;
  const I = (id: string, p: Record<string, number> = {}) => {
    const d = STRATEGY_INDICATORS[id];
    const params = Object.fromEntries(d.params.map((q) => [q.key, p[q.key] ?? q.default]));
    return d.compute(sb, params);
  };
  const at = (s: number[] | undefined, i = last) => (s && Number.isFinite(s[i]) ? s[i] : NaN);
  const c = sb.close[last];
  const out: Reading[] = [];
  const add = (id: string, value: string, lean: Lean | null, note: string) => {
    const d = INDICATOR_BY_ID[id];
    out.push({ id, name: d.name, group: d.group, classes: d.classes, tf, value, lean, note, ...(d.limitation ? { limitation: d.limitation } : {}) });
  };
  const missing = (id: string, why: string) => add(id, "—", null, why);

  // Trend
  const e = [9, 20, 50, 200].map((len) => at(I("ema", { length: len }).value));
  if (e.every(Number.isFinite)) {
    const up = c > e[0] && e[0] > e[1] && e[1] > e[2] && e[2] > e[3], dn = c < e[0] && e[0] < e[1] && e[1] < e[2] && e[2] < e[3];
    add("ema-stack", e.map((x) => fmt(x)).join(" / "), up ? "bullish" : dn ? "bearish" : "neutral", up ? "Close above a rising stack (9 > 20 > 50 > 200)." : dn ? "Close below a falling stack (9 < 20 < 50 < 200)." : "The averages are not stacked in one order.");
  } else if (e.slice(0, 3).every(Number.isFinite)) {
    const up = c > e[0] && e[0] > e[1] && e[1] > e[2], dn = c < e[0] && e[0] < e[1] && e[1] < e[2];
    add("ema-stack", `${e.slice(0, 3).map((x) => fmt(x)).join(" / ")} / —`, up ? "bullish" : dn ? "bearish" : "neutral", `EMA 200 needs 200 bars (${n} available); read on 9 / 20 / 50.`);
  } else missing("ema-stack", "Not enough bars.");
  const s50 = at(I("sma", { length: 50 }).value), s200 = at(I("sma", { length: 200 }).value);
  if (Number.isFinite(s200)) add("sma-50-200", `${fmt(s50)} / ${fmt(s200)}`, c > s50 && s50 > s200 ? "bullish" : c < s50 && s50 < s200 ? "bearish" : "neutral", s50 > s200 ? "SMA 50 above SMA 200." : "SMA 50 below SMA 200.");
  else missing("sma-50-200", `SMA 200 needs 200 bars (${n} available).`);
  const st = I("supertrend");
  const stDir = at(st.dir);
  if (Number.isFinite(stDir)) add("supertrend", fmt(at(st.line)), c > at(st.line) ? "bullish" : "bearish", c > at(st.line) ? "Close above the Supertrend line." : "Close below the Supertrend line.");
  else missing("supertrend", "Not enough bars.");
  const ad = I("adx");
  const adxV = at(ad.adx), pdi = at(ad.pdi), mdi = at(ad.mdi);
  if (Number.isFinite(adxV)) add("adx", `${fmt(adxV, 1)} (+DI ${fmt(pdi, 1)} / −DI ${fmt(mdi, 1)})`, adxV < 20 ? "neutral" : sign(pdi - mdi), adxV < 20 ? "ADX below 20: no strong trend." : `ADX ${adxV >= 25 ? "25 or more" : "20–25"}: ${pdi > mdi ? "+DI leads" : "−DI leads"}.`);
  else missing("adx", "Not enough bars.");
  const ich = I("ichimoku");
  const sa = at(ich.spanA), sbv = at(ich.spanB);
  if (Number.isFinite(sa) && Number.isFinite(sbv)) {
    const top = Math.max(sa, sbv), bot = Math.min(sa, sbv);
    add("ichimoku", `cloud ${fmt(bot)}–${fmt(top)}`, c > top ? "bullish" : c < bot ? "bearish" : "neutral", c > top ? "Close above the cloud." : c < bot ? "Close below the cloud." : "Close inside the cloud.");
  } else missing("ichimoku", "Not enough bars (the cloud needs 78).");

  // Momentum
  const rsiV = at(I("rsi").value);
  add("rsi", fmt(rsiV, 1), rsiV >= 55 ? "bullish" : rsiV <= 45 ? "bearish" : "neutral", rsiV >= 70 ? "Above 70: strong, also stretched." : rsiV <= 30 ? "Below 30: weak, also stretched." : "55 / 45 thresholds.");
  const m = I("macd");
  const hist = at(m.hist);
  add("macd", `${fmt(at(m.macd))} / ${fmt(at(m.signal))} (hist ${fmt(hist)})`, sign(hist), hist > 0 ? "MACD above its signal." : hist < 0 ? "MACD below its signal." : "On its signal.");
  const so = I("stoch");
  const k = at(so.k), d = at(so.d);
  add("stoch", `%K ${fmt(k, 1)} / %D ${fmt(d, 1)}`, k > d && k > 50 ? "bullish" : k < d && k < 50 ? "bearish" : "neutral", k >= 80 ? "Above 80: overbought zone." : k <= 20 ? "Below 20: oversold zone." : "%K against %D and the 50 line.");
  const cciV = at(I("cci").value);
  add("cci", fmt(cciV, 0), cciV > 100 ? "bullish" : cciV < -100 ? "bearish" : "neutral", "±100 thresholds.");
  const rocV = at(I("roc", { length: 12 }).value);
  add("roc", `${fmt(rocV)}%`, sign(rocV), "Change over 12 bars.");

  // Volume
  const usable = bars.filter((b) => Number.isFinite(b.v) && b.v > 0).length / n;
  if (usable < MIN_VOLUME_SHARE) for (const id of ["rel-volume", "obv", "mfi", "cmf", "vwap", "volume-profile"]) missing(id, "No usable volume on this frame (index or missing volume).");
  else {
    const rv = at(I("rel_volume").value), up = c >= sb.open[last];
    add("rel-volume", `${fmt(rv)}×`, rv >= 1.5 ? (up ? "bullish" : "bearish") : "neutral", rv >= 1.5 ? `High volume on a ${up ? "rising" : "falling"} bar.` : "Volume near its average: no information.");
    const o = I("obv_sma");
    add("obv", `${fmt(at(o.obv), 0)} vs ${fmt(at(o.sma), 0)}`, sign(at(o.obv) - at(o.sma)), "OBV above its average means volume favours up bars.");
    const mf = at(I("mfi").value);
    add("mfi", fmt(mf, 1), mf >= 60 ? "bullish" : mf <= 40 ? "bearish" : "neutral", "60 / 40 thresholds.");
    const cm = at(I("cmf").value);
    add("cmf", fmt(cm, 3), cm > 0.05 ? "bullish" : cm < -0.05 ? "bearish" : "neutral", "±0.05 thresholds.");
    if (isIntraday(tf)) {
      const vw = at(I("vwap").value);
      if (Number.isFinite(vw)) add("vwap", fmt(vw), sign(c - vw), c > vw ? "Close above session VWAP." : "Close below session VWAP.");
      else missing("vwap", "No VWAP for this bar.");
    } else missing("vwap", "VWAP is a session measure; not read on daily or higher frames.");
    const vp = volumeProfile(bars.slice(-100));
    if (vp) add("volume-profile", `POC ${fmt(vp.pocPrice)} (value area ${fmt(vp.val)}–${fmt(vp.vah)})`, c > vp.vah ? "bullish" : c < vp.val ? "bearish" : "neutral", "Close against the value area of the last 100 bars.");
    else missing("volume-profile", "Not enough volume for a profile.");
  }

  // Volatility (context)
  const atrV = at(I("atr").value);
  add("atr", `${fmt(atrV)} (${fmt((atrV / c) * 100)}%)`, "neutral", "Sets stop distance; no direction.");
  const bs = I("bb_stats");
  const width = at(bs.width), minW = at(bs.minWidth), pctb = at(bs.pctb);
  add("bollinger", `%B ${fmt(pctb)} · width ${fmt(width)}%`, "neutral", Number.isFinite(minW) && width <= minW * 1.1 ? "Bandwidth near its 120-bar low: contraction." : pctb > 1 ? "Close above the upper band: expansion." : pctb < 0 ? "Close below the lower band: expansion." : "Inside the bands.");
  const bb = I("bb"), kc = I("keltner");
  const squeeze = at(bb.upper) < at(kc.upper) && at(bb.lower) > at(kc.lower);
  add("keltner", `${fmt(at(kc.lower))}–${fmt(at(kc.upper))}`, "neutral", squeeze ? "Bollinger inside Keltner: squeeze (volatility contraction)." : "No squeeze.");
  const rets: number[] = [];
  for (let i = Math.max(1, n - 20); i < n; i++) rets.push(Math.log(sb.close[i] / sb.close[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const perYear = tf === "1D" ? 252 : tf === "1W" ? 52 : tf === "1M" ? 12 : (252 * 22500) / TF_SECONDS[tf];
  add("hv", `${fmt(sd * Math.sqrt(perYear) * 100, 1)}%`, "neutral", "Annualised from 20 log returns.");

  // Market structure (swings are confirmed 3 bars later; pivots() never returns an unconfirmed swing)
  const ob = bars as unknown as OBar[];
  const pv = pivots(ob, last, 3);
  const highs = pv.filter((p) => p.kind === "high"), lows = pv.filter((p) => p.kind === "low");
  const levels: Level[] = [];
  if (highs.length >= 2 && lows.length >= 2) {
    const [h1, h2] = highs.slice(-2), [l1, l2] = lows.slice(-2);
    const hh = h2.price > h1.price, hl = l2.price > l1.price;
    add("swings", `highs ${fmt(h1.price)} → ${fmt(h2.price)}, lows ${fmt(l1.price)} → ${fmt(l2.price)}`, hh && hl ? "bullish" : !hh && !hl ? "bearish" : "neutral", hh && hl ? "Higher highs and higher lows." : !hh && !hl ? "Lower highs and lower lows." : "Mixed swing sequence.");
    levels.push({ kind: "Swing high", price: r2(h2.price), note: `confirmed ${new Date(bars[h2.confirmedAt].t * 1000).toISOString().slice(0, 10)}` }, { kind: "Swing low", price: r2(l2.price), note: `confirmed ${new Date(bars[l2.confirmedAt].t * 1000).toISOString().slice(0, 10)}` });
    const priorUp = hh && hl, priorDn = !hh && !hl;
    if (c > h2.price) add("bos-choch", `close ${fmt(c)} above swing high ${fmt(h2.price)}`, "bullish", priorDn ? "Change of character: a downtrend broke its last swing high." : "Break of structure to the upside.");
    else if (c < l2.price) add("bos-choch", `close ${fmt(c)} below swing low ${fmt(l2.price)}`, "bearish", priorUp ? "Change of character: an uptrend broke its last swing low." : "Break of structure to the downside.");
    else add("bos-choch", `inside ${fmt(l2.price)}–${fmt(h2.price)}`, "neutral", "No break of the last confirmed swings.");
    const lo = Math.min(h2.price, l2.price), hi = Math.max(h2.price, l2.price), span = hi - lo;
    if (span > 0) {
      const upLeg = h2.i > l2.i; // last leg up: retracement measured from the high
      const ret = upLeg ? (hi - c) / span : (c - lo) / span;
      for (const f of [0.382, 0.5, 0.618]) levels.push({ kind: `Fib ${f * 100}%`, price: r2(upLeg ? hi - f * span : lo + f * span), note: `of the ${upLeg ? "up" : "down"} leg ${fmt(lo)}–${fmt(hi)}` });
      if (ret < 0 || ret > 1) add("fibonacci", `outside the last swing range ${fmt(lo)}–${fmt(hi)}`, "neutral", "Price has left the last swing's range, so its retracement levels are not active.");
      else add("fibonacci", `${fmt(ret * 100, 1)}% retraced of the ${upLeg ? "up" : "down"} leg`, "neutral", "Levels only; a retracement depth has no direction by itself.");
    } else missing("fibonacci", "No swing range.");
  } else for (const id of ["swings", "bos-choch", "fibonacci"]) missing(id, "Fewer than two confirmed swing highs and lows.");
  const prevHigh = Math.max(...sb.high.slice(-21, -1)), prevLow = Math.min(...sb.low.slice(-21, -1));
  const brokeUp = c > prevHigh, brokeDn = c < prevLow;
  let retest = "";
  if (!brokeUp && !brokeDn) {
    // A retest: within the last 10 bars a close broke the prior 20-bar range, price came back to that level and held.
    for (let j = last - 1; j >= Math.max(21, last - 10); j--) {
      const ph = Math.max(...sb.high.slice(j - 20, j)), pl = Math.min(...sb.low.slice(j - 20, j));
      if (sb.close[j] > ph && Math.min(...sb.low.slice(j + 1)) <= ph + 0.5 * atrV && c > ph) { retest = `bullish retest of ${fmt(ph)}`; break; }
      if (sb.close[j] < pl && Math.max(...sb.high.slice(j + 1)) >= pl - 0.5 * atrV && c < pl) { retest = `bearish retest of ${fmt(pl)}`; break; }
    }
  }
  add("breakout", brokeUp ? `close above the 20-bar high ${fmt(prevHigh)}` : brokeDn ? `close below the 20-bar low ${fmt(prevLow)}` : retest || `inside ${fmt(prevLow)}–${fmt(prevHigh)}`,
    brokeUp || retest.startsWith("bullish") ? "bullish" : brokeDn || retest.startsWith("bearish") ? "bearish" : "neutral", brokeUp ? "Breakout." : brokeDn ? "Breakdown." : retest ? "Breakout level retested and held." : "No breakout.");
  const zones = srZones(ob, last).filter((z) => z.state !== "invalidated");
  const sup = zones.filter((z) => z.role === "support").sort((a, b) => b.hi - a.hi)[0], res = zones.filter((z) => z.role === "resistance").sort((a, b) => a.lo - b.lo)[0];
  if (sup) levels.push({ kind: "Support (demand) zone", price: r2((sup.lo + sup.hi) / 2), note: `${fmt(sup.lo)}–${fmt(sup.hi)}, ${sup.touches.length} touches, ${sup.state}` });
  if (res) levels.push({ kind: "Resistance (supply) zone", price: r2((res.lo + res.hi) / 2), note: `${fmt(res.lo)}–${fmt(res.hi)}, ${res.touches.length} touches, ${res.state}` });
  add("sr-zones", `${sup ? `support ${fmt(sup.lo)}–${fmt(sup.hi)}` : "no support"} · ${res ? `resistance ${fmt(res.lo)}–${fmt(res.hi)}` : "no resistance"}`, "neutral", "Levels for the plan; nearness to a zone is not a direction.");

  // Statistical (context)
  const z = at(I("zscore").value);
  add("zscore", fmt(z), "neutral", Math.abs(z) >= 2 ? "Stretched two standard deviations from its mean." : "Within two standard deviations.");
  const lr = I("linreg");
  add("linreg", `slope ${fmt(at(lr.slope), 3)} per bar`, "neutral", "Restates the trend; not a separate vote.");

  return { tf, bars: n, asOf: bars[last].t, close: c, readings: out, levels };
}

// ---------------------------------------------------------------- evidence groups and qualification

export type GroupVote = {
  group: Group; label: string; tf: Timeframe | null; lean: Lean | null; directional: boolean;
  supporting: string[]; contradicting: string[]; note: string;
};

/** One vote per group from its readings: the majority lean of the readings that have one; ties are neutral. */
export function groupVote(group: Group, tf: Timeframe | null, readings: readonly Reading[]): GroupVote {
  const rs = readings.filter((r) => r.group === group && r.lean !== null);
  const bull = rs.filter((r) => r.lean === "bullish"), bear = rs.filter((r) => r.lean === "bearish");
  const directional = !CONTEXT_GROUPS.has(group);
  const lean: Lean | null = !rs.length ? null : !directional ? "neutral" : bull.length > bear.length ? "bullish" : bear.length > bull.length ? "bearish" : "neutral";
  const side = lean === "bearish" ? bear : bull, other = lean === "bearish" ? bull : bear;
  return {
    group, label: GROUP_LABEL[group], tf, lean, directional,
    supporting: lean === "neutral" && directional ? [] : side.map((r) => `${r.name}: ${r.note}`),
    contradicting: lean === "neutral" && directional ? [...bull, ...bear].map((r) => `${r.name}: ${r.note}`) : other.map((r) => `${r.name}: ${r.note}`),
    note: !rs.length ? "No reading." : !directional ? CONTEXT_REASON[group] ?? "Context only." : `${bull.length} bullish, ${bear.length} bearish, ${rs.length - bull.length - bear.length} neutral of ${rs.length} readings; one vote for the group.`,
  };
}

/** Breadth lean from advances and declines: A/D ≥ 1.2 bullish, ≤ 0.8 bearish; only advances is bullish, only declines bearish. */
export function breadthLean(advances: number, declines: number): { lean: Lean | null; ratio: number | null } {
  if (!advances && !declines) return { lean: null, ratio: null };
  if (!declines) return { lean: "bullish", ratio: null };
  const ratio = advances / declines;
  return { lean: ratio >= 1.2 ? "bullish" : ratio <= 0.8 ? "bearish" : "neutral", ratio };
}

export type ExternalVote = { group: "derivatives" | "breadth" | "patterns"; lean: Lean | null; supporting: string[]; contradicting: string[]; note: string };

export const MIN_GROUPS = 5;
export const MIN_SUPPORTING = 3;
export const MAX_OPPOSING = 1;

export type Qualification = {
  status: "qualified" | "not-qualified" | "insufficient";
  direction: "bullish" | "bearish" | null;
  evaluated: number; supporting: Group[]; opposing: Group[]; neutral: Group[];
  unmet: string[]; summary: string;
};

/**
 * Qualify a direction from independent groups. Directional groups vote once each; context groups are listed but
 * never vote. Qualified when at least MIN_GROUPS directional groups were evaluated, at least MIN_SUPPORTING agree,
 * no more than MAX_OPPOSING oppose, and the timeframe alignment group does not oppose.
 */
export function qualify(votes: readonly GroupVote[]): Qualification {
  const dir = votes.filter((v) => v.directional && v.lean !== null);
  const bull = dir.filter((v) => v.lean === "bullish").map((v) => v.group), bear = dir.filter((v) => v.lean === "bearish").map((v) => v.group);
  const neutral = dir.filter((v) => v.lean === "neutral").map((v) => v.group);
  const direction = bull.length > bear.length ? "bullish" : bear.length > bull.length ? "bearish" : null;
  const supporting = direction === "bearish" ? bear : direction === "bullish" ? bull : [];
  const opposing = direction === "bearish" ? bull : direction === "bullish" ? bear : [];
  const unmet: string[] = [];
  if (dir.length < MIN_GROUPS) unmet.push(`Only ${dir.length} independent directional groups could be evaluated; at least ${MIN_GROUPS} are required.`);
  if (!direction) unmet.push("The groups do not lean one way.");
  else {
    if (supporting.length < MIN_SUPPORTING) unmet.push(`${supporting.length} groups support the ${direction} case; at least ${MIN_SUPPORTING} are required.`);
    if (opposing.length > MAX_OPPOSING) unmet.push(`${opposing.length} groups oppose it (${opposing.map((g) => GROUP_LABEL[g]).join(", ")}); at most ${MAX_OPPOSING} is allowed.`);
    if (opposing.includes("alignment")) unmet.push("The confirmation and higher timeframes oppose the execution timeframe.");
  }
  const status = dir.length < MIN_GROUPS ? "insufficient" : unmet.length ? "not-qualified" : "qualified";
  const summary = status === "qualified"
    ? `Qualified ${direction}: ${supporting.length} of ${dir.length} independent groups agree (${supporting.map((g) => GROUP_LABEL[g]).join(", ")}). A count of groups, not a probability.`
    : status === "insufficient" ? `Insufficient evidence: ${dir.length} of the required ${MIN_GROUPS} independent groups were evaluated.` : `Not qualified: ${unmet[0]}`;
  return { status, direction: status === "qualified" ? direction : null, evaluated: dir.length, supporting, opposing, neutral, unmet, summary };
}

export type FrameResult = { tf: Timeframe; role: FrameRole; source: string | null; analysis: FrameAnalysis | null; unavailable: string | null };

/** The alignment vote: each confirmation and higher frame contributes its trend vote; the majority is one vote. */
export function alignmentVote(frames: readonly FrameResult[]): GroupVote {
  const others = frames.filter((f) => f.role !== "execution" && f.analysis);
  const leans = others.map((f) => ({ f, v: groupVote("trend", f.tf, f.analysis!.readings) })).filter((x) => x.v.lean !== null);
  const bull = leans.filter((x) => x.v.lean === "bullish"), bear = leans.filter((x) => x.v.lean === "bearish");
  const lean: Lean | null = !leans.length ? null : bull.length > bear.length ? "bullish" : bear.length > bull.length ? "bearish" : "neutral";
  const line = (x: (typeof leans)[number]) => `${x.f.tf} (${x.f.role}) trend ${x.v.lean}`;
  return {
    group: "alignment", label: GROUP_LABEL.alignment, tf: null, lean, directional: true,
    supporting: (lean === "bearish" ? bear : lean === "bullish" ? bull : []).map(line),
    contradicting: (lean === "bearish" ? bull : lean === "bullish" ? bear : leans).map(line),
    note: !leans.length ? "No confirmation or higher frame could be analysed." : "The trend of the confirmation and higher frames, one vote together.",
  };
}

export type MtfResult = {
  profile: Profile; frames: FrameResult[]; votes: GroupVote[]; qualification: Qualification;
  classes: Record<IndicatorClass, string[]>;
};

/** Combines the frames of a profile and the external groups into the independent votes and the qualification. */
export function combineProfile(profile: Profile, frames: FrameResult[], external: ExternalVote[]): MtfResult {
  const exec = frames.find((f) => f.role === "execution");
  const votes: GroupVote[] = [];
  if (exec?.analysis) for (const g of ["trend", "momentum", "volume", "structure", "volatility", "statistical"] as const) votes.push(groupVote(g, exec.tf, exec.analysis.readings));
  votes.push(alignmentVote(frames));
  for (const x of external) {
    const directional = !CONTEXT_GROUPS.has(x.group);
    votes.push({ group: x.group, label: GROUP_LABEL[x.group], tf: exec?.tf ?? null, lean: x.lean === null ? null : directional ? x.lean : "neutral", directional, supporting: x.supporting, contradicting: x.contradicting, note: directional ? x.note : `${CONTEXT_REASON[x.group]} ${x.note}`.trim() });
  }
  const qualification = exec?.analysis ? qualify(votes) : { status: "insufficient" as const, direction: null, evaluated: 0, supporting: [], opposing: [], neutral: [], unmet: [`The execution timeframe (${exec?.tf ?? "—"}) could not be analysed: ${exec?.unavailable ?? "no bars"}.`], summary: `Insufficient evidence: the ${exec?.tf ?? ""} execution timeframe is unavailable.` };
  const classes = Object.fromEntries(INDICATOR_CLASSES.map((k) => [k, INDICATORS.filter((d) => d.classes.includes(k)).map((d) => d.name)])) as Record<IndicatorClass, string[]>;
  classes.Breadth = ["Advance / decline ratio", "Share of stocks above EMA 50 / 200"];
  classes["OI and derivatives"] = ["Futures basis", "Open interest change with price", "Put-call ratio (OI)"];
  return { profile, frames, votes, qualification, classes };
}
