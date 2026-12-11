/**
 * Microstructure layer micro-benchmark (B.33): decode, normalise, book metrics and recording throughput in Node.
 *
 *   node --experimental-strip-types --no-warnings scripts/microstructure-bench.ts [--quick]
 *
 * SYNTHETIC: every packet is built here in the documented Dhan layouts from a deterministic random walk. Nothing
 * is received from a feed. Numbers are single-thread CPU throughput on this machine only: they say nothing about
 * network latency, broker rate limits or production load, and runs on different hardware are not comparable.
 */
import os from "node:os";
import { decodeDepthFrame, decodeFeedPacket } from "../lib/xchart-pro/microstructure/dhan-codec.ts";
import { DepthAssembler, normalizeFeedPacket } from "../lib/xchart-pro/microstructure/normalize.ts";
import { bookMetrics, checkBook } from "../lib/xchart-pro/microstructure/book.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import { RECORD_FORMAT, SnapshotRecorder, serialize, toLine } from "../lib/xchart-pro/microstructure/recorder.ts";
import type { DepthSnapshot, QuoteEvent, TradeEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import { FootprintBuilder, footprintFromTrades } from "../lib/xchart-pro/flow/footprint.ts";
import { deltaSeries } from "../lib/xchart-pro/flow/delta.ts";
import { flowEvents } from "../lib/xchart-pro/flow/absorption.ts";
import { tapeFromTrades, tapeWindow } from "../lib/xchart-pro/flow/tape.ts";
import { aggregateTrades, bigTrades } from "../lib/xchart-pro/flow/big-trades.ts";
import { domLadder } from "../lib/xchart-pro/liquidity/dom.ts";
import { liquidityHeatmap } from "../lib/xchart-pro/liquidity/heatmap.ts";
import { analyzeOrderBook } from "../lib/xchart-pro/liquidity/orderbook.ts";
import { stopRunSweeps } from "../lib/xchart-pro/liquidity/sweeps.ts";

const QUICK = process.argv.includes("--quick");
const N = QUICK ? 20_000 : 200_000;
const RUNS = QUICK ? 3 : 7;

let seed = 12345;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function full(i: number, px: number) {
  const d = new DataView(new ArrayBuffer(162));
  d.setUint8(0, 8); d.setUint16(1, 162, true); d.setUint8(3, 2); d.setUint32(4, 40000 + (i % 50), true);
  d.setFloat32(8, px, true); d.setUint16(12, 1 + (i % 100), true); d.setUint32(14, 1_765_000_000 + i, true); d.setFloat32(18, px, true);
  d.setUint32(22, 1000 + i * 3, true); d.setUint32(26, 5000, true); d.setUint32(30, 5200, true);
  d.setUint32(34, 900_000, true); d.setUint32(38, 950_000, true); d.setUint32(42, 880_000, true);
  for (let k = 0; k < 4; k++) d.setFloat32(46 + k * 4, px, true);
  for (let l = 0; l < 5; l++) {
    const o = 62 + l * 20;
    d.setUint32(o, 100 + l, true); d.setUint32(o + 4, 120 + l, true); d.setUint16(o + 8, 1, true); d.setUint16(o + 10, 1, true);
    d.setFloat32(o + 12, px - 0.05 * (l + 1), true); d.setFloat32(o + 16, px + 0.05 * (l + 1), true);
  }
  return d.buffer;
}
function depthFrame(px: number) {
  const out = new Uint8Array(2 * (12 + 20 * 16));
  const d = new DataView(out.buffer);
  for (const [k, code] of [[0, 41], [1, 51]] as const) {
    const b = k * (12 + 320);
    d.setInt16(b, 332, true); d.setUint8(b + 2, code); d.setUint8(b + 3, 1); d.setInt32(b + 4, 2885, true); d.setUint32(b + 8, 20, true);
    for (let l = 0; l < 20; l++) { const o = b + 12 + l * 16; d.setFloat64(o, code === 41 ? px - 0.05 * (l + 1) : px + 0.05 * (l + 1), true); d.setUint32(o + 8, 100 + l, true); d.setUint32(o + 12, 3, true); }
  }
  return out;
}

let px = 1000;
const fulls = Array.from({ length: 1000 }, (_, i) => { px = Math.max(1, px + (rnd() - 0.5)); return full(i, Math.round(px * 20) / 20); });
const frames = Array.from({ length: 1000 }, () => depthFrame(Math.round((px += rnd() - 0.5) * 20) / 20));
const decodedFull = fulls.map((b) => { const x = decodeFeedPacket(b); if (x.kind === "error") throw new Error(x.error); return x; });
const normalized = decodedFull.flatMap((pk, i) => normalizeFeedPacket(pk, { receiptTime: 1_765_000_000 + i }));
const quotes = normalized.flatMap((x) => (x.type === "quote" ? [x.quote] : [])).map((q): QuoteEvent => ({ ...q, p: { ...q.p, instrument: "X" } }));
const books = normalized.flatMap((x) => (x.type === "depth" ? [x.depth] : [])) as DepthSnapshot[];
const asm = new DepthAssembler(20);
const book20 = decodeDepthFrame(frames[0], 20).messages.map((m) => (m.kind === "depth-side" ? asm.push(m, 0) : null)).filter(Boolean)[0]!;

function bench(name: string, unit: string, fn: (i: number) => unknown) {
  const rates: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i++) fn(i);
    const s = Number(process.hrtime.bigint() - t0) / 1e9;
    rates.push(N / s);
  }
  rates.sort((a, b) => a - b);
  const med = rates[Math.floor(rates.length / 2)];
  console.log(`${name.padEnd(46)} ${Math.round(med).toLocaleString("en-US").padStart(12)} ${unit}/s  (median of ${RUNS}, min ${Math.round(rates[0]).toLocaleString("en-US")})`);
}

