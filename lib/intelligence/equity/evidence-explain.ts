// Plain-language explanations of the Equity AI evidence lines (lib/intelligence/technical/regime.ts and
// the equity setup), with the actual numbers, plus a "when to buy" checklist. Pure; unit tested.
// Numbers are read from the evidence `detail` text, whose format is fixed by the engine.

export type Effect = "bullish" | "bearish" | "neutral" | "caution";
export type EvidenceTile = {
  id: string; title: string; reading: string; effect: Effect;
  what: string; here: string[]; terms: { term: string; meaning: string }[]; use: string;
};
type Ev = { id: string; label: string; detail: string };

const num = (s: string, re: RegExp) => {
  const m = s.match(re);
  return m ? Number(m[1].replace(/,/g, "")) : null;
};
const N = "(-?[\\d,]+(?:\\.\\d+)?)";
const f = (v: number | null, d = 2) => (v === null ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: d }));
const pctDiff = (a: number | null, b: number | null) => (a !== null && b ? ((a / b - 1) * 100) : null);

/** All numbers the explanations and the checklist use, parsed once. */
export function readings(evidence: Ev[]) {
  const d = (id: string) => evidence.find((e) => e.id === id)?.detail ?? "";
  const ma = d("ma-alignment"), adx = d("adx"), mom = d("momentum"), vol = d("volatility"), bw = d("bandwidth"), rv = d("volume");
  const rb = evidence.find((e) => e.id === "range-break");
  return {
    close: num(ma, new RegExp(`Close ${N}`)), ema20: num(ma, new RegExp(`EMA20 ${N}`)), ema50: num(ma, new RegExp(`EMA50 ${N}`)),
    ema200: num(ma, new RegExp(`EMA200 ${N}`)), slope50: num(ma, new RegExp(`slope ${N}%`)),
    adx: num(adx, new RegExp(`ADX ${N}`)), pdi: num(adx, new RegExp(`\\+DI ${N}`)), mdi: num(adx, new RegExp(`−DI ${N}`)),
    roc20: num(mom, new RegExp(`rate of change ${N}%`)), rsi: num(mom, new RegExp(`RSI\\(14\\) ${N}`)),
    rv20: num(vol, new RegExp(`\\(20\\) ${N}%`)), rvPct: num(vol, new RegExp(`\\(${N}th percentile`)), atrPct: num(vol, new RegExp(`ATR\\(14\\) ${N}%`)),
    atrRatio: num(vol, new RegExp(`ATR14/ATR50 ${N}`)),
    bw: num(bw, new RegExp(`Bandwidth ${N}%`)), bwPct: num(bw, new RegExp(`\\(${N}th percentile`)),
    relVol: num(rv, new RegExp(`volume ${N}×`)), valueCr: num(rv, new RegExp(`₹${N} crore`)),
    crosses: num(d("crosses"), new RegExp(`^${N} crossings`)),
    breakout: rb ? rb.label === "Breakout" : null,
  };
}
export type Readings = ReturnType<typeof readings>;

export function explainEvidence(evidence: Ev[]): EvidenceTile[] {
  const r = readings(evidence);
  const out: EvidenceTile[] = [];
  for (const e of evidence) {
    const t = tile(e, r);
    if (t) out.push(t);
  }
  return out;
}

