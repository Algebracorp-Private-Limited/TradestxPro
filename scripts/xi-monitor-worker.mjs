#!/usr/bin/env node
/**
 * XI.18 / XI.25A.05 persistent worker. Runs as a long-lived process on any always-on host (a VM, a container, the
 * Python engine's host); it needs no browser and no serverless cron. It drives two scheduler endpoints:
 *
 *   - /api/cron/xi-monitor every TICK_SECONDS (default 60): monitoring of positions and archived recommendations;
 *   - /api/cron/xi-discovery every DISCOVERY_SECONDS (default 300): autonomous discovery across every asset class.
 *
 *   XI_MONITOR_URL=https://www.tradestxpro.com CRON_SECRET=… node scripts/xi-monitor-worker.mjs
 *
 * Set DISCOVERY_SECONDS=0 to drive the monitor only. Both endpoints decide what is due from the NSE calendar and
 * resume from saved checkpoints; server-side locks and leases make overlapping or repeated calls harmless.
 * Recovery: network errors and 5xx answers back off (5 s doubling to 5 min) per endpoint and retry indefinitely;
 * SIGTERM/SIGINT stop after the current call. It never places orders.
 */
const base = (process.env.XI_MONITOR_URL ?? "").replace(/\/$/, "");
const secret = process.env.CRON_SECRET ?? "";
const every = Math.max(30, Number(process.env.TICK_SECONDS ?? 60)) * 1000;
const discoveryEvery = Number(process.env.DISCOVERY_SECONDS ?? 300) * 1000;
const id = `worker-${process.pid}`;
if (!base || !secret) { console.error("Set XI_MONITOR_URL and CRON_SECRET."); process.exit(2); }

let stopping = false;
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stopping = true; console.log(`${s}: stopping after the current call`); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (o) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }));

const jobs = [
  { name: "monitor", path: "/api/cron/xi-monitor", every, next: 0, backoff: 0, summary: (b) => ({ ran: (b.ran ?? []).map((x) => `${x.task}:${x.ok ? "ok" : "failed"}`), skipped: b.skipped ?? null }) },
  ...(discoveryEvery > 0 ? [{ name: "discovery", path: "/api/cron/xi-discovery", every: Math.max(60_000, discoveryEvery), next: 0, backoff: 0, summary: (b) => ({ skipped: b.skipped ?? null, missing: b.missing ?? [], lanes: (b.lanes ?? []).map((l) => `${l.lane}:${l.note}`) }) }] : []),
];

while (!stopping) {
  const job = jobs.reduce((a, b) => (b.next < a.next ? b : a));
  const wait = job.next - Date.now();
  if (wait > 0) { await sleep(Math.min(wait, 1_000)); continue; }
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}${job.path}`, { headers: { authorization: `Bearer ${secret}`, "x-monitor-worker": id }, signal: AbortSignal.timeout(310_000) });
    const body = await r.json().catch(() => ({}));
    if (r.status === 401) { log({ level: "error", job: job.name, msg: "unauthorized: check CRON_SECRET" }); process.exit(1); }
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${body.error ?? ""}`);
    job.backoff = 0;
    job.next = t0 + job.every;
    log({ level: "info", job: job.name, ms: Date.now() - t0, ...job.summary(body) });
  } catch (e) {
    job.backoff = Math.min(300_000, job.backoff ? job.backoff * 2 : 5_000);
    job.next = Date.now() + job.backoff;
    log({ level: "warn", job: job.name, msg: String(e?.message ?? e), retryInMs: job.backoff });
  }
}
