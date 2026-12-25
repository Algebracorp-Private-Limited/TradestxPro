/**
 * XI.23 XALGO — AI-ENABLED ALGORITHMIC TRADING (pure core). Owner-only; live order placement is not possible in this
 * release. This file has no I/O: modes, risk configuration, emergency controls, the order state machine (unique
 * ids, idempotency, partial fills, reconciliation) and the nine-step order pipeline.
 */

// ---------------------------------------------------------------- modes
export const MODES = [
  { id: 1, key: "research", label: "Research", detail: "Research recommendations and alerts only. No orders." },
  { id: 2, key: "paper", label: "Paper trading", detail: "Simulated entries, exits, stops, targets and position management in the paper account." },
  { id: 3, key: "assisted", label: "Assisted execution", detail: "Order proposals prepared for explicit owner review. With live execution disabled, an approved proposal is recorded and blocked before any broker." },
  { id: 4, key: "private_autonomous", label: "Private autonomous execution", detail: "Architecture only. Disabled until separately authorised after broker, exchange, compliance and operational requirements are met." },
  { id: 5, key: "public", label: "Public automated trading", detail: "Completely disabled. Needs regulatory permissions, algo-provider arrangements, broker onboarding and strategy approvals." },
] as const;
export type ModeKey = (typeof MODES)[number]["key"];

/** Whether a mode may run. Modes 4 and 5 are off by construction; nothing in configuration or the database turns them on. */
export function modeAvailable(mode: ModeKey): { ok: boolean; reason: string } {
  if (mode === "research" || mode === "paper" || mode === "assisted") return { ok: true, reason: "owner only" };
  if (mode === "private_autonomous") return { ok: false, reason: "Live execution is disabled pending separate authorisation." };
  return { ok: false, reason: "Public automated trading is disabled pending regulatory approvals." };
}

/** The 17 pages of the XAlgo control centre. */
export const SECTIONS = [
  ["overview", "Overview"], ["builder", "Strategy Builder"], ["active", "Active Algorithms"], ["paper", "Paper Trading"], ["orders", "Order Management"],
  ["positions", "Positions"], ["portfolio", "Portfolio"], ["broker", "Broker Configuration"], ["risk", "Risk Configuration"], ["capital", "Capital Allocation"],
  ["backtesting", "Backtesting"], ["replay", "Market Replay"], ["performance", "Algorithm Performance"], ["audit", "Execution Audit Logs"],
  ["emergency", "Emergency Controls"], ["compliance", "Compliance Management"], ["settings", "Settings"],
] as const;

// ---------------------------------------------------------------- risk configuration
export type AssetClass = "equity" | "futures" | "options" | "commodity" | "forex" | "crypto";
export type XAlgoConfig = {
  assetClasses: AssetClass[]; instruments: string[]; strategies: string[];
  maxCapital: number; maxPositionValue: number; maxQty: number; maxRiskPerTrade: number; maxDailyLoss: number; maxWeeklyLoss: number;
  maxOpenPositions: number; maxCorrelatedExposure: number; maxSlippagePct: number; maxLeverage: number;
  tradingHours: { start: string; end: string }; allowOvernight: boolean; minDaysToExpiry: number; blockOnEvents: boolean;
  requireStopLoss: boolean; trailingStopPct: number | null; maxDataAgeSeconds: number; maxOrdersPerMinute: number;
  allocations: Record<string, number>;
};
export const DEFAULT_CONFIG: XAlgoConfig = {
  assetClasses: ["equity"], instruments: [], strategies: [],
  maxCapital: 200_000, maxPositionValue: 50_000, maxQty: 100, maxRiskPerTrade: 2_000, maxDailyLoss: 5_000, maxWeeklyLoss: 12_000,
  maxOpenPositions: 3, maxCorrelatedExposure: 100_000, maxSlippagePct: 0.3, maxLeverage: 1,
  tradingHours: { start: "09:20", end: "15:10" }, allowOvernight: false, minDaysToExpiry: 2, blockOnEvents: true,
  requireStopLoss: true, trailingStopPct: null, maxDataAgeSeconds: 120, maxOrdersPerMinute: 5, allocations: {},
};
const ASSETS: AssetClass[] = ["equity", "futures", "options", "commodity", "forex", "crypto"];
const posNum = (v: unknown, d: number, max = 1e12) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : d);
const hhmm = (v: unknown, d: string) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
const list = (v: unknown, re: RegExp, max = 200) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim().toUpperCase()).filter((x) => re.test(x)))].slice(0, max) : []);

