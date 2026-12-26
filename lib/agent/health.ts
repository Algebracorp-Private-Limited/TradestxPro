// XI.01 Agent Health: one report of whether the Options Agent can and did run, what it found, and what the owner
// has to do. Pure: the route (app/api/agent/health) gathers the inputs; tests/agent-health.test.ts covers it.
// Nothing here is estimated: a value the agent has not recorded is shown as "not recorded", never filled in.
import { classifyRows, summarizeItems, type ResearchItem, type ResearchRowInput, type ResearchSummary } from "./research.ts";

export type HealthLevel = "ok" | "warn" | "error" | "info";
export type HealthItem = { key: string; label: string; level: HealthLevel; value: string; detail?: string };

export type HealthInput = {
  now: Date;
  flagOn: boolean;
  /** How the agents are switched on: the owner-only switch, the platform-wide flag, or neither. */
  mode?: "owner" | "platform" | "off";
  claudeKey: boolean;
  model: string;
  owner: { email: string } | null;
  cronSecret: boolean;
  lastCron: { at: number; note: string } | null;
  lastScan: { at: number; scheduled: boolean; total: number; rows: ResearchRowInput[] } | null;
  job: { total: number; done: number; startedAt: number } | null;
  run: { state: "running" | "stopped" | "paused"; label: string };
  nextScan: string;
  selection: number;
  styles: number;
  /** NSE session from the shared trading calendar (lib/market/overview.ts sessionStatus). */
  session: { state: "pre" | "regular" | "post" | "closed"; label: string; day: "trading" | "non-trading" | "unknown"; dayNote: string; nextOpen: string | null };
  brokers: { broker: string; status: string; expiresAt: string | null; lastError: string | null }[];
  /** Open positions; `oldestCheck` is the oldest successful check among them, `unchecked` those never checked. */
  positions: { open: number; lastUpdate: string | null; oldestCheck?: string | null; unchecked?: number };
  /** Claude failures seen on the last scan's rows or reviews, if any (message only). */
  lastLlmError?: string | null;
};

export type HealthReport = {
  generatedAt: string;
  items: HealthItem[];
  research: (ResearchSummary & { selected: number; at: string | null; scheduled: boolean | null }) | null;
  /** Rows per tier with their reason and unmet conditions (the page lists these; never an empty page). */
  rows: ResearchItem[];
  actions: string[];
  /** Why there is nothing to show, when there is nothing to show. */
  emptyReason: string | null;
};