function tile(e: Ev, r: Readings): EvidenceTile | null {
  switch (e.id) {
    case "ma-alignment": {
      const { close, ema20, ema50, ema200, slope50 } = r;
      const above = [ema20, ema50, ema200].filter((x) => x !== null && close !== null && close > x).length;
      const stacked = ema20 !== null && ema50 !== null && ema200 !== null && ema20 > ema50 && ema50 > ema200;
      const effect: Effect = close !== null && ema200 !== null && close < ema200 ? "bearish" : stacked && above === 3 ? "bullish" : "neutral";
      return {
        id: e.id, title: "Moving averages (trend)", reading: e.detail, effect,
        what: "An EMA (exponential moving average) is the average closing price over N days, weighting recent days more. EMA20 ≈ 1 month (short-term trend), EMA50 ≈ 2½ months (medium-term), EMA200 ≈ 10 months (long-term). Price above a rising average = buyers in control over that period.",
        here: [
          `Price ₹${f(close)} is ${dir(close, ema20)} the 20-day (${sp(close, ema20)}), ${dir(close, ema50)} the 50-day (${sp(close, ema50)}) and ${dir(close, ema200)} the 200-day average (${sp(close, ema200)}).`,
          ema200 !== null && close !== null ? (close > ema200 ? "Above the 200-day: the long-term trend is still up." : "Below the 200-day: the long-term trend is down; most buy setups avoid this.") : "Not enough history for the 200-day average.",
          ema20 !== null && ema50 !== null ? (ema20 > ema50 ? "The 20-day is above the 50-day: short-term momentum is with the trend." : "The 20-day is below the 50-day: the short-term trend has turned down (a pullback or correction).") : "",
          slope50 !== null ? `The 50-day average moved ${f(slope50)}% over the last 10 days: ${slope50 > 0.5 ? "rising" : slope50 < -0.5 ? "falling" : "flat"}.` : "",
        ].filter(Boolean),
        terms: [
          { term: "EMA vs SMA", meaning: "An EMA reacts faster to new prices than a simple average (SMA)." },
          { term: "Stacked averages", meaning: "20 > 50 > 200 with price above all three is the classic healthy uptrend." },
          { term: "Slope", meaning: "Whether the average itself is rising or falling; a flat 50-day means no medium-term trend." },
        ],
        use: "Buy pullbacks toward a rising 20- or 50-day average while price stays above the 200-day. A close back below the 50-day is an early warning; below the 200-day the uptrend is broken.",
      };
    }
    case "adx": {
      const { adx, pdi, mdi } = r;
      const up = pdi !== null && mdi !== null && pdi > mdi;
      const effect: Effect = adx === null ? "neutral" : adx >= 25 ? (up ? "bullish" : "bearish") : adx < 20 ? "neutral" : up ? "bullish" : "caution";
      return {
        id: e.id, title: "ADX — trend strength", reading: e.detail, effect,
        what: "ADX (Average Directional Index, 14 days) measures how STRONG a trend is on a 0–100 scale, not its direction. Below 20 = no real trend (sideways), 20–25 = a trend may be starting, above 25 = trending, above 40 = very strong. +DI and −DI show direction: +DI above −DI means upward pressure dominates.",
        here: [
          adx !== null ? `ADX is ${f(adx, 1)}: ${adx >= 40 ? "a very strong trend" : adx >= 25 ? "a trending market" : adx >= 20 ? "a weak trend that may be forming" : "no meaningful trend: the stock is moving sideways"}.` : "",
          pdi !== null && mdi !== null ? `+DI ${f(pdi, 1)} vs −DI ${f(mdi, 1)}: ${up ? "buyers have the upper hand" : "sellers have the upper hand"}${Math.abs(pdi - mdi) > 10 ? " by a clear margin" : ", but only slightly"}.` : "",
          adx !== null && adx < 20 ? "Trend-following (breakout) trades often fail in this condition; range trading or waiting works better." : "",
        ].filter(Boolean),
        terms: [
          { term: "+DI / −DI", meaning: "Positive and negative directional indicators: how much of the recent range was up-moves vs down-moves." },
          { term: "DI crossover", meaning: "+DI crossing above −DI is an early bullish signal; it matters more when ADX is rising above 20." },
        ],
        use: "For a trend buy, look for ADX rising through 20–25 with +DI above −DI. If ADX is below 20, wait for a breakout to start a trend.",
      };
    }
    case "momentum": {
      const { roc20, rsi } = r;
      const effect: Effect = rsi === null ? "neutral" : rsi > 75 ? "caution" : rsi >= 50 && (roc20 ?? 0) > 0 ? "bullish" : rsi < 40 ? "bearish" : "neutral";
      return {
        id: e.id, title: "Momentum (ROC and RSI)", reading: e.detail, effect,
        what: "Rate of change (ROC-20) is the % price change over the last 20 days. RSI(14) is a 0–100 gauge of recent gains vs losses: above 50 = buyers stronger, above 70 = overbought (ran up fast, often pauses), below 30 = oversold (fell fast).",
        here: [
          roc20 !== null ? `The price is ${roc20 >= 0 ? "up" : "down"} ${f(Math.abs(roc20))}% over 20 days.` : "",
          rsi !== null ? `RSI ${f(rsi, 1)}: ${rsi > 75 ? "overbought — better to wait for a dip than chase" : rsi >= 60 ? "strong momentum" : rsi >= 50 ? "mildly positive" : rsi >= 40 ? "slightly below the 50 line — momentum is soft/neutral" : rsi >= 30 ? "weak" : "oversold — can bounce, but in a downtrend it can stay low"}.` : "",
        ].filter(Boolean),
        terms: [
          { term: "RSI 50 line", meaning: "In uptrends RSI usually holds above 40–50 on dips; a move back above 50 often confirms the next leg up." },
          { term: "Divergence", meaning: "Price making a new high while RSI does not is an early sign of fading momentum." },
        ],
        use: "Buy signals are stronger when RSI moves back above 50 (or bounces from 40–50 in an uptrend) and ROC turns positive. Avoid fresh buys with RSI above 75.",
      };
    }
    case "volatility": {
      const { rv20, rvPct, atrPct, atrRatio } = r;
      const effect: Effect = atrRatio !== null && atrRatio > 1.3 ? "caution" : rvPct !== null && rvPct < 30 ? "neutral" : "neutral";
      return {
        id: e.id, title: "Volatility (how much it swings)", reading: e.detail, effect,
        what: "Realised volatility is how much the price actually moved over the last 20 days, expressed per year (e.g. 25% means a typical year moves about ±25%). The percentile compares today with the last year (0 = calmest, 100 = wildest). ATR (Average True Range, 14 days) is the average daily range including gaps, here as % of price. ATR14/ATR50 compares recent swings with the longer average.",
        here: [
          rv20 !== null ? `Annualised volatility ${f(rv20, 1)}%${rvPct !== null ? `, at the ${f(rvPct, 0)}th percentile of the past year — ${rvPct < 30 ? "calmer than usual" : rvPct > 70 ? "more volatile than usual" : "about normal"}` : ""}.` : "",
          atrPct !== null && r.close !== null ? `ATR ${f(atrPct)}% ≈ ₹${f((atrPct / 100) * r.close)} a day: a normal day moves about that much, so a stop closer than ~1.5–2 ATR (₹${f((atrPct / 100) * r.close * 1.5)}–${f((atrPct / 100) * r.close * 2)}) is likely to be hit by noise.` : "",
          atrRatio !== null ? `ATR14/ATR50 ${f(atrRatio)}: recent swings are ${atrRatio > 1.2 ? "expanding (bigger than usual — moves are getting violent)" : atrRatio < 0.85 ? "contracting (quieter than usual — often before a breakout)" : "roughly normal"}.` : "",
        ].filter(Boolean),
        terms: [
          { term: "ATR stop", meaning: "Stops are usually placed 1.5–3 ATR below entry, or below a swing low." },
          { term: "Position size", meaning: "Higher volatility → wider stop → fewer shares for the same rupee risk." },
        ],
        use: "Use ATR to size the stop and the position. Volatility contracting near highs is a setup forming; expanding volatility in a fall is a reason to stay out.",
      };
    }
    case "bandwidth": {
      const { bw, bwPct } = r;
      return {
        id: e.id, title: "Bollinger bandwidth (squeeze)", reading: e.detail, effect: bwPct !== null && bwPct <= 20 ? "caution" : "neutral",
        what: "Bollinger Bands are lines 2 standard deviations above and below the 20-day average. Bandwidth is the gap between them as % of the average. A very narrow band (a 'squeeze') means the stock has gone quiet; quiet periods are usually followed by a big move — the direction is decided by the breakout.",
        here: [
          bw !== null ? `Bandwidth ${f(bw)}%${bwPct !== null ? `, narrower than ${f(100 - bwPct, 0)}% of the past year's readings (${f(bwPct, 0)}th percentile)` : ""}.` : "",
          bwPct !== null ? (bwPct <= 20 ? "This is a squeeze: watch for a close outside the bands on high volume." : bwPct >= 80 ? "Bands are wide: a big move has already happened; entries now carry more risk." : "Neither squeezed nor stretched.") : "",
        ].filter(Boolean),
        terms: [
          { term: "Squeeze breakout", meaning: "A close above the upper band on 1.5×+ volume after a squeeze is a common buy trigger." },
          { term: "Band walk", meaning: "In strong uptrends price can 'walk' along the upper band; that is strength, not automatically a sell." },
        ],
        use: "A squeeze (≤ 20th percentile) puts the stock on the watchlist; buy only when it breaks UP with volume, with a stop below the squeeze range.",
      };
    }
    case "volume": {
      const { relVol, valueCr } = r;
      return {
        id: e.id, title: "Relative volume (participation)", reading: e.detail, effect: relVol !== null && relVol >= 1.5 ? (r.breakout === false ? "bearish" : "bullish") : relVol !== null && relVol < 0.7 ? "neutral" : "neutral",
        what: "Relative volume = today's shares traded ÷ the 20-day average. 1× is a normal day; 2× means twice the usual activity — usually big investors acting on news or a breakout. Traded value is the rupee amount changing hands daily: it tells you how easily you can get in and out.",
        here: [
          relVol !== null ? `Latest volume is ${f(relVol)}× normal: ${relVol >= 2 ? "heavy activity — check whether the day closed up (buying) or down (selling)" : relVol >= 1.5 ? "above-normal interest" : relVol < 0.7 ? "a quiet day" : "about normal"}.` : "",
          valueCr !== null ? `About ₹${f(valueCr)} crore trades on a typical day: ${valueCr >= 100 ? "very liquid — fills at fair prices" : valueCr >= 10 ? "liquid enough for most personal positions" : "thinly traded — use limit orders and small size"}.` : "",
        ].filter(Boolean),
        terms: [
          { term: "Volume confirms price", meaning: "A breakout on 1.5–2×+ volume is more reliable; a rally on falling volume is suspect." },
          { term: "Distribution", meaning: "Heavy volume on down days near highs suggests big holders are selling." },
        ],
        use: "Treat volume as the confirmation: only act on a breakout or bounce if relative volume is at least ~1.5× and the day closes in the upper half of its range.",
      };
    }
    case "crosses": {
      return {
        id: e.id, title: "EMA20 crossings (choppiness)", reading: e.detail, effect: "caution",
        what: "Counts how often the price crossed its 20-day average in the last 40 days. A trending stock stays on one side of it; frequent crossing means the price keeps returning to its mean — a sideways, choppy market.",
        here: [
          `${f(r.crosses, 0)} crossings in 40 days with a weak ADX: the stock is oscillating around ₹${f(r.ema20)} without direction.`,
          "In this regime breakout and trend-following trades tend to get stopped out; buying near the bottom of the range and selling near the top works better, or simply waiting.",
        ],
        terms: [{ term: "Mean reversion", meaning: "Price tends to snap back to its average instead of trending away from it." }],
        use: "Wait for the crossings to stop: a close above the 20-day that holds for several days with ADX rising above 20 signals a trend is starting.",
      };
    }
    case "range-break": {
      return {
        id: e.id, title: r.breakout ? "Breakout above the 20-day high" : "Breakdown below the 20-day low", reading: e.detail, effect: r.breakout ? "bullish" : "bearish",
        what: "Compares the close with the highest high / lowest low of the previous 20 days. Closing beyond that range means the stock escaped its recent trading box.",
        here: [r.breakout ? "The close cleared the recent high: buyers absorbed all the supply in the range." : "The close fell through the recent low: sellers are in control.", r.relVol !== null ? `Volume was ${f(r.relVol)}× normal — ${r.relVol >= 1.5 ? "a convincing move" : "light; breakouts without volume fail more often"}.` : ""].filter(Boolean),
        terms: [{ term: "Retest", meaning: "After a breakout, price often comes back to the old high (now support) — a lower-risk entry." }],
        use: r.breakout ? "Buy on the breakout day's strength or on a retest of the breakout level, with a stop just below the range." : "Do not buy a breakdown; wait for the price to recover the range.",
      };
    }
    case "plan":
      return {
        id: e.id, title: "The trade plan", reading: e.detail, effect: "neutral",
        what: "The engine's entry zone, stop-loss and first target, sized from the stock's own volatility (ATR).",
        here: ["Risk per share is the distance from entry to stop; R:R compares the reward to Target 1 with that risk. A plan with R:R below ~1.5 is usually not worth taking."],
        terms: [{ term: "R:R (reward : risk)", meaning: "With 1:2 you can be right only 40% of the time and still make money." }],
        use: "Enter only inside the entry zone and only after the stated confirmation; place the stop immediately.",
      };
    case "event":
      return { id: e.id, title: "Scheduled event", reading: e.detail, effect: "caution", what: "A known event (results, dividend, policy) inside the holding period.", here: ["Events can gap the price beyond the stop in either direction."], terms: [], use: "Either wait until after the event or trade a smaller size." };
    default:
      return { id: e.id, title: e.label, reading: e.detail, effect: "neutral", what: "", here: [], terms: [], use: "" };
  }
}

