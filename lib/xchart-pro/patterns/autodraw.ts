/**
 * XPattern AutoDraw catalogue (S.03): every validated pattern detector the platform already has, grouped into the
 * addendum's 14 categories, with the information shown behind each pattern's ⓘ.
 *
 * Nothing here detects anything. The detectors are the existing ones:
 * - candlestick (72) and chart, harmonic, Elliott and structure (42) patterns: the Python quant engine (B.17, B.18) via
 *   /api/charts/patterns; unavailable while the engine is not hosted;
 * - volume events (B.23), OI events (B.24), stop-run sweeps (B.40) and the user's XPattern Builder patterns (B.61): the
 *   TypeScript analytics, run in the browser on completed bars.
 * Order-flow patterns need executed trades with aggressor side, which no connected feed provides.
 *
 * The explanations are short original summaries of conventional usage. A pattern's geometric fit is never a
 * probability, and no historical performance is shown unless a validated backtest exists (custom patterns, B.61).
 */
/** Candlestick detectors of the engine: [code, name, bias, type] (checked against the Python source by the tests). */
export const ENGINE_CANDLES: readonly (readonly [string, string, "bullish" | "bearish" | "either" | "indecision", "reversal" | "continuation" | "indecision"])[] = [
  ["CDL2CROWS", "Two Crows", "bearish", "reversal"],
  ["CDL3BLACKCROWS", "Three Black Crows", "bearish", "reversal"],
  ["CDL3INSIDE", "Three Inside Up/Down", "either", "reversal"],
  ["CDL3LINESTRIKE", "Three-Line Strike", "either", "continuation"],
  ["CDL3OUTSIDE", "Three Outside Up/Down", "either", "reversal"],
  ["CDL3STARSINSOUTH", "Three Stars in the South", "bullish", "reversal"],
  ["CDL3WHITESOLDIERS", "Three White Soldiers", "bullish", "reversal"],
  ["CDLABANDONEDBABY", "Abandoned Baby", "either", "reversal"],
  ["CDLADVANCEBLOCK", "Advance Block", "bearish", "reversal"],
  ["CDLBELTHOLD", "Belt-hold", "either", "reversal"],
  ["CDLBREAKAWAY", "Breakaway", "either", "reversal"],
  ["CDLCLOSINGMARUBOZU", "Closing Marubozu", "either", "continuation"],
  ["CDLCONCEALBABYSWALL", "Concealing Baby Swallow", "bullish", "reversal"],
  ["CDLCOUNTERATTACK", "Counterattack", "either", "reversal"],
  ["CDLDARKCLOUDCOVER", "Dark Cloud Cover", "bearish", "reversal"],
  ["CDLDOJI", "Doji", "indecision", "indecision"],
  ["CDLDOJISTAR", "Doji Star", "either", "reversal"],
  ["CDLDRAGONFLYDOJI", "Dragonfly Doji", "bullish", "reversal"],
  ["CDLENGULFING", "Engulfing", "either", "reversal"],
  ["CDLEVENINGDOJISTAR", "Evening Doji Star", "bearish", "reversal"],
  ["CDLEVENINGSTAR", "Evening Star", "bearish", "reversal"],
  ["CDLGAPSIDESIDEWHITE", "Up/Down-gap Side-by-side White Lines", "either", "continuation"],
  ["CDLGRAVESTONEDOJI", "Gravestone Doji", "bearish", "reversal"],
  ["CDLHAMMER", "Hammer", "bullish", "reversal"],
  ["CDLHANGINGMAN", "Hanging Man", "bearish", "reversal"],
  ["CDLHARAMI", "Harami", "either", "reversal"],
  ["CDLHARAMICROSS", "Harami Cross", "either", "reversal"],
  ["CDLHIGHWAVE", "High-Wave Candle", "indecision", "indecision"],
  ["CDLHIKKAKE", "Hikkake", "either", "reversal"],
  ["CDLHIKKAKEMOD", "Modified Hikkake", "either", "reversal"],
  ["CDLHOMINGPIGEON", "Homing Pigeon", "bullish", "reversal"],
  ["CDLIDENTICAL3CROWS", "Identical Three Crows", "bearish", "reversal"],
  ["CDLINNECK", "In-Neck", "bearish", "continuation"],
  ["CDLINVERTEDHAMMER", "Inverted Hammer", "bullish", "reversal"],
  ["CDLKICKING", "Kicking", "either", "reversal"],
  ["CDLKICKINGBYLENGTH", "Kicking by Length", "either", "reversal"],
  ["CDLLADDERBOTTOM", "Ladder Bottom", "bullish", "reversal"],
  ["CDLLONGLEGGEDDOJI", "Long-Legged Doji", "indecision", "indecision"],
  ["CDLLONGLINE", "Long Line Candle", "either", "continuation"],
  ["CDLMARUBOZU", "Marubozu", "either", "continuation"],
  ["CDLMATCHINGLOW", "Matching Low", "bullish", "reversal"],
  ["CDLMATHOLD", "Mat Hold", "either", "continuation"],
  ["CDLMORNINGDOJISTAR", "Morning Doji Star", "bullish", "reversal"],
  ["CDLMORNINGSTAR", "Morning Star", "bullish", "reversal"],
  ["CDLONNECK", "On-Neck", "bearish", "continuation"],
  ["CDLPIERCING", "Piercing", "bullish", "reversal"],
  ["CDLRICKSHAWMAN", "Rickshaw Man", "indecision", "indecision"],
  ["CDLRISEFALL3METHODS", "Rising/Falling Three Methods", "either", "continuation"],
  ["CDLSEPARATINGLINES", "Separating Lines", "either", "continuation"],
  ["CDLSHOOTINGSTAR", "Shooting Star", "bearish", "reversal"],
  ["CDLSHORTLINE", "Short Line Candle", "either", "indecision"],
  ["CDLSPINNINGTOP", "Spinning Top", "indecision", "indecision"],
  ["CDLSTALLEDPATTERN", "Stalled Pattern", "bearish", "reversal"],
  ["CDLSTICKSANDWICH", "Stick Sandwich", "bullish", "reversal"],
  ["CDLTAKURI", "Takuri (Dragonfly Doji with very long lower shadow)", "bullish", "reversal"],
  ["CDLTASUKIGAP", "Tasuki Gap", "either", "continuation"],
  ["CDLTHRUSTING", "Thrusting", "bearish", "continuation"],
  ["CDLTRISTAR", "Tristar", "either", "reversal"],
  ["CDLUNIQUE3RIVER", "Unique 3 River", "bullish", "reversal"],
  ["CDLUPSIDEGAP2CROWS", "Upside Gap Two Crows", "bearish", "reversal"],
  ["CDLXSIDEGAP3METHODS", "Upside/Downside Gap Three Methods", "either", "continuation"],
  ["TXPTWEEZERS", "Tweezer Top/Bottom", "either", "reversal"],
  ["TXPWINDOW", "Rising/Falling Window", "either", "continuation"],
  ["TXPINSIDEBAR", "Inside Bar", "indecision", "indecision"],
  ["TXPOUTSIDEBAR", "Outside Bar", "either", "reversal"],
  ["TXPSTOMACH", "Above/Below the Stomach", "either", "reversal"],
  ["TXPTOWER", "Tower Top/Bottom", "either", "reversal"],
  ["TXPPAN", "Fry-pan Bottom / Dumpling Top", "either", "reversal"],
  ["TXPNR7", "Narrow Range (NR7)", "indecision", "indecision"],
  ["TXPNEWLINES", "Eight New Price Lines", "either", "reversal"],
  ["TXPKEYREVERSAL", "Key Reversal", "either", "reversal"],
  ["TXPGAPPING2", "Gapping Two Candles", "either", "continuation"],
];
/** Chart, structure, Elliott and harmonic detectors of the engine, by engine name (checked against the Python source). */
export const ENGINE_CHART: readonly string[] = ["double top", "double bottom", "triple top", "triple bottom", "head and shoulders", "inverse head and shoulders", "ascending triangle", "descending triangle", "symmetrical triangle", "rising wedge", "falling wedge", "rectangle", "ascending channel", "descending channel", "bull flag", "bear flag", "pennant (bullish)", "pennant (bearish)", "breakout and retest", "cup and handle", "inverted cup and handle", "rounding bottom", "rounding top", "broadening formation", "island top", "island bottom", "diamond top", "diamond bottom", "wolfe wave", "break of structure", "change of character", "elliott impulse candidate", "gartley (harmonic)", "bat (harmonic)", "butterfly (harmonic)", "crab (harmonic)", "deep crab (harmonic)", "shark (harmonic)", "cypher (harmonic)", "5-0 (harmonic)", "AB=CD (harmonic)", "three drives (harmonic)"];
/** Harmonic ratio windows of the engine (a number is an exact ratio; [lo, hi] a range), widened by the ratio tolerance. */
export const HARMONIC_WINDOWS: Readonly<Record<string, Readonly<Record<string, number | readonly [number, number]>>>> = {"gartley": {"AB_XA": 0.618, "BC_AB": [0.382, 0.886], "CD_BC": [1.272, 1.618], "AD_XA": 0.786}, "bat": {"AB_XA": [0.382, 0.5], "BC_AB": [0.382, 0.886], "CD_BC": [1.618, 2.618], "AD_XA": 0.886}, "butterfly": {"AB_XA": 0.786, "BC_AB": [0.382, 0.886], "CD_BC": [1.618, 2.24], "AD_XA": [1.272, 1.618]}, "crab": {"AB_XA": [0.382, 0.618], "BC_AB": [0.382, 0.886], "CD_BC": [2.24, 3.618], "AD_XA": 1.618}, "deep crab": {"AB_XA": 0.886, "BC_AB": [0.382, 0.886], "CD_BC": [2.0, 3.618], "AD_XA": 1.618}, "shark": {"BC_AB": [1.13, 1.618], "CD_XC": [0.886, 1.13]}, "cypher": {"AB_XA": [0.382, 0.618], "XC_XA": [1.13, 1.414], "CD_XC": 0.786}, "5-0": {"AB_XA": [1.13, 1.618], "BC_AB": [1.618, 2.24], "CD_BC": 0.5}};