const mins = (now: Date, at: number) => Math.max(0, Math.round((now.getTime() - at) / 60_000));
const ago = (now: Date, at: number) => {
  const m = mins(now, at);
  return m < 1 ? "just now" : m < 120 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const ist = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export function buildHealth(i: HealthInput): HealthReport {
  const { now } = i;
  const items: HealthItem[] = [];
  const actions: string[] = [];
  const open = i.session.state === "regular";

  const mode = i.mode ?? (i.flagOn ? "platform" : "off");
  items.push(mode === "owner"
    ? { key: "flag", label: "Agent switch", level: "ok", value: "On: owner only (TXP_OWNER_PRIVATE_RESEARCH)", detail: "Public pages keep withholding entry, stop and targets." }
    : mode === "platform"
      ? { key: "flag", label: "ACTIONABLE_RECOMMENDATIONS", level: "warn", value: "On (platform-wide)", detail: "This flag also releases entry, stop and targets on public pages to every signed-in user. Prefer TXP_OWNER_PRIVATE_RESEARCH=1 with this flag off." }
      : { key: "flag", label: "Agent switch", level: "error", value: "Off", detail: "The scheduler ignores calls and the agent APIs refuse requests while both switches are off." });
  if (mode === "off") actions.push("Set TXP_OWNER_PRIVATE_RESEARCH=1 in Vercel (owner-only research), or leave it off to keep the agents switched off.");

  items.push(i.owner
    ? { key: "owner", label: "Agent owner", level: "ok", value: i.owner.email }
    : { key: "owner", label: "Agent owner", level: "error", value: "Not configured", detail: "Set AGENT_OWNER_EMAIL, or the first ADMIN_EMAILS entry is used." });
  if (!i.owner) actions.push("Set AGENT_OWNER_EMAIL (or ADMIN_EMAILS) to your login email so background scans run for you.");

  items.push({ key: "session", label: "Market session (NSE calendar)", level: open ? "ok" : "info", value: i.session.label,
    detail: [i.session.day === "unknown" ? "Holiday list not loaded: a weekday holiday cannot be ruled out." : i.session.dayNote, i.session.nextOpen ? `Next open ${ist(new Date(i.session.nextOpen))} IST` : ""].filter(Boolean).join(" · ") || undefined });

  // Scheduler heartbeat. The scheduler records a heartbeat on every authorised call, inside or outside market hours.
  if (!i.cronSecret) actions.push("Set CRON_SECRET in Vercel and add it to the cron-job.org request header (see docs/options-agent.md).");
  if (!i.lastCron) {
    items.push({ key: "heartbeat", label: "Last scheduler heartbeat", level: "error", value: "Never recorded", detail: "No authorised call to /api/cron/agent has reached the app." });
    actions.push("Create the cron-job.org job that calls /api/cron/agent every minute, Monday–Friday 09:00–15:59 IST, with the Authorization header.");
  } else {
    const m = mins(now, i.lastCron.at);
    const level: HealthLevel = m <= 5 ? "ok" : open ? "error" : "warn";
    items.push({ key: "heartbeat", label: "Last scheduler heartbeat", level, value: ago(now, i.lastCron.at), detail: i.lastCron.note });
    if (open && m > 5) actions.push(`The scheduler has not called in ${m} minutes during market hours: check the cron-job.org job and its Authorization header.`);
  }

  // Scan state.
  items.push({ key: "scans", label: "Scheduled scans", level: i.run.state === "running" ? "ok" : "warn", value: i.run.state === "running" ? `Running · next ${i.nextScan}` : i.run.label });
  if (i.run.state === "stopped") actions.push("Scans are stopped: press Start on Alerts & setup to resume scheduled research.");
  items.push({ key: "selection", label: "Instruments selected", level: i.selection > 0 ? "ok" : "error", value: `${i.selection} symbol${i.selection === 1 ? "" : "s"} × ${i.styles} style${i.styles === 1 ? "" : "s"}` });
  if (i.selection === 0) actions.push("Choose what to scan (indices, sectors or stocks) on Alerts & setup.");
  if (i.job) items.push({ key: "job", label: "Scan in progress", level: "info", value: `${i.job.done} of ${i.job.total} analysed`, detail: `Started ${ago(now, i.job.startedAt)}` });

  // Last completed scan and its research tiers.
  let research: HealthReport["research"] = null;
  let rows: ResearchItem[] = [];
  if (i.lastScan) {
    rows = classifyRows(i.lastScan.rows);
    const s = summarizeItems(rows);
    research = { ...s, selected: i.lastScan.total, at: new Date(i.lastScan.at).toISOString(), scheduled: i.lastScan.scheduled };
    items.push({ key: "lastScan", label: "Last completed scan", level: mins(now, i.lastScan.at) <= 60 || !open ? "ok" : "warn", value: `${ago(now, i.lastScan.at)} · ${i.lastScan.scheduled ? "scheduled" : "manual"}`, detail: ist(new Date(i.lastScan.at)) + " IST" });
    if (s.failed && s.failed === i.lastScan.rows.length) actions.push("Every instrument in the last scan failed to load: reconnect your broker (the session expires daily) and run a scan.");
  } else {
    items.push({ key: "lastScan", label: "Last completed scan", level: "warn", value: "None recorded" });
  }

  // Broker connectivity (owner's connections; the agent uses the same session as the Options page).
  const live = i.brokers.filter((b) => b.status === "connected");
  items.push(live.length
    ? { key: "broker", label: "Broker connectivity", level: "ok", value: live.map((b) => b.broker).join(", "), detail: live.map((b) => (b.expiresAt ? `${b.broker} until ${ist(new Date(b.expiresAt))} IST` : b.broker)).join(" · ") }
    : { key: "broker", label: "Broker connectivity", level: "error", value: i.brokers.length ? i.brokers.map((b) => `${b.broker}: ${b.status}`).join(", ") : "No broker connected",
        detail: i.brokers.find((b) => b.lastError)?.lastError ?? "Live option chains and candles come from the owner's broker session." });
  if (!live.length) actions.push("Log in to ICICI Direct or Dhan on the Brokers page (once each trading morning).");

  // Chain retrieval time. The chain response's asOf is set when the app builds it (lib/options/chain.ts), not an
  // exchange quote time, so it shows how recently data was fetched; real market-data freshness stays unknown.
  const times = (i.lastScan?.rows ?? []).map((r) => (r as { asOf?: string | null }).asOf).filter((t): t is string => Boolean(t)).map((t) => Date.parse(t)).filter(Number.isFinite);
  const exchangeNote = "Exchange quote time is not provided, so market-data freshness is unknown. The frozen-spot guard stops alerts when spot prices stop changing between scans.";
  if (times.length) {
    const t = Math.max(...times);
    items.push({ key: "freshness", label: "Market data (last chain retrieval)", level: mins(now, t) <= 20 || !open ? "info" : "warn", value: `Retrieved ${ago(now, t)}`, detail: `${ist(new Date(t))} IST. ${exchangeNote}` });
  } else {
    items.push({ key: "freshness", label: "Market data (last chain retrieval)", level: "warn", value: "Not recorded", detail: `The last scan has no chain retrieval times (failed rows, or a scan from before this report existed). ${exchangeNote}` });
  }

  // AI model availability.
  items.push(i.claudeKey
    ? { key: "ai", label: "AI model", level: i.lastLlmError ? "warn" : "ok", value: i.model, detail: i.lastLlmError ? `Last observed error: ${i.lastLlmError}. Rules-only research continues.` : "Key configured and no Claude error observed in the last scan or position reviews. Rules-only research continues if Claude is unavailable." }
    : { key: "ai", label: "AI model", level: "warn", value: "Not configured", detail: "ANTHROPIC_API_KEY is not set: research is rules-only and conviction is discounted 10%." });

  // Position monitoring, from each position's last SUCCESSFUL check (lastUpdate is written only after a check
  // completes with live data), not from scheduler activity: a recent heartbeat does not mean the checks worked.
  const p = i.positions;
  let mLevel: HealthLevel = "info";
  let mDetail = "Positions are checked on every scheduler call, even when scans are stopped.";
  if (p.open) {
    const unchecked = p.unchecked ?? 0;
    const oldest = p.oldestCheck ? Date.parse(p.oldestCheck) : null;
    const staleMin = oldest === null ? null : mins(now, oldest);
    if (unchecked > 0) {
      mLevel = open ? "error" : "warn";
      mDetail = `${unchecked} open position${unchecked === 1 ? " has" : "s have"} never been checked successfully.`;
    } else if (staleMin !== null && staleMin > 5) {
      mLevel = open ? "error" : "info";
      mDetail = `Oldest successful check ${ago(now, oldest!)}${open ? ": checks are failing or not running" : ""}.`;
    } else {
      mLevel = "ok";
      mDetail = `Every open position checked successfully in the last ${Math.max(1, staleMin ?? 0)} min.`;
    }
    if (mLevel === "error") actions.push("Open positions are not being checked successfully during market hours: check the broker session and the scheduler.");
  }
  items.push({ key: "monitor", label: "Position monitoring", level: mLevel, value: p.open ? `${p.open} open position${p.open === 1 ? "" : "s"}` : "No open positions", detail: mDetail });

  let emptyReason: string | null = null;
  if (!rows.length) {
    emptyReason = !i.flagOn ? "The agents are switched off (TXP_OWNER_PRIVATE_RESEARCH and ACTIONABLE_RECOMMENDATIONS are both off)."
      : !i.lastCron ? "The scheduler has never called the agent, so no scheduled research has run. Run a scan manually or set up the scheduler."
        : i.run.state !== "running" ? `Scheduled scans are ${i.run.state}. Run a scan manually or press Start.`
          : !open ? `The market is closed (${i.session.label.toLowerCase()}); the next scheduled scan is ${i.nextScan}.`
            : "No scan has completed yet today.";
  }
  return { generatedAt: now.toISOString(), items, research, rows, actions, emptyReason };
}
