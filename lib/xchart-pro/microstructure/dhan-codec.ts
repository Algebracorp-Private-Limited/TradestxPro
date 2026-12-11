/**
 * Dhan market-feed binary codec (B.33). Pure functions, no network.
 *
 * Layouts follow Dhan's official Python SDK, dhanhq 2.3.0 (MIT): marketfeed.py and fulldepth.py, read as
 * documentation. All values are little-endian.
 *
 * Live feed (wss://api-feed.dhan.co?version=2) — 8-byte header: u8 response code, u16 message length,
 * u8 exchange segment, u32 security id; then by code:
 *   2 Ticker      f32 LTP, u32 LTT                                                         (16 bytes)
 *   4 Quote       f32 LTP, u16 LTQ, u32 LTT, f32 ATP, u32 volume, u32 total sell qty,
 *                 u32 total buy qty, f32 open, f32 close, f32 high, f32 low                 (50 bytes)
 *   5 OI          u32 open interest                                                        (12 bytes)
 *   6 Prev close  f32 previous close, u32 previous OI                                      (16 bytes)
 *   7 Status      header only                                                              (8 bytes)
 *   8 Full        Quote fields + u32 OI, u32 OI day high, u32 OI day low before OHLC, then
 *                 5 depth levels of (u32 bid qty, u32 ask qty, u16 bid orders, u16 ask orders,
 *                 f32 bid price, f32 ask price)                                            (162 bytes)
 *  50 Disconnect  u16 reason code                                                          (10 bytes)
 *
 * Depth feeds (20-level wss://depth-api-feed.dhan.co/twentydepth, 200-level wss://full-depth-api.dhan.co/) —
 * 12-byte header: i16 message length, u8 code (41 bid, 51 ask, 50 disconnect), u8 segment, i32 security id,
 * u32 (row count on the 200-level feed); then rows of (f64 price, u32 quantity, u32 orders). Several messages
 * can arrive in one WebSocket frame.
 *
 * Nothing here is a trade: every packet is a broadcast SNAPSHOT (see INTERPRETATION_RULES in data-capability.ts).
 */

export const SEGMENT_BY_CODE: Record<number, string> = {
  0: "IDX_I", 1: "NSE_EQ", 2: "NSE_FNO", 3: "NSE_CURRENCY", 4: "BSE_EQ", 5: "MCX_COMM", 7: "BSE_CURRENCY", 8: "BSE_FNO",
};
export const CODE_BY_SEGMENT: Record<string, number> = Object.fromEntries(Object.entries(SEGMENT_BY_CODE).map(([k, v]) => [v, Number(k)]));

/** Subscription request codes (JSON "RequestCode"). */
export const FEED_REQUEST = { ticker: 15, quote: 17, full: 21, disconnect: 12 } as const;
export type FeedMode = "ticker" | "quote" | "full";

/** Server disconnection reasons published in the SDK. Auth and entitlement reasons must not be retried. */
export const DISCONNECT_REASONS: Record<number, { reason: string; retry: boolean }> = {
  805: { reason: "Too many active WebSocket connections", retry: false },
  806: { reason: "Data API subscription required", retry: false },
  807: { reason: "Access token expired", retry: false },
  808: { reason: "Invalid client ID", retry: false },
  809: { reason: "Authentication failed", retry: false },
};

export type DepthLevel5 = { bidQty: number; askQty: number; bidOrders: number; askOrders: number; bidPrice: number; askPrice: number };

export type FeedPacket =
  | { kind: "ticker"; segment: string; securityId: number; ltp: number; ltt: number }
  | { kind: "quote"; segment: string; securityId: number; ltp: number; ltq: number; ltt: number; atp: number; volume: number; totalSellQty: number; totalBuyQty: number; open: number; close: number; high: number; low: number }
  | { kind: "oi"; segment: string; securityId: number; oi: number }
  | { kind: "prev-close"; segment: string; securityId: number; prevClose: number; prevOi: number }
  | { kind: "status"; segment: string; securityId: number }
  | {
      kind: "full"; segment: string; securityId: number; ltp: number; ltq: number; ltt: number; atp: number; volume: number; totalSellQty: number; totalBuyQty: number;
      oi: number; oiDayHigh: number; oiDayLow: number; open: number; close: number; high: number; low: number; depth: DepthLevel5[];
    }
  | { kind: "disconnect"; segment: string; securityId: number; code: number; reason: string; retry: boolean };

export type DecodeError = { kind: "error"; error: string };

export const FEED_SIZES: Record<number, number> = { 2: 16, 4: 50, 5: 12, 6: 16, 7: 8, 8: 162, 50: 10 };