export const AUTO_CATEGORIES = [
  "candlestick", "bullish-reversal", "bearish-reversal", "continuation", "indecision", "chart", "harmonic", "elliott",
  "structure", "volume", "oi", "order-flow", "liquidity", "custom",
] as const;
export type AutoCategory = (typeof AUTO_CATEGORIES)[number];
export const CATEGORY_LABELS: Record<AutoCategory, string> = {
  candlestick: "Candlestick patterns", "bullish-reversal": "Bullish reversal patterns", "bearish-reversal": "Bearish reversal patterns",
  continuation: "Continuation patterns", indecision: "Indecision patterns", chart: "Classical chart patterns", harmonic: "Harmonic patterns",
  elliott: "Elliott Wave patterns", structure: "Market structure patterns", volume: "Volume patterns", oi: "Open Interest patterns",
  "order-flow": "Order-flow patterns", liquidity: "Liquidity patterns", custom: "Custom user-defined patterns",
};
/** Categories with no detector on chart bars, and why. */
export const CATEGORY_UNAVAILABLE: Partial<Record<AutoCategory, string>> = {
  "order-flow": "Needs individual executed trades with aggressor side, which no connected feed provides (see the data capability assessment). Footprint and delta from a loaded trades file are under Order Flow.",
};

/** Where a pattern's detector runs. */
export type AutoEngine = "candles" | "chart" | "volume" | "oi" | "liquidity" | "custom";
export type Bias = "bullish" | "bearish" | "either" | "indecision";

