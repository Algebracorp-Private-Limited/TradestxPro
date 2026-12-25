/**
 * XI.22 research performance and journal (pure). Every outcome is kept in its own category — historical backtest,
 * forward test, paper trading, owner-recorded and broker-verified execution — and the categories are never added
 * together. Forward tests replay a recommendation on sessions strictly after it was recorded (no look-ahead), with
 * stated cost and slippage assumptions. Proposals for improvement are only proposals: they need a versioned
 * backtest, independent validation and owner review, and nothing here changes a live rule.
 */

export const CATEGORIES = [
  ["backtest", "Historical backtesting", "Registry strategies on past bars (XStrategy). Run on demand; never mixed with live results."],
  ["forward", "Forward testing", "Each recorded recommendation replayed on sessions after it was recorded, as if followed exactly. No order was placed."],
  ["paper", "Paper trading", "Simulated orders and fills in the paper account."],
  ["owner", "Owner-recorded execution", "Trades the owner recorded against a recommendation. Not reconciled with a broker."],
  ["verified", "Verified execution", "Fills reconciled with the broker. Needs XAlgo broker reconciliation (XI.23); live execution is disabled."],
] as const;
export type Category = (typeof CATEGORIES)[number][0];

/** Assumed round-trip frictions for forward tests, per side, in percent of price. Stated on every result. */
export const FORWARD_COSTS = { costPctPerSide: 0.03, slippagePctPerSide: 0.02 };
/** Sessions a recommendation is followed for, by horizon, before it is closed at the last close. */
export const HORIZON_SESSIONS: Record<string, number> = { intraday: 1, scalping: 1, swing: 10, positional: 20, "3m": 63, "12m": 252, investment: 252, strategy: 20 };
export const MIN_SAMPLE = 30;

export type Session = { d: string; o: number | null; h: number | null; l: number | null; c: number };
export type ForwardInput = { side: "long" | "short"; entry: number | null; stop: number | null; target: number | null; recordedD: string; horizon: string; validSessions?: number };
export type ForwardResult =
  | { status: "unavailable"; reason: string }
  | { status: "not_triggered"; sessionsSeen: number }
  | { status: "open"; entryD: string; entryPrice: number; last: number; sessionsHeld: number; unrealizedPct: number; maePct: number; mfePct: number }
  | { status: "closed"; entryD: string; entryPrice: number; exitD: string; exitPrice: number; exit: "stop" | "target" | "horizon"; sessionsHeld: number; grossPct: number; netPct: number; costsPct: number; slippagePct: number; maePct: number; mfePct: number };

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Replays one recommendation on later sessions. Entry: the first session after the recorded date whose range
 * reaches the entry (or the next open when no entry is given). After entry, a session that reaches both the stop
 * and the target counts as a stop (the conservative reading of a daily bar). Needs OHLC sessions.
 */
export function forwardOutcome(x: ForwardInput, sessions: readonly Session[]): ForwardResult {
  const after = sessions.filter((s) => s.d > x.recordedD);
  if (!after.length) return { status: "unavailable", reason: "no sessions after the recommendation was recorded" };
  if (after.some((s) => s.o === null || s.h === null || s.l === null)) return { status: "unavailable", reason: "only closing prices are stored for this instrument, so entries, stops and targets cannot be replayed" };
  const long = x.side === "long", valid = x.validSessions ?? 5;
  let i = 0, entryPrice: number | null = null;
  for (; i < Math.min(after.length, valid); i++) {
    const s = after[i];
    if (x.entry === null) { entryPrice = s.o!; break; }
    if (long ? s.l! <= x.entry : s.h! >= x.entry) { entryPrice = long ? Math.min(s.o!, x.entry) : Math.max(s.o!, x.entry); break; }
  }
  if (entryPrice === null) return { status: "not_triggered", sessionsSeen: Math.min(after.length, valid) };
  const entryD = after[i].d, maxHold = HORIZON_SESSIONS[x.horizon] ?? 20;
  const pct = (p: number) => ((long ? p - entryPrice! : entryPrice! - p) / entryPrice!) * 100;
  let mae = 0, mfe = 0;
  const close = (exitD: string, exitPrice: number, exit: "stop" | "target" | "horizon", held: number): ForwardResult => {
    const gross = pct(exitPrice), costs = 2 * FORWARD_COSTS.costPctPerSide, slip = 2 * FORWARD_COSTS.slippagePctPerSide;
    return { status: "closed", entryD, entryPrice: r2(entryPrice!), exitD, exitPrice: r2(exitPrice), exit, sessionsHeld: held, grossPct: r2(gross), netPct: r2(gross - costs - slip), costsPct: costs, slippagePct: slip, maePct: r2(mae), mfePct: r2(mfe) };
  };
  for (let j = i, held = 1; j < after.length; j++, held++) {
    const s = after[j];
    mae = Math.min(mae, pct(long ? s.l! : s.h!)); mfe = Math.max(mfe, pct(long ? s.h! : s.l!));
    const hitStop = x.stop !== null && (long ? s.l! <= x.stop : s.h! >= x.stop);
    const hitTarget = x.target !== null && (long ? s.h! >= x.target : s.l! <= x.target);
    if (hitStop) return close(s.d, j > i && (long ? s.o! < x.stop! : s.o! > x.stop!) ? s.o! : x.stop!, "stop", held);
    if (hitTarget) return close(s.d, x.target!, "target", held);
    if (held >= maxHold) return close(s.d, s.c, "horizon", held);
  }
  const last = after.at(-1)!;
  return { status: "open", entryD, entryPrice: r2(entryPrice), last: last.c, sessionsHeld: after.length - i, unrealizedPct: r2(pct(last.c)), maePct: r2(mae), mfePct: r2(mfe) };
}