const view = (b: ArrayBuffer | ArrayBufferView) =>
  b instanceof ArrayBuffer ? new DataView(b) : new DataView(b.buffer, b.byteOffset, b.byteLength);

/** f32 values are rounded to 2 decimals as the exchange quotes them in paise; the raw float is not more precise. */
const f2 = (x: number) => Math.round(x * 100) / 100;

/** Decodes one live-feed packet. Unknown codes and short buffers are errors, never guesses. */
export function decodeFeedPacket(buf: ArrayBuffer | ArrayBufferView): FeedPacket | DecodeError {
  const d = view(buf);
  if (d.byteLength < 8) return { kind: "error", error: `packet shorter than the 8-byte header (${d.byteLength})` };
  const code = d.getUint8(0);
  const need = FEED_SIZES[code];
  if (!need) return { kind: "error", error: `unknown response code ${code}` };
  if (d.byteLength < need) return { kind: "error", error: `code ${code} needs ${need} bytes, got ${d.byteLength}` };
  const segment = SEGMENT_BY_CODE[d.getUint8(3)] ?? `SEG_${d.getUint8(3)}`;
  const securityId = d.getUint32(4, true);
  const h = { segment, securityId };
  switch (code) {
    case 2: return { kind: "ticker", ...h, ltp: f2(d.getFloat32(8, true)), ltt: d.getUint32(12, true) };
    case 5: return { kind: "oi", ...h, oi: d.getUint32(8, true) };
    case 6: return { kind: "prev-close", ...h, prevClose: f2(d.getFloat32(8, true)), prevOi: d.getUint32(12, true) };
    case 7: return { kind: "status", ...h };
    case 50: {
      const c = d.getUint16(8, true);
      const r = DISCONNECT_REASONS[c] ?? { reason: `Server disconnected (code ${c})`, retry: true };
      return { kind: "disconnect", ...h, code: c, ...r };
    }
    case 4: return {
      kind: "quote", ...h, ltp: f2(d.getFloat32(8, true)), ltq: d.getUint16(12, true), ltt: d.getUint32(14, true), atp: f2(d.getFloat32(18, true)),
      volume: d.getUint32(22, true), totalSellQty: d.getUint32(26, true), totalBuyQty: d.getUint32(30, true),
      open: f2(d.getFloat32(34, true)), close: f2(d.getFloat32(38, true)), high: f2(d.getFloat32(42, true)), low: f2(d.getFloat32(46, true)),
    };
    case 8: {
      const depth: DepthLevel5[] = [];
      for (let i = 0; i < 5; i++) {
        const o = 62 + i * 20;
        depth.push({ bidQty: d.getUint32(o, true), askQty: d.getUint32(o + 4, true), bidOrders: d.getUint16(o + 8, true), askOrders: d.getUint16(o + 10, true), bidPrice: f2(d.getFloat32(o + 12, true)), askPrice: f2(d.getFloat32(o + 16, true)) });
      }
      return {
        kind: "full", ...h, ltp: f2(d.getFloat32(8, true)), ltq: d.getUint16(12, true), ltt: d.getUint32(14, true), atp: f2(d.getFloat32(18, true)),
        volume: d.getUint32(22, true), totalSellQty: d.getUint32(26, true), totalBuyQty: d.getUint32(30, true),
        oi: d.getUint32(34, true), oiDayHigh: d.getUint32(38, true), oiDayLow: d.getUint32(42, true),
        open: f2(d.getFloat32(46, true)), close: f2(d.getFloat32(50, true)), high: f2(d.getFloat32(54, true)), low: f2(d.getFloat32(58, true)), depth,
      };
    }
  }
  return { kind: "error", error: `unhandled code ${code}` };
}

export type DepthSide = { kind: "depth-side"; side: "bid" | "ask"; segment: string; securityId: number; levels: { price: number; qty: number; orders: number }[]; rowsDeclared: number };
export type DepthDisconnect = { kind: "disconnect"; segment: string; securityId: number; code: number; reason: string; retry: boolean };

/**
 * Decodes one depth-feed frame, which may hold several messages. `levels` is 20 for the 20-level feed; on the
 * 200-level feed the header's row count is used (capped at 200). Truncated trailing messages are reported.
 */