export type AutoPatternType = {
  /** Stable id: `<engine>:<detector key>`. */
  id: string;
  name: string;
  engine: AutoEngine;
  /** The detector's own key (TA-Lib/TXP code, engine pattern name, event kind or custom pattern id). */
  key: string;
  categories: AutoCategory[];
  bias: Bias;
  explanation: string;
  interpretation: string;
  methodology: string;
  formation: string;
  confirmation: string;
  invalidation: string;
  limitations: string[];
  /** Data the detector needs beyond OHLC. */
  needs: ("engine" | "volume" | "oi")[];
};

const CANDLE_LIMITS = ["A candlestick pattern alone is a weak signal; context (trend, levels, volume) matters.", "Judged on completed bars only; the forming bar is never used."];
const ENGINE_NOTE = "Runs in the Python quant engine; unavailable until the engine is hosted.";

function candleType([code, name, bias, type]: (typeof ENGINE_CANDLES)[number]): AutoPatternType {
  const talib = code.startsWith("CDL");
  const cats: AutoCategory[] = ["candlestick"];
  if (type === "continuation") cats.push("continuation");
  else if (type === "indecision" || bias === "indecision") cats.push("indecision");
  else {
    if (bias === "bullish" || bias === "either") cats.push("bullish-reversal");
    if (bias === "bearish" || bias === "either") cats.push("bearish-reversal");
  }
  const dir = bias === "either" ? "Bullish or bearish depending on its form (reported per detection)" : bias === "indecision" ? "Indecision: neither side controlled the bars" : `Conventionally ${bias}`;
  return {
    id: `candles:${code}`, name, engine: "candles", key: code, categories: cats, bias,
    explanation: `${name} is a ${type} candlestick pattern built from the relationship between the bodies, shadows and gaps of its bars.`,
    interpretation: dir + (type === "continuation" ? ", read as a pause within the prevailing move." : type === "reversal" ? ", read as a possible turn in the prior move." : "."),
    methodology: talib ? `TA-Lib ${code} (the open-source TA-Lib rule set) on completed bars, evaluated by the quant engine.` : `TradestXPro rule ${code} (published in the engine source) on completed bars.`,
    formation: "The pattern's bars satisfy the body, shadow and gap rules of the detector; reported on its last bar.",
    confirmation: "Confirmed when a later bar (within 3 bars) closes beyond the pattern's range in the pattern's direction.",
    invalidation: "Invalidated when price closes beyond the opposite side of the pattern's range first.",
    limitations: [...CANDLE_LIMITS, ENGINE_NOTE], needs: ["engine"],
  };
}

