/**
 * Dhan live-feed client (B.33). Transport only: connects, subscribes, decodes, normalises, reconnects.
 *
 * Not wired to any route or deployment. The access token belongs to one user and must stay on the server: the
 * client is meant for a server-side worker per connected user, not deployed without authorisation (B.50). The
 * B.39 DOM uses the broker's five-level quote depth instead. The socket is injected, so tests and the worker supply their own (Node 22 has a global
 * WebSocket). The URL carries the token, so it is never logged — errors use `redactUrl`.
 */
import { DISCONNECT_REASONS, FEED_URLS, decodeFeedPacket, feedSubscriptions, redactUrl, type FeedMode, type Instrument } from "./dhan-codec.ts";
import { normalizeFeedPacket, type Normalized } from "./normalize.ts";
import { FeedHealth } from "./health.ts";

export type SocketLike = {
  binaryType: string;
  readyState: number;
  send(data: string): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
};
export type SocketFactory = (url: string) => SocketLike;

export type FeedClientOptions = {
  token: string;
  clientId: string;
  mode: FeedMode;
  instruments: Instrument[];
  socket: SocketFactory;
  onData(items: Normalized[]): void;
  onState?(s: FeedState): void;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
  /** Exchange-time offset from the owner's probe (see normalize.ts). */
  lttOffsetS?: number;
  maxAttempts?: number;
};
export type FeedState = { status: "connecting" | "open" | "reconnecting" | "stopped"; attempt: number; reason?: string; decodeErrors: number };

/** Exponential back-off with a 30 s ceiling: 1, 2, 4, 8, 16, 30, 30 … seconds. */
export const backoffMs = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));

export class DhanFeedClient {
  readonly health = new FeedHealth();
  private ws: SocketLike | null = null;
  private attempt = 0;
  private stopped = false;
  private seq = 0;
  private decodeErrors = 0;
  private readonly now: () => number;
  private readonly schedule: (fn: () => void, ms: number) => unknown;

  private readonly o: FeedClientOptions;
  constructor(o: FeedClientOptions) {
    this.o = o;
    this.now = o.now ?? (() => Date.now() / 1000);
    this.schedule = o.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  }

  private state(status: FeedState["status"], reason?: string) {
    this.o.onState?.({ status, attempt: this.attempt, reason, decodeErrors: this.decodeErrors });
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop(reason = "stopped by caller") {
    this.stopped = true;
    try { this.ws?.send(JSON.stringify({ RequestCode: 12 })); } catch {}
    try { this.ws?.close(1000); } catch {}
    this.ws = null;
    this.state("stopped", reason);
  }

  private connect() {
    this.attempt++;
    this.state(this.attempt === 1 ? "connecting" : "reconnecting");
    let ws: SocketLike;
    try {
      ws = this.o.socket(FEED_URLS.live(this.o.token, this.o.clientId));
    } catch (e) {
      return this.retry(`could not open ${redactUrl(FEED_URLS.live("x", "x"))}: ${(e as Error).message}`);
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      for (const m of feedSubscriptions(this.o.mode, this.o.instruments)) ws.send(m);
      this.state("open");
    };
    ws.onmessage = (ev) => this.onFrame(ev.data);
    ws.onerror = () => {};
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.stopped) this.retry(`socket closed${ev?.code ? ` (${ev.code})` : ""}`);
    };
  }

  private retry(reason: string) {
    const max = this.o.maxAttempts ?? 20;
    if (this.stopped) return;
    if (this.attempt >= max) return this.stop(`gave up after ${this.attempt} attempts: ${reason}`);
    this.state("reconnecting", reason);
    this.schedule(() => !this.stopped && this.connect(), backoffMs(this.attempt));
  }

  /** Handles one binary frame. Public for tests and for workers that own the socket loop themselves. */
  onFrame(data: unknown) {
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return;
    const pk = decodeFeedPacket(data as ArrayBuffer | ArrayBufferView);
    if (pk.kind === "error") { this.decodeErrors++; return; }
    if (pk.kind === "disconnect") {
      const r = DISCONNECT_REASONS[pk.code];
      if (r && !r.retry) return this.stop(`${r.reason} (${pk.code})`);
      try { this.ws?.close(); } catch {}
      return;
    }
    const receiptTime = this.now();
    const items = normalizeFeedPacket(pk, { receiptTime, lttOffsetS: this.o.lttOffsetS, sequence: ++this.seq }).filter((x) => x.type !== "none");
    if (!items.length) return;
    this.attempt = 0;
    const first = items[0];
    const p = first.type === "quote" ? first.quote.p : first.type === "depth" ? first.depth.p : first.type === "oi" ? first.oi.p : first.type === "reference" ? first.p : null;
    if (p) this.health.observe(p.instrument, receiptTime, p.exchangeTime);
    this.o.onData(items);
  }
}
