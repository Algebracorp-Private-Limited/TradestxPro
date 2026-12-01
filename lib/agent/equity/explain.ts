// Plain-language explanations for the Equity Agent: every metric for this stock, plus a beginner's
// guide to the plan, sizing, holding period, taxes and charges. Pure; unit tested.

import { HORIZON_LABEL, type StockMetrics, type StockPlan } from "./engine.ts";

export type Effect = "helps" | "hurts" | "neutral";
export type MetricNote = { key: string; title: string; value: string; what: string; here: string; effect: Effect };

const pct = (v: number | null | undefined, plus = true) => (v === null || v === undefined ? "–" : `${plus && v > 0 ? "+" : ""}${v}%`);
const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function explainMetrics(sym: string, m: StockMetrics): MetricNote[] {
  const out: MetricNote[] = [];
  const add = (n: MetricNote) => out.push(n);

  add({
    key: "dma200", title: "200-day moving average (long-term trend)", value: m.dma200 ? inr(m.dma200) : "–",
    what: "The average closing price of the last 200 trading days (~10 months). Big investors watch it: above it, a stock is in a long-term uptrend; below it, in a downtrend.",
    here: m.dma200 ? `${sym} is ${m.price > m.dma200 ? "above" : "below"} its 200-DMA (${pct(+((m.price / m.dma200 - 1) * 100).toFixed(1))}), and the average itself is ${m.dma200Slope !== null && m.dma200Slope > 0.5 ? "rising" : "flat or falling"}.` : "Less than 200 days of history, so the long-term trend can't be judged yet.",
    effect: m.dma200 ? (m.price > m.dma200 ? "helps" : "hurts") : "neutral",
  });
  add({
    key: "dma50", title: "50-day moving average (medium-term trend)", value: m.dma50 ? inr(m.dma50) : "–",
    what: "The average of the last 50 closes (~2.5 months). For a 3-month hold it is the line to watch: healthy uptrends usually bounce off it; a close well below it is a warning.",
    here: m.dma50 ? `Price is ${pct(m.extension50)} from the 50-DMA. ${m.extension50 !== null && m.extension50 > 15 ? "That's stretched: buying now risks a pullback to the average." : m.extension50 !== null && m.extension50 < 0 ? "Below it: momentum has faded for now." : "A comfortable distance for an entry."}` : "–",
    effect: m.extension50 === null ? "neutral" : m.extension50 < 0 || m.extension50 > 15 ? "hurts" : "helps",
  });
  add({
    key: "momentum", title: "Returns (momentum)", value: `3m ${pct(m.ret3m)} · 6m ${pct(m.ret6m)} · 12m ${pct(m.ret12m)}`,
    what: "How much the price has moved over 3, 6 and 12 months. Stocks that have been rising tend to keep rising for some months (the momentum effect), more so when earnings support it.",
    here: `${sym} is ${pct(m.ret6m)} over 6 months and ${pct(m.ret12m)} over a year.`,
    effect: (m.ret6m ?? 0) > 0 ? "helps" : "hurts",
  });
  add({
    key: "rs", title: "Relative strength vs NIFTY 50", value: `6m ${pct(m.rs6m)} · 3m ${pct(m.rs3m)}`,
    what: "The stock's return minus the NIFTY 50's over the same period. Positive means it beat the market. Leaders keep leading more often than laggards catch up.",
    here: m.rs6m !== null ? `Over 6 months ${sym} ${m.rs6m >= 0 ? "beat" : "lagged"} the NIFTY by ${Math.abs(m.rs6m)} percentage points (stock ${pct(m.ret6m)}, NIFTY ${pct(m.indexRet6m)}).` : "NIFTY history unavailable for comparison.",
    effect: m.rs6m === null ? "neutral" : m.rs6m >= 0 ? "helps" : "hurts",
  });
  add({
    key: "high52", title: "52-week high and low", value: `${inr(m.low52)} – ${inr(m.high52)}`,
    what: "The highest and lowest prices of the past year. Stocks near their highs have no trapped sellers above; stocks far below their highs face sellers waiting to get out at break-even.",
    here: `${sym} is ${Math.abs(m.fromHigh52)}% below its 52-week high and ${m.fromLow52}% above its low.`,
    effect: m.fromHigh52 > -15 ? "helps" : m.fromHigh52 < -30 ? "hurts" : "neutral",
  });
  add({
    key: "volume", title: "Volume and buying interest", value: `up/down volume ${m.upDownVolume ?? "–"} · trend ${m.volumeTrend ?? "–"}×`,
    what: "Volume is how many shares trade. More volume on up days than on down days suggests institutions are accumulating. Rising volume confirms a move; a rally on thin volume is less reliable.",
    here: `In the last 50 sessions, up-day volume was ${m.upDownVolume ?? "–"}× down-day volume; recent volume is ${m.volumeTrend ?? "–"}× its 100-day average.`,
    effect: m.upDownVolume === null ? "neutral" : m.upDownVolume >= 1.1 ? "helps" : m.upDownVolume < 0.9 ? "hurts" : "neutral",
  });
  add({
    key: "liquidity", title: "Liquidity (average traded value)", value: `₹${m.avgValueCr} Cr/day`,
    what: "Rupee value traded each day. High liquidity means you can buy and sell at a fair price quickly; illiquid stocks have wide gaps between buy and sell prices and can gap through your stop.",
    here: m.avgValueCr >= 25 ? "Very liquid." : m.avgValueCr >= 5 ? "Adequately liquid for a personal position." : "Thinly traded: use limit orders and keep the position small.",
    effect: m.avgValueCr >= 5 ? "helps" : "hurts",
  });
  add({
    key: "volatility", title: "Volatility", value: `${m.volAnnual}% a year · ATR ${inr(m.atr14)} (${m.atrPct}%)`,
    what: "How much the price swings. Annual volatility of 25% means a typical year's move is about ±25%. ATR (average true range) is the typical daily swing in rupees; stops closer than ~2 ATR get hit by normal noise.",
    here: `${sym} typically moves ${m.atrPct}% a day. ${m.volAnnual > 45 ? "Volatile: expect sharp swings and size smaller." : m.volAnnual < 25 ? "Relatively calm for a stock." : "Normal for an Indian large/mid-cap."}`,
    effect: m.volAnnual > 45 ? "hurts" : "neutral",
  });
  add({
    key: "drawdown", title: "Worst fall in the last year (max drawdown)", value: pct(m.maxDrawdown1y, false),
    what: "The biggest peak-to-bottom fall in the past year. It shows the pain a holder had to sit through and how the stock behaves in sell-offs.",
    here: `Holders saw a fall of up to ${Math.abs(m.maxDrawdown1y)}% in the last year.`,
    effect: m.maxDrawdown1y < -35 ? "hurts" : "neutral",
  });
  add({
    key: "beta", title: "Beta (sensitivity to the market)", value: m.beta === null ? "–" : String(m.beta),
    what: "How much the stock moves when the NIFTY moves 1%. Beta 1.2 ≈ 1.2% for each 1% NIFTY move. High beta magnifies both rallies and market falls.",
    here: m.beta === null ? "Not enough overlapping data." : m.beta > 1.2 ? `High beta: if the market falls 5%, ${sym} might fall ~${(m.beta * 5).toFixed(0)}%.` : m.beta < 0.8 ? "Defensive: moves less than the market." : "Moves roughly with the market.",
    effect: m.beta !== null && m.beta > 1.3 ? "hurts" : "neutral",
  });
  add({
    key: "rsi", title: "RSI-14 (short-term overbought/oversold)", value: m.rsi14 === null ? "–" : String(m.rsi14),
    what: "A 0–100 gauge of recent gains vs losses. Above 70 the stock has run up fast (often pauses); below 30 it has fallen fast. For a 3-month hold it mainly helps time the entry.",
    here: m.rsi14 === null ? "–" : m.rsi14 > 75 ? "Overbought: better to buy on a dip than chase." : m.rsi14 < 35 ? "Weak short-term momentum." : "Healthy range for buying.",
    effect: m.rsi14 === null ? "neutral" : m.rsi14 > 75 || m.rsi14 < 35 ? "hurts" : "helps",
  });
  add({
    key: "tightness", title: "Recent price range (consolidation)", value: `${m.range20}% over 20 days`,
    what: "How wide the last month's high-low range is. A tight range near the highs (a 'base') often comes before the next leg up; a wide, choppy range is harder to trade.",
    here: m.range20 <= 10 ? "Tight base: a breakout from it is a classic entry." : m.range20 >= 25 ? "Wide swings: entries are less precise." : "Moderate range.",
    effect: m.range20 <= 10 && m.fromHigh52 > -15 ? "helps" : "neutral",
  });
  return out;
}

