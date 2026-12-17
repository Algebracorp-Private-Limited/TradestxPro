/**
 * XReplay PRO (B.68): simulated trading during bar replay. Simulation only: nothing here contacts a broker, and no
 * order leaves the browser.
 *
 * The simulation is a pure function of the orders the user placed, the cancels they made, and the bars up to the
 * replay cursor: `simulate(orders, cancels, bars, cursor, settings)`. It never reads a bar after the cursor, so
 * stepping forward reveals fills one bar at a time, and stepping back simply recomputes (orders placed after the new
 * cursor are dropped by `rewind`). Fill rules are the paper-trading engine's (`tryFill`, extended with STOP orders),
 * position accounting is its `applyFill`/`cashDelta`, and costs are the shared NSE cost schedule (`estimateCosts`);
 * this module adds only bracket orders, slippage, round-trip bookkeeping and replay-specific ordering.
 * Methodology: docs/project/XCHART_XREPLAY_PRO_METHODOLOGY.md.
 */
import { applyFill, cashDelta, tryFill, type Position } from "../../intelligence/paper/engine.ts";
import { estimateCosts, hasScheduleFor, type Segment } from "../../intelligence/risk/costs.ts";
import { wilson } from "../../intelligence/backtest/stats.ts";

export type SimBar = { t: number; o: number; h: number; l: number; c: number };
export type OrderType = "MARKET" | "LIMIT" | "STOP";
export type Side = "BUY" | "SELL";
export type Role = "entry" | "stop" | "target";

export type SimOrder = {
  id: string;
  side: Side;
  type: OrderType;
  qty: number;
  /** Limit price, or the STOP trigger; null for MARKET. */
  price: number | null;
  /** Bar index the user was looking at when placing it; it can fill from the next bar on. */
  placedAt: number;
  /** Bars it stays working without a fill (MARKET fills on the next bar). */
  validBars: number;
  /** Protective stop and target placed when this order fills (one cancels the other). */
  bracket: { stop: number | null; target: number | null } | null;
};
/**
 * Order id → index of the bar the user was looking at when cancelling it. The order stops working from the next bar.
 * Bracket legs are cancelled by their own ids (`<entry id>:sl`, `<entry id>:tp`).
 */
export type Cancels = Record<string, number>;

export type CostMode = "none" | Segment;
export type SimSettings = {
  startingCash: number;
  /** Cash moves by the traded value; futures by realised P&L only (as in the paper account). Margin is not modelled. */
  kind: "cash" | "futures";
  /** Adverse slippage on MARKET and STOP fills, in basis points of the fill price. LIMIT fills get none. */
  slippageBps: number;
  costs: CostMode;
  brokeragePerOrder: number;
  allowShort: boolean;
};
export const DEFAULT_SIM: SimSettings = { startingCash: 1_000_000, kind: "cash", slippageBps: 5, costs: "equity-delivery", brokeragePerOrder: 20, allowShort: true };
export const MAX_ORDERS = 500;

export type OrderStatus = "working" | "filled" | "cancelled" | "expired" | "rejected";
export type OrderView = SimOrder & { role: Role; parentId: string | null; status: OrderStatus; filledAt: number | null; fillPrice: number | null; note: string | null };
export type SimFill = { orderId: string; role: Role; bar: number; t: number; side: Side; qty: number; price: number; slippage: number; costs: number; realized: number; note: string | null };
export type RoundTrip = { side: "LONG" | "SHORT"; entryBar: number; exitBar: number; qty: number; entryAvg: number; exitAvg: number; gross: number; costs: number; net: number; bars: number; r: number | null };
export type SimStats = {
  trades: number; wins: number; winRatePct: number | null; winRateCi: [number, number] | null;
  netPnl: number; grossProfit: number; grossLoss: number; profitFactor: number | null; avgNet: number | null; avgR: number | null;
  maxDrawdown: number; maxDrawdownPct: number; returnPct: number; costsPaid: number; avgBars: number | null;
};
export type SimResult = {
  cash: number; position: Position; lastPrice: number | null; equity: { bar: number; t: number; value: number }[];
  fills: SimFill[]; orders: OrderView[]; trades: RoundTrip[]; stats: SimStats; warnings: string[];
};

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Prices keep the instrument's precision (sub-paisa instruments exist); only money totals are rounded to paise. */
const rp = (v: number) => Math.round(v * 1e8) / 1e8;
const isoT = (t: number) => new Date(t * 1000).toISOString();
const istDate = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(0, 10);

