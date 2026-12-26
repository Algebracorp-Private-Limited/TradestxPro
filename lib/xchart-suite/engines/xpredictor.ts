/**
 * XPredictor (XA.06): price-and-time reversal zones from confirmed swings, with a historical evaluation of every
 * projection method on the instrument's own data. An original method, documented here; it does not reproduce any
 * commercial product.
 *
 * Method
 * 1. Swings are the existing causal pivots (lib/xchart-pro/analytics/core.ts): a pivot at bar i is known only at
 *    bar i + k. Consecutive pivots of one kind keep the more extreme one (a zigzag), built in confirmation order.
 * 2. When a new swing B is confirmed after swing A, the next turn C is expected on the other side. Candidate price
 *    levels for C come from three independent methods:
 *      retracement   B − r·(B − A) for r ∈ {0.382, 0.5, 0.618, 0.786};
 *      prior swing   earlier swings of C's kind lying between A and B (old support or resistance, A included);
 *      leg equality  B − (A0 − A): the leg before A→B repeated from B (C's leg has the same direction as A0→A).
 *    Levels closer than `cluster`·ATR are grouped; a group backed by at least `minMethods` different methods is a
 *    reversal zone. Its time window is the span of B + {0.618, 1, 1.618}·(bars from A to B) and B + (bars from A0 to A).
 * 3. Each setup lives until the next swing: an opposite swing C closes it (hit if C lies in a zone), a more extreme
 *    swing of B's kind supersedes it. In between it is forming, tested (a bar reached the zone), invalidated (a close
 *    beyond the zone by half an ATR) or expired (the window passed untouched). Closed setups are never rewritten.
 * 4. Evaluation: over all closed setups, the share whose turn landed in a zone, for each method alone, and inside the
 *    time window, with Wilson 95% intervals. A zone covering w% of the swing would be hit about w% of the time by
 *    chance, so the mean width share is shown beside the hit share. After a hit, the target (a retest of B) and the
 *    stop (half an ATR beyond the zone) are walked forward to see which came first.
 *
 * These are historical frequencies on this instrument, never probabilities of a future turn.
 */