/** Did the underlying move the recommended way over the followed window? Null when the window is incomplete. */
export function directionalHit(side: "long" | "short", sessions: readonly Session[], recordedD: string, horizon: string): boolean | null {
  const after = sessions.filter((s) => s.d > recordedD), n = HORIZON_SESSIONS[horizon] ?? 20;
  const before = sessions.filter((s) => s.d <= recordedD).at(-1);
  if (!before || after.length < n) return null;
  const move = after[n - 1].c - before.c;
  return move === 0 ? null : side === "long" ? move > 0 : move < 0;
}

export type Outcome = {
  category: Category; recId: number | null; code: string | null; instrument: string; strategy: string; asset: string; regime: string;
  value: number; unit: "%" | "₹"; costs: number | null; slippage: number | null; holding: number | null; mae: number | null; mfe: number | null;
  direction: boolean | null; exit: string; reason: string; exitD: string | null;
};

export type Metrics = {
  trades: number; wins: number; losses: number; winRatePct: number | null; expectancy: number | null; total: number | null; profitFactor: number | null;
  maxDrawdown: number | null; avgHolding: number | null; avgMae: number | null; avgMfe: number | null; costs: number | null; slippage: number | null;
  directionalAccuracyPct: number | null; directionalSample: number; economicallyProfitable: boolean | null; unit: "%" | "₹" | null;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const opt = (v: number | null) => (v === null ? null : r2(v));

/** Statistics over closed outcomes of ONE category (mixing units or categories is refused). */
export function metrics(outs: readonly Outcome[]): Metrics {
  const cats = new Set(outs.map((o) => o.category)), units = new Set(outs.map((o) => o.unit));
  if (cats.size > 1 || units.size > 1) throw new Error("metrics are computed per category and unit; categories are never combined");
  const v = outs.map((o) => o.value), wins = v.filter((x) => x > 0), losses = v.filter((x) => x < 0);
  let peak = 0, cum = 0, dd = 0;
  for (const o of [...outs].sort((a, b) => (a.exitD ?? "").localeCompare(b.exitD ?? ""))) { cum += o.value; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); }
  const dir = outs.map((o) => o.direction).filter((x): x is boolean => x !== null);
  const num = (k: "holding" | "mae" | "mfe" | "costs" | "slippage") => outs.map((o) => o[k]).filter((x): x is number => x !== null);
  const sum = (xs: number[]) => (xs.length ? r2(xs.reduce((a, b) => a + b, 0)) : null);
  const gl = -losses.reduce((a, b) => a + b, 0);
  return {
    trades: outs.length, wins: wins.length, losses: losses.length, winRatePct: outs.length ? r2((wins.length / outs.length) * 100) : null,
    expectancy: opt(mean(v)), total: sum(v), profitFactor: gl > 0 ? r2(wins.reduce((a, b) => a + b, 0) / gl) : null, maxDrawdown: outs.length ? r2(dd) : null,
    avgHolding: opt(mean(num("holding"))), avgMae: opt(mean(num("mae"))), avgMfe: opt(mean(num("mfe"))), costs: sum(num("costs")), slippage: sum(num("slippage")),
    directionalAccuracyPct: dir.length ? r2((dir.filter(Boolean).length / dir.length) * 100) : null, directionalSample: dir.length,
    economicallyProfitable: outs.length ? v.reduce((a, b) => a + b, 0) > 0 : null, unit: outs[0]?.unit ?? null,
  };
}