/** Validation of a new order against what the user can see (the cursor bar close and the current position). */
export function checkOrder(o: Omit<SimOrder, "id" | "placedAt">, ref: { close: number; position: number }, s: SimSettings): string[] {
  const e: string[] = [];
  if (!Number.isInteger(o.qty) || o.qty <= 0 || o.qty > 10_000_000) e.push("Quantity must be a whole number from 1 to 10,000,000.");
  if (o.type !== "MARKET" && !(typeof o.price === "number" && Number.isFinite(o.price) && o.price > 0)) e.push(`${o.type === "LIMIT" ? "Limit" : "Stop"} price must be a positive number.`);
  if (!Number.isInteger(o.validBars) || o.validBars < 1 || o.validBars > 5000) e.push("Validity must be 1 to 5000 bars.");
  if (!s.allowShort && o.side === "SELL" && ref.position - o.qty < 0) e.push("Short selling is off in the simulation settings.");
  if (o.bracket) {
    const entry = o.type === "MARKET" ? ref.close : o.price ?? ref.close;
    const { stop, target } = o.bracket;
    const long = o.side === "BUY";
    for (const [v, n] of [[stop, "Stop-loss"], [target, "Target"]] as const) if (v !== null && !(Number.isFinite(v) && v > 0)) e.push(`${n} must be a positive price.`);
    if (stop !== null && (long ? stop >= entry : stop <= entry)) e.push(`Stop-loss must be ${long ? "below" : "above"} the entry price (${r2(entry)}).`);
    if (target !== null && (long ? target <= entry : target >= entry)) e.push(`Target must be ${long ? "above" : "below"} the entry price (${r2(entry)}).`);
    if (stop === null && target === null) e.push("A bracket needs a stop-loss, a target or both.");
  }
  return e;
}

/** Orders placed after `cursor` are dropped and later cancels undone: the user went back before they happened. */
export function rewind(orders: SimOrder[], cancels: Cancels, cursor: number): { orders: SimOrder[]; cancels: Cancels; dropped: number } {
  const kept = orders.filter((o) => o.placedAt <= cursor);
  const c: Cancels = {};
  for (const [id, at] of Object.entries(cancels)) if (at <= cursor) c[id] = at;
  return { orders: kept, cancels: c, dropped: orders.length - kept.length };
}

type Live = OrderView & { seen: number };

/**
 * Runs the simulation on bars[0..cursor]. Per bar, working orders are tried in this order: MARKET (they fill at the
 * open), protective stops, then the rest in placement order, targets last; so when a bar touches both a bracket's
 * stop and its target, the stop is taken (the conservative reading of an unknown intrabar path). A cancel made while
 * viewing bar c applies from bar c + 1.
 */