type ChartInfo = { cats: AutoCategory[]; bias: Bias; explanation: string; formation: string; interpretation: string };
const REV_TOP = (explanation: string, formation: string): ChartInfo => ({ cats: ["chart", "bearish-reversal"], bias: "bearish", explanation, formation, interpretation: "Conventionally bearish: the prior advance may be ending." });
const REV_BOT = (explanation: string, formation: string): ChartInfo => ({ cats: ["chart", "bullish-reversal"], bias: "bullish", explanation, formation, interpretation: "Conventionally bullish: the prior decline may be ending." });
const CONT = (bias: Bias, explanation: string, formation: string): ChartInfo => ({ cats: ["chart", "continuation"], bias, explanation, formation, interpretation: bias === "either" ? "Direction comes from the side that breaks first." : `Conventionally ${bias}: a pause before the move may resume.` });
const CHART_INFO: Record<string, ChartInfo> = {
  "double top": REV_TOP("Two swing highs at about the same level separated by a swing low.", "Two highs within the price tolerance; the low between them is the neckline."),
  "double bottom": REV_BOT("Two swing lows at about the same level separated by a swing high.", "Two lows within the price tolerance; the high between them is the neckline."),
  "triple top": REV_TOP("Three swing highs at about the same level.", "Three highs within the tolerance with two intervening lows forming the neckline."),
  "triple bottom": REV_BOT("Three swing lows at about the same level.", "Three lows within the tolerance with two intervening highs forming the neckline."),
  "head and shoulders": REV_TOP("A higher high (head) between two lower highs (shoulders).", "Shoulders within the tolerance of each other, head above both; the lows between them form the neckline."),
  "inverse head and shoulders": REV_BOT("A lower low (head) between two higher lows (shoulders).", "Shoulders within the tolerance, head below both; the highs between them form the neckline."),
  "ascending triangle": CONT("bullish", "Flat resistance with rising swing lows.", "At least two highs near one level and at least two higher lows converging toward it."),
  "descending triangle": CONT("bearish", "Flat support with falling swing highs.", "At least two lows near one level and at least two lower highs converging toward it."),
  "symmetrical triangle": CONT("either", "Falling highs and rising lows converging.", "Lower highs and higher lows whose boundary lines converge."),
  "rising wedge": { cats: ["chart", "bearish-reversal"], bias: "bearish", explanation: "Rising highs and lows whose boundaries converge upward.", formation: "Both boundary lines slope up and converge; the lower line rises faster.", interpretation: "Conventionally bearish: the advance is narrowing." },
  "falling wedge": { cats: ["chart", "bullish-reversal"], bias: "bullish", explanation: "Falling highs and lows whose boundaries converge downward.", formation: "Both boundary lines slope down and converge; the upper line falls faster.", interpretation: "Conventionally bullish: the decline is narrowing." },
  rectangle: CONT("either", "Price oscillating between parallel horizontal support and resistance.", "At least two highs and two lows near two horizontal levels."),
  "ascending channel": CONT("either", "Parallel rising boundaries containing the swings.", "Swing highs and lows each fit rising lines of similar slope."),
  "descending channel": CONT("either", "Parallel falling boundaries containing the swings.", "Swing highs and lows each fit falling lines of similar slope."),
  "bull flag": CONT("bullish", "A sharp advance (pole) followed by a small counter-trend channel.", "A strong up-leg, then a short, shallow down-sloping consolidation."),
  "bear flag": CONT("bearish", "A sharp decline (pole) followed by a small counter-trend channel.", "A strong down-leg, then a short, shallow up-sloping consolidation."),
  "pennant (bullish)": CONT("bullish", "A sharp advance followed by a small converging consolidation.", "A strong up-leg, then a short symmetrical narrowing."),
  "pennant (bearish)": CONT("bearish", "A sharp decline followed by a small converging consolidation.", "A strong down-leg, then a short symmetrical narrowing."),
  "breakout and retest": CONT("either", "A level is broken and later revisited from the other side.", "A close through a swing level, then a return to it that holds."),
  "cup and handle": CONT("bullish", "A rounded base followed by a small pullback near the prior high.", "A U-shaped decline and recovery of limited depth, then a shallow handle."),
  "inverted cup and handle": CONT("bearish", "An inverted rounded top followed by a small bounce near the prior low.", "An inverted U of limited depth, then a shallow handle."),
  "rounding bottom": REV_BOT("A gradual, rounded decline and recovery.", "Swing lows forming a curved base over a minimum number of bars."),
  "rounding top": REV_TOP("A gradual, rounded advance and decline.", "Swing highs forming a curved top over a minimum number of bars."),
  "broadening formation": { cats: ["chart"], bias: "either", explanation: "Higher highs and lower lows diverging.", formation: "Successive swings widen: rising highs and falling lows.", interpretation: "Expanding volatility; direction comes from the side that breaks." },
  "island top": REV_TOP("A cluster of bars isolated above gaps on both sides.", "A gap up, a group of bars that never fill it, then a gap down."),
  "island bottom": REV_BOT("A cluster of bars isolated below gaps on both sides.", "A gap down, a group of bars that never fill it, then a gap up."),
  "diamond top": REV_TOP("A broadening then narrowing formation after an advance.", "Widening swings followed by converging swings."),
  "diamond bottom": REV_BOT("A broadening then narrowing formation after a decline.", "Widening swings followed by converging swings."),
  "wolfe wave": { cats: ["chart"], bias: "either", explanation: "Five alternating swings in a converging channel, with the fifth overshooting the line through points 1 and 3.", formation: "Points 1–5 alternate; 3 beyond 1, 4 inside 1–2, 5 beyond the 1–3 line.", interpretation: "Bullish when point 5 is a low, bearish when it is a high." },
  "break of structure": { cats: ["structure"], bias: "either", explanation: "Price closes beyond the most recent swing in the direction of the existing structure.", formation: "A close above the last swing high in an up-structure (or below the last swing low in a down-structure).", interpretation: "The existing structure continued." },
  "change of character": { cats: ["structure"], bias: "either", explanation: "Price closes beyond the most recent swing against the existing structure.", formation: "A close below the last swing low in an up-structure (or above the last swing high in a down-structure).", interpretation: "The structure may be changing direction." },
  "elliott impulse candidate": { cats: ["elliott"], bias: "either", explanation: "Five alternating waves that satisfy the three hard impulse rules.", formation: "Wave 2 does not retrace all of wave 1, wave 3 is not the shortest, wave 4 does not overlap wave 1.", interpretation: "A candidate count only: other counts of the same swings are possible." },
};

