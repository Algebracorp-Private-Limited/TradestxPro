/**
 * Read-only Dhan data probe (B.32): request builders and response analysers, pure and testable.
 *
 * The owner starts a run from XChart with their own connected Dhan session (app/api/xchart/data-probe). Each probe
 * calls one documented market-data endpoint and the analyser reduces the response to SHAPES: which fields are
 * present, row counts, depth levels, timestamp formats and alignment. No price, quantity or OI value leaves the
 * analyser, so a report can be pasted into documentation without republishing market data.
 *
 * Only these endpoints are allowed (tests check the list); nothing places, modifies or reads orders, positions,
 * holdings or funds.
 */

export const DHAN_API = "https://api.dhan.co/v2";
export const DHAN_SCRIP_MASTER = "https://images.dhan.co/api-data/api-scrip-master.csv";

export const PROBE_ENDPOINTS = [
  "/charts/historical",
  "/charts/intraday",
  "/charts/rollingoption",
  "/optionchain/expirylist",
  "/optionchain",
  "/marketfeed/quote",
] as const;
export type ProbeEndpoint = (typeof PROBE_ENDPOINTS)[number];

/** Minimum spacing between calls of each class, inside the published limits (5/s data, 1/s quote, 1 per 3 s chain). */
export const PROBE_SPACING_MS = { data: 400, quote: 1100, chain: 3100 } as const;
export type ProbeClass = keyof typeof PROBE_SPACING_MS;

export type ProbeId =
  | "equity-daily" | "index-intraday" | "future-intraday" | "option-intraday" | "expired-options"
  | "expiry-list" | "option-chain" | "quote" | "instrument-master";

/** Instruments a run uses. Security ids are NSE exchange tokens (Dhan uses them as security ids). */
export type ProbeTargets = {
  equity: { id: string; label: string };
  index: { id: string; label: string };
  future?: { id: string; label: string } | null;
  option?: { id: string; label: string } | null;
  /** Set by the expiry-list probe for the option-chain probe. */
  expiry?: string | null;
};

export const DEFAULT_TARGETS: ProbeTargets = {
  equity: { id: "2885", label: "RELIANCE (NSE_EQ 2885)" },
  index: { id: "13", label: "NIFTY 50 (IDX_I 13)" },
};

export type ProbeRequest = { endpoint: ProbeEndpoint; cls: ProbeClass; body: Record<string, unknown> } | { url: string; cls: "data"; range: string };

export type ProbeDef = {
  id: ProbeId;
  label: string;
  /** DATA_FIELDS ids this probe verifies (data-capability.ts). */
  fields: string[];
  build: (t: ProbeTargets, now: Date) => ProbeRequest | { skip: string };
};

const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const ymdhms = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
const daysAgo = (now: Date, n: number) => new Date(now.getTime() - n * 86400_000);