export function breakdown(outs: readonly Outcome[], key: "strategy" | "asset" | "regime"): { key: string; m: Metrics }[] {
  const g = new Map<string, Outcome[]>();
  for (const o of outs) (g.get(o[key]) ?? g.set(o[key], []).get(o[key])!).push(o);
  return [...g].map(([k, os]) => ({ key: k, m: metrics(os) })).sort((a, b) => b.m.trades - a.m.trades);
}

export type Proposal = {
  id: string; area: "indicator" | "strategy" | "regime" | "contract" | "costs" | "reversal" | "execution"; finding: string; proposal: string;
  evidence: string; sample: number; status: "insufficient sample" | "proposed";
  /** What has to happen before any live rule changes. */
  gates: string[];
};
export const PROPOSAL_GATES = ["Versioned rule change", "Historical test on data the change was not derived from", "Independent validation", "Owner review and approval"];

/**
 * Candidate improvements from forward-test outcomes. Below MIN_SAMPLE closed outcomes in a group, nothing is
 * proposed (a small run of recent trades is noise). Proposals are records for evaluation only.
 */
export function proposals(forward: readonly Outcome[]): Proposal[] {
  const out: Proposal[] = [];
  const push = (p: Omit<Proposal, "status" | "gates">) => out.push({ ...p, status: p.sample >= MIN_SAMPLE ? "proposed" : "insufficient sample", gates: PROPOSAL_GATES });
  for (const { key, m } of breakdown(forward, "strategy")) {
    if (m.expectancy !== null && m.expectancy < 0) push({ id: `strategy:${key}`, area: "strategy", finding: `${key} has a negative forward expectancy (${m.expectancy}% per trade over ${m.trades}).`, proposal: `Re-test ${key} with stricter qualification, or reduce its use, in a new strategy version.`, evidence: `win rate ${m.winRatePct ?? "—"}%, profit factor ${m.profitFactor ?? "—"}`, sample: m.trades });
  }
  for (const { key, m } of breakdown(forward, "regime")) {
    if (m.expectancy !== null && m.expectancy < 0 && key !== "Insufficient history") push({ id: `regime:${key}`, area: "regime", finding: `Recommendations made in a "${key}" market lost on average (${m.expectancy}%).`, proposal: `Evaluate a regime filter that blocks or down-weights new ideas in "${key}".`, evidence: `${m.trades} closed outcomes`, sample: m.trades });
  }
  const closed = forward.filter((o) => o.costs !== null);
  const gross = closed.reduce((a, o) => a + o.value + (o.costs ?? 0) + (o.slippage ?? 0), 0), fric = closed.reduce((a, o) => a + (o.costs ?? 0) + (o.slippage ?? 0), 0);
  if (closed.length && gross > 0 && fric / gross > 0.3) push({ id: "costs", area: "costs", finding: `Costs and slippage take ${Math.round((fric / gross) * 100)}% of gross forward profit.`, proposal: "Evaluate wider targets or fewer, higher-conviction entries to reduce turnover.", evidence: `${closed.length} closed outcomes`, sample: closed.length });
  const stops = forward.filter((o) => o.exit === "stop");
  const fast = stops.filter((o) => (o.holding ?? 99) <= 1).length;
  if (stops.length && fast / stops.length > 0.5) push({ id: "execution:stops", area: "execution", finding: `${fast} of ${stops.length} stopped outcomes were stopped on their first session.`, proposal: "Evaluate whether entries are too close to stops, or whether stop placement ignores daily range.", evidence: "first-session stop rate", sample: stops.length });
  const opts = forward.filter((o) => o.asset === "options");
  const dirRight = opts.filter((o) => o.direction === true && o.value <= 0).length;
  if (opts.length && dirRight > 0) push({ id: "contract", area: "contract", finding: `${dirRight} options ideas had the direction right but lost on the contract.`, proposal: "Evaluate strike and expiry selection (time decay, distance from spot) for directional ideas.", evidence: `${opts.length} options outcomes`, sample: opts.length });
  return out;
}