const dir = (a: number | null, b: number | null) => (a === null || b === null ? "–" : a >= b ? "above" : "below");
const sp = (a: number | null, b: number | null) => {
  const p = pctDiff(a, b);
  return p === null ? "–" : `${p >= 0 ? "+" : ""}${p.toFixed(1)}%`;
};

export type Check = { id: string; label: string; met: boolean | null; detail: string };

/** The common technical conditions for a long (buy) entry, checked against this stock's readings. */
export function buyChecklist(evidence: Ev[], rewardRisk: number | null | undefined, engine?: { status?: string; reasonsToAvoid?: string[] }): { checks: Check[]; met: number; known: number; verdict: string } {
  const r = readings(evidence);
  const c = (id: string, label: string, met: boolean | null, detail: string): Check => ({ id, label, met, detail });
  const near20 = pctDiff(r.close, r.ema20);
  const checks = [
    c("lt-trend", "Long-term uptrend: price above the 200-day average", r.close !== null && r.ema200 !== null ? r.close > r.ema200 : null, `Close ₹${f(r.close)} vs EMA200 ₹${f(r.ema200)}`),
    c("mt-trend", "Medium-term trend up: 20-day above 50-day, 50-day rising", r.ema20 !== null && r.ema50 !== null && r.slope50 !== null ? r.ema20 > r.ema50 && r.slope50 > 0 : null, `EMA20 ₹${f(r.ema20)} vs EMA50 ₹${f(r.ema50)}, slope ${f(r.slope50)}%`),
    c("adx", "Trend strength: ADX ≥ 20 with +DI above −DI", r.adx !== null && r.pdi !== null && r.mdi !== null ? r.adx >= 20 && r.pdi > r.mdi : null, `ADX ${f(r.adx, 1)}, +DI ${f(r.pdi, 1)} / −DI ${f(r.mdi, 1)}`),
    c("rsi", "Healthy momentum: RSI between 50 and 70, 20-day change positive", r.rsi !== null && r.roc20 !== null ? r.rsi >= 50 && r.rsi <= 70 && r.roc20 > 0 : null, `RSI ${f(r.rsi, 1)}, ROC20 ${f(r.roc20)}%`),
    c("not-extended", "Not stretched: price within ~5% of the 20-day average", near20 !== null ? Math.abs(near20) <= 5 && near20 >= -2 : null, `${near20 === null ? "–" : `${near20 >= 0 ? "+" : ""}${near20.toFixed(1)}%`} from EMA20`),
    c("volume", "Volume confirmation: latest volume ≥ 1.5× average", r.relVol !== null ? r.relVol >= 1.5 : null, `${f(r.relVol)}× average`),
    c("trigger", "Entry trigger: breakout above the 20-day high", r.breakout === null ? false : r.breakout, r.breakout ? "Breakout present" : "No breakout yet"),
    c("rr", "Reward : risk at least 1.5", rewardRisk === null || rewardRisk === undefined ? null : rewardRisk >= 1.5, `R:R ${f(rewardRisk ?? null, 1)}`),
  ];
  const known = checks.filter((x) => x.met !== null).length;
  const met = checks.filter((x) => x.met === true).length;
  const core = ["lt-trend", "mt-trend"].every((id) => checks.find((x) => x.id === id)?.met);
  // The engine's own rejection (liquidity, position size, data, downtrend…) always wins over the checklist.
  const rejected = engine?.status && ["AVOID", "NO TRADE", "INSUFFICIENT DATA"].includes(engine.status);
  const verdict = rejected ? `The engine rates this ${engine!.status}${engine!.reasonsToAvoid?.length ? ` (${engine!.reasonsToAvoid[0]})` : ""}: not a buy, whatever the checklist shows.` : !core ? "Trend conditions are not in place: no buy setup yet. Keep it on the watchlist." : met >= 6 ? "Most buy conditions are met: a valid setup if the entry confirmation happens." : "The trend is up but the entry conditions are incomplete: wait for a pullback or a breakout with volume.";
  return { checks, met, known, verdict };
}

/** The classic long setups, explained (shown alongside the checklist). */
export const BUY_SETUPS = [
  { name: "Pullback in an uptrend", when: "Price above a rising 50- and 200-day average dips to the 20- or 50-day average, RSI holds 40–50.", trigger: "A green day closing back above the prior day's high (ideally on higher volume).", stop: "Below the pullback low or 1.5–2 ATR below entry." },
  { name: "Breakout from a base", when: "Several weeks of sideways trading (narrow Bollinger bandwidth) near the 52-week high.", trigger: "Close above the base's high on ≥ 1.5× volume.", stop: "Below the middle or low of the base." },
  { name: "Squeeze breakout", when: "Bollinger bandwidth in the bottom 20% of the year.", trigger: "Close above the upper band with rising ADX and volume.", stop: "Below the 20-day average." },
  { name: "Trend start (DI crossover)", when: "ADX below 20 turning up; +DI crosses above −DI; price reclaims the 50-day.", trigger: "ADX rising above 20–25 with price holding above the 50-day.", stop: "Below the most recent swing low." },
];