export function sanitizeConfig(input: unknown): XAlgoConfig {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_CONFIG;
  const th = (o.tradingHours ?? {}) as Record<string, unknown>;
  const alloc: Record<string, number> = {};
  if (o.allocations && typeof o.allocations === "object") for (const [k, v] of Object.entries(o.allocations as Record<string, unknown>)) if (/^[a-z0-9-]{1,60}$/.test(k)) alloc[k] = posNum(v, 0);
  return {
    assetClasses: Array.isArray(o.assetClasses) ? ASSETS.filter((a) => (o.assetClasses as unknown[]).includes(a)) : d.assetClasses,
    instruments: list(o.instruments, /^[A-Z0-9:&. -]{1,60}$/), strategies: (list(o.strategies, /^[A-Z0-9-]{1,60}$/) as string[]).map((s) => s.toLowerCase()),
    maxCapital: posNum(o.maxCapital, d.maxCapital), maxPositionValue: posNum(o.maxPositionValue, d.maxPositionValue), maxQty: Math.floor(posNum(o.maxQty, d.maxQty, 1e7)),
    maxRiskPerTrade: posNum(o.maxRiskPerTrade, d.maxRiskPerTrade), maxDailyLoss: posNum(o.maxDailyLoss, d.maxDailyLoss), maxWeeklyLoss: posNum(o.maxWeeklyLoss, d.maxWeeklyLoss),
    maxOpenPositions: Math.floor(posNum(o.maxOpenPositions, d.maxOpenPositions, 100)), maxCorrelatedExposure: posNum(o.maxCorrelatedExposure, d.maxCorrelatedExposure),
    maxSlippagePct: posNum(o.maxSlippagePct, d.maxSlippagePct, 10), maxLeverage: posNum(o.maxLeverage, d.maxLeverage, 10),
    tradingHours: { start: hhmm(th.start, d.tradingHours.start), end: hhmm(th.end, d.tradingHours.end) },
    allowOvernight: typeof o.allowOvernight === "boolean" ? o.allowOvernight : d.allowOvernight, minDaysToExpiry: Math.floor(posNum(o.minDaysToExpiry, d.minDaysToExpiry, 60)),
    blockOnEvents: typeof o.blockOnEvents === "boolean" ? o.blockOnEvents : d.blockOnEvents, requireStopLoss: typeof o.requireStopLoss === "boolean" ? o.requireStopLoss : d.requireStopLoss,
    trailingStopPct: o.trailingStopPct === null ? null : typeof o.trailingStopPct === "number" ? posNum(o.trailingStopPct, 0, 50) : d.trailingStopPct,
    maxDataAgeSeconds: posNum(o.maxDataAgeSeconds, d.maxDataAgeSeconds, 86_400), maxOrdersPerMinute: Math.floor(posNum(o.maxOrdersPerMinute, d.maxOrdersPerMinute, 100)), allocations: alloc,
  };
}

// ---------------------------------------------------------------- emergency controls
export type Controls = { algosPaused: boolean; newOrdersBlocked: boolean; exposureBlocked: boolean; liveDisabled: true; updatedAt: string | null; updatedBy: string | null; reason: string | null };
export const DEFAULT_CONTROLS: Controls = { algosPaused: false, newOrdersBlocked: false, exposureBlocked: false, liveDisabled: true, updatedAt: null, updatedBy: null, reason: null };
/**
 * Safe-direction actions stop activity and need only the owner's session (or the out-of-band emergency secret).
 * Release actions resume activity and need the owner's password again. Cancelling or closing are separate
 * workflows: stopping new orders never cancels an order or closes a position.
 */
