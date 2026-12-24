/**
 * XI.03 optional XIntelligence overlays on XChart. Pure and client-safe.
 *
 * Rules (from the programme):
 *  - Every overlay is OFF until the owner turns it on; a clean chart shows no agent output at all.
 *  - Preferences are kept per user and per workspace.
 *  - Overlays only READ what the agent already produced. Turning them off (or closing the chart) never stops
 *    research, position monitoring or recommendation generation: the agent runs from the scheduler.
 *  - Nothing is drawn without a real source. Premium levels of an option position are drawn only on that
 *    contract's own chart; on the underlying chart only levels expressed in underlying price (the underlying stop).
 *  - Historical recommendations and their decision history come from the immutable recommendation archive (XI.20,
 *    migration 017); where it is not set up the overlay says so instead of inventing history.
 */

export const OVERLAY_KEYS = [
  "recommendations", "entries", "exits", "stops", "targets", "trailing", "partials", "reversals", "followups",
  "historical", "actual", "simulated", "pnl", "reasoning", "history",
] as const;
export type OverlayKey = (typeof OVERLAY_KEYS)[number];
export type OverlayPrefs = Record<OverlayKey, boolean>;

export type OverlayDef = { key: OverlayKey; label: string; source: string; needsArchive?: boolean };

export const OVERLAYS: OverlayDef[] = [
  { key: "recommendations", label: "XIntelligence recommendations", source: "Last agent scan: qualified ideas (conviction 80+) for this instrument" },
  { key: "entries", label: "Entry markers", source: "Agent positions: entry time and price" },
  { key: "exits", label: "Exit markers", source: "Closed agent positions: exit time and price" },
  { key: "stops", label: "Stop-loss levels", source: "Open positions: current stop (premium on the contract chart; underlying stop on the underlying chart)" },
  { key: "targets", label: "Target levels", source: "Open positions: target 1 and target 2 (contract chart)" },
  { key: "trailing", label: "Trailing stops", source: "Open positions whose stop has moved from the initial stop" },
  { key: "partials", label: "Partial-exit markers", source: "Open positions where target 1 was hit (partial booking)" },
  { key: "reversals", label: "Reversal warnings", source: "Position monitor rule alerts at warning or exit level" },
  { key: "followups", label: "Follow-up recommendations", source: "Position monitor advice (trail, book partial, exit)" },
  { key: "historical", label: "Historical recommendations", source: "Immutable recommendation archive (XI.20): original recommendations on this instrument", needsArchive: true },
  { key: "actual", label: "Recorded positions (actual)", source: "Positions you recorded in the Options Agent (not broker-confirmed fills)" },
  { key: "simulated", label: "Simulated executions", source: "Paper-trading fills for this instrument (needs migration 007)" },
  { key: "pnl", label: "Profit and loss regions", source: "Open positions: entry to last price (contract chart)" },
  { key: "reasoning", label: "AI technical reasoning", source: "Last scan's rule summary and Claude review for this instrument" },
  { key: "history", label: "Recommendation history", source: "Immutable recommendation archive (XI.20): every later decision, by version", needsArchive: true },
];

export const DEFAULT_OVERLAYS: OverlayPrefs = Object.fromEntries(OVERLAY_KEYS.map((k) => [k, false])) as OverlayPrefs;

/** Workspace key: letters, digits, '-', '_', ':' (at most 40). Anything else is the default workspace. */
export const sanitizeWorkspace = (ws: unknown): string => (typeof ws === "string" && /^[A-Za-z0-9_:-]{1,40}$/.test(ws) ? ws : "charts");

/** Only known keys, only `true` turns an overlay on; everything else stays OFF. */
export function sanitizeOverlayPrefs(raw: unknown): OverlayPrefs {
  const out = { ...DEFAULT_OVERLAYS };
  if (raw && typeof raw === "object") for (const k of OVERLAY_KEYS) out[k] = (raw as Record<string, unknown>)[k] === true;
  return out;
}
export const anyOverlayOn = (p: OverlayPrefs) => OVERLAY_KEYS.some((k) => p[k]);

// ---------------------------------------------------------------- inputs

