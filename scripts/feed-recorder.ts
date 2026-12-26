/**
 * TradestXPro feed recorder: records the owner's Dhan live feed during NSE market hours and sends the classified
 * order flow (one row per instrument and minute) to the site, so the chart's footprint, delta, CVD, absorption and
 * imbalance views fill by themselves. Runs on the owner's own server (MilesWeb) from cron, not on Vercel.
 *
 *   node feed-recorder.mjs            start if the market is open and no recorder is running (cron every 5 minutes)
 *   node feed-recorder.mjs --force    start outside market hours (testing)
 *   node feed-recorder.mjs --status   print the lock and the last log lines, then exit
 *
 * Files (TXP_FEED_DIR, default ~/txp-feed):
 *   token             RECORDER_TOKEN, one line, mode 600 (the same value as RECORDER_TOKEN in Vercel)
 *   recorder.pid      lock: one recorder at a time
 *   data/YYYY/DATE.jsonl(.gz)  raw feed lines in the txp-microstructure-v1 format (the footprint panel loads them)
 *   spool.json        minutes not yet accepted by the site, sent first on the next run
 *
 * The Dhan access token is fetched from the site at start and kept in memory only (never written or logged). The
 * recorder only opens the market-data WebSocket: it has no order code. Needs Node 22 or later (built-in WebSocket).
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { DhanFeedClient, type SocketLike } from "../lib/xchart-pro/microstructure/feed-client.ts";
import { RECORD_FORMAT, serialize, toLine, type RecordingHeader } from "../lib/xchart-pro/microstructure/recorder.ts";
import { TickFlow, type FlowMinute } from "../lib/xchart-pro/microstructure/tick-flow.ts";
import type { QuoteEvent } from "../lib/xchart-pro/contracts/market-data.ts";

export const RECORDER_VERSION = "feed-recorder-1";
const IST = 19_800;
/** Recording window, IST seconds of day: 09:00 to 15:35 (the pre-open baseline and a margin after the close). */
export const WINDOW = { start: 9 * 3600, stop: 15 * 3600 + 35 * 60 };

type Inst = { segment: "NSE_EQ" | "NSE_FNO"; securityId: string; series: string; tick: number; label: string };
type Session = { clientId: string; accessToken: string; source: "dhan-feed"; instruments: Inst[] };

export function istParts(utcS: number) {
  const local = utcS + IST;
  const day = Math.floor(local / 86_400);
  const date = new Date(day * 86_400_000).toISOString().slice(0, 10);
  const dow = new Date(day * 86_400_000).getUTCDay();
  return { date, sod: local - day * 86_400, weekday: dow >= 1 && dow <= 5 };
}
export const inWindow = (utcS: number) => { const p = istParts(utcS); return p.weekday && p.sod >= WINDOW.start && p.sod < WINDOW.stop; };

/**
 * Dhan's LTT field is epoch seconds whose time zone is not documented (B.33). From the first updates, the offset is
 * 19,800 s when LTT runs 5h30 ahead of our clock, 0 when it matches, otherwise null (then receipt time is used).
 */
export function detectLttOffset(samples: { ltt: number; receipt: number }[]): number | null {
  if (samples.length < 5) return null;
  const d = samples.map((s) => s.ltt - s.receipt).sort((a, b) => a - b)[Math.floor(samples.length / 2)];
  if (Math.abs(d - IST) < 600) return IST;
  if (Math.abs(d) < 600) return 0;
  return null;
}

const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);

function alive(pid: number) { try { process.kill(pid, 0); return true; } catch { return false; } }

