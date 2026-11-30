// Exit rules for an open long-option position. Pure: evaluate() takes the position plus live
// numbers and returns advice; the caller persists it and sends alerts. Unit tested.

import { STYLES, chainMetrics, technicals, type AgentChain, type Bar, type Right, type Style } from "./engine.ts";
import { istDate, istHm } from "./payoff.ts";

export type Position = {
  id: number;
  symbol: string;
  expiry: string;
  strike: number;
  right: Right;
  qty: number;
  style: Style;
  entryPrice: number;
  entryTime: string;
  stopLoss: number;
  initialSl: number;
  target1: number;
  target2: number;
  underlyingStop: number | null;
  status: "OPEN" | "CLOSED";
  hwm: number | null;
  t1Hit: boolean;
  lastLtp: number | null;
  lastSpot: number | null;
  lastIv: number | null;
  entryIv: number | null;
  entryCtx: { spot?: number; support?: number | null; resistance?: number | null; supportPeOi?: number | null; resistanceCeOi?: number | null; pcrNear?: number | null } | null;
  flatSince: number | null; // epoch ms
};

export type Level = "info" | "warn" | "exit";
export type Action = "HOLD" | "TRAIL_SL" | "BOOK_PARTIAL" | "EXIT";
export type RuleAlert = { level: Level; code: string; message: string };
export type Advice = { action: Action; stopLoss: number; t1Hit: boolean; hwm: number; pnlPct: number; flatSince: number | null; alerts: RuleAlert[] };

const hm = (s: string) => s.split(":").map(Number) as [number, number];
const atOrAfter = (now: Date, s: string) => {
  const { h, m } = istHm(now);
  const [H, M] = hm(s);
  return h > H || (h === H && m >= M);
};

export function defaultLevels(style: Style, entry: number) {
  const p = STYLES[style];
  const sl = entry * (1 - (p.maxPremiumSlPct - 0.05));
  const risk = entry - sl;
  return { stopLoss: Math.round(sl * 100) / 100, target1: Math.round((entry + 1.5 * risk) * 100) / 100, target2: Math.round((entry + 2.5 * risk) * 100) / 100 };
}