export type GuideItem = { title: string; body: string };

/** Beginner's guide to the plan for this stock, with the actual numbers. */
export function planGuide(sym: string, p: StockPlan, m: StockMetrics): GuideItem[] {
  const g: GuideItem[] = [];
  if (p.action === "BUY" && p.entryLow && p.stopLoss && p.target1 && p.target2) {
    const entry = (p.entryLow + p.entryHigh!) / 2;
    g.push({ title: "Entry zone", body: `Buy between ${inr(p.entryLow)} and ${inr(p.entryHigh!)}. The lower end is a dip toward the 20-day average or one day's typical swing; avoid paying more than the top of the zone. If the price runs away, wait for a pullback rather than chase.` });
    g.push({ title: "Stop-loss", body: `Exit if ${sym} closes below ${inr(p.stopLoss)} (${p.riskPct}% below entry). It sits under recent support so normal wiggles don't trigger it. A stop is what keeps one bad call from becoming a big loss. Place it as a GTT/stop order with your broker, not only in your head.` });
    g.push({ title: "Targets", body: `Target 1 ${inr(p.target1)} is 2× your risk: book about a third to half there and move the stop to your buy price, so the rest of the trade can't lose. Target 2 ${inr(p.target2)}: book the rest, or trail the stop below the 50-DMA if the trend is still strong.` });
    g.push({ title: "Risk : reward", body: `You risk ${inr(+(entry - p.stopLoss).toFixed(2))} a share to make ${inr(+(p.target1 - entry).toFixed(2))} at T1 (1:${p.rewardRisk}). With 1:2 you can be wrong more often than right and still come out ahead.` });
    g.push({ title: "How many shares", body: `With your settings (risk per trade and maximum position size) that's ${p.qty} shares ≈ ${inr(p.investment ?? 0)}. If the stop hits you lose about ${inr(p.maxLoss ?? 0)}. The quantity is set by the risk, not by how much you like the stock.` });
    g.push({ title: "Odds and range", body: `In a no-trend random-walk model the price reaches T1 before the stop about ${p.oddsT1BeforeStop}% of the time; the trend and fundamentals are what should tilt it in your favour. Over ${HORIZON_LABEL[p.horizon]} a typical (±1 standard deviation) range is ${inr(p.range3m!.low)} – ${inr(p.range3m!.high)}.` });
  }
  g.push({ title: "Holding period", body: `${p.timeExit}. If the stock hasn't moved meaningfully by then, the idea hasn't worked: free the money for a better one. A 12-month hold is used only when conviction is 90 or more, and then the stop is trailed under the 200-DMA.` });
  g.push({ title: "Taxes (listed shares, STT paid)", body: "Sold within 12 months: short-term capital gains tax of 20% on the profit. Held more than 12 months: long-term capital gains tax of 12.5% on gains above ₹1.25 lakh a year. Losses can be set off against gains. These are the rates from July 2024; check the current rules or ask a tax adviser before relying on them." });
  g.push({ title: "Charges", body: "Delivery trades pay securities transaction tax of 0.1% on both buy and sell, plus exchange/SEBI fees, stamp duty (0.015% on buy), GST and DP charges per sell. Round trip is roughly 0.25–0.35% of the trade value: small for a 3-month hold, but it adds up if you trade often." });
  g.push({ title: "What can go wrong", body: `Results misses, sector news and market-wide falls (a beta of ${m.beta ?? "~1"} means the NIFTY's moves pass through). Stocks can gap below a stop at the open after bad news, so the loss can be larger than planned. Never put more in one stock than you can afford to see fall 20–30%.` });
  return g;
}