async function main() {
  const args = new Set(process.argv.slice(2));
  const dir = process.env.TXP_FEED_DIR || join(homedir(), "txp-feed");
  const site = (process.env.TXP_FEED_URL || "https://www.tradestxpro.com").replace(/\/+$/, "");
  const tokenFile = process.env.TXP_FEED_TOKEN_FILE || join(dir, "token");
  const pidFile = join(dir, "recorder.pid"), spoolFile = join(dir, "spool.json");
  mkdirSync(dir, { recursive: true });

  if (args.has("--status")) {
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
    console.log(pid && alive(pid) ? `recorder running (pid ${pid})` : "recorder not running");
    return;
  }
  if (typeof WebSocket === "undefined") { log("Node 22 or later is needed (built-in WebSocket)."); process.exitCode = 1; return; }
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, "utf8"));
    if (pid && alive(pid)) return; // already recording
  }
  const now = () => Date.now() / 1000;
  if (!args.has("--force") && !inWindow(now())) return;
  if (!existsSync(tokenFile)) { log(`no token file at ${tokenFile}`); process.exitCode = 1; return; }
  const token = readFileSync(tokenFile, "utf8").trim();
  writeFileSync(pidFile, String(process.pid));
  const auth = { authorization: `Bearer ${token}` };

  const post = async (minutes: FlowMinute[], status: Record<string, unknown>) => {
    const r = await fetch(`${site}/api/feed/ingest`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ source: "dhan-feed", minutes, status: { ...status, version: RECORDER_VERSION } }) });
    if (!r.ok) throw new Error(`ingest ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json() as { saved: number; rejected: { index: number; reason: string }[] };
    if (j.rejected?.length) log(`site rejected ${j.rejected.length} minute(s): ${j.rejected.slice(0, 3).map((x) => x.reason).join("; ")}`);
  };

  let queue: FlowMinute[] = [];
  if (existsSync(spoolFile)) { try { queue = JSON.parse(readFileSync(spoolFile, "utf8")); } catch { queue = []; } unlinkSync(spoolFile); }

  const sr = await fetch(`${site}/api/feed/session`, { headers: auth }).catch((e: Error) => ({ ok: false, status: 0, text: async () => e.message }) as unknown as Response);
  if (!sr.ok) {
    const why = (await sr.text()).slice(0, 200);
    log(`session ${sr.status}: ${why}`);
    await post([], { state: sr.status === 409 ? "no-broker-session" : "session-error", note: why }).catch(() => {});
    if (queue.length) writeFileSync(spoolFile, JSON.stringify(queue));
    unlinkSync(pidFile);
    process.exitCode = sr.status === 409 ? 0 : 1;
    return;
  }
  const s = await sr.json() as Session;
  const bySecurity = new Map(s.instruments.map((i) => [`${i.segment}:${i.securityId}`, i]));
  const flows = new Map(s.instruments.map((i) => [i.series, new TickFlow(i.series, i.tick)]));
  log(`recording ${s.instruments.length} instruments`);

  // Raw day file in the recording format the footprint panel loads.
  const day = istParts(now()).date;
  const rawDir = join(dir, "data", day.slice(0, 4));
  mkdirSync(rawDir, { recursive: true });
  const rawPath = join(rawDir, `${day}.jsonl`);
  const fresh = !existsSync(rawPath);
  const raw = createWriteStream(rawPath, { flags: "a" });
  const startedAt = Math.floor(now());

  const samples: { ltt: number; receipt: number }[] = [];
  let offset: number | null | undefined;
  // Raw lines are held until the LTT offset is known, so every line carries the corrected exchange time (or none,
  // when the offset is unknown and receipt time is used). The header records the offset that was applied.
  type RawItem = Parameters<typeof toLine>[0];
  let held: RawItem[] = [];
  const fix = <E extends { p: QuoteEvent["p"] }>(e: E): E => {
    const x = e.p.exchangeTime;
    return { ...e, p: { ...e.p, exchangeTime: offset === null || offset === undefined || x === null ? null : x - offset } };
  };
  const corrected = (it: RawItem): RawItem =>
    it.type === "quote" ? { type: "quote", quote: fix(it.quote) } : it.type === "depth" ? { type: "depth", depth: fix(it.depth) } : { type: "oi", oi: fix(it.oi) };
  let headerDone = !fresh;
  const writeRaw = (it: RawItem | null) => {
    if (offset === undefined) { if (it) held.push(it); return; }
    if (!headerDone) {
      const header: RecordingHeader = { format: RECORD_FORMAT, owner: 0, provider: "Dhan", entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: offset ?? 0, startedAt };
      raw.write(JSON.stringify(header) + "\n");
      headerDone = true;
    }
    for (const h of held) raw.write(serialize(toLine(corrected(h))) + "\n");
    held = [];
    if (it) raw.write(serialize(toLine(corrected(it))) + "\n");
  };
  let packets = 0, reconnects = 0, matched = 0, total = 0, decodeErrors = 0, state = "connecting";
  let stop: (why: string) => Promise<void> = async () => {};
  const take = (ms: FlowMinute[]) => { for (const m of ms) { matched += m.matched; total += m.total; queue.push(m); } };

  const client = new DhanFeedClient({
    token: s.accessToken, clientId: s.clientId, mode: "full",
    instruments: s.instruments.map((i) => ({ segment: i.segment, securityId: i.securityId })),
    socket: (url) => new WebSocket(url) as unknown as SocketLike,
    onState: (st) => {
      state = st.status; decodeErrors = st.decodeErrors;
      if (st.status === "reconnecting") reconnects++;
      if (st.reason) log(`feed ${st.status}: ${st.reason}`);
      // The feed gave up (or Dhan refused the session): exit, and cron starts a fresh recorder in a few minutes.
      if (st.status === "stopped" && st.reason) void stop(`feed stopped: ${st.reason}`);
    },
    onData: (items) => {
      for (const it of items) {
        if (it.type === "quote" && offset === undefined && it.quote.ltt) {
          samples.push({ ltt: it.quote.ltt, receipt: it.quote.p.receiptTime });
          if (samples.length >= 20) { offset = detectLttOffset(samples); log(offset === null ? "exchange time offset unknown: using receipt time" : `exchange time offset ${offset}s`); }
        }
        if (it.type === "quote" || it.type === "depth" || it.type === "oi") writeRaw(it as RawItem);
        if (it.type !== "quote") continue;
        packets++;
        const q = it.quote;
        const inst = bySecurity.get(q.p.instrument);
        if (!inst) continue;
        const ex = offset !== undefined && offset !== null && q.ltt ? q.ltt - offset : null;
        const adj: QuoteEvent = { ...q, p: { ...q.p, exchangeTime: ex } };
        take(flows.get(inst.series)!.push(adj));
      }
    },
  });
  client.start();

  const status = () => ({ state, instruments: s.instruments.length, packets, decodeErrors, reconnects, coverage: total > 0 ? matched / total : null });
  let sending = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    try {
      while (queue.length) { const batch = queue.slice(0, 2000); await post(batch, status()); queue = queue.slice(batch.length); }
      await post([], status());
    } catch (e) { log(`send failed, will retry: ${(e as Error).message}`); } finally { sending = false; }
  };
  const tick = setInterval(() => { for (const f of flows.values()) take(f.flush(now())); }, 15_000);
  const pump = setInterval(() => { void send(); }, 30_000);

  let stopping = false;
  stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    log(`stopping: ${why}`);
    clearInterval(tick); clearInterval(pump); clearInterval(clock);
    if (!why.startsWith("feed stopped")) client.stop(why);
    for (const f of flows.values()) take(f.flush(now(), true));
    state = "stopped";
    await send();
    if (queue.length) writeFileSync(spoolFile, JSON.stringify(queue));
    if (offset === undefined) offset = detectLttOffset(samples); // too few updates to decide: null means receipt time
    writeRaw(null);
    await new Promise<void>((r) => raw.end(() => r()));
    // Compress finished days (not a day still being written by a later run).
    for (const y of readdirSync(join(dir, "data"))) for (const f of readdirSync(join(dir, "data", y))) {
      if (!f.endsWith(".jsonl") || (f.startsWith(istParts(now()).date) && inWindow(now()))) continue;
      const p = join(dir, "data", y, f);
      // A second run on the same day must not overwrite the first run's compressed file.
      let gz = `${p}.gz`;
      for (let k = 1; existsSync(gz); k++) gz = `${p.slice(0, -6)}-${k}.jsonl.gz`;
      await pipeline(createReadStream(p), createGzip(), createWriteStream(`${gz}.part`));
      renameSync(`${gz}.part`, gz); unlinkSync(p);
    }
    if (existsSync(pidFile)) unlinkSync(pidFile);
    log(`stopped; ${packets} updates, coverage ${total > 0 ? Math.round((100 * matched) / total) : "—"}%`);
    process.exit(0);
  };
  const clock = setInterval(() => { if (!args.has("--force") && !inWindow(now())) void stop("market window ended"); }, 30_000);
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
}

if (process.argv[1] && /feed-recorder\.(m?js|ts)$/.test(process.argv[1])) {
  main().catch((e) => { log(`fatal: ${(e as Error).message}`); process.exit(1); });
}