import { atrAt, autoLabel, autoZone, pivots, type Pivot } from "../../xchart-pro/analytics/core.ts";
import { wilson } from "../../xchart-pro/analytics/forecast.ts";
import { FINANCIAL_COLORS } from "../../xchart-pro/tokens.ts";
import { ci, day, empty, meta, num, pct, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XPREDICTOR_VERSION = "xpredictor-1";
export const XP_DEFAULTS = { pivot: 3, atr: 14, cluster: 0.35, minMethods: 2, horizon: 3 };
export type XPParams = typeof XP_DEFAULTS;
export const XP_MIN_BARS = 60;
export const XP_MIN_EVALUATED = 20;
const RETRACEMENTS = [0.382, 0.5, 0.618, 0.786];
const TIME_FACTORS = [0.618, 1, 1.618];

export const METHODS = ["retracement", "prior-swing", "leg-equality"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_LABEL: Record<Method, string> = { retracement: "Retracement", "prior-swing": "Prior swing", "leg-equality": "Leg equality" };
export type Level = { method: Method; price: number; label: string };
export type Zone = { lo: number; hi: number; methods: Method[]; levels: Level[] };
export type SetupState = "forming" | "tested" | "invalidated" | "expired" | "hit" | "missed" | "superseded";
export type Setup = {
  a: Pivot; b: Pivot; side: "support" | "resistance"; atr: number; knownAt: number;
  zones: Zone[]; window: [number, number] | null; levels: Level[];
  state: SetupState; touchedAt: number | null; invalidatedAt: number | null; expiredAt: number | null;
  closedAt: number | null; turn: Pivot | null;
  /** Filled when the setup closes on an opposite swing. */
  result?: { zone: boolean; inWindow: boolean; methods: Record<Method, boolean>; widthShare: number; target: "target" | "stop" | "ambiguous" | "neither" | "pending" | null };
};

const extreme = (p: Pivot, q: Pivot) => (p.kind === "high" ? p.price > q.price : p.price < q.price);

/** Candidate levels and zones for the turn after swing B (needs A and, for leg equality, A0). */
export function zonesFor(a0: Pivot | null, a: Pivot, b: Pivot, prior: readonly Pivot[], atr: number, o: XPParams): { levels: Level[]; zones: Zone[]; window: [number, number] | null } {
  const dir = b.kind === "high" ? -1 : 1; // C lies below a high B, above a low B
  const span = Math.abs(b.price - a.price);
  const levels: Level[] = RETRACEMENTS.map((r) => ({ method: "retracement" as const, price: b.price + dir * r * span, label: `${(r * 100).toFixed(1)}% retracement` }));
  const lo = Math.min(a.price, b.price), hi = Math.max(a.price, b.price);
  for (const p of prior) if (p.kind === a.kind && p.price >= lo && p.price <= hi) levels.push({ method: "prior-swing", price: p.price, label: `swing ${p.kind} of bar ${p.i}` });
  if (a0) levels.push({ method: "leg-equality", price: b.price + dir * Math.abs(a.price - a0.price), label: "previous leg repeated" });
  const sorted = [...levels].sort((x, y) => x.price - y.price);
  const groups: Level[][] = [];
  for (const l of sorted) {
    const g = groups[groups.length - 1];
    if (g && l.price - g[0].price <= o.cluster * atr) g.push(l); else groups.push([l]);
  }
  const zones = groups
    .map((g) => ({ lo: g[0].price - 0.1 * atr, hi: g[g.length - 1].price + 0.1 * atr, levels: g, methods: METHODS.filter((m) => g.some((l) => l.method === m)) }))
    .filter((z) => z.methods.length >= o.minMethods)
    .sort((x, y) => y.methods.length - x.methods.length || y.levels.length - x.levels.length || Math.abs((x.lo + x.hi) / 2 - b.price) - Math.abs((y.lo + y.hi) / 2 - b.price));
  const d = b.i - a.i;
  const proj = TIME_FACTORS.map((f) => b.i + Math.max(1, Math.round(f * d)));
  if (a0) proj.push(b.i + Math.max(1, a.i - a0.i));
  // The window never starts before the setup is known (B is confirmed `pivot` bars after it formed).
  const from = Math.max(Math.min(...proj), b.confirmedAt + 1), to = Math.max(Math.max(...proj), from);
  return { levels, zones, window: d > 0 ? [from, to] : null };
}

/** All setups in confirmation order, evaluated with bars 0..asOf only. The last one is the current setup. */
export function xpredictorSetups(bars: ModuleInput["bars"], asOf: number, o: XPParams = XP_DEFAULTS): Setup[] {
  const piv = pivots(bars, asOf, o.pivot).sort((x, y) => x.confirmedAt - y.confirmedAt || x.i - y.i);
  const zig: Pivot[] = [], setups: Setup[] = [];
  let open: Setup | null = null;
  // Walks bars from `from` to `to` on the open setup: touch, invalidation and expiry, each recorded once.
  const advance = (s: Setup, from: number, to: number) => {
    const z = s.zones[0];
    if (!z) return;
    for (let i = from; i <= to; i++) {
      const bar = bars[i];
      if (s.touchedAt === null && bar.l <= z.hi && bar.h >= z.lo) { s.touchedAt = i; if (s.state === "forming") s.state = "tested"; }
      if (s.invalidatedAt === null && (s.side === "support" ? bar.c < z.lo - 0.5 * s.atr : bar.c > z.hi + 0.5 * s.atr)) { s.invalidatedAt = i; s.state = "invalidated"; }
      if (s.expiredAt === null && s.touchedAt === null && s.window && i > s.window[1]) { s.expiredAt = i; if (s.state === "forming") s.state = "expired"; }
    }
  };
  let cursor = 0;
  for (const p of piv) {
    if (open) advance(open, cursor, p.confirmedAt);
    cursor = p.confirmedAt + 1;
    const last = zig[zig.length - 1];
    if (last && last.kind === p.kind) {
      if (!extreme(p, last)) continue;
      zig[zig.length - 1] = p;
      if (open) { open.state = "superseded"; open.closedAt = p.confirmedAt; }
    } else {
      zig.push(p);
      if (open) close(open, p);
    }
    open = null;
    if (zig.length >= 2) {
      const b = zig[zig.length - 1], a = zig[zig.length - 2], a0 = zig.length >= 3 ? zig[zig.length - 3] : null;
      const atr = atrAt(bars, b.confirmedAt, o.atr);
      if (!(atr > 0)) continue;
      const z = zonesFor(a0, a, b, zig.slice(Math.max(0, zig.length - 14), -2), atr, o);
      open = { a, b, side: b.kind === "high" ? "support" : "resistance", atr, knownAt: b.confirmedAt, ...z, state: "forming", touchedAt: null, invalidatedAt: null, expiredAt: null, closedAt: null, turn: null };
      setups.push(open);
    }
  }
  if (open) advance(open, cursor, asOf);

  function close(s: Setup, c: Pivot) {
    s.closedAt = c.confirmedAt; s.turn = c;
    const z = s.zones[0];
    const tol = (o.cluster * s.atr) / 2;
    const methods = Object.fromEntries(METHODS.map((m) => [m, s.levels.some((l) => l.method === m && Math.abs(l.price - c.price) <= tol)])) as Record<Method, boolean>;
    const zone = !!z && c.price >= z.lo && c.price <= z.hi;
    const inWindow = !!s.window && c.i >= s.window[0] && c.i <= s.window[1];
    const span = Math.abs(s.b.price - s.a.price);
    let target: NonNullable<Setup["result"]>["target"] = null;
    if (zone && z) {
      const stop = s.side === "support" ? z.lo - 0.5 * s.atr : z.hi + 0.5 * s.atr, goal = s.b.price;
      const end = c.confirmedAt + o.horizon * Math.max(1, s.b.i - s.a.i);
      target = end > asOf ? "pending" : "neither";
      for (let i = c.confirmedAt + 1; i <= Math.min(end, asOf); i++) {
        const up = s.side === "support" ? bars[i].h >= goal : bars[i].l <= goal, dn = s.side === "support" ? bars[i].l <= stop : bars[i].h >= stop;
        if (up || dn) { target = up && dn ? "ambiguous" : up ? "target" : "stop"; break; }
      }
    }
    s.result = { zone, inWindow, methods, widthShare: z && span > 0 ? (z.hi - z.lo) / span : 0, target };
    s.state = zone ? "hit" : "missed";
  }
  return setups;
}

export type XPStats = {
  closed: number; withZone: number; superseded: number;
  zone: { k: number; n: number; share: number | null; ci: [number, number] | null; widthShare: number | null };
  methods: Record<Method, { k: number; n: number; share: number | null; ci: [number, number] | null }>;
  window: { k: number; n: number; share: number | null; ci: [number, number] | null };
  target: { k: number; n: number; stop: number; ambiguous: number; neither: number; pending: number; share: number | null; ci: [number, number] | null };
};
const rate = (k: number, n: number) => ({ k, n, share: n ? k / n : null, ci: n ? wilson(k, n) : null });

export function xpredictorStats(setups: readonly Setup[]): XPStats {
  const closed = setups.filter((s) => s.result), withZone = closed.filter((s) => s.zones.length);
  const hits = withZone.filter((s) => s.result!.zone);
  const t = hits.map((s) => s.result!.target);
  const decided = t.filter((x) => x === "target" || x === "stop").length;
  return {
    closed: closed.length, withZone: withZone.length, superseded: setups.filter((s) => s.state === "superseded").length,
    zone: { ...rate(hits.length, withZone.length), widthShare: withZone.length ? withZone.reduce((a, s) => a + s.result!.widthShare, 0) / withZone.length : null },
    methods: Object.fromEntries(METHODS.map((m) => [m, rate(closed.filter((s) => s.result!.methods[m]).length, closed.filter((s) => s.levels.some((l) => l.method === m)).length)])) as XPStats["methods"],
    window: rate(closed.filter((s) => s.result!.inWindow).length, closed.filter((s) => s.window).length),
    target: { ...rate(t.filter((x) => x === "target").length, decided), stop: t.filter((x) => x === "stop").length, ambiguous: t.filter((x) => x === "ambiguous").length, neither: t.filter((x) => x === "neither").length, pending: t.filter((x) => x === "pending").length },
  };
}

/** Whether the zone hit share is distinguishable from the share a zone of that width would get by chance. */
export function chance(st: XPStats): string {
  const w = st.zone.widthShare, c = st.zone.ci;
  if (!c || w === null || st.zone.n < XP_MIN_EVALUATED) return "too few past swings to compare";
  if (c[1] < w) return "below the chance level: on this instrument the zones did worse than their width alone";
  if (c[0] > w) return "above the chance level on this instrument";
  return "not distinguishable from chance on this instrument";
}

const LIMITATIONS = [
  "Hit shares are historical frequencies on this instrument with 95% Wilson intervals, not probabilities of a future turn.",
  "Swings are confirmed a few bars after they occur, so every setup starts late by the pivot strength.",
  "Compare the zone hit share with the mean zone width share: a zone that covers much of the swing is hit often by chance.",
  "Zones use price only; volume, open interest and order flow are not part of this method.",
  "Projected windows beyond the last bar are dated by the average bar spacing and ignore holidays.",
  "The time window spans 0.618 to 1.618 times the last swing's duration, a wide range; a high in-window share is partly a consequence of that width.",
];

export function runXPredictor(input: ModuleInput, params: Partial<XPParams> = {}): ModuleOutput {
  const o = { ...XP_DEFAULTS, ...params };
  const bars = input.bars, n = bars.length;
  const method = "Confluence of retracement, prior-swing and leg-equality levels from confirmed swings, with a time window from swing durations; evaluated per method on every past swing.";
  if (n < XP_MIN_BARS) return empty(meta(input, "XPredictor", XPREDICTOR_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XPredictor needs at least ${XP_MIN_BARS}.`);
  const asOf = n - 1;
  const setups = xpredictorSetups(bars, asOf, o);
  const st = xpredictorStats(setups);
  const validation = st.withZone >= XP_MIN_EVALUATED ? "validated" : "insufficient";
  const m = meta(input, "XPredictor", XPREDICTOR_VERSION, method, o, validation, LIMITATIONS);
  const cur = setups[setups.length - 1];
  if (!cur) return empty(m, "insufficient", "No confirmed swings yet, so there is no setup.");
  const step = n > 1 ? (bars[asOf].t - bars[0].t) / (n - 1) : 0;
  const when = (i: number) => (i <= asOf ? day(bars[i].t) : `≈${day(bars[asOf].t + (i - asOf) * step)}`);
  const z = cur.zones[0];
  // Neutral annotation colour: brand colours never carry analytical meaning (XA.02).
  const colour = FINANCIAL_COLORS.neutral;
  const headline = !z
    ? `No reversal zone: after the swing ${cur.b.kind} at ${num(cur.b.price)} the methods do not agree within ${o.cluster} ATR.`
    : `${cur.side === "support" ? "Support" : "Resistance"} zone ${num(z.lo)}–${num(z.hi)} (${z.methods.map((x) => METHOD_LABEL[x]).join(" + ")}), ${cur.state}${cur.window ? `, window ${when(cur.window[0])} to ${when(cur.window[1])}` : ""}.`;
  const metrics = [
    { label: "Current setup", value: `${cur.side} after swing ${cur.b.kind} ${num(cur.b.price)} (${day(bars[cur.b.i].t)})`, note: `known at ${day(bars[cur.knownAt].t)}` },
    { label: "State", value: cur.state },
    { label: "Zone hit share", value: `${pct(st.zone.share)} of ${st.zone.n}`, note: `95% interval ${ci(st.zone.ci)}; mean zone width ${pct(st.zone.widthShare)} of the swing (chance level)` },
    { label: "Compared with chance", value: chance(st), note: "a zone hit share is meaningful only if its interval lies above the zone's width share" },
    { label: "Turn inside the time window", value: `${pct(st.window.share)} of ${st.window.n}`, note: `95% interval ${ci(st.window.ci)}` },
    { label: "Target before stop, after a hit", value: `${pct(st.target.share)} of ${st.target.n}`, note: `${st.target.ambiguous} same-bar, ${st.target.neither} neither, ${st.target.pending} pending` },
    { label: "Superseded setups", value: String(st.superseded), note: "price went beyond the swing before turning; not counted" },
  ];
  const tables = [
    {
      title: "Zones for the next turn", head: ["Zone", "Methods", "Levels"],
      rows: cur.zones.slice(0, 4).map((x) => [`${num(x.lo)}–${num(x.hi)}`, x.methods.map((q) => METHOD_LABEL[q]).join(", "), x.levels.map((l) => `${l.label} ${num(l.price)}`).join("; ")]),
      note: cur.zones.length ? undefined : "No zone has the required number of methods.",
    },
    {
      title: "Each method on its own (past swings)", head: ["Method", "Turns within tolerance", "95% interval"],
      rows: METHODS.map((q) => [METHOD_LABEL[q], `${pct(st.methods[q].share)} of ${st.methods[q].n}`, ci(st.methods[q].ci)]),
      note: `Tolerance ±${(o.cluster / 2).toFixed(2)} ATR around a level.`,
    },
  ];
  const observations: Observation[] = [];
  for (const s of setups.slice(-12)) {
    observations.push({ t: bars[s.knownAt].t, state: "formed", text: `${s.side} setup after swing ${s.b.kind} ${num(s.b.price)}${s.zones[0] ? `; zone ${num(s.zones[0].lo)}–${num(s.zones[0].hi)}` : "; no zone"}` });
    if (s.touchedAt !== null) observations.push({ t: bars[s.touchedAt].t, state: "tested", text: "a bar reached the zone" });
    if (s.invalidatedAt !== null) observations.push({ t: bars[s.invalidatedAt].t, state: "invalidated", text: "closed half an ATR beyond the zone" });
    if (s.expiredAt !== null) observations.push({ t: bars[s.expiredAt].t, state: "expired", text: "the window passed without a touch" });
    if (s.closedAt !== null) observations.push({ t: bars[s.closedAt].t, state: s.state, text: s.state === "superseded" ? "a more extreme swing replaced it" : `turn at ${num(s.turn!.price)}${s.result?.zone ? " inside the zone" : " outside the zone"}${s.result?.target ? `; then ${s.result.target}` : ""}` });
  }
  observations.sort((x, y) => x.t - y.t);
  const drawings = cur.zones.slice(0, 3).map((x, k) => autoZone(bars, cur.b.i, x.lo, x.hi, colour, `XPredictor ${k ? "alt " : ""}zone · ${x.methods.map((q) => METHOD_LABEL[q]).join(" + ")}`, asOf));
  drawings.push(autoLabel(bars, cur.b.i, cur.b.price, colour, `swing ${cur.b.kind}`));
  return { meta: m, status: "ok", headline, metrics, tables, observations: observations.slice(-30), drawings };
}