console.log(`SYNTHETIC micro-benchmark — Node ${process.version}, ${os.cpus()[0]?.model ?? "cpu"} × ${os.cpus().length}, ${N.toLocaleString("en-US")} ops per run`);
bench("decode full packet (162 B)", "packets", (i) => decodeFeedPacket(fulls[i % 1000]));
bench("decode 20-level depth frame (bid+ask)", "frames", (i) => decodeDepthFrame(frames[i % 1000], 20));
bench("normalise full packet → quote+depth+oi", "packets", (i) => normalizeFeedPacket(decodedFull[i % 1000], { receiptTime: i }));
bench("checkBook + bookMetrics (5 levels)", "books", (i) => { const b = books[i % books.length]; checkBook(b, 0.05); return bookMetrics(b, 5, 0.05); });
bench("checkBook + bookMetrics (20 levels)", "books", () => { checkBook(book20, 0.05); return bookMetrics(book20, 20, 0.05); });
const rec = new SnapshotRecorder({ format: RECORD_FORMAT, owner: 0, provider: "synthetic", entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: 0, startedAt: 0 }, 20_000);
bench("record quote (toLine + ring buffer)", "lines", (i) => rec.add(toLine({ type: "quote", quote: quotes[i % quotes.length] })));
bench("serialise depth line (5 levels)", "lines", (i) => serialize(toLine({ type: "depth", depth: books[i % books.length] })));
const t0 = process.hrtime.bigint();
const r = inferFlowFromSnapshots(quotes);
console.log(`inferFlowFromSnapshots over ${quotes.length} snapshots: ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2)} ms, ${r.intervals.length} intervals (approximated)`);
// Footprint (B.34): one synthetic session of trades (random walk, 0.05 tick), 1-minute bars.
const fb = new FootprintBuilder({ timeframeS: 60, tick: 0.05 });
let fpx = 1000, ft = 1_765_250_700;
bench("footprint push (incremental, 1-min bars)", "trades", () => { fpx = Math.max(1, Math.round((fpx + (rnd() - 0.5) * 0.2) * 20) / 20); ft += 0.1; return fb.push(ft, fpx, 1 + ((ft * 10) % 7), rnd() < 0.5 ? "buy-aggressor" : "sell-aggressor"); });
const sess: TradeEvent[] = [];
for (let i = 0, p = 1000; i < 225_000; i++) {
  p = Math.max(1, Math.round((p + (rnd() - 0.5) * 0.2) * 20) / 20);
  sess.push({ p: { provider: "synthetic", instrument: "X", exchange: "NSE_FNO", exchangeTime: 1_765_250_700 + i * 0.1, receiptTime: 0, quality: "provider", freshness: "historical", entitlement: "licensed", nature: "observed", missing: [] }, price: p, qty: 1 + (i % 7), tradeId: String(i), side: rnd() < 0.5 ? "buy-aggressor" : "sell-aggressor", sideMethod: "exchange-flag" });
}
const ft0 = process.hrtime.bigint();
const sfp = footprintFromTrades(sess, { timeframeS: 60, tick: 0.05 });
console.log(`footprintFromTrades over ${sess.length.toLocaleString("en-US")} trades: ${(Number(process.hrtime.bigint() - ft0) / 1e6).toFixed(1)} ms, ${sfp.bars.length} bars`);
const dt0 = process.hrtime.bigint();
const dser = deltaSeries(sfp);
console.log(`deltaSeries over ${dser.bars.length} bars: ${(Number(process.hrtime.bigint() - dt0) / 1e6).toFixed(2)} ms`);
const et0 = process.hrtime.bigint();
const fev = flowEvents(sfp);
console.log(`flowEvents over ${sfp.bars.length} bars: ${(Number(process.hrtime.bigint() - et0) / 1e6).toFixed(2)} ms, ${fev.events.length} events, ${fev.zones.length} zones`);
const tt0 = process.hrtime.bigint();
const tp = tapeFromTrades(sess);
const tt1 = process.hrtime.bigint();
let wsum = 0;
for (let i = 0; i < 1000; i++) wsum += tapeWindow(tp.rows, tp.rows[Math.floor((i / 1000) * tp.rows.length)].t, 300).rows;
console.log(`tapeFromTrades over ${tp.rows.length.toLocaleString("en-US")} trades: ${(Number(tt1 - tt0) / 1e6).toFixed(1)} ms; 1,000 five-minute window queries: ${(Number(process.hrtime.bigint() - tt1) / 1e6).toFixed(1)} ms (${wsum} rows)`);
const bt0 = process.hrtime.bigint();
const prints = aggregateTrades(tp.rows, { windowMs: 0 });
const bt1 = process.hrtime.bigint();
const big = bigTrades(prints, { mode: "percentile", p: 0.99, lookback: 500, minHistory: 100 });
console.log(`aggregateTrades (same moment) over ${tp.rows.length.toLocaleString("en-US")} trades: ${(Number(bt1 - bt0) / 1e6).toFixed(1)} ms (${prints.length.toLocaleString("en-US")} prints); bigTrades 99th pct of previous 500: ${(Number(process.hrtime.bigint() - bt1) / 1e6).toFixed(1)} ms (${big.trades.length} big)`);
const domSnaps: DepthSnapshot[] = [];
for (let i = 0; i < 10_000; i++) {
  const mid = 1000 + Math.round(Math.sin(i / 50) * 20) * 0.05;
  const lv = (dir: 1 | -1) => Array.from({ length: 20 }, (_, k) => ({ price: +(mid + dir * (k + 1) * 0.05).toFixed(2), qty: 50 + ((i * 7 + k * 13) % 400), orders: 1 + (k % 5) }));
  domSnaps.push({ p: { provider: "synthetic", instrument: "X", exchange: "NSE_FNO", exchangeTime: null, receiptTime: i, quality: "provider", freshness: "live", entitlement: "user-broker-session", nature: "observed", missing: [] }, bids: lv(-1), asks: lv(1), levels: 20 });
}
const dl0 = process.hrtime.bigint();
let dlRows = 0;
for (let i = 0; i < domSnaps.length; i++) dlRows += domLadder(domSnaps[i], i ? domSnaps[i - 1] : undefined).rows.length;
console.log(`domLadder with derived changes, 10,000 twenty-level snapshots: ${(Number(process.hrtime.bigint() - dl0) / 1e6).toFixed(1)} ms (${dlRows} rows)`);
const hm0 = process.hrtime.bigint();
const hm = liquidityHeatmap(domSnaps, { bucketS: 15, tick: 0.05 });
console.log(`liquidityHeatmap over 10,000 twenty-level snapshots (15 s buckets): ${(Number(process.hrtime.bigint() - hm0) / 1e6).toFixed(1)} ms (${hm.times.length} × ${hm.prices.length} cells)`);
const obQuotes: QuoteEvent[] = domSnaps.map((d, i) => ({ p: { ...d.p, receiptTime: i + 0.5 }, ltp: d.bids[0].price, cumVolume: i * 100 }));
const ob0 = process.hrtime.bigint();
const ob = analyzeOrderBook(domSnaps, obQuotes);
console.log(`analyzeOrderBook over 10,000 twenty-level snapshots with 10,000 quotes: ${(Number(process.hrtime.bigint() - ob0) / 1e6).toFixed(1)} ms (${ob.touch.length} touch changes, ${ob.withdrawn.length} withdrawn, ${ob.refills.length} refill episodes)`);
const swBars = Array.from({ length: 100_000 }, (_, i) => { const c = 1000 + Math.sin(i / 37) * 15 + Math.sin(i / 5.3) * 4; return { o: c - 0.5, h: c + 2 + (i % 7) * 0.3, l: c - 2 - (i % 5) * 0.3, c, v: 1000 + (i % 13) * 50 }; });
const sw0 = process.hrtime.bigint();
const sw = stopRunSweeps(swBars);
console.log(`stopRunSweeps over 100,000 bars: ${(Number(process.hrtime.bigint() - sw0) / 1e6).toFixed(1)} ms (${sw.sweeps.length} sweeps)`);
console.log("These are CPU-only figures on synthetic packets; they are not production feed measurements.");