export const CONTROL_ACTIONS = {
  pause_algorithms: { safe: true, label: "Pause algorithms", effect: "No algorithm evaluates or proposes. Existing orders and positions are untouched." },
  block_new_orders: { safe: true, label: "Block new orders", effect: "The pipeline blocks every new order at step 4. Existing orders and positions are untouched." },
  block_exposure: { safe: true, label: "Block additional exposure", effect: "Orders that add exposure are blocked; reducing orders may still pass." },
  disable_live: { safe: true, label: "Disable live execution capability", effect: "Already disabled in this release; recorded for the audit trail." },
  stop_all: { safe: true, label: "Stop everything", effect: "Pause algorithms, block new orders and block exposure together." },
  resume_algorithms: { safe: false, label: "Resume algorithms", effect: "Algorithms may evaluate again (research, paper and assisted modes only)." },
  allow_new_orders: { safe: false, label: "Allow new orders", effect: "Simulated and paper orders may pass the pipeline again." },
  allow_exposure: { safe: false, label: "Allow additional exposure", effect: "Exposure-adding orders may pass the pipeline again." },
} as const;
export type ControlAction = keyof typeof CONTROL_ACTIONS;

export function applyControl(c: Controls, action: ControlAction, by: string, reason: string, now: Date): Controls {
  const n: Controls = { ...c, liveDisabled: true, updatedAt: now.toISOString(), updatedBy: by, reason: reason.slice(0, 300) || null };
  if (action === "pause_algorithms") n.algosPaused = true;
  if (action === "block_new_orders") n.newOrdersBlocked = true;
  if (action === "block_exposure") n.exposureBlocked = true;
  if (action === "stop_all") { n.algosPaused = true; n.newOrdersBlocked = true; n.exposureBlocked = true; }
  if (action === "resume_algorithms") n.algosPaused = false;
  if (action === "allow_new_orders") n.newOrdersBlocked = false;
  if (action === "allow_exposure") n.exposureBlocked = false;
  return n;
}

// ---------------------------------------------------------------- orders
export type Side = "BUY" | "SELL";
export type OrderState = "PROPOSED" | "BLOCKED" | "AWAITING_APPROVAL" | "APPROVED" | "SUBMITTED" | "ACKNOWLEDGED" | "PARTIALLY_FILLED" | "FILLED" | "REJECTED" | "CANCEL_REQUESTED" | "CANCELLED" | "UNKNOWN" | "EXPIRED";
export const TERMINAL: ReadonlySet<OrderState> = new Set(["BLOCKED", "FILLED", "REJECTED", "CANCELLED", "EXPIRED"]);
export type Signal = { id: string; source: string; strategy: string; instrument: string; assetClass: AssetClass; side: Side; qty: number; orderType: "MARKET" | "LIMIT"; limit: number | null; stop: number | null; target: number | null; price: number | null; priceAt: string | null; addsExposure: boolean; validated: boolean; reason: string; expiry?: string | null; event?: boolean };
export type Order = Signal & { clientOrderId: string; mode: ModeKey; state: OrderState; filledQty: number; avgFillPrice: number | null; broker: string; brokerOrderId: string | null; events: { at: string; state: OrderState; note: string }[]; createdAt: string };

/** FNV-1a 64-bit as hex: deterministic, dependency-free, for idempotency keys (not for security). */
function fnv(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) { h ^= BigInt(s.charCodeAt(i)); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, "0");
}
/** The same signal always yields the same id, so a retried or duplicated signal cannot create a second order. */
export const clientOrderId = (s: Pick<Signal, "id" | "strategy" | "instrument" | "side" | "qty">, mode: ModeKey) => `XA-${mode.slice(0, 3).toUpperCase()}-${fnv([s.id, s.strategy, s.instrument, s.side, s.qty, mode].join("|"))}`;