/** What the chart shows: an underlying (index or stock) or one option contract. */
export type ChartRef =
  | { kind: "underlying"; underlying: string }
  | { kind: "contract"; underlying: string; expiry: string; strike: number; right: "CE" | "PE" }
  | { kind: "other" };

export type OverlayPosition = {
  id: number; symbol: string; expiry: string; strike: number; right: "CE" | "PE"; qty: number; status: "OPEN" | "CLOSED";
  entryPrice: number; entryTime: string; stopLoss: number; initialSl: number; target1: number; target2: number;
  underlyingStop: number | null; t1Hit: boolean; lastLtp: number | null; exitPrice: number | null; exitTime: string | null;
  advice: { action: string; alerts: { level: string; code: string; message: string }[] } | null;
};
export type OverlayScanRow = { symbol: string; style: string; summary?: string; /** Claude verdict (TAKE / WAIT / AVOID) or null. */ claude?: string | null; conviction: number | null; ideas?: { contract: unknown; strategies: unknown[] } | null };
export type OverlayFill = { side: string; qty: number; price: number; d: string };

/** An archived recommendation as the overlays need it (lib/agent/archive): the original, and its later decisions. */
export type OverlayArchiveRec = {
  id: number; code: string; createdAt: string; underlying: string; instrument: string; assetClass: string; action: string;
  entry: number | null; stopLoss: number | null; targets: number[]; underlyingStop: number | null; status: string; reason: string;
  events: { version: number; at: string; kind: string; label: string; reason: string; stopLoss: number | null }[];
};
export type OverlayInput = {
  chart: ChartRef; positions: OverlayPosition[]; scan: { at: number; rows: OverlayScanRow[] } | null; fills: OverlayFill[] | null; paperAvailable: boolean;
  /** XI.20 archive: null when migration 017 is not applied. `focus` is the recommendation opened from the archive. */
  archive?: { recs: OverlayArchiveRec[]; focus: number | null } | null;
};

// ---------------------------------------------------------------- output

export type OverlayColor = "up" | "down" | "warn" | "data" | "ai";
export type OverlayMarker = { overlay: OverlayKey; t: number; price: number | null; label: string; /** Short on-chart text; `label` has the detail. */ short: string; color: OverlayColor; shape: "up" | "down" | "dot";
  /** Only the session date is known (no time of day): drawn on daily or coarser charts only, at that session's bar. */
  sessionOnly?: boolean };
export type OverlayLevel = { overlay: OverlayKey; price: number; label: string; short: string; color: OverlayColor; fromT?: number };
export type OverlayRegion = { overlay: OverlayKey; fromT: number; low: number; high: number; color: "up" | "down" };
export type OverlayNote = { overlay: OverlayKey; title: string; text: string };
export type OverlayResult = {
  markers: OverlayMarker[]; levels: OverlayLevel[]; regions: OverlayRegion[]; notes: OverlayNote[];
  /** Overlays that are on but have nothing real to show, with the reason. */
  empty: { overlay: OverlayKey; reason: string }[];
};

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(1) : n.toFixed(2));

function matches(chart: ChartRef, p: OverlayPosition): "contract" | "underlying" | null {
  if (chart.kind === "contract")
    return chart.underlying === p.symbol && chart.expiry === p.expiry && chart.strike === p.strike && chart.right === p.right ? "contract" : null;
  if (chart.kind === "underlying") return chart.underlying === p.symbol ? "underlying" : null;
  return null;
}