export function simulate(orders: SimOrder[], cancels: Cancels, bars: readonly SimBar[], cursor: number, s: SimSettings): SimResult {
  const n = Math.min(cursor, bars.length - 1);
  const warnings: string[] = [];
  const live: Live[] = orders.slice(0, MAX_ORDERS).map((o) => ({ ...o, role: "entry", parentId: null, status: "working", filledAt: null, fillPrice: null, note: null, seen: 0 }));
  if (orders.length > MAX_ORDERS) warnings.push(`Only the first ${MAX_ORDERS} orders are simulated.`);
  let cash = s.startingCash, pos: Position = { qty: 0, avg: 0, realized: 0 }, costsPaid = 0;
  const fills: SimFill[] = [], trades: RoundTrip[] = [], equity: SimResult["equity"] = [];
  let trip: { side: "LONG" | "SHORT"; entryBar: number; qtyMax: number; entryAvg: number; exitQty: number; exitValue: number; gross: number; costs: number; stop: number | null } | null = null;
  let noSchedule = false;

  const costOf = (side: Side, qty: number, price: number, t: number) => {
    if (s.costs === "none") return 0;
    const d = istDate(t);
    if (!hasScheduleFor(d)) { noSchedule = true; return 0; }
    return estimateCosts([{ segment: s.costs, side, price, quantity: qty }], { tradeDate: d, brokeragePerOrder: s.brokeragePerOrder, slippage: 0 }).total;
  };

  const book = (o: Live, i: number, base: number, slip: boolean, note: string | null): boolean => {
    const b = bars[i];
    const child = o.role !== "entry";
    let qty = o.qty;
    if (child) {
      const dir = o.side === "SELL" ? 1 : -1; // a SELL child protects a long position
      if (Math.sign(pos.qty) !== dir) { o.status = "cancelled"; o.note = "position already closed"; return false; }
      qty = Math.min(qty, Math.abs(pos.qty));
    }
    const price = rp(slip ? base * (1 + (o.side === "BUY" ? 1 : -1) * s.slippageBps / 10_000) : base);
    const next = pos.qty + (o.side === "BUY" ? qty : -qty);
    if (!s.allowShort && next < 0) { o.status = "rejected"; o.note = "short selling is off"; return false; }
    const costs = r2(costOf(o.side, qty, price, b.t));
    if (s.kind === "cash" && o.side === "BUY" && next > 0 && cash - qty * price - costs < 0) { o.status = "rejected"; o.note = "not enough simulated cash"; return false; }
    // Round-trip bookkeeping; a fill that flips the position closes one trip and opens the next.
    const closing = pos.qty !== 0 && Math.sign(next) !== Math.sign(pos.qty) ? Math.abs(pos.qty) : pos.qty !== 0 && Math.abs(next) < Math.abs(pos.qty) ? Math.abs(pos.qty) - Math.abs(next) : 0;
    const { position, realized } = applyFill(pos, o.side, qty, price);
    cash = r2(cash + cashDelta(s.kind === "futures" ? "future" : "equity", o.side, qty, price, realized) - costs);
    costsPaid = r2(costsPaid + costs);
    if (trip) {
      const share = closing ? (costs * closing) / qty : costs;
      trip.costs += share; trip.gross += realized;
      if (closing) { trip.exitQty += closing; trip.exitValue += closing * price; }
      if (next === 0 || Math.sign(next) !== Math.sign(pos.qty)) {
        const net = r2(trip.gross - trip.costs);
        const risk = trip.stop !== null ? Math.abs(trip.entryAvg - trip.stop) * trip.qtyMax : 0;
        trades.push({ side: trip.side, entryBar: trip.entryBar, exitBar: i, qty: trip.qtyMax, entryAvg: rp(trip.entryAvg), exitAvg: rp(trip.exitValue / trip.exitQty), gross: r2(trip.gross), costs: r2(trip.costs), net, bars: i - trip.entryBar, r: risk > 0 ? Math.round((net / risk) * 100) / 100 : null });
        trip = null;
        if (next !== 0) trip = { side: next > 0 ? "LONG" : "SHORT", entryBar: i, qtyMax: Math.abs(next), entryAvg: price, exitQty: 0, exitValue: 0, gross: 0, costs: costs - share, stop: o.bracket?.stop ?? null };
      } else if (Math.abs(next) > Math.abs(pos.qty)) { trip.qtyMax = Math.max(trip.qtyMax, Math.abs(next)); trip.entryAvg = position.avg; }
    } else if (next !== 0) {
      trip = { side: next > 0 ? "LONG" : "SHORT", entryBar: i, qtyMax: Math.abs(next), entryAvg: price, exitQty: 0, exitValue: 0, gross: 0, costs, stop: o.bracket?.stop ?? null };
    }
    // A fill that closes or reverses the position retires the legs protecting it at once, before any later order in
    // this bar (a same-bar re-entry must not inherit the old trade's stop). Its own siblings are left to the OCO step.
    const closedOrFlipped = pos.qty !== 0 && (next === 0 || Math.sign(next) !== Math.sign(pos.qty));
    pos = position;
    if (closedOrFlipped) for (const x of live) if (x !== o && x.status === "working" && x.role !== "entry" && (o.role === "entry" || x.parentId !== o.parentId)) { x.status = "cancelled"; x.note = "position already closed"; }
    o.status = "filled"; o.filledAt = i; o.fillPrice = price; o.note = note;
    fills.push({ orderId: o.id, role: o.role, bar: i, t: b.t, side: o.side, qty, price, slippage: r2(Math.abs(price - base) * qty), costs, realized, note });
    return true;
  };

  const rank = (o: Live) => (o.type === "MARKET" ? 0 : o.role === "stop" ? 1 : o.role === "target" ? 3 : 2);
  for (let i = 1; i <= n; i++) {
    const b = bars[i];
    const session = { d: isoT(b.t), o: b.o, h: b.h, l: b.l, c: b.c };
    for (const o of live) {
      if (o.status !== "working") continue;
      const c = cancels[o.id];
      if (c !== undefined && c < i && o.placedAt <= c) { o.status = "cancelled"; o.note = `cancelled at bar ${c + 1}`; }
    }
    const working = live.filter((o) => o.status === "working" && o.placedAt < i).sort((a, b2) => rank(a) - rank(b2) || a.placedAt - b2.placedAt);
    const pendingStops: { entry: Live; sl: Live; kids: Live[] }[] = [];
    // The path inside a bar is unknown, so a touch is taken as a stop-out (never as the target) at the stop, or at the
    // entry when the bar gapped through it.
    const flushStops = () => {
      for (const { entry, sl, kids } of pendingStops.splice(0)) {
        if (sl.status !== "working" || !(entry.side === "BUY" ? b.l <= sl.price! : b.h >= sl.price!)) continue;
        const base = entry.side === "BUY" ? Math.min(sl.price!, entry.fillPrice!) : Math.max(sl.price!, entry.fillPrice!);
        if (book(sl, i, base, true, "stopped on the entry bar (intrabar order assumed adverse)")) {
          for (const k of kids) if (k !== sl && k.status === "working") { k.status = "cancelled"; k.note = "other side of the bracket filled"; }
        }
      }
    };
    for (const o of working) {
      if (o.type !== "MARKET") flushStops();
      if (o.status !== "working") continue; // an OCO sibling filled earlier in this bar
      const r = tryFill("equity", { side: o.side, type: o.type, limit: o.price, placedD: isoT(bars[o.placedAt].t), validSessions: o.validBars, sessionsSeen: o.seen }, [session]);
      o.seen = r.sessionsSeen;
      if (r.expired && !r.fill) { o.status = "expired"; o.note = `no fill in ${o.validBars} bar${o.validBars === 1 ? "" : "s"}`; continue; }
      if (!r.fill) continue;
      if (!book(o, i, r.fill.price, o.type !== "LIMIT", null)) continue;
      if (o.role !== "entry") {
        for (const sib of live) if (sib.parentId === o.parentId && sib.id !== o.id && sib.status === "working") { sib.status = "cancelled"; sib.note = "other side of the bracket filled"; }
        continue;
      }
      if (!o.bracket) continue;
      const exit: Side = o.side === "BUY" ? "SELL" : "BUY";
      const mk = (role: Role, type: OrderType, price: number): Live => ({ id: `${o.id}:${role === "stop" ? "sl" : "tp"}`, side: exit, type, qty: o.qty, price, placedAt: i, validBars: 5000, bracket: null, role, parentId: o.id, status: "working", filledAt: null, fillPrice: null, note: null, seen: 0 });
      const kids = [o.bracket.stop !== null ? mk("stop", "STOP", o.bracket.stop) : null, o.bracket.target !== null ? mk("target", "LIMIT", o.bracket.target) : null].filter((x): x is Live => !!x);
      live.push(...kids);
      // The entry bar itself: after the entry, the rest of the bar may already reach the stop. Checked once every fill
      // at the open (market orders) is done, so a market exit queued with the entry is not overtaken by an intrabar stop.
      const sl = kids.find((k) => k.role === "stop");
      if (sl) pendingStops.push({ entry: o, sl, kids });
      if (o.type !== "MARKET") flushStops();
    }
    flushStops();
    // Bracket legs belong to the position they protect: once it is closed or reversed by other orders, they go.
    for (const o of live) if (o.status === "working" && o.role !== "entry" && Math.sign(pos.qty) !== (o.side === "SELL" ? 1 : -1)) { o.status = "cancelled"; o.note = "position already closed"; }
    const value = s.kind === "futures" ? cash + pos.qty * (b.c - pos.avg) : cash + pos.qty * b.c;
    equity.push({ bar: i, t: b.t, value: r2(value) });
  }
  if (noSchedule) warnings.push("No NSE cost schedule covers some trade dates; costs for those fills are 0.");
  if (s.kind === "futures") warnings.push("Futures: cash moves by realised P&L only; margin is not modelled.");
  if (s.kind === "cash" && pos.qty < 0) warnings.push("Short cash-equity position carried across bars: in India cash shorts must be closed the same day.");

  const wins = trades.filter((t) => t.net > 0).length;
  const gp = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0), gl = -trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0);
  let peak = s.startingCash, dd = 0, ddPct = 0;
  for (const e of equity) { peak = Math.max(peak, e.value); dd = Math.max(dd, peak - e.value); ddPct = Math.max(ddPct, peak > 0 ? (peak - e.value) / peak : 0); }
  const last = equity.length ? equity[equity.length - 1].value : s.startingCash;
  const rs = trades.filter((t) => t.r !== null).map((t) => t.r!);
  const stats: SimStats = {
    trades: trades.length, wins, winRatePct: trades.length ? r2((wins / trades.length) * 100) : null, winRateCi: wilson(wins, trades.length),
    netPnl: r2(last - s.startingCash), grossProfit: r2(gp), grossLoss: r2(gl), profitFactor: gl > 0 ? r2(gp / gl) : null,
    avgNet: trades.length ? r2(trades.reduce((a, t) => a + t.net, 0) / trades.length) : null, avgR: rs.length ? r2(rs.reduce((a, x) => a + x, 0) / rs.length) : null,
    maxDrawdown: r2(dd), maxDrawdownPct: r2(ddPct * 100), returnPct: r2(((last - s.startingCash) / s.startingCash) * 100), costsPaid,
    avgBars: trades.length ? r2(trades.reduce((a, t) => a + t.bars, 0) / trades.length) : null,
  };
  return { cash, position: pos, lastPrice: n >= 0 ? bars[n].c : null, equity, fills, orders: live.map((o) => { const v: Partial<Live> = { ...o }; delete v.seen; return v as OrderView; }), trades, stats, warnings };
}