const NEXT: Record<OrderState, OrderState[]> = {
  PROPOSED: ["BLOCKED", "AWAITING_APPROVAL", "APPROVED"], AWAITING_APPROVAL: ["APPROVED", "BLOCKED", "EXPIRED"], APPROVED: ["SUBMITTED", "BLOCKED"],
  SUBMITTED: ["ACKNOWLEDGED", "REJECTED", "UNKNOWN", "PARTIALLY_FILLED", "FILLED"], ACKNOWLEDGED: ["PARTIALLY_FILLED", "FILLED", "REJECTED", "CANCEL_REQUESTED", "UNKNOWN", "EXPIRED"],
  PARTIALLY_FILLED: ["PARTIALLY_FILLED", "FILLED", "CANCEL_REQUESTED", "UNKNOWN"], CANCEL_REQUESTED: ["CANCELLED", "FILLED", "PARTIALLY_FILLED", "UNKNOWN"],
  UNKNOWN: ["ACKNOWLEDGED", "PARTIALLY_FILLED", "FILLED", "REJECTED", "CANCELLED", "EXPIRED"], BLOCKED: [], FILLED: [], REJECTED: [], CANCELLED: [], EXPIRED: [],
};
export function transition(o: Order, to: OrderState, note: string, at: Date): Order {
  if (!NEXT[o.state].includes(to)) throw new Error(`illegal order transition ${o.state} → ${to}`);
  return { ...o, state: to, events: [...o.events, { at: at.toISOString(), state: to, note }] };
}

export type BrokerEvent = { kind: "ack"; brokerOrderId: string } | { kind: "fill"; qty: number; price: number } | { kind: "reject"; reason: string } | { kind: "cancelled" } | { kind: "timeout" };
/** Applies a broker event. Fills accumulate with a volume-weighted average; overfills are refused. */
export function applyBrokerEvent(o: Order, e: BrokerEvent, at: Date): Order {
  if (e.kind === "ack") return { ...transition(o, "ACKNOWLEDGED", `acknowledged ${e.brokerOrderId}`, at), brokerOrderId: e.brokerOrderId };
  if (e.kind === "reject") return transition(o, "REJECTED", e.reason, at);
  if (e.kind === "cancelled") return transition(o, "CANCELLED", "cancelled at the broker", at);
  if (e.kind === "timeout") return transition(o, "UNKNOWN", "no acknowledgement: reconcile before any retry", at);
  if (e.qty <= 0 || o.filledQty + e.qty > o.qty) throw new Error(`fill of ${e.qty} exceeds the open quantity ${o.qty - o.filledQty}`);
  const filled = o.filledQty + e.qty, avg = ((o.avgFillPrice ?? 0) * o.filledQty + e.price * e.qty) / filled;
  const n = transition(o, filled === o.qty ? "FILLED" : "PARTIALLY_FILLED", `filled ${e.qty} @ ${e.price} (${filled}/${o.qty})`, at);
  return { ...n, filledQty: filled, avgFillPrice: Math.round(avg * 100) / 100 };
}

export type BrokerView = { clientOrderId: string; brokerOrderId: string | null; state: "OPEN" | "PARTIAL" | "FILLED" | "REJECTED" | "CANCELLED"; filledQty: number; avgPrice: number | null };
export type ReconcileAction = { clientOrderId: string; action: "none" | "update" | "investigate"; to: OrderState | null; note: string };
/**
 * Reconciles local orders with the broker's book. An order in UNKNOWN is never resubmitted: it takes the broker's
 * state, or — if the broker has no record — stays UNKNOWN for owner investigation.
 */
export function reconcile(orders: readonly Order[], book: readonly BrokerView[]): ReconcileAction[] {
  const by = new Map(book.map((b) => [b.clientOrderId, b]));
  const map: Record<BrokerView["state"], OrderState> = { OPEN: "ACKNOWLEDGED", PARTIAL: "PARTIALLY_FILLED", FILLED: "FILLED", REJECTED: "REJECTED", CANCELLED: "CANCELLED" };
  return orders.filter((o) => !TERMINAL.has(o.state) && o.state !== "PROPOSED" && o.state !== "AWAITING_APPROVAL" && o.state !== "APPROVED").map((o) => {
    const b = by.get(o.clientOrderId);
    if (!b) return { clientOrderId: o.clientOrderId, action: "investigate", to: null, note: o.state === "UNKNOWN" ? "Not in the broker's order book. Do NOT resubmit: confirm with the broker first." : "Missing from the broker's order book: investigate." };
    const to = map[b.state];
    if (to === o.state && b.filledQty === o.filledQty) return { clientOrderId: o.clientOrderId, action: "none", to: null, note: "matches the broker" };
    return { clientOrderId: o.clientOrderId, action: "update", to, note: `broker shows ${b.state}, ${b.filledQty}/${o.qty} filled` };
  });
}