/** Builds only the overlays that are ON. With every overlay off the result is empty: a clean chart. */
export function buildOverlays(prefs: OverlayPrefs, i: OverlayInput): OverlayResult {
  const r: OverlayResult = { markers: [], levels: [], regions: [], notes: [], empty: [] };
  if (!anyOverlayOn(prefs)) return r;
  const on = (k: OverlayKey) => prefs[k];
  const counts = new Map<OverlayKey, number>();
  const add = <T extends { overlay: OverlayKey }>(list: T[], x: T) => { list.push(x); counts.set(x.overlay, (counts.get(x.overlay) ?? 0) + 1); };
  const mine = i.positions.map((p) => ({ p, m: matches(i.chart, p) })).filter((x) => x.m) as { p: OverlayPosition; m: "contract" | "underlying" }[];
  const tag = (p: OverlayPosition) => `#${p.id} ${p.strike}${p.right}`;

  for (const { p, m } of mine) {
    const onContract = m === "contract";
    const open = p.status === "OPEN";
    const t0 = sec(p.entryTime);
    if (on("entries") || on("actual"))
      add(r.markers, { overlay: on("entries") ? "entries" : "actual", t: t0, price: onContract ? p.entryPrice : null, label: `Entry ${tag(p)} @ ${fmt(p.entryPrice)}`, short: `Entry #${p.id}`, color: "data", shape: "up" });
    if ((on("exits") || on("actual")) && !open && p.exitTime && p.exitPrice !== null)
      add(r.markers, { overlay: on("exits") ? "exits" : "actual", t: sec(p.exitTime), price: onContract ? p.exitPrice : null, label: `Exit ${tag(p)} @ ${fmt(p.exitPrice)}`, short: `Exit #${p.id}`, color: p.exitPrice >= p.entryPrice ? "up" : "down", shape: "down" });
    if (!open) continue;
    if (on("stops")) {
      if (onContract) add(r.levels, { overlay: "stops", price: p.stopLoss, label: `Stop ${tag(p)} ${fmt(p.stopLoss)}`, short: `SL #${p.id}`, color: "down", fromT: t0 });
      else if (p.underlyingStop !== null) add(r.levels, { overlay: "stops", price: p.underlyingStop, label: `Underlying stop ${tag(p)} ${fmt(p.underlyingStop)}`, short: `U-SL #${p.id}`, color: "down", fromT: t0 });
    }
    if (on("targets") && onContract) {
      add(r.levels, { overlay: "targets", price: p.target1, label: `T1 ${tag(p)} ${fmt(p.target1)}`, short: `T1 #${p.id}`, color: "up", fromT: t0 });
      add(r.levels, { overlay: "targets", price: p.target2, label: `T2 ${tag(p)} ${fmt(p.target2)}`, short: `T2 #${p.id}`, color: "up", fromT: t0 });
    }
    if (on("trailing") && onContract && p.stopLoss !== p.initialSl)
      add(r.levels, { overlay: "trailing", price: p.stopLoss, label: `Trailed stop ${tag(p)} ${fmt(p.initialSl)} → ${fmt(p.stopLoss)}`, short: `Trail #${p.id}`, color: "warn", fromT: t0 });
    if (on("partials") && p.t1Hit)
      add(r.notes, { overlay: "partials", title: `Partial exit ${tag(p)}`, text: "Target 1 was hit; the monitor advised booking part of the position. The time of the hit is not recorded, so no time marker is drawn." });
    if (on("pnl") && onContract && p.lastLtp !== null)
      add(r.regions, { overlay: "pnl", fromT: t0, low: Math.min(p.entryPrice, p.lastLtp), high: Math.max(p.entryPrice, p.lastLtp), color: p.lastLtp >= p.entryPrice ? "up" : "down" });
    const alerts = p.advice?.alerts ?? [];
    if (on("reversals")) for (const a of alerts.filter((x) => x.level === "warn" || x.level === "exit"))
      add(r.notes, { overlay: "reversals", title: `${a.level === "exit" ? "Exit warning" : "Warning"} ${tag(p)}`, text: a.message });
    if (on("followups") && p.advice && p.advice.action !== "HOLD")
      add(r.notes, { overlay: "followups", title: `Follow-up ${tag(p)}`, text: { TRAIL_SL: "Trail the stop", BOOK_PARTIAL: "Book part of the position", EXIT: "Exit the position" }[p.advice.action] ?? p.advice.action });
  }

  const sym = i.chart.kind === "other" ? null : i.chart.underlying;
  const rows = sym && i.scan ? i.scan.rows.filter((x) => x.symbol === sym) : [];
  if (on("recommendations")) for (const row of rows.filter((x) => x.ideas && (x.ideas.contract || x.ideas.strategies.length)))
    add(r.notes, { overlay: "recommendations", title: `Qualified idea (${row.style}, conviction ${row.conviction ?? "n/a"})`, text: `From the scan at ${new Date(i.scan!.at).toISOString().slice(0, 16).replace("T", " ")} UTC. Open the Options Agent for the contract and plan.` });
  if (on("reasoning")) for (const row of rows) {
    const ai = typeof row.claude === "string" && row.claude ? ` Claude verdict: ${row.claude}.` : "";
    if (row.summary || ai) add(r.notes, { overlay: "reasoning", title: `Agent reasoning (${row.style})`, text: `${row.summary ?? ""}${ai}`.trim() });
  }
  if (on("simulated") && i.paperAvailable) for (const f of i.fills ?? [])
    add(r.markers, { overlay: "simulated", sessionOnly: true, t: sec(`${f.d}T00:00:00Z`), price: f.price, label: `Paper ${f.side} ${f.qty} @ ${fmt(f.price)} (${f.d})`, short: `Paper ${f.side === "BUY" ? "B" : "S"}`, color: "ai", shape: f.side === "BUY" ? "up" : "down" });

  // XI.20 archive: original recommendations (historical) and every later decision (history). Prices are drawn only where
  // they belong on this chart: an equity recommendation on its stock chart, an option one on its own contract chart.
  const arch = i.archive;
  if ((on("historical") || on("history")) && arch && sym) {
    const contractKey = i.chart.kind === "contract" ? `OPT:${i.chart.underlying}:${i.chart.expiry}:${i.chart.strike}:${i.chart.right}` : null;
    for (const a of arch.recs.filter((x) => x.underlying === sym)) {
      const priced = a.assetClass === "equity" ? i.chart.kind === "underlying" : contractKey !== null && a.instrument === contractKey;
      const short = `R${a.id}`;
      // The marker carries only what was known when it was made: the current status would leak the future in replay.
      if (on("historical"))
        add(r.markers, { overlay: "historical", t: sec(a.createdAt), price: priced ? a.entry : null, label: `${a.code} ${a.action} ${a.instrument}: original entry ${a.entry === null ? "n/a" : fmt(a.entry)}, SL ${a.stopLoss === null ? "n/a" : fmt(a.stopLoss)}`, short, color: "data", shape: a.action.includes("BEAR") ? "down" : "up" });
      if (on("history")) for (const e of a.events.filter((x) => x.kind !== "ORIGINAL"))
        add(r.markers, {
          overlay: "history", t: sec(e.at), price: priced && e.kind === "TRAIL_SL" ? e.stopLoss : null, label: `${a.code} v${e.version} ${e.label}: ${e.reason}`, short: `${short} v${e.version}`,
          color: e.kind === "EXIT" || e.kind === "POSITION_CLOSED" ? "down" : e.kind === "TRAIL_SL" || e.kind === "CORRECTION" ? "warn" : e.kind === "AI_REVIEW" ? "ai" : e.kind === "HOLD" || e.kind === "PARTIAL_EXIT" ? "up" : "data", shape: "dot",
        });
      if (a.id === arch.focus && on("historical")) {
        const t0 = sec(a.createdAt);
        if (priced) {
          if (a.entry !== null) add(r.levels, { overlay: "historical", price: a.entry, label: `${a.code} original entry ${fmt(a.entry)}`, short: `${short} entry`, color: "data", fromT: t0 });
          if (a.stopLoss !== null) add(r.levels, { overlay: "historical", price: a.stopLoss, label: `${a.code} original stop ${fmt(a.stopLoss)}`, short: `${short} SL`, color: "down", fromT: t0 });
          a.targets.forEach((tg, k) => add(r.levels, { overlay: "historical", price: tg, label: `${a.code} original T${k + 1} ${fmt(tg)}`, short: `${short} T${k + 1}`, color: "up", fromT: t0 }));
        } else if (a.underlyingStop !== null && i.chart.kind === "underlying") {
          add(r.levels, { overlay: "historical", price: a.underlyingStop, label: `${a.code} original underlying stop ${fmt(a.underlyingStop)}`, short: `${short} U-SL`, color: "down", fromT: t0 });
        }
        add(r.notes, { overlay: "historical", title: `Opened from the archive: ${a.code} (${a.status})`, text: `${a.action} ${a.instrument}. ${a.reason}${priced ? "" : " Premium levels are drawn only on the contract's own chart."}` });
      }
    }
  }

  for (const def of OVERLAYS) {
    if (!on(def.key) || counts.get(def.key)) continue;
    const reason = def.needsArchive
      ? (arch ? (i.chart.kind === "other" ? "This chart is not an instrument the agents research." : "No archived recommendations for this instrument.") : "The recommendation archive (migration 017) is not set up on this database.")
      : def.key === "simulated" && !i.paperAvailable ? "Paper trading storage (migration 007) is not available on this deployment."
      : i.chart.kind === "other" ? "This chart is not an option underlying or contract the agent trades."
      : (def.key === "targets" || def.key === "trailing" || def.key === "pnl") && i.chart.kind === "underlying" ? "Premium levels are drawn only on the option contract's own chart."
      : def.key === "recommendations" || def.key === "reasoning" ? (i.scan ? "The last scan has nothing for this instrument." : "No scan has completed yet.")
      : "Nothing recorded for this instrument.";
    r.empty.push({ overlay: def.key, reason });
  }
  return r;
}