function chartType(name: string): AutoPatternType {
  const harmonic = name.endsWith("(harmonic)");
  const base = harmonic ? name.replace(" (harmonic)", "") : name;
  const info: ChartInfo = harmonic
    ? { cats: ["harmonic"], bias: "either", explanation: `${base.toUpperCase() === base ? base : base[0].toUpperCase() + base.slice(1)} is a harmonic pattern: alternating swings whose leg ratios fall in published Fibonacci windows.`, formation: HARMONIC_WINDOWS[base] ? `Leg ratios within: ${Object.entries(HARMONIC_WINDOWS[base]).map(([k, w]) => `${k.replace("_", "/")} ${Array.isArray(w) ? `${w[0]}–${w[1]}` : w}`).join(", ")} (each widened by the ratio tolerance).` : base === "AB=CD" ? "CD leg about equal to AB in price (within the tolerance), with BC a 0.382–0.886 retracement." : "Three drives in one direction with 1.272–1.618 extensions and 0.618–0.786 corrections.", interpretation: "Bullish when the final point D is a low, bearish when it is a high." }
    : CHART_INFO[name];
  const title = base[0].toUpperCase() + base.slice(1) + (harmonic ? " (harmonic)" : "");
  return {
    id: `chart:${name}`, name: title, engine: "chart", key: name, categories: info.cats, bias: info.bias,
    explanation: info.explanation, interpretation: info.interpretation,
    methodology: harmonic
      ? "Engine swing detection (pivot sensitivity = bars each side), then every alternating 5-point swing sequence is tested against the ratio windows. Reported at the bar that confirmed point D, never at D itself."
      : "Engine swing detection on completed bars (pivot sensitivity = bars each side, minimum swing size), then rule-based geometry with the price tolerance. Reported at the bar its last swing was confirmed.",
    formation: info.formation,
    confirmation: harmonic ? "A 38.2% retracement of the C→D leg (a reaction away from D has started)." : "A close beyond the pattern's confirmation level (neckline or boundary) in the pattern's direction.",
    invalidation: harmonic ? "A close beyond D by the ratio tolerance." : "A close beyond the invalidation level stated with the detection.",
    limitations: ["Rule-based approximation of a discretionary pattern; borderline cases are judgment calls.", "Targets are measured-move or ratio projections, not forecasts.", ENGINE_NOTE],
    needs: ["engine"],
  };
}