// ---------------------------------------------------------------- pre-trade checks and the pipeline
export type Check = { id: string; ok: boolean; detail: string };
export type Context = {
  config: XAlgoConfig; controls: Controls; mode: ModeKey; now: Date; istTime: string; existingIds: ReadonlySet<string>; ordersLastMinute: number;
  openPositions: number; realisedToday: number; realisedWeek: number; capitalInUse: number; correlatedExposure: number; marginAvailable: number | null;
  strategyApproved: boolean; riskVerdict: "pass" | "reduce" | "block" | null; riskReasons: string[]; ownerAuthorised: boolean; orderStoreReady: boolean;
};

export function preTradeChecks(s: Signal, c: Context): Check[] {
  const cfg = c.config, value = (s.price ?? s.limit ?? 0) * s.qty;
  const age = s.priceAt ? (c.now.getTime() - new Date(s.priceAt).getTime()) / 1000 : Infinity;
  const inHours = c.istTime >= cfg.tradingHours.start && c.istTime <= cfg.tradingHours.end;
  const daysToExpiry = s.expiry ? Math.floor((new Date(`${s.expiry}T10:00:00Z`).getTime() - c.now.getTime()) / 86_400_000) : null;
  const add = (id: string, ok: boolean, detail: string): Check => ({ id, ok, detail });
  return [
    add("duplicate", !c.existingIds.has(clientOrderId(s, c.mode)), "Same signal already produced an order (idempotency)."),
    add("quantity", s.qty > 0 && s.qty <= cfg.maxQty, `qty ${s.qty} ≤ ${cfg.maxQty}`),
    add("asset_class", cfg.assetClasses.includes(s.assetClass), `${s.assetClass} permitted`),
    add("instrument", cfg.instruments.includes(s.instrument.toUpperCase()), `${s.instrument} on the instrument allowlist`),
    add("strategy", cfg.strategies.includes(s.strategy.toLowerCase()), `${s.strategy} on the approved strategy list`),
    add("position_value", value > 0 && value <= cfg.maxPositionValue, `value ₹${Math.round(value)} ≤ ₹${cfg.maxPositionValue}`),
    add("capital", !s.addsExposure || c.capitalInUse + value <= Math.min(cfg.maxCapital, cfg.allocations[s.strategy.toLowerCase()] ?? cfg.maxCapital), "within capital and strategy allocation"),
    add("risk_per_trade", !cfg.requireStopLoss || (s.stop !== null && s.price !== null && Math.abs(s.price - s.stop) * s.qty <= cfg.maxRiskPerTrade), s.stop === null ? "a stop-loss is required" : `risk at stop ≤ ₹${cfg.maxRiskPerTrade}`),
    add("daily_loss", -c.realisedToday < cfg.maxDailyLoss, `today ₹${c.realisedToday} vs limit ₹${cfg.maxDailyLoss}`),
    add("weekly_loss", -c.realisedWeek < cfg.maxWeeklyLoss, `week ₹${c.realisedWeek} vs limit ₹${cfg.maxWeeklyLoss}`),
    add("open_positions", !s.addsExposure || c.openPositions < cfg.maxOpenPositions, `${c.openPositions} open < ${cfg.maxOpenPositions}`),
    add("correlated", !s.addsExposure || c.correlatedExposure + value <= cfg.maxCorrelatedExposure, "correlated exposure within limit"),
    add("margin", c.marginAvailable === null ? c.mode !== "private_autonomous" : c.marginAvailable >= value * (s.assetClass === "equity" ? 1 : 0.2), c.marginAvailable === null ? "margin from the broker is not available (simulation)" : `margin ₹${Math.round(c.marginAvailable)}`),
    add("data_fresh", age <= cfg.maxDataAgeSeconds, Number.isFinite(age) ? `price ${Math.round(age)} s old (max ${cfg.maxDataAgeSeconds})` : "no price time"),
    add("rate_limit", c.ordersLastMinute < cfg.maxOrdersPerMinute, `${c.ordersLastMinute} orders in the last minute`),
    add("trading_hours", inHours, `${c.istTime} IST within ${cfg.tradingHours.start}–${cfg.tradingHours.end}`),
    add("expiry", daysToExpiry === null || daysToExpiry >= cfg.minDaysToExpiry, daysToExpiry === null ? "no expiry" : `${daysToExpiry} days to expiry`),
    add("events", !cfg.blockOnEvents || !s.event, s.event ? "event risk" : "no event"),
  ];
}

