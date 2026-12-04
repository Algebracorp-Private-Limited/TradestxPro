import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { analyseContract } from "@/lib/agent/service";
import { reviewContract } from "@/lib/agent/llm";
import type { Right, Style } from "@/lib/agent/engine";
import type { Side } from "@/lib/agent/contract";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Q = { symbol: string; style: Style; expiry?: string; strike: number; right: Right; side: Side };

function parse(get: (k: string) => string | null | undefined): Q {
  const symbol = (get("symbol") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9&-]{1,20}$/.test(symbol)) throw new Error("Enter an F&O symbol, e.g. NIFTY or RELIANCE.");
  const expiry = get("expiry") || undefined;
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw new Error("Bad expiry date.");
  const strike = Number(get("strike"));
  if (!(Number.isFinite(strike) && strike > 0)) throw new Error("Choose a strike.");
  const right = get("right") === "PE" ? "PE" : get("right") === "CE" ? "CE" : null;
  if (!right) throw new Error("Choose CE or PE.");
  const side = get("side") === "SELL" ? "SELL" : get("side") === "BUY" ? "BUY" : null;
  if (!side) throw new Error("Choose Buy or Sell.");
  return { symbol, style: get("style") === "positional" ? "positional" : "intraday", expiry, strike, right, side };
}

/** Any contract, bought or sold: rule levels, verdict, Greeks in rupees and P&L maths. Admin only. */
export const GET = adminHandler(async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  const q = parse((k) => sp.get(k));
  return json({ ok: true, ...(await analyseContract(user.id, q.symbol, q.style, q.expiry, q.strike, q.right, q.side)) });
});

/** Claude's review of the chosen contract and side (on request). Recomputed server-side: no client numbers are trusted. */
export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as Record<string, unknown>;
  const q = parse((k) => (b[k] === undefined || b[k] === null ? null : String(b[k])));
  const { analysis: a, biasReasons, chainNearAtm } = await analyseContract(user.id, q.symbol, q.style, q.expiry, q.strike, q.right, q.side, { withChain: true });
  const tm = a.tradeMath;
  const review = await reviewContract({
    side: a.side,
    contract: { symbol: a.symbol, expiry: a.expiry, strike: a.strike, right: a.right, lot_size: a.lotSize, ltp: a.ltp, bid: a.bid, ask: a.ask, iv_pct: a.ivPct, delta: a.delta, oi: a.oi, volume: a.volume },
    style: a.style,
    rule_engine: { verdict: a.verdict, conviction: a.conviction, bias_score: a.biasScore, reasons: [...a.reasons, ...biasReasons], levels: a.levels, risks: a.risks },
    trade_math: { premium: tm.premium, breakeven_expiry: tm.breakevenExpiry, breakeven_exit: tm.breakevenExit, max_loss_per_lot: tm.maxLossText ?? tm.maxLoss, prob_profit_expiry_pct: tm.probProfitExpiry, greeks_signed_for_side: tm.greeks, scenarios: tm.scenarios, summary: tm.summary },
    greeks_in_rupees: a.greekPnl,
    chain: { spot: a.metrics.spot, pcr: a.metrics.pcrNear, max_pain: a.metrics.maxPain, support: a.metrics.support, resistance: a.metrics.resistance, atm_iv: a.metrics.atmIv, near_atm: chainNearAtm },
    technicals: a.technicals,
  });
  return json({ ok: true, review });
});