/** The session as a file: everything needed to reproduce it, labelled as a simulation. */
export function exportSession(meta: { symbol: string; tf: string; source: string }, orders: SimOrder[], cancels: Cancels, settings: SimSettings, r: SimResult, cursor: number, bars: readonly SimBar[]) {
  return {
    format: "xreplay-pro-session", version: 1, simulated: true,
    notice: "Simulated trades on historical bars. No order was sent to any broker. Past simulated results do not predict future results.",
    instrument: meta, replay: { cursorBar: cursor, cursorTime: bars[cursor]?.t ?? null, firstBarTime: bars[0]?.t ?? null },
    settings, orders, cancels, fills: r.fills, trades: r.trades, stats: r.stats, warnings: r.warnings,
  };
}

/** Chart markers for fills (B for buys below the bar, S for sells above). */
export function fillMarkers(fills: readonly SimFill[], colors: { buy: string; sell: string }) {
  return fills.map((f) => ({ index: f.bar, text: `${f.side === "BUY" ? "B" : "S"}${f.role === "stop" ? " SL" : f.role === "target" ? " TP" : ""} ${f.qty}@${Number(f.price.toPrecision(8))}`, color: f.side === "BUY" ? colors.buy : colors.sell, position: f.side === "BUY" ? "below" as const : "above" as const }));
}