/**
 * What may be drawn during historical replay with the cursor's bar ending at `cutoff` (seconds): only archived
 * recommendations and decisions already recorded by then (they carry their own timestamps). Live positions, the last
 * scan and notes describe the present, so they stay hidden — nothing after the cursor is shown.
 */
export function cutForReplay(r: OverlayResult, cutoff: number): OverlayResult {
  const arch = (k: OverlayKey) => k === "historical" || k === "history";
  return {
    markers: r.markers.filter((m) => arch(m.overlay) && m.t < cutoff),
    levels: r.levels.filter((l) => arch(l.overlay) && l.fromT !== undefined && l.fromT < cutoff),
    regions: [], notes: [], empty: [],
  };
}

/**
 * Replay cursor for a recommendation made at `at` (seconds): the last bar that had fully closed by then, so the chart
 * opens on what the agent could see (a daily bar of the research day itself is still forming). -1 when none.
 */
export function replayCursorAt(times: number[], at: number, tf: string): number {
  let c = -1;
  for (let i = 0; i < times.length; i++) {
    if (barEndAt(times, i, tf) <= at) c = i;
    else break;
  }
  return c;
}

/** Parses the chart terminal's symbol for an underlying chart (NSEIDX:/BSEIDX:/NSE:), given the index map. */
const IST = 19_800; // seconds east of UTC