export function evaluate(pos: Position, ltp: number, spot: number | null, iv: number | null, now = new Date(), chain?: AgentChain | null, bars?: Bar[] | null): Advice {
  const p = STYLES[pos.style];
  const entry = pos.entryPrice;
  const sl = pos.stopLoss;
  const hwm = Math.max(pos.hwm ?? entry, ltp);
  const pnlPct = entry ? ltp / entry - 1 : 0;
  const alerts: RuleAlert[] = [];
  let action = "HOLD" as Action; // widened: exit() below reassigns it
  let newSl = sl;
  let t1Hit = pos.t1Hit;
  const push = (level: Level, code: string, message: string) => alerts.push({ level, code, message });
  const exit = () => (action = "EXIT");

  // 1. hard stops
  if (ltp <= sl) {
    push("exit", "sl_hit", `Premium ${ltp.toFixed(2)} hit stop loss ${sl.toFixed(2)}. EXIT.`);
    exit();
  }
  const us = pos.underlyingStop;
  if (us && spot && ((pos.right === "CE" && spot <= us) || (pos.right === "PE" && spot >= us))) {
    push("exit", "u_stop", `${pos.symbol} at ${spot.toFixed(2)} breached your invalidation level ${us.toFixed(2)}. EXIT.`);
    exit();
  }

  // 2. targets
  if (ltp >= pos.target2) {
    push("exit", "t2_hit", `Target 2 ${pos.target2.toFixed(2)} reached (${ltp.toFixed(2)}). Book profits / exit the rest.`);
    exit();
  } else if (ltp >= pos.target1 && !t1Hit) {
    t1Hit = true;
    newSl = Math.max(newSl, entry);
    push("warn", "t1_hit", `Target 1 ${pos.target1.toFixed(2)} reached. Book ~50% and move SL to cost ${entry.toFixed(2)}.`);
    if (action !== "EXIT") action = "BOOK_PARTIAL";
  }

  // 3. trailing stop
  if (hwm >= entry * (1 + p.trailTriggerPct)) {
    const trail = Math.round(Math.max(entry, hwm * (1 - p.trailPct)) * 100) / 100;
    if (trail > newSl + 0.01) newSl = trail;
  }
  if (newSl > sl + 0.01) {
    push("warn", `trail_${Math.round(newSl)}`, `Trail stop loss ${sl.toFixed(2)} → ${newSl.toFixed(2)} (high ${hwm.toFixed(2)}). Update your SL order.`);
    if (action === "HOLD") action = "TRAIL_SL";
  }

  // 4. time rules
  const today = istDate(now);
  if (pos.style === "intraday") {
    if (p.squareOff && atOrAfter(now, p.squareOff)) {
      push("exit", "sq_off", `It's past ${p.squareOff}: square off this intraday position.`);
      exit();
    } else if (p.warnTime && atOrAfter(now, p.warnTime)) {
      push("warn", "late", `Past ${p.warnTime}: theta and closing volatility work against you. Tighten or exit.`);
    }
  } else {
    const daysLeft = Math.round((Date.parse(`${pos.expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400_000);
    const held = Math.floor((now.getTime() - Date.parse(pos.entryTime)) / 86400_000);
    if (daysLeft <= 1) {
      push("exit", "pre_expiry", "Expiry is today or tomorrow. Exit positional option buys before expiry-day decay.");
      exit();
    } else if (held >= p.maxHoldDays) {
      push("warn", "max_hold", `Held ${held} days (max ${p.maxHoldDays}). Review or exit.`);
    }
  }
  if (pos.expiry === today && atOrAfter(now, "13:00")) push("warn", "expiry_day", "Expiry-day afternoon: premium decays very fast now.");

  // 5. stagnation (theta bleed)
  let flatSince = pos.flatSince;
  if (Math.abs(pnlPct) < 0.05) {
    flatSince ??= now.getTime();
    if (now.getTime() - flatSince > p.stagnationMin * 60_000) {
      push("warn", "stagnant", `Premium flat (±5%) for ${p.stagnationMin >= 1440 ? `${p.stagnationMin / 1440} days` : `${p.stagnationMin} min`}. Theta is eating the premium; consider exiting.`);
    }
  } else flatSince = null;

  // 6. IV crush
  if (iv && pos.entryIv && iv < pos.entryIv * 0.85) {
    push("warn", "iv_crush", `IV fell ${(pos.entryIv * 100).toFixed(1)}% → ${(iv * 100).toFixed(1)}%. Vega is hurting the premium.`);
  }

  // 7. OI structure shifting against the trade
  const ctx = pos.entryCtx ?? {};
  if (chain) {
    const m = chainMetrics(chain);
    if (pos.right === "CE" && ctx.support && ctx.supportPeOi) {
      const now_ = chain.rows.find((r) => r.strike === ctx.support)?.pe?.oi;
      if (now_ != null && now_ < ctx.supportPeOi * 0.8) {
        push("warn", "support_unwind", `Put OI at support ${ctx.support} is down ${Math.round((1 - now_ / ctx.supportPeOi) * 100)}% since entry. Support is weakening.`);
      }
    }
    if (pos.right === "PE" && ctx.resistance && ctx.resistanceCeOi) {
      const now_ = chain.rows.find((r) => r.strike === ctx.resistance)?.ce?.oi;
      if (now_ != null && now_ < ctx.resistanceCeOi * 0.8) {
        push("warn", "resist_unwind", `Call OI at resistance ${ctx.resistance} is down ${Math.round((1 - now_ / ctx.resistanceCeOi) * 100)}% since entry. Resistance is weakening.`);
      }
    }
    if (ctx.pcrNear && m.pcrNear) {
      const chg = m.pcrNear - ctx.pcrNear;
      if ((pos.right === "CE" && chg < -0.25) || (pos.right === "PE" && chg > 0.25)) {
        push("warn", "pcr_shift", `Near-ATM PCR moved ${ctx.pcrNear} → ${m.pcrNear} against the position.`);
      }
    }
  }

  // 8. trend flip
  if (bars?.length) {
    const t = technicals(bars);
    if (t.available) {
      if (pos.right === "CE" && t.emaTrend === "down") push("warn", "trend_flip", `Trend flipped down (EMA9 ${t.ema9} < EMA21 ${t.ema21}).`);
      if (pos.right === "PE" && t.emaTrend === "up") push("warn", "trend_flip", `Trend flipped up (EMA9 ${t.ema9} > EMA21 ${t.ema21}).`);
    }
  }

  return { action, stopLoss: Math.round(newSl * 100) / 100, t1Hit, hwm, pnlPct: Math.round(pnlPct * 10000) / 100, flatSince, alerts };
}

/** Alerts already sent are muted for a while so a standing condition doesn't spam. */
export function freshAlerts(alerts: RuleAlert[], alerted: Record<string, number>, now = Date.now()) {
  const out: RuleAlert[] = [];
  const next = { ...alerted };
  for (const a of alerts) {
    const cooldown = a.level === "warn" ? 15 * 60_000 : 5 * 60_000;
    if (now - (next[a.code] ?? 0) > cooldown) {
      out.push(a);
      next[a.code] = now;
    }
  }
  return { fresh: out, alerted: next };
}

export function marketOpen(now = new Date()): boolean {
  const { h, m, dow } = istHm(now);
  if (dow === 0 || dow === 6) return false;
  const mins = h * 60 + m;
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}
