/**
 * XI.23 broker adapter architecture (pure). One interface for every broker; in this release every real adapter is
 * READ-ONLY and `place`/`modify`/`cancel` are refused. The simulated broker implements the full contract so the order
 * management system can be tested end to end (acknowledgements, partial fills, rejections, timeouts) without a broker.
 */
import { applyBrokerEvent, transition, type BrokerView, type Order } from "./core.ts";

export type Capability = "authentication" | "connectivity" | "funds" | "margin" | "holdings" | "positions" | "quotes" | "order_book" | "place" | "modify" | "cancel";
export type CapabilityState = "implemented" | "read-only implemented" | "not implemented" | "disabled";
export const BROKERS = ["dhan", "icici", "kotak", "zerodha", "upstox", "angel", "fyers"] as const;
export type Broker = (typeof BROKERS)[number];

const READ: Capability[] = ["funds", "margin", "holdings", "positions", "order_book"];
/** What each adapter really does today. Authentication and quotes come from the existing broker integration. */
export function capabilities(b: Broker): Record<Capability, CapabilityState> {
  const base = { authentication: "implemented", connectivity: "implemented", quotes: "implemented", place: "disabled", modify: "disabled", cancel: "disabled" } as Record<Capability, CapabilityState>;
  for (const c of READ) base[c] = b === "dhan" ? "read-only implemented" : "not implemented";
  return base;
}

export interface ExecutionAdapter {
  readonly id: string;
  readonly live: boolean;
  place(o: Order): Promise<{ brokerOrderId: string } | { error: string } | { timeout: true }>;
  cancel(brokerOrderId: string): Promise<{ ok: boolean; error?: string }>;
  book(): Promise<BrokerView[]>;
}

export class LiveExecutionDisabled extends Error {
  constructor() { super("Live order placement is disabled in this release. XAlgo routes orders only to simulation."); }
}

/** Every live adapter refuses to trade. Its read-only data comes from the read-only modules, not from here. */
export function liveAdapter(id: Broker): ExecutionAdapter {
  return {
    id, live: true,
    place: async () => { throw new LiveExecutionDisabled(); },
    cancel: async () => { throw new LiveExecutionDisabled(); },
    book: async () => [],
  };
}

export type SimScript = { ack?: boolean; reject?: string; timeout?: boolean; disconnected?: boolean; fills?: { qty: number; price: number }[] };
/** Deterministic simulated broker for development and tests. */
export class SimBroker implements ExecutionAdapter {
  readonly id = "simulation"; readonly live = false;
  private seq = 0;
  private orders = new Map<string, BrokerView & { qty: number }>();
  private script: (o: Order) => SimScript;
  constructor(script: (o: Order) => SimScript = () => ({ ack: true })) { this.script = script; }
  calls = 0;
  async place(o: Order) {
    this.calls++;
    const s = this.script(o);
    if (s.disconnected) throw new Error("ECONNRESET: broker connection lost");
    if (s.timeout) { this.orders.set(o.clientOrderId, { clientOrderId: o.clientOrderId, brokerOrderId: `SIM-${++this.seq}`, state: "OPEN", filledQty: 0, avgPrice: null, qty: o.qty }); return { timeout: true as const }; }
    if (s.reject) { this.orders.set(o.clientOrderId, { clientOrderId: o.clientOrderId, brokerOrderId: null, state: "REJECTED", filledQty: 0, avgPrice: null, qty: o.qty }); return { error: s.reject }; }
    const id = `SIM-${++this.seq}`;
    let filled = 0, notional = 0;
    for (const f of s.fills ?? []) { filled += f.qty; notional += f.qty * f.price; }
    this.orders.set(o.clientOrderId, { clientOrderId: o.clientOrderId, brokerOrderId: id, state: filled === 0 ? "OPEN" : filled >= o.qty ? "FILLED" : "PARTIAL", filledQty: filled, avgPrice: filled ? notional / filled : null, qty: o.qty });
    return { brokerOrderId: id };
  }
  async cancel(brokerOrderId: string) {
    for (const v of this.orders.values()) if (v.brokerOrderId === brokerOrderId && (v.state === "OPEN" || v.state === "PARTIAL")) { v.state = "CANCELLED"; return { ok: true }; }
    return { ok: false, error: "no open order with that id" };
  }
  async book(): Promise<BrokerView[]> { return [...this.orders.values()].map((v) => ({ clientOrderId: v.clientOrderId, brokerOrderId: v.brokerOrderId, state: v.state, filledQty: v.filledQty, avgPrice: v.avgPrice })); }
  /** Test helper: mark an order as having been executed at the broker after a timeout. */
  fillAtBroker(clientOrderId: string, qty: number, price: number) { const v = this.orders.get(clientOrderId); if (v) { v.filledQty = qty; v.avgPrice = price; v.state = qty >= v.qty ? "FILLED" : "PARTIAL"; } }
  forget(clientOrderId: string) { this.orders.delete(clientOrderId); }
}

/**
 * Step 7 for one order: a single attempt through the adapter. Connectivity failures and timeouts leave the order
 * UNKNOWN (reconcile before anything else); a live adapter's refusal rejects it. There is no retry here or anywhere.
 */
export async function submitToAdapter(adapter: ExecutionAdapter, o: Order, at: Date): Promise<Order> {
  const sent = transition(o, "SUBMITTED", `sent to ${adapter.id}`, at);
  try {
    const r = await adapter.place(sent);
    if ("timeout" in r) return applyBrokerEvent(sent, { kind: "timeout" }, at);
    if ("error" in r) return applyBrokerEvent(sent, { kind: "reject", reason: r.error }, at);
    return applyBrokerEvent(sent, { kind: "ack", brokerOrderId: r.brokerOrderId }, at);
  } catch (e) {
    if (e instanceof LiveExecutionDisabled) return applyBrokerEvent(sent, { kind: "reject", reason: e.message }, at);
    return transition(sent, "UNKNOWN", `connectivity failure (${(e as Error).message}): reconcile before any retry`, at);
  }
}
