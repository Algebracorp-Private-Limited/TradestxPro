// Monitoring rules for a stock you bought (delivery, long only). Pure; unit tested.

import { HORIZON_DAYS, HORIZON_LABEL, type Horizon, type StockMetrics } from "./engine.ts";

export type StockPosition = {
  id: number;
  symbol: string;
  qty: number;
  entryPrice: number;
  entryDate: string; // YYYY-MM-DD
  horizon: Horizon;
  stopLoss: number;
  initialSl: number;
  target1: number;
  target2: number;
  hwm: number | null;
  t1Hit: boolean;
  entryIndex?: number | null; // NIFTY level on the entry date (for relative performance)
};

export type StockAlert = { level: "info" | "warn" | "exit"; code: string; message: string };
export type StockAdvice = { action: "HOLD" | "TRAIL_SL" | "BOOK_PARTIAL" | "EXIT"; stopLoss: number; t1Hit: boolean; hwm: number; pnlPct: number; tradingDaysHeld: number; alerts: StockAlert[] };

/** Weekdays between two dates (exchange holidays ignored: close enough for a holding-period check). */
export function tradingDaysBetween(from: string, to: string): number {
  let n = 0;
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return n;
}

export function evaluateStock(p: StockPosition, price: number, m: StockMetrics | null, today: string, indexNow?: number | null): StockAdvice {
  const alerts: StockAlert[] = [];
  const push = (level: StockAlert["level"], code: string, message: string) => alerts.push({ level, code, message });
  const hwm = Math.max(p.hwm ?? p.entryPrice, price);
  const risk = p.entryPrice - p.initialSl;
  const pnlPct = Math.round((price / p.entryPrice - 1) * 10000) / 100;
  let action: StockAdvice["action"] = "HOLD";
  let stop = p.stopLoss;
  let t1Hit = p.t1Hit;
  const held = tradingDaysBetween(p.entryDate, today);
  const days = HORIZON_DAYS[p.horizon];

  if (price <= p.stopLoss) {
    push("exit", "sl_hit", `${p.symbol} at ₹${price.toFixed(2)} is at/below your stop-loss ₹${p.stopLoss.toFixed(2)}. EXIT.`);
    action = "EXIT";
  }
  if (price >= p.target2) {
    push("exit", "t2_hit", `Target 2 ₹${p.target2.toFixed(2)} reached (₹${price.toFixed(2)}, ${pnlPct > 0 ? "+" : ""}${pnlPct}%). Book the rest, or trail tightly if the trend is still strong.`);
    action = "EXIT";
  } else if (price >= p.target1 && !t1Hit) {
    t1Hit = true;
    stop = Math.max(stop, p.entryPrice);
    push("warn", "t1_hit", `Target 1 ₹${p.target1.toFixed(2)} reached. Book a third to half, and move the stop to your buy price ₹${p.entryPrice.toFixed(2)}.`);
    if (action === "HOLD") action = "BOOK_PARTIAL";
  }

  // Trailing: +1R -> break-even; +2R -> under the 50-DMA or 2.5 ATR below the high, whichever is higher.
  if (risk > 0 && hwm >= p.entryPrice + risk) stop = Math.max(stop, p.entryPrice);
  if (risk > 0 && hwm >= p.entryPrice + 2 * risk && m) {
    const trail = Math.max(m.dma50 ? m.dma50 * 0.98 : 0, hwm - 2.5 * m.atr14);
    if (trail < price) stop = Math.max(stop, trail);
  }
  stop = Math.round(stop * 100) / 100;
  if (stop > p.stopLoss + 0.01) {
    push("warn", `trail_${Math.round(stop)}`, `Raise the stop-loss ₹${p.stopLoss.toFixed(2)} → ₹${stop.toFixed(2)} (high ₹${hwm.toFixed(2)}). Update your GTT/stop order.`);
    if (action === "HOLD") action = "TRAIL_SL";
  }

  if (m?.dma200 && price < m.dma200) push("warn", "below_200", `Closed below its 200-DMA (₹${m.dma200}): the long-term trend has turned. Review the position.`);
  else if (m?.dma50 && price < m.dma50 * 0.97) push("warn", "below_50", `Trading below its 50-DMA (₹${m.dma50}): medium-term momentum is fading.`);

  if (indexNow && p.entryIndex) {
    const rel = (price / p.entryPrice - indexNow / p.entryIndex) * 100;
    if (rel < -10) push("warn", "lagging", `Lagging the NIFTY by ${Math.abs(rel).toFixed(1)} points since you bought: the market is moving, this stock isn't.`);
  }
  if (held >= days) {
    push("exit", "time_up", `Holding period of ${HORIZON_LABEL[p.horizon]} is over (${held} trading days). Exit, or re-check the thesis before holding longer.`);
    action = "EXIT";
  } else if (held >= days - 10) push("warn", "time_near", `${days - held} trading days left in the ${HORIZON_LABEL[p.horizon]} plan.`);
  if (held >= 30 && pnlPct < 3 && pnlPct > -3 && !t1Hit) push("warn", "stagnant", `Little progress after ${held} trading days (${pnlPct}%). Consider moving the money to a stronger idea.`);

  return { action, stopLoss: stop, t1Hit, hwm, pnlPct, tradingDaysHeld: held, alerts };
}

/** Defaults when the user logs a buy without levels: stop 8% below, T1 = 2R, T2 = 3.5R (12m: 5R). */
export function defaultStockLevels(entry: number, horizon: Horizon) {
  const stop = entry * (horizon === "12m" ? 0.85 : 0.92);
  const r = entry - stop;
  const f = (v: number) => Math.round(v * 100) / 100;
  return { stopLoss: f(stop), target1: f(entry + 2 * r), target2: f(entry + (horizon === "12m" ? 5 : 3.5) * r) };
}
