#!/usr/bin/env node
/**
 * XI.18 persistent monitor worker. Runs as a long-lived process on any always-on host (a VM, a container, the
 * Python engine's host); it does not depend on a browser or on serverless cron. Every TICK_SECONDS it calls the
 * platform's monitor tick, which decides what is due from the NSE calendar and resumes from its saved checkpoint.
 *
 *   XI_MONITOR_URL=https://www.tradestxpro.com CRON_SECRET=… node scripts/xi-monitor-worker.mjs
 *
 * Recovery: network errors and 5xx answers back off (5 s doubling to 5 min) and retry indefinitely; the server-side
 * lock makes overlapping ticks harmless; SIGTERM/SIGINT stop after the current tick. It never places orders.
 */
const base = (process.env.XI_MONITOR_URL ?? "").replace(/\/$/, "");
const secret = process.env.CRON_SECRET ?? "";
const every = Math.max(30, Number(process.env.TICK_SECONDS ?? 60)) * 1000;
const id = `worker-${process.pid}`;
if (!base || !secret) { console.error("Set XI_MONITOR_URL and CRON_SECRET."); process.exit(2); }

let stopping = false, backoff = 0;
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stopping = true; console.log(`${s}: stopping after the current tick`); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (o) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }));

while (!stopping) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}/api/cron/xi-monitor`, { headers: { authorization: `Bearer ${secret}`, "x-monitor-worker": id }, signal: AbortSignal.timeout(310_000) });
    const body = await r.json().catch(() => ({}));
    if (r.status === 401) { log({ level: "error", msg: "unauthorized: check CRON_SECRET" }); process.exit(1); }
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${body.error ?? ""}`);
    backoff = 0;
    log({ level: "info", ran: (body.ran ?? []).map((x) => `${x.task}:${x.ok ? "ok" : "failed"}`), skipped: body.skipped ?? null });
  } catch (e) {
    backoff = Math.min(300_000, backoff ? backoff * 2 : 5_000);
    log({ level: "warn", msg: String(e?.message ?? e), retryInMs: backoff });
    await sleep(backoff);
    continue;
  }
  await sleep(Math.max(1_000, every - (Date.now() - t0)));
}