export const DHAN_PROBES: ProbeDef[] = [
  {
    id: "equity-daily", label: "Equity daily bars", fields: ["equity-ohlcv"],
    build: (t, now) => ({ endpoint: "/charts/historical", cls: "data", body: { securityId: t.equity.id, exchangeSegment: "NSE_EQ", instrument: "EQUITY", expiryCode: 0, oi: false, fromDate: ymd(daysAgo(now, 40)), toDate: ymd(now) } }),
  },
  {
    id: "index-intraday", label: "Index 1-minute bars", fields: ["index-ohlcv"],
    build: (t, now) => ({ endpoint: "/charts/intraday", cls: "data", body: { securityId: t.index.id, exchangeSegment: "IDX_I", instrument: "INDEX", interval: "1", oi: false, fromDate: ymdhms(daysAgo(now, 4)), toDate: ymdhms(now) } }),
  },
  {
    id: "future-intraday", label: "Futures 5-minute bars with OI", fields: ["futures-ohlcv", "historical-oi"],
    build: (t, now) => t.future
      ? { endpoint: "/charts/intraday", cls: "data", body: { securityId: t.future.id, exchangeSegment: "NSE_FNO", instrument: "FUTIDX", interval: "5", oi: true, fromDate: ymdhms(daysAgo(now, 4)), toDate: ymdhms(now) } }
      : { skip: "No live NIFTY future in derivative_contracts." },
  },
  {
    id: "option-intraday", label: "Option premium 5-minute bars with OI", fields: ["option-ohlcv"],
    build: (t, now) => t.option
      ? { endpoint: "/charts/intraday", cls: "data", body: { securityId: t.option.id, exchangeSegment: "NSE_FNO", instrument: "OPTIDX", interval: "5", oi: true, fromDate: ymdhms(daysAgo(now, 4)), toDate: ymdhms(now) } }
      : { skip: "No live NIFTY option in derivative_contracts." },
  },
  {
    id: "expired-options", label: "Expired options (rolling ATM call, 60-minute)", fields: ["expired-options"],
    build: (t, now) => ({
      endpoint: "/charts/rollingoption", cls: "data",
      body: { securityId: Number(t.index.id), exchangeSegment: "NSE_FNO", instrument: "OPTIDX", expiryFlag: "WEEK", expiryCode: 1, strike: "ATM", drvOptionType: "CALL", requiredData: ["open", "high", "low", "close", "iv", "volume", "strike", "oi", "spot"], fromDate: ymd(daysAgo(now, 30)), toDate: ymd(daysAgo(now, 1)), interval: "60" },
    }),
  },
  {
    id: "expiry-list", label: "Option expiry list", fields: ["expiry"],
    build: (t) => ({ endpoint: "/optionchain/expirylist", cls: "chain", body: { UnderlyingScrip: Number(t.index.id), UnderlyingSeg: "IDX_I" } }),
  },
  {
    id: "option-chain", label: "Option chain (nearest expiry)", fields: ["option-chain", "iv", "greeks", "oi", "bid-ask", "strike"],
    build: (t) => t.expiry
      ? { endpoint: "/optionchain", cls: "chain", body: { UnderlyingScrip: Number(t.index.id), UnderlyingSeg: "IDX_I", Expiry: t.expiry } }
      : { skip: "Needs an expiry from the expiry-list probe." },
  },
  {
    id: "quote", label: "Full quote with 5-level depth", fields: ["ltp", "ltq", "ltt", "cum-volume", "depth", "depth-5", "book-snapshots", "mbp"],
    build: (t) => ({ endpoint: "/marketfeed/quote", cls: "quote", body: { NSE_EQ: [Number(t.equity.id)], ...(t.future ? { NSE_FNO: [Number(t.future.id)] } : {}) } }),
  },
  {
    id: "instrument-master", label: "Instrument master (header only)", fields: ["instrument-master", "lot-size", "tick-size"],
    build: () => ({ url: DHAN_SCRIP_MASTER, cls: "data", range: "bytes=0-4095" }),
  },
];

export type Presence = "present" | "absent" | "empty";
export type ProbeObservation = {
  probe: ProbeId;
  label: string;
  outcome: "ok" | "no-data" | "error" | "skipped";
  httpStatus?: number;
  ms?: number;
  /** Field-level presence keyed by DATA_FIELDS id. */
  fields: Record<string, Presence>;
  /** Shape facts: counts, key names, formats, alignment. Never values. */
  facts: string[];
  error?: string;
};