export function decodeDepthFrame(buf: ArrayBuffer | ArrayBufferView, feed: 20 | 200): { messages: (DepthSide | DepthDisconnect)[]; errors: string[] } {
  const d = view(buf);
  const messages: (DepthSide | DepthDisconnect)[] = [];
  const errors: string[] = [];
  let off = 0;
  while (off + 12 <= d.byteLength) {
    const len = d.getInt16(off, true);
    const code = d.getUint8(off + 2);
    const segment = SEGMENT_BY_CODE[d.getUint8(off + 3)] ?? `SEG_${d.getUint8(off + 3)}`;
    const securityId = d.getInt32(off + 4, true);
    const rows = d.getUint32(off + 8, true);
    if (len < 12) { errors.push(`message at ${off} declares length ${len}`); break; }
    if (off + len > d.byteLength) { errors.push(`message at ${off} truncated (${d.byteLength - off}/${len} bytes)`); break; }
    if (code === 41 || code === 51) {
      const n = feed === 20 ? 20 : Math.min(rows, 200);
      const levels: DepthSide["levels"] = [];
      for (let i = 0; i < n; i++) {
        const o = off + 12 + i * 16;
        if (o + 16 > off + len) break;
        const price = d.getFloat64(o, true);
        const qty = d.getUint32(o + 8, true);
        if (price <= 0 && qty === 0) continue; // empty level slot
        levels.push({ price: f2(price), qty, orders: d.getUint32(o + 12, true) });
      }
      messages.push({ kind: "depth-side", side: code === 41 ? "bid" : "ask", segment, securityId, levels, rowsDeclared: feed === 20 ? 20 : rows });
    } else if (code === 50) {
      const c = len >= 14 ? d.getUint16(off + 12, true) : 0;
      const r = DISCONNECT_REASONS[c] ?? { reason: `Server disconnected (code ${c})`, retry: true };
      messages.push({ kind: "disconnect", segment, securityId, code: c, ...r });
    } else {
      errors.push(`unknown depth code ${code} at ${off}`);
    }
    off += len;
  }
  if (off < d.byteLength && !errors.length) errors.push(`${d.byteLength - off} trailing bytes`);
  return { messages, errors };
}

export type Instrument = { segment: string; securityId: string };

/** Live-feed subscription messages, in batches of 100 instruments (the SDK's batch size). */
export function feedSubscriptions(mode: FeedMode, instruments: Instrument[]): string[] {
  const uniq = dedupe(instruments);
  const out: string[] = [];
  for (let i = 0; i < uniq.length; i += 100) {
    const batch = uniq.slice(i, i + 100);
    out.push(JSON.stringify({ RequestCode: FEED_REQUEST[mode], InstrumentCount: batch.length, InstrumentList: batch.map((x) => ({ ExchangeSegment: x.segment, SecurityId: x.securityId })) }));
  }
  return out;
}

/** Depth subscriptions: up to 50 instruments per message on the 20-level feed, one per connection on the 200-level feed. */
export function depthSubscriptions(feed: 20 | 200, instruments: Instrument[]): string[] {
  const uniq = dedupe(instruments).filter((x) => x.segment === "NSE_EQ" || x.segment === "NSE_FNO");
  if (feed === 200) return uniq.slice(0, 1).map((x) => JSON.stringify({ RequestCode: 23, ExchangeSegment: x.segment, SecurityId: x.securityId }));
  const out: string[] = [];
  for (let i = 0; i < uniq.length; i += 50) {
    const batch = uniq.slice(i, i + 50);
    out.push(JSON.stringify({ RequestCode: 23, InstrumentCount: batch.length, InstrumentList: batch.map((x) => ({ ExchangeSegment: x.segment, SecurityId: x.securityId })) }));
  }
  return out;
}

function dedupe(xs: Instrument[]): Instrument[] {
  const seen = new Set<string>();
  const out: Instrument[] = [];
  for (const x of xs) {
    if (!(x.segment in CODE_BY_SEGMENT)) continue;
    if (!/^\d{1,12}$/.test(x.securityId)) continue;
    const k = `${x.segment}:${x.securityId}`;
    if (!seen.has(k)) { seen.add(k); out.push(x); }
  }
  return out;
}

/** WebSocket URLs. The live feed carries the token in the query (as the SDK does): never log the URL. */
export const FEED_URLS = {
  live: (token: string, clientId: string) => `wss://api-feed.dhan.co?version=2&token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}&authType=2`,
  depth20: (token: string, clientId: string) => `wss://depth-api-feed.dhan.co/twentydepth?token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}&authType=2`,
  depth200: (token: string, clientId: string) => `wss://full-depth-api.dhan.co/?token=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}&authType=2`,
} as const;

/** A URL with its credentials masked, for logs and error messages. */
export const redactUrl = (u: string) => u.replace(/(token|clientId)=[^&]*/g, "$1=***");