export type Step = { n: number; name: string; ok: boolean; detail: string };
export const STEP_NAMES = ["Validated research signal", "Approved strategy rules", "Independent XRisk check", "Execution mode, owner authorisation and permissions", "Block and record the reason", "Order management system", "Permitted broker adapter", "Reconcile acknowledgement, fills and positions", "Resume independent position monitoring"];

/**
 * Steps 1–5 of the order workflow. The result says whether the order may enter the OMS (step 6) and where it goes
 * (paper account, owner approval queue, or nowhere). There is no live destination: modes 4 and 5 always block.
 */
export function pipeline(s: Signal, c: Context): { steps: Step[]; checks: Check[]; allowed: boolean; destination: "paper" | "approval" | "none"; blockReason: string | null } {
  const steps: Step[] = [], add = (ok: boolean, detail: string) => steps.push({ n: steps.length + 1, name: STEP_NAMES[steps.length], ok, detail });
  const checks = preTradeChecks(s, c);
  add(s.validated, s.validated ? `${s.source}: ${s.reason}` : "The signal is not a validated research signal.");
  const ruleChecks = checks.filter((x) => ["strategy", "instrument", "asset_class"].includes(x.id));
  add(c.strategyApproved && ruleChecks.every((x) => x.ok), c.strategyApproved ? ruleChecks.filter((x) => !x.ok).map((x) => `${x.id} failed (${x.detail})`).join("; ") || "strategy rules pass" : "Strategy is not approved for XAlgo.");
  const riskFails = checks.filter((x) => !x.ok && !["strategy", "instrument", "asset_class", "duplicate"].includes(x.id));
  const xriskOk = c.riskVerdict !== "block" && riskFails.length === 0;
  add(xriskOk, xriskOk ? `XRisk ${c.riskVerdict ?? "limits"} pass` : [...(c.riskVerdict === "block" ? c.riskReasons : []), ...riskFails.map((x) => `${x.id} failed (${x.detail})`)].join("; "));
  const mode = modeAvailable(c.mode);
  const dup = checks.find((x) => x.id === "duplicate")!;
  const authIssues = [
    !mode.ok ? mode.reason : null,
    c.controls.newOrdersBlocked ? "New orders are blocked by the emergency controls." : null,
    c.controls.algosPaused && s.source.startsWith("algo:") ? "Algorithms are paused." : null,
    c.controls.exposureBlocked && s.addsExposure ? "Additional exposure is blocked." : null,
    c.mode === "research" ? "Research mode: no orders." : null,
    !dup.ok ? "Duplicate: this signal already has an order." : null,
    !c.orderStoreReady ? "The XAlgo order store (migration 018) is not set up." : null,
  ].filter((x): x is string => x !== null);
  add(authIssues.length === 0, authIssues.join(" ") || (c.mode === "assisted" ? (c.ownerAuthorised ? "Owner authorised; live execution is disabled, so it is recorded only." : "Queued for owner review.") : "Paper mode: simulated."));
  const failed = steps.find((x) => !x.ok);
  const blockReason = failed ? `Step ${failed.n} (${failed.name}): ${failed.detail}` : c.mode === "assisted" && c.ownerAuthorised ? "Step 4: live execution is disabled; an authorised proposal cannot reach a broker in this release." : null;
  add(blockReason === null, blockReason ?? "not blocked");
  const allowed = !failed && blockReason === null;
  return { steps, checks, allowed, destination: !allowed ? "none" : c.mode === "paper" ? "paper" : c.mode === "assisted" && !c.ownerAuthorised ? "approval" : "none", blockReason };
}

export function newOrder(s: Signal, mode: ModeKey, state: OrderState, broker: string, note: string, at: Date): Order {
  return { ...s, clientOrderId: clientOrderId(s, mode), mode, state, filledQty: 0, avgFillPrice: null, broker, brokerOrderId: null, createdAt: at.toISOString(), events: [{ at: at.toISOString(), state, note }] };
}
