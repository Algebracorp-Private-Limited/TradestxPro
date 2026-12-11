/**
 * Trade-level and order-book architecture (B.33): Dhan feed codec, normalisation into the B.03 contracts, book
 * metrics on resting liquidity, trade classification (true vs inferred), feed health, recorder and client.
 * All packets below are SYNTHETIC test vectors built by `enc*` in the documented layouts — not market data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { CODE_BY_SEGMENT, DISCONNECT_REASONS, FEED_SIZES, decodeDepthFrame, decodeFeedPacket, depthSubscriptions, feedSubscriptions, FEED_URLS, redactUrl } from "../lib/xchart-pro/microstructure/dhan-codec.ts";
import { DepthAssembler, normalizeFeedPacket } from "../lib/xchart-pro/microstructure/normalize.ts";
import { bookMetrics, checkBook, diffDepth } from "../lib/xchart-pro/microstructure/book.ts";
import { approximateDelta, classifyTrades, inferFlowFromSnapshots, orderFlowModes, prevailingQuote, quoteRule, tickRule, tradeDelta, type TradePrint } from "../lib/xchart-pro/microstructure/trades.ts";
import { FeedHealth, sessionState } from "../lib/xchart-pro/microstructure/health.ts";
import { RECORD_FORMAT, SnapshotRecorder, estimateSessionBytes, parseLine, serialize, toLine } from "../lib/xchart-pro/microstructure/recorder.ts";
import { DhanFeedClient, backoffMs, type SocketLike } from "../lib/xchart-pro/microstructure/feed-client.ts";
import { VERIFIED_CAPABILITIES, type DepthSnapshot, type QuoteEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import { validateProvenance, type Provenance } from "../lib/xchart-pro/contracts/provenance.ts";

// ---------- synthetic encoders (test only) ----------
function hdr(d: DataView, code: number, len: number, seg: number, id: number) { d.setUint8(0, code); d.setUint16(1, len, true); d.setUint8(3, seg); d.setUint32(4, id, true); }
function encQuote(o: { seg?: number; id?: number; ltp: number; ltq: number; ltt: number; vol: number }) {
  const d = new DataView(new ArrayBuffer(50)); hdr(d, 4, 50, o.seg ?? 1, o.id ?? 2885);
  d.setFloat32(8, o.ltp, true); d.setUint16(12, o.ltq, true); d.setUint32(14, o.ltt, true); d.setFloat32(18, o.ltp, true);
  d.setUint32(22, o.vol, true); d.setUint32(26, 500, true); d.setUint32(30, 700, true);
  for (const [i, v] of [o.ltp - 1, o.ltp - 2, o.ltp + 1, o.ltp - 3].entries()) d.setFloat32(34 + i * 4, v, true);
  return d.buffer;
}
function encFull(seg = 2, id = 45000) {
  const d = new DataView(new ArrayBuffer(162)); hdr(d, 8, 162, seg, id);
  d.setFloat32(8, 100.25, true); d.setUint16(12, 75, true); d.setUint32(14, 1_765_000_000, true); d.setFloat32(18, 100.1, true);
  d.setUint32(22, 12_000, true); d.setUint32(26, 3000, true); d.setUint32(30, 4000, true);
  d.setUint32(34, 900_000, true); d.setUint32(38, 950_000, true); d.setUint32(42, 880_000, true);
  for (const [i, v] of [99, 98, 101, 97].entries()) d.setFloat32(46 + i * 4, v, true);
  for (let i = 0; i < 5; i++) {
    const o = 62 + i * 20;
    d.setUint32(o, 100 * (i + 1), true); d.setUint32(o + 4, 150 * (i + 1), true); d.setUint16(o + 8, i + 1, true); d.setUint16(o + 10, i + 2, true);
    d.setFloat32(o + 12, 100.2 - i * 0.05, true); d.setFloat32(o + 16, 100.3 + i * 0.05, true);
  }
  return d.buffer;
}
function encDepthMsg(code: 41 | 51 | 50, levels: [number, number, number][], seg = 1, id = 2885, rows = levels.length, slots = 20) {
  const len = code === 50 ? 14 : 12 + slots * 16;
  const d = new DataView(new ArrayBuffer(len));
  d.setInt16(0, len, true); d.setUint8(2, code); d.setUint8(3, seg); d.setInt32(4, id, true); d.setUint32(8, rows, true);
  if (code === 50) d.setUint16(12, 807, true);
  else levels.forEach(([p, q, n], i) => { const o = 12 + i * 16; d.setFloat64(o, p, true); d.setUint32(o + 8, q, true); d.setUint32(o + 12, n, true); });
  return new Uint8Array(d.buffer);
}
const cat = (...xs: Uint8Array[]) => { const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of xs) { out.set(x, o); o += x.length; } return out; };
const P = (over: Partial<Provenance> = {}): Provenance => ({ provider: "Test", instrument: "NSE_EQ:1", exchange: "NSE_EQ", exchangeTime: null, receiptTime: 0, quality: "provider", freshness: "live", entitlement: "user-broker-session", nature: "observed", missing: [], ...over });

test("codec: every live-feed packet decodes at the documented offsets; malformed input is an error", () => {
  const q = decodeFeedPacket(encQuote({ ltp: 2501.35, ltq: 12, ltt: 1_765_000_123, vol: 987654 }));
  assert.equal(q.kind, "quote");
  if (q.kind !== "quote") return;
  assert.deepEqual([q.segment, q.securityId, q.ltp, q.ltq, q.ltt, q.volume, q.totalSellQty, q.totalBuyQty, q.open, q.close, q.high, q.low], ["NSE_EQ", 2885, 2501.35, 12, 1_765_000_123, 987654, 500, 700, 2500.35, 2499.35, 2502.35, 2498.35]);
  const f = decodeFeedPacket(encFull());
  assert.equal(f.kind, "full");
  if (f.kind !== "full") return;
  assert.deepEqual([f.segment, f.oi, f.oiDayHigh, f.oiDayLow, f.open, f.low, f.depth.length], ["NSE_FNO", 900_000, 950_000, 880_000, 99, 97, 5]);
  assert.deepEqual(f.depth[4], { bidQty: 500, askQty: 750, bidOrders: 5, askOrders: 6, bidPrice: 100, askPrice: 100.5 });
  const t = new DataView(new ArrayBuffer(16)); hdr(t, 2, 16, 0, 13); t.setFloat32(8, 24123.45, true); t.setUint32(12, 1_765_000_001, true);
  assert.deepEqual(decodeFeedPacket(t.buffer), { kind: "ticker", segment: "IDX_I", securityId: 13, ltp: 24123.45, ltt: 1_765_000_001 });
  const oi = new DataView(new ArrayBuffer(12)); hdr(oi, 5, 12, 2, 7); oi.setUint32(8, 4242, true);
  assert.deepEqual(decodeFeedPacket(oi.buffer), { kind: "oi", segment: "NSE_FNO", securityId: 7, oi: 4242 });
  const dc = new DataView(new ArrayBuffer(10)); hdr(dc, 50, 10, 1, 0); dc.setUint16(8, 807, true);
  const x = decodeFeedPacket(dc.buffer);
  assert.ok(x.kind === "disconnect" && x.code === 807 && !x.retry && x.reason === "Access token expired");
  assert.equal(decodeFeedPacket(new Uint8Array(4)).kind, "error");
  assert.equal(decodeFeedPacket(new Uint8Array([4, 50, 0, 1, 0, 0, 0, 0])).kind, "error", "short quote");
  assert.equal(decodeFeedPacket(new Uint8Array([99, 8, 0, 1, 0, 0, 0, 0])).kind, "error", "unknown code");
  assert.deepEqual(FEED_SIZES, { 2: 16, 4: 50, 5: 12, 6: 16, 7: 8, 8: 162, 50: 10 });
  for (const c of [805, 806, 807, 808, 809]) assert.equal(DISCONNECT_REASONS[c].retry, false);
});

test("codec: depth frames with several messages, empty slots, truncation and disconnects", () => {
  const bid = encDepthMsg(41, [[100.05, 300, 4], [100, 200, 2]]);
  const ask = encDepthMsg(51, [[100.1, 50, 1]]);
  const r = decodeDepthFrame(cat(bid, ask), 20);
  assert.deepEqual(r.errors, []);
  assert.equal(r.messages.length, 2);
  const [b, a] = r.messages;
  assert.ok(b.kind === "depth-side" && b.side === "bid" && b.levels.length === 2 && b.levels[0].price === 100.05 && b.levels[0].orders === 4);
  assert.ok(a.kind === "depth-side" && a.side === "ask" && a.levels.length === 1, "empty slots are skipped, not zero levels");
  const r200 = decodeDepthFrame(encDepthMsg(41, [[10, 1, 1], [9.95, 2, 1], [9.9, 3, 1]], 1, 9, 3, 3), 200);
  assert.ok(r200.messages[0].kind === "depth-side" && r200.messages[0].levels.length === 3 && r200.messages[0].rowsDeclared === 3);
  const trunc = decodeDepthFrame(cat(bid, ask.slice(0, 100)), 20);
  assert.equal(trunc.messages.length, 1);
  assert.match(trunc.errors[0], /truncated/);
  const dc = decodeDepthFrame(encDepthMsg(50, []), 20);
  assert.ok(dc.messages[0].kind === "disconnect" && dc.messages[0].code === 807);
});

test("codec: subscriptions batch by 100 (live), 50 (20-level) and 1 (200-level); URLs are redacted for logs", () => {
  const many = Array.from({ length: 230 }, (_, i) => ({ segment: "NSE_EQ", securityId: String(i + 1) }));
  const subs = feedSubscriptions("full", [...many, many[0], { segment: "BOGUS", securityId: "1" }, { segment: "NSE_EQ", securityId: "1; DROP" }]);
  assert.deepEqual(subs.map((s) => JSON.parse(s).InstrumentCount), [100, 100, 30]);
  assert.deepEqual(JSON.parse(subs[0]).InstrumentList[0], { ExchangeSegment: "NSE_EQ", SecurityId: "1" });
  assert.equal(JSON.parse(subs[0]).RequestCode, 21);
  assert.deepEqual(depthSubscriptions(20, many).map((s) => JSON.parse(s).InstrumentCount), [50, 50, 50, 50, 30]);
  assert.equal(depthSubscriptions(200, many).length, 1);
  assert.equal(depthSubscriptions(20, [{ segment: "IDX_I", securityId: "13" }]).length, 0, "depth feeds serve NSE equity and F&O only");
  assert.equal(CODE_BY_SEGMENT.IDX_I, 0);
  const u = FEED_URLS.live("secret-token", "1100");
  assert.ok(u.includes("secret-token"));
  assert.equal(redactUrl(u), "wss://api-feed.dhan.co?version=2&token=***&clientId=***&authType=2");
});

test("normalisation: observed provenance on every object; snapshots never become trades; LTT offset is explicit", () => {
  const f = decodeFeedPacket(encFull());
  assert.equal(f.kind, "full");
  const items = normalizeFeedPacket(f as Extract<typeof f, { kind: "full" }>, { receiptTime: 1_765_000_005, lttOffsetS: 19800, sequence: 7 });
  assert.deepEqual(items.map((x) => x.type), ["quote", "depth", "oi"]);
  for (const it of items) {
    const p = it.type === "quote" ? it.quote.p : it.type === "depth" ? it.depth.p : it.type === "oi" ? it.oi.p : null;
    assert.ok(p);
    assert.deepEqual(validateProvenance(p), []);
    assert.equal(p!.nature, "observed");
    assert.equal(p!.entitlement, "user-broker-session");
    assert.equal(p!.sequence, 7);
  }
  const q = items[0].type === "quote" ? items[0].quote : null;
  assert.equal(q!.p.exchangeTime, 1_765_000_000 - 19800);
  assert.equal(q!.bid, 100.2);
  assert.ok(!("tradeId" in q!), "a quote is not a trade");
  const eq = normalizeFeedPacket(decodeFeedPacket(encQuote({ ltp: 10, ltq: 1, ltt: 0, vol: 5 })) as never, { receiptTime: 1 });
  assert.equal(eq[0].type === "quote" && eq[0].quote.p.exchangeTime, null, "no LTT → no exchange time");
  assert.ok(eq[0].type === "quote" && eq[0].quote.p.missing.includes("bid"));
  const asm = new DepthAssembler(20, 1);
  const side = (s: "bid" | "ask") => ({ kind: "depth-side" as const, side: s, segment: "NSE_EQ", securityId: 1, levels: [{ price: s === "bid" ? 99 : 101, qty: 10, orders: 1 }], rowsDeclared: 20 });
  assert.equal(asm.push(side("bid"), 100), null, "one side alone is not a book");
  const snap = asm.push(side("ask"), 100.5)!;
  assert.equal(snap.p.quality, "provider");
  assert.equal(snap.levels, 20);
  const stale = asm.push(side("bid"), 103)!;
  assert.equal(stale.p.quality, "stale");
});

test("book: structural checks, metrics on resting liquidity, snapshot differences labelled as derived", () => {
  const p = P();
  const s: DepthSnapshot = { p, levels: 5, bids: [{ price: 100, qty: 300, orders: 3 }, { price: 99.95, qty: 100 }], asks: [{ price: 100.1, qty: 100 }, { price: 100.15, qty: 200 }] };
  assert.deepEqual(checkBook(s, 0.05), { ok: true, problems: [] });
  const m = bookMetrics(s, 5, 0.05);
  assert.equal(m.spreadTicks, 2);
  assert.ok(Math.abs(m.mid! - 100.05) < 1e-9);
  assert.ok(Math.abs(m.microprice! - (100 * 100 + 100.1 * 300) / 400) < 1e-9);
  assert.equal(m.imbalance, (400 - 300) / 700);
  assert.equal(m.basis, "resting-liquidity");
  assert.ok(!checkBook({ ...s, asks: [{ price: 99.9, qty: 1 }] }).ok, "crossed");
  assert.ok(checkBook({ ...s, bids: [{ price: 100.02, qty: 1 }] }, 0.05).problems.some((x) => /tick grid/.test(x)));
  assert.ok(checkBook({ ...s, bids: [{ price: 99, qty: 1 }, { price: 99.5, qty: 1 }] }).problems.some((x) => /descending/.test(x)));
  const next: DepthSnapshot = { ...s, bids: [{ price: 100, qty: 250, orders: 2 }, { price: 99.95, qty: 100 }], asks: [{ price: 100.15, qty: 200 }, { price: 100.2, qty: 80 }] };
  const d = diffDepth(s, next);
  assert.equal(d.derived, "snapshot-difference");
  assert.deepEqual(d.changes.map((c) => [c.side, c.price, c.delta]), [["bid", 100, -50], ["ask", 100.1, -100], ["ask", 100.2, 80]]);
});

test("trade classification: tick, quote and Lee–Ready rules on identified prints only", () => {
  assert.deepEqual(tickRule([10, 10.05, 10.05, 10, 10]), ["unknown", "buy-aggressor", "buy-aggressor", "sell-aggressor", "sell-aggressor"]);
  assert.equal(quoteRule(10.04, { bid: 10, ask: 10.05 }), "buy-aggressor");
  assert.equal(quoteRule(10.025, { bid: 10, ask: 10.05 }), "unknown");
  assert.equal(quoteRule(10.1, { bid: 10.05, ask: 10.15 }), "unknown", "binary-float midpoint");
  assert.equal(quoteRule(10, { bid: 10.1, ask: 10 }), "unknown", "crossed quote is not used");
  const quotes = [{ t: 1, bid: 10, ask: 10.1 }, { t: 5, bid: 10.05, ask: 10.15 }];
  assert.equal(prevailingQuote(quotes, 4)!.t, 1);
  assert.equal(prevailingQuote(quotes, 5)!.t, 5);
  assert.equal(prevailingQuote(quotes, 5, 1)!.t, 1, "delayed quote");
  const pr = (price: number, t: number, id: string, extra: Partial<TradePrint> = {}): TradePrint => ({ p: P({ exchangeTime: t }), price, qty: 10, tradeId: id, source: "exchange-trade-feed", ...extra });
  const prints = [pr(10.08, 2, "a"), pr(10.05, 3, "b"), pr(10.1, 6, "c"), pr(10.12, 7, "d", { exchangeSide: "sell" })];
  const lr = classifyTrades(prints, quotes, "lee-ready");
  assert.deepEqual(lr.trades.map((t) => [t.side, t.sideMethod]), [["buy-aggressor", "quote-rule"], ["sell-aggressor", "tick-rule"], ["buy-aggressor", "tick-rule"], ["sell-aggressor", "exchange-flag"]], "at the midpoint (fp-exact) Lee–Ready falls back to the tick rule");
  assert.deepEqual(tradeDelta(lr.trades), { buy: 20, sell: 20, unknown: 0, delta: 0, basis: "classified-trades" });
  const bad = classifyTrades([{ ...prints[0], tradeId: "" }, { ...prints[0], p: P({ nature: "approximated", quality: "approximation" }) }, { ...prints[0], source: "snapshot" as never }], quotes, "lee-ready");
  assert.equal(bad.trades.length, 0);
  assert.deepEqual(bad.rejected.map((r) => r.reason), ["no trade id", "not observed data", "not from an exchange trade feed"]);
});

test("inferred flow from snapshots is an approximation and stays separate from true delta", () => {
  const q = (t: number, ltp: number, v: number | undefined, bid?: number, ask?: number): QuoteEvent => ({ p: P({ exchangeTime: t }), ltp, cumVolume: v, bid, ask });
  const r = inferFlowFromSnapshots([q(1, 100, 1000), q(2, 100.05, 1300), q(3, 100.05, 1300), q(4, 100, 1350, 99.95, 100.05), q(5, 100.04, 1400), q(6, 100.04, 1500, 100, 100.1), q(7, 100.04, 1520), q(8, 99, 10), q(9, 99, undefined)]);
  assert.equal(r.resets, 1);
  assert.equal(r.ignored, 1);
  assert.deepEqual(r.intervals.map((x) => [x.volume, x.side, x.sideBasis]), [[300, "buy-aggressor", "price-move"], [50, "sell-aggressor", "price-move"], [50, "buy-aggressor", "price-move"], [100, "unknown", "none"], [20, "sell-aggressor", "quote-move"]]);
  for (const x of r.intervals) {
    assert.equal(x.kind, "inferred");
    assert.equal(x.p.nature, "approximated");
    assert.deepEqual(validateProvenance(x.p), []);
    assert.ok(x.p.missing.includes("individual trades") && x.p.missing.includes("aggressor flag"));
    assert.ok(!("tradeId" in x));
  }
  const a = approximateDelta(r.intervals);
  assert.equal(a.basis, "snapshot-approximation");
  assert.equal(a.delta, 280);
  assert.equal(a.unknown, 100);
  assert.match(a.label, /Approximate/);
  assert.throws(() => inferFlowFromSnapshots([q(1, 1, 1), { ...q(2, 1, 2), p: P({ instrument: "other" }) }]), /one instrument/);
});

test("order-flow modes: nothing runs 'true' without the data; today's verified data allows none of them", () => {
  const today = orderFlowModes({ have: VERIFIED_CAPABILITIES });
  for (const [k, v] of Object.entries(today)) assert.equal(v.mode, "unavailable", k);
  const snaps = orderFlowModes({ have: new Set(["ohlcv", "depth"]), quoteSnapshots: true });
  assert.equal(snaps.footprint.mode, "approximate");
  assert.equal(snaps["cumulative-delta"].mode, "approximate");
  assert.equal(snaps["big-trades"].mode, "unavailable", "an interval is not a large trade");
  assert.equal(snaps["time-and-sales"].mode, "unavailable");
  assert.equal(snaps.dom.mode, "true");
  assert.equal(snaps["liquidity-heatmap"].mode, "unavailable");
  assert.equal(snaps.iceberg.mode, "unavailable");
  const full = orderFlowModes({ have: new Set(["trades", "classified-trades", "depth", "order-events"]), recordedDepth: true });
  for (const v of Object.values(full)) assert.equal(v.mode, "true");
});

test("feed health: session-aware staleness, out-of-order exchange times, gaps", () => {
  const open = Date.UTC(2026, 11, 9, 5, 0) / 1000; // Wed 10:30 IST
  assert.equal(sessionState(open), "open");
  assert.equal(sessionState(Date.UTC(2026, 11, 9, 10, 30) / 1000), "closed"); // 16:00 IST
  assert.equal(sessionState(Date.UTC(2026, 11, 9, 3, 35) / 1000), "pre-open"); // 09:05 IST
  assert.equal(sessionState(Date.UTC(2026, 11, 12, 5, 0) / 1000), "weekend"); // Saturday
  const h = new FeedHealth(10);
  h.observe("X", open, 100); h.observe("X", open + 4, 99); h.observe("X", open + 5, 101);
  const s = h.status("X", open + 20);
  assert.deepEqual([s.state, s.packets, s.outOfOrder, s.maxGapS], ["stale", 3, 1, 4]);
  assert.equal(h.status("X", Date.UTC(2026, 11, 9, 11, 0) / 1000).state, "closed");
  assert.equal(h.status("Y", open).state, "never");
});

test("recorder: compact versioned lines, strict parsing, bounded buffer with visible drops, rights in the header", () => {
  const rec = new SnapshotRecorder({ format: RECORD_FORMAT, owner: 1, provider: "Dhan", entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: 0, startedAt: 0 }, 3);
  const quote: QuoteEvent = { p: P({ receiptTime: 10, instrument: "NSE_EQ:1" }), ltp: 100, cumVolume: 5 };
  const line = toLine({ type: "quote", quote });
  assert.equal(serialize(line), '{"r":10,"x":null,"i":"NSE_EQ:1","q":"provider","t":"q","ltp":100,"v":5}');
  assert.deepEqual(parseLine(serialize(line)), { r: 10, x: null, i: "NSE_EQ:1", q: "provider", t: "q", ltp: 100, v: 5 });
  const depth = toLine({ type: "depth", depth: { p: P({ receiptTime: 11 }), levels: 5, bids: [{ price: 99, qty: 1, orders: 1 }], asks: [{ price: 101, qty: 2 }] } });
  assert.deepEqual(parseLine(serialize(depth)), depth);
  for (const bad of ["{", "{}", '{"r":1,"x":null,"i":"a","q":"p","t":"q"}', '{"r":1,"x":null,"i":"a","q":"p","t":"d","lv":5,"b":[[1]],"a":[]}']) assert.equal(parseLine(bad), null, bad);
  assert.throws(() => toLine({ type: "quote", quote: { ...quote, p: P({ nature: "approximated", quality: "approximation" }) } }), /only observed/);
  for (let i = 0; i < 5; i++) rec.add({ ...line, r: 20 + i });
  assert.deepEqual(rec.stats(), [{ instrument: "NSE_EQ:1", lines: 3, dropped: 2, from: 22, to: 24 }]);
  assert.deepEqual(rec.lines("NSE_EQ:1").map((l) => l.r), [22, 23, 24], "ring keeps receipt order after wrap");
  for (let i = 5; i < 7; i++) rec.add({ ...line, r: 20 + i });
  assert.deepEqual(rec.lines("NSE_EQ:1", 25).map((l) => l.r), [25, 26]);
  rec.add({ ...line, i: "NSE_EQ:2", r: 1 });
  const out = rec.export().trim().split("\n");
  assert.deepEqual(JSON.parse(out[0]).redistribution, "not-permitted");
  assert.equal(out.length, 5);
  assert.deepEqual(out.slice(1).map((l) => JSON.parse(l).r), [1, 24, 25, 26], "export is in receipt order across instruments");
  assert.equal(estimateSessionBytes(120, 2, 10), 120 * 2 * 10 * 22_500);
});

test("feed client: subscribes on open, decodes frames, stops on auth disconnects, backs off on drops; token never in state", () => {
  const sockets: (SocketLike & { sent: string[]; url: string })[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const states: string[] = [];
  const got: string[] = [];
  const c = new DhanFeedClient({
    token: "tok-123", clientId: "1100", mode: "full", instruments: [{ segment: "NSE_FNO", securityId: "45000" }],
    socket: (url) => { const s = { url, sent: [] as string[], binaryType: "", readyState: 1, send(d: string) { this.sent.push(d); }, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null } as SocketLike & { sent: string[]; url: string }; sockets.push(s); return s; },
    onData: (items) => got.push(...items.map((x) => x.type)),
    onState: (s) => states.push(JSON.stringify(s)),
    now: () => 1_765_000_010,
    schedule: (fn, ms) => timers.push({ fn, ms }),
  });
  c.start();
  sockets[0].onopen!({});
  assert.equal(sockets[0].binaryType, "arraybuffer");
  assert.equal(JSON.parse(sockets[0].sent[0]).RequestCode, 21);
  sockets[0].onmessage!({ data: encFull() });
  sockets[0].onmessage!({ data: new Uint8Array([1, 2, 3]) });
  assert.deepEqual(got, ["quote", "depth", "oi"]);
  assert.equal(c.health.status("NSE_FNO:45000", 1_765_000_010).packets, 1);
  sockets[0].onclose!({ code: 1006 });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, backoffMs(1));
  timers[0].fn();
  assert.equal(sockets.length, 2);
  const dc = new DataView(new ArrayBuffer(10)); hdr(dc, 50, 10, 1, 0); dc.setUint16(8, 807, true);
  sockets[1].onmessage!({ data: dc.buffer });
  assert.match(states[states.length - 1], /"status":"stopped".*Access token expired/);
  assert.ok(!states.join("").includes("tok-123"), "token never appears in state");
  assert.deepEqual([backoffMs(1), backoffMs(3), backoffMs(9)], [1000, 4000, 30000]);
});

test("static guarantees: no network or token logging in pure modules; client not wired to any route", () => {
  for (const f of ["dhan-codec", "normalize", "book", "trades", "health", "recorder"]) {
    const src = readFileSync(`lib/xchart-pro/microstructure/${f}.ts`, "utf8");
    assert.ok(!/\bfetch\(|new WebSocket|console\.|eval\(|new Function\(/.test(src), f);
  }
  const client = readFileSync("lib/xchart-pro/microstructure/feed-client.ts", "utf8");
  assert.ok(!/console\.|new WebSocket/.test(client), "socket is injected; nothing is logged");
  const users = execSync("grep -rl 'microstructure/feed-client' app components lib --include=*.ts --include=*.tsx || true", { encoding: "utf8" }).trim();
  assert.equal(users, "", "no route or component starts the feed");
});