/**
 * End (exclusive, seconds) of the last loaded bar. Weekly and monthly candles end at the next calendar week or month
 * in IST (their timestamps are the first trading session, so gaps vary with holidays and month lengths); other
 * timeframes end one typical bar later.
 */
export function lastBarEnd(times: number[], tf: string): number {
  return barEndAt(times, times.length - 1, tf);
}

const TF_SECONDS: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "10m": 600, "15m": 900, "30m": 1800, "1h": 3_600, "2h": 7_200, "4h": 14_400, "1D": 86_400 };

/**
 * End (exclusive, seconds) of bar `i`: its own close, never the next bar's start, so a gap (overnight, weekend,
 * holiday) is not counted as part of the bar. Weekly and monthly bars end at the next IST calendar week or month.
 */
export function barEndAt(times: number[], i: number, tf: string): number {
  const t = times[i];
  const next = i + 1 < times.length ? times[i + 1] : Infinity;
  const d = new Date((t + IST) * 1000); // IST wall clock, read with UTC getters
  if (tf === "1M") return Math.min(next, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000 - IST);
  if (tf === "1W") {
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return Math.min(next, monday / 1000 + 7 * 86_400 - IST);
  }
  return Math.min(next, t + (TF_SECONDS[tf] ?? barStep(times)));
}

/** Index of the bar whose interval contains `t` (seconds), or -1; `end` is where the last loaded bar ends. */
export function barIndexFor(times: number[], t: number, end: number): number {
  if (!times.length || t < times[0] || t >= end) return -1;
  let lo = 0, hi = times.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Typical bar length in seconds (the median gap), so weekends and holidays do not distort it. */
export function barStep(times: number[]): number {
  if (times.length < 2) return 86_400;
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 86_400;
}

export function underlyingOfChart(symbol: string, indexToUnderlying: Record<string, string>): string | null {
  const m = /^(NSEIDX|BSEIDX|NSE):(.{1,40})$/.exec(symbol);
  if (!m) return null;
  return m[1] === "NSE" ? m[2].toUpperCase() : indexToUnderlying[m[2]] ?? null;
}