/** "02/12/2026 14:30:05" → "99/99/9999 99:99:99": the format without the value. */
export const shapeOf = (v: unknown) => (typeof v === "string" ? v.replace(/\d/g, "9").slice(0, 40) : typeof v);

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Bars response: { open[], high[], low[], close[], volume[], timestamp[], open_interest[]? }. */
export function analyseBars(j: unknown, opts: { minuteBars?: number; expectOi?: boolean } = {}) {
  const o = (j ?? {}) as Record<string, unknown>;
  const t = arr(o.timestamp);
  const facts: string[] = [];
  const keys = ["open", "high", "low", "close", "volume", "timestamp", "open_interest"].filter((k) => k in o);
  facts.push(`keys: ${keys.join(", ") || "none"}`);
  facts.push(`bars: ${t.length}`);
  if (t.length) {
    const nums = t.filter(finite) as number[];
    const unit = nums.every((x) => x < 1e11) ? "epoch seconds" : "epoch milliseconds";
    const sec = nums.map((x) => (x < 1e11 ? x : x / 1000));
    let ordered = true;
    for (let i = 1; i < sec.length; i++) if (!(sec[i] > sec[i - 1])) ordered = false;
    facts.push(`timestamp unit: ${unit}; strictly increasing: ${ordered ? "yes" : "no"}`);
    facts.push(`range: ${new Date(sec[0] * 1000).toISOString().slice(0, 16)}Z → ${new Date(sec[sec.length - 1] * 1000).toISOString().slice(0, 16)}Z (${new Set(sec.map((s) => new Date((s + 19800) * 1000).toISOString().slice(0, 10))).size} IST sessions)`);
    if (opts.minuteBars) {
      const step = opts.minuteBars * 60;
      const aligned = sec.filter((s) => (s + 19800 - 9 * 3600 - 15 * 60) % step === 0).length;
      facts.push(`bars aligned to 09:15 IST + n × ${opts.minuteBars} min: ${aligned}/${sec.length}`);
    }
    const lens = ["open", "high", "low", "close", "volume"].map((k) => arr(o[k]).length);
    facts.push(`array lengths equal: ${lens.every((n) => n === t.length) ? "yes" : `no (${lens.join("/")} vs ${t.length})`}`);
    const vol = arr(o.volume);
    facts.push(`bars with volume > 0: ${vol.filter((v) => finite(v) && (v as number) > 0).length}`);
    let bad = 0;
    for (let i = 0; i < t.length; i++) {
      const [op, hi, lo, cl] = ["open", "high", "low", "close"].map((k) => arr(o[k])[i] as number);
      if (![op, hi, lo, cl].every(finite) || hi < Math.max(op, cl) || lo > Math.min(op, cl)) bad++;
    }
    facts.push(`bars violating low ≤ open/close ≤ high: ${bad}`);
  }
  const oi = arr(o.open_interest);
  if (opts.expectOi) facts.push(`open_interest: ${oi.length ? `${oi.filter((v) => finite(v) && (v as number) > 0).length}/${oi.length} non-zero` : "absent"}`);
  return { presence: (t.length ? "present" : "empty") as Presence, oi: (oi.length ? (oi.some((v) => finite(v) && (v as number) > 0) ? "present" : "empty") : "absent") as Presence, facts };
}