const TS_TYPES: AutoPatternType[] = [
  { id: "volume:spike", name: "Volume spike", engine: "volume", key: "spike", categories: ["volume"], bias: "either", explanation: "Bar volume far above its recent average.", interpretation: "Participation surged; direction is the bar's own.", methodology: "XVolume (B.23): z-score of log volume against the previous 50 bars ≥ 2.5, on completed bars.", formation: "One bar whose volume z-score is at least 2.5.", confirmation: "Known at the bar's close.", invalidation: "None: it is an event, not a forecast.", limitations: ["Volume from the data source; spikes on illiquid symbols can be noise."], needs: ["volume"] },
  { id: "volume:climax-up", name: "Buying climax (volume)", engine: "volume", key: "climax-up", categories: ["volume", "bearish-reversal"], bias: "bearish", explanation: "Very high volume on a wide up bar making a new range high.", interpretation: "Conventionally a possible exhaustion of buying.", methodology: "XVolume: volume spike on an up bar at a 50-bar high.", formation: "Spike volume, up bar, new 50-bar high.", confirmation: "Known at the bar's close.", invalidation: "None.", limitations: ["Climax is a label for the bar, not a confirmed top."], needs: ["volume"] },
  { id: "volume:climax-down", name: "Selling climax (volume)", engine: "volume", key: "climax-down", categories: ["volume", "bullish-reversal"], bias: "bullish", explanation: "Very high volume on a wide down bar making a new range low.", interpretation: "Conventionally a possible exhaustion of selling.", methodology: "XVolume: volume spike on a down bar at a 50-bar low.", formation: "Spike volume, down bar, new 50-bar low.", confirmation: "Known at the bar's close.", invalidation: "None.", limitations: ["Climax is a label for the bar, not a confirmed bottom."], needs: ["volume"] },
  { id: "volume:dry-up", name: "Volume dry-up", engine: "volume", key: "dry-up", categories: ["volume", "indecision"], bias: "indecision", explanation: "Bar volume far below its recent average.", interpretation: "Participation faded.", methodology: "XVolume: z-score of log volume ≤ −1.5.", formation: "One bar whose volume z-score is at most −1.5.", confirmation: "Known at the bar's close.", invalidation: "None.", limitations: ["Holidays and half sessions also dry up volume."], needs: ["volume"] },
  { id: "oi:expansion", name: "OI expansion", engine: "oi", key: "expansion", categories: ["oi"], bias: "either", explanation: "Futures open interest rose far more than usual.", interpretation: "New positions were opened; with price up this is conventionally read as long build-up, with price down as short build-up.", methodology: "XInterest (B.24): z-score of daily OI change against the previous 50 days ≥ 2 (end of day).", formation: "One day whose OI-change z-score is at least 2.", confirmation: "Known after the day's OI is published.", invalidation: "None.", limitations: ["End-of-day OI only; OI does not show who opened the positions."], needs: ["oi"] },
  { id: "oi:contraction", name: "OI contraction", engine: "oi", key: "contraction", categories: ["oi"], bias: "either", explanation: "Futures open interest fell far more than usual.", interpretation: "Positions were closed; with price up conventionally short covering, with price down long unwinding.", methodology: "XInterest: z-score of daily OI change ≤ −2 (end of day).", formation: "One day whose OI-change z-score is at most −2.", confirmation: "Known after the day's OI is published.", invalidation: "None.", limitations: ["End-of-day OI only; expiry roll-overs distort OI changes."], needs: ["oi"] },
  { id: "liquidity:high-sweep", name: "Stop-run above a prior high", engine: "liquidity", key: "high-sweep", categories: ["liquidity", "bearish-reversal"], bias: "bearish", explanation: "Price traded above a prior 20-bar high and closed back below it.", interpretation: "Buy stops above the high may have been run; conventionally bearish if price stays below.", methodology: "B.40 stop-run sweeps: a bar trades beyond the prior 20-bar extreme and a close back inside follows within 2 bars.", formation: "High above the prior extreme, then a close back inside.", confirmation: "Known at the close that came back inside.", invalidation: "A later close back above the swept level.", limitations: ["Bars do not show where stops actually rest."], needs: [] },
  { id: "liquidity:low-sweep", name: "Stop-run below a prior low", engine: "liquidity", key: "low-sweep", categories: ["liquidity", "bullish-reversal"], bias: "bullish", explanation: "Price traded below a prior 20-bar low and closed back above it.", interpretation: "Sell stops below the low may have been run; conventionally bullish if price stays above.", methodology: "B.40 stop-run sweeps (mirror of the high sweep).", formation: "Low below the prior extreme, then a close back inside.", confirmation: "Known at the close that came back inside.", invalidation: "A later close back below the swept level.", limitations: ["Bars do not show where stops actually rest."], needs: [] },
];