/** Rolling expired-options response: { data: { ce: { open[], iv[], oi[], strike[], spot[], timestamp[] ... } } }. */
export function analyseRolling(j: unknown) {
  const d = ((j as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, Record<string, unknown> | null>;
  const side = d.ce ?? d.pe ?? null;
  if (!side) return { presence: "empty" as Presence, facts: ["no ce/pe series in response"] };
  const t = arr(side.timestamp);
  const keys = Object.keys(side).sort();
  return {
    presence: (t.length ? "present" : "empty") as Presence,
    facts: [`series keys: ${keys.join(", ")}`, `bars: ${t.length}`, `iv non-zero: ${arr(side.iv).filter((v) => finite(v) && (v as number) > 0).length}`, `greeks fields: ${keys.some((k) => /delta|gamma|theta|vega/.test(k)) ? "present" : "absent"}`],
  };
}

export function analyseExpiryList(j: unknown) {
  const list = arr((j as { data?: unknown })?.data);
  const shapes = [...new Set(list.map(shapeOf))];
  const iso = list.filter((x) => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x)) as string[];
  return { presence: (list.length ? "present" : "empty") as Presence, first: iso.sort()[0] ?? null, facts: [`expiries: ${list.length}`, `formats: ${shapes.join(", ") || "—"}`] };
}

/** Option chain: { data: { last_price, oc: { "<strike>": { ce: {...}, pe: {...} } } } }. */
export function analyseChain(j: unknown) {
  const d = ((j as { data?: Record<string, unknown> })?.data ?? {}) as { last_price?: unknown; oc?: Record<string, { ce?: Record<string, unknown>; pe?: Record<string, unknown> }> };
  const strikes = Object.keys(d.oc ?? {});
  const legs = strikes.flatMap((k) => [d.oc![k].ce, d.oc![k].pe]).filter((l): l is Record<string, unknown> => !!l && typeof l === "object");
  const count = (p: (l: Record<string, unknown>) => boolean) => legs.filter(p).length;
  const pos = (v: unknown) => finite(v) && (v as number) > 0;
  const g = (l: Record<string, unknown>) => (l.greeks ?? {}) as Record<string, unknown>;
  const n = { iv: count((l) => pos(l.implied_volatility)), greeks: count((l) => finite(g(l).delta) && finite(g(l).gamma)), oi: count((l) => pos(l.oi)), bidask: count((l) => pos(l.top_bid_price) && pos(l.top_ask_price)), secId: count((l) => "security_id" in l) };
  const leg = legs[0] ? Object.keys(legs[0]).sort().join(", ") : "—";
  const pres = (k: number): Presence => (!legs.length ? "absent" : k ? "present" : "empty");
  return {
    fields: { "option-chain": (legs.length ? "present" : "empty") as Presence, iv: pres(n.iv), greeks: pres(n.greeks), oi: pres(n.oi), "bid-ask": pres(n.bidask), strike: (strikes.length ? "present" : "empty") as Presence },
    facts: [
      `strikes: ${strikes.length}; legs: ${legs.length}; underlying last price field: ${finite(d.last_price) ? "present" : "absent"}`,
      `leg keys: ${leg}`,
      `legs with IV > 0: ${n.iv}; with delta and gamma: ${n.greeks}; with OI > 0: ${n.oi}; with bid and ask: ${n.bidask}; with security_id: ${n.secId}`,
    ],
  };
}

/** Full quote: { data: { NSE_EQ: { "2885": { last_price, last_quantity, last_trade_time, volume, oi, depth: { buy[], sell[] } } } } }. */
export function analyseQuote(j: unknown) {
  const data = ((j as { data?: unknown })?.data ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
  const rows = Object.entries(data).flatMap(([seg, m]) => Object.entries(m ?? {}).map(([id, q]) => ({ seg, id, q: q ?? {} })));
  const facts: string[] = [`instruments returned: ${rows.length}`];
  let ltq = false, ltt = false, vol = false, depth = 0, orders = false, ltp = false;
  for (const { seg, q } of rows) {
    const dp = (q.depth ?? {}) as { buy?: Record<string, unknown>[]; sell?: Record<string, unknown>[] };
    const lv = Math.max(arr(dp.buy).length, arr(dp.sell).length);
    depth = Math.max(depth, lv);
    orders ||= arr(dp.buy).some((x) => x && typeof x === "object" && "orders" in x);
    ltp ||= finite(q.last_price);
    ltq ||= "last_quantity" in q;
    ltt ||= "last_trade_time" in q;
    vol ||= "volume" in q;
    facts.push(`${seg}: keys ${Object.keys(q).sort().join(", ")}; depth levels ${lv}; last_trade_time format ${shapeOf(q.last_trade_time)}`);
  }
  const p = (b: boolean): Presence => (rows.length ? (b ? "present" : "absent") : "empty");
  facts.push(`depth levels carry order counts: ${orders ? "yes" : "no"}; trade id or aggressor field: ${rows.some(({ q }) => Object.keys(q).some((k) => /trade_?id|aggress|side/i.test(k))) ? "PRESENT — re-assess" : "absent"}`);
  return {
    fields: { ltp: p(ltp), ltq: p(ltq), ltt: p(ltt), "cum-volume": p(vol), depth: p(depth > 0), "depth-5": p(depth >= 5), "book-snapshots": p(depth > 0), mbp: p(depth > 0 && orders) },
    facts,
  };
}

export function analyseMasterHeader(text: string) {
  const head = (text.split(/\r?\n/)[0] ?? "").split(",").map((s) => s.trim());
  const has = (re: RegExp) => head.some((h) => re.test(h));
  const p = (b: boolean): Presence => (head.length > 1 ? (b ? "present" : "absent") : "empty");
  return {
    fields: { "instrument-master": (head.length > 1 ? "present" : "empty") as Presence, "lot-size": p(has(/LOT/i)), "tick-size": p(has(/TICK/i)) },
    facts: [`columns (${head.length}): ${head.join(", ").slice(0, 400)}`, `expiry column: ${has(/EXPIRY/i) ? "yes" : "no"}; strike column: ${has(/STRIKE/i) ? "yes" : "no"}`],
  };
}

/** Dhan error bodies: { errorType, errorCode: "DH-9xx", errorMessage }. Only the code and a short message are kept. */
export function dhanError(status: number, j: unknown): string {
  const o = (j ?? {}) as Record<string, unknown>;
  const code = typeof o.errorCode === "string" ? o.errorCode.slice(0, 16) : "";
  const msg = typeof o.errorMessage === "string" ? o.errorMessage.replace(/[\r\n]+/g, " ").slice(0, 160) : "";
  const hint = status === 401 || status === 403 ? "session expired or not entitled" : status === 429 ? "rate limited" : "";
  return [`HTTP ${status}`, code, msg, hint].filter(Boolean).join(" · ");
}

/** Turns one response into an observation (the runner supplies status, timing and the parsed body). */
export function observe(def: ProbeDef, status: number, ms: number, body: unknown): ProbeObservation {
  const base = { probe: def.id, label: def.label, httpStatus: status, ms };
  if (status < 200 || status >= 300 || (body && typeof body === "object" && (body as Record<string, unknown>).status === "failure")) {
    return { ...base, outcome: "error", fields: Object.fromEntries(def.fields.map((f) => [f, "absent" as Presence])), facts: [], error: dhanError(status, body) };
  }
  let fields: Record<string, Presence> = {};
  let facts: string[] = [];
  switch (def.id) {
    case "equity-daily": { const a = analyseBars(body); fields = { "equity-ohlcv": a.presence }; facts = a.facts; break; }
    case "index-intraday": { const a = analyseBars(body, { minuteBars: 1 }); fields = { "index-ohlcv": a.presence }; facts = a.facts; break; }
    case "future-intraday": { const a = analyseBars(body, { minuteBars: 5, expectOi: true }); fields = { "futures-ohlcv": a.presence, "historical-oi": a.oi }; facts = a.facts; break; }
    case "option-intraday": { const a = analyseBars(body, { minuteBars: 5, expectOi: true }); fields = { "option-ohlcv": a.presence }; facts = a.facts; break; }
    case "expired-options": { const a = analyseRolling(body); fields = { "expired-options": a.presence }; facts = a.facts; break; }
    case "expiry-list": { const a = analyseExpiryList(body); fields = { expiry: a.presence }; facts = a.facts; break; }
    case "option-chain": { const a = analyseChain(body); fields = a.fields; facts = a.facts; break; }
    case "quote": { const a = analyseQuote(body); fields = a.fields; facts = a.facts; break; }
    case "instrument-master": { const a = analyseMasterHeader(typeof body === "string" ? body : ""); fields = a.fields; facts = a.facts; break; }
  }
  const any = Object.values(fields).some((v) => v === "present");
  return { ...base, outcome: any ? "ok" : "no-data", fields, facts };
}

export type ProbeReport = { at: string; broker: "dhan"; targets: string[]; observations: ProbeObservation[]; verified: string[]; notVerified: string[] };

/** Field ids confirmed present by at least one probe, and those probed but not confirmed. */
export function summarise(obs: ProbeObservation[]) {
  const seen = new Map<string, Presence>();
  for (const o of obs) for (const [k, v] of Object.entries(o.fields)) if (seen.get(k) !== "present") seen.set(k, v);
  const verified = [...seen].filter(([, v]) => v === "present").map(([k]) => k);
  const notVerified = [...new Set(DHAN_PROBES.flatMap((p) => p.fields))].filter((f) => !verified.includes(f));
  return { verified, notVerified };
}