/** Every built-in pattern type, in catalogue order. Custom patterns are added per user (customType). */
export const AUTO_PATTERN_TYPES: AutoPatternType[] = [...ENGINE_CANDLES.map(candleType), ...ENGINE_CHART.map(chartType), ...TS_TYPES];
export const AUTO_PATTERN_BY_ID: Readonly<Record<string, AutoPatternType>> = Object.fromEntries(AUTO_PATTERN_TYPES.map((t) => [t.id, t]));

/** A user's XPattern Builder pattern as a catalogue entry. */
export function customType(p: { id: string; name: string; bias: "bullish" | "bearish" | "neutral"; description?: string }): AutoPatternType {
  return {
    id: `custom:${p.id}`, name: p.name, engine: "custom", key: p.id, categories: ["custom"], bias: p.bias === "neutral" ? "either" : p.bias,
    explanation: p.description || "Your own XPattern Builder pattern.", interpretation: p.bias === "neutral" ? "No direction set." : `You marked it ${p.bias}.`,
    methodology: "Your declarative conditions (XPattern Builder, B.61), evaluated on completed bars.", formation: "Every condition holds on the pattern's bars.",
    confirmation: "Known at the close of the pattern's last bar.", invalidation: "None defined.", limitations: ["Performance only from the XPattern backtester (B.61), on the bars you test."], needs: [],
  };
}
