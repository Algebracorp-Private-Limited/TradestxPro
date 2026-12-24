import { json } from "@/lib/api";
import { db } from "@/lib/db";
import { adminHandler } from "@/lib/agent/http";
import { getSettings, listPositionsForSymbol, ownerUserId, saveChartOverlays } from "@/lib/agent/store";
import { paperAvailable } from "@/lib/intelligence/paper/store";
import { UNDERLYING_INDEX } from "@/lib/options/underlyings";
import { archiveReady, chronology, recsForUnderlying } from "@/lib/agent/archive/store";
import { EVENT_LABEL, STATUS_LABEL, recCode } from "@/lib/agent/archive/model";
import {
  OVERLAYS, buildOverlays, sanitizeOverlayPrefs, sanitizeWorkspace, underlyingOfChart,
  type ChartRef, type OverlayArchiveRec, type OverlayFill, type OverlayPosition, type OverlayScanRow,
} from "@/lib/xchart-pro/xintel-overlays";

// XI.03 XChart overlays. Owner-only (admin + ACTIONABLE_RECOMMENDATIONS, like every agent API) and read-only over
// what the agent already produced: this route never starts a scan, a monitor tick or a Claude call.

const INDEX_TO_UNDERLYING = Object.fromEntries(Object.entries(UNDERLYING_INDEX).map(([u, idx]) => [idx, u]));

async function chartRef(symbol: string): Promise<ChartRef> {
  const u = underlyingOfChart(symbol, INDEX_TO_UNDERLYING);
  if (u) return { kind: "underlying", underlying: u };
  const m = /^(NFO|BFO):([A-Za-z0-9_-]{1,40})$/.exec(symbol);
  if (!m) return { kind: "other" };
  const sql = await db();
  const [c] = await sql<{ underlying: string; expiry: string; strike: string | null; option_type: string | null }[]>`
    SELECT underlying, expiry::text AS expiry, strike::text AS strike, option_type FROM derivative_contracts WHERE exchange = ${m[1]} AND token = ${m[2]}`;
  if (!c || !c.strike || (c.option_type !== "CE" && c.option_type !== "PE")) return { kind: "other" };
  return { kind: "contract", underlying: c.underlying, expiry: c.expiry, strike: Number(c.strike), right: c.option_type };
}

/** Scheduled scans and positions belong to the agent owner; the overlays show that account's output. */
async function account(userId: number) {
  const owner = await ownerUserId().catch(() => null);
  return owner?.id ?? userId;
}

export const GET = adminHandler(async ({ req, user }) => {
  const url = new URL(req.url);
  const ws = sanitizeWorkspace(url.searchParams.get("ws"));
  const symbol = (url.searchParams.get("symbol") ?? "").slice(0, 60);
  // Display preferences belong to the signed-in admin; the records shown are the agent owner's (scheduled scans
  // and positions run for the owner).
  const acct = await account(user.id);
  const mineSettings = await getSettings(user.id);
  const prefs = sanitizeOverlayPrefs(mineSettings.state.chartOverlays?.[ws]);
  const s = acct === user.id ? mineSettings : await getSettings(acct);
  const base = { ok: true as const, ws, prefs, overlays: OVERLAYS };
  if (!Object.values(prefs).some(Boolean) || !symbol) return json({ ...base, result: null });
  const chart = await chartRef(symbol);
  const positions = chart.kind === "other" ? [] : await listPositionsForSymbol(acct, chart.underlying);
  const last = s.state.lastScanResult;
  let fills: OverlayFill[] | null = null;
  const sql = await db();
  const paper = prefs.simulated ? await paperAvailable(sql).catch(() => false) : false;
  if (paper) {
    const key = chart.kind === "contract" ? `OPT:${chart.underlying}:${chart.expiry}:${chart.strike}:${chart.right}` : /^NSE:/.test(symbol) ? symbol.toUpperCase() : null;
    if (key) fills = (await sql<{ side: string; qty: number; price: number; d: string }[]>`
      SELECT side, qty, price, d::text AS d FROM paper_fills WHERE user_id = ${acct} AND instrument = ${key} AND kind = 'TRADE' ORDER BY d DESC, id DESC LIMIT 100`).map((f) => ({ ...f, price: Number(f.price) }));
  }
  // XI.20: archived recommendations on this instrument, when the archive overlays are on and migration 017 is applied.
  let archive: { recs: OverlayArchiveRec[]; focus: number | null } | null = null;
  if ((prefs.historical || prefs.history) && chart.kind !== "other" && (await archiveReady(sql).catch(() => false))) {
    const focusRaw = Number(url.searchParams.get("rec"));
    const focus = Number.isInteger(focusRaw) && focusRaw > 0 ? focusRaw : null;
    const recent = await recsForUnderlying(sql, acct, chart.underlying, 100);
    // The recommendation opened from the archive may be older than the recent history: fetch it on its own.
    if (focus !== null && !recent.some((x) => x.rec.id === focus)) {
      const one = await chronology(sql, acct, focus);
      if (one && one.rec.underlying === chart.underlying) recent.push(one);
    }
    const recs = recent.map(({ rec, events, d }) => ({
      id: rec.id, code: recCode(rec.id, rec.researchDate), createdAt: rec.createdAt, underlying: rec.underlying, instrument: rec.instrument,
      assetClass: rec.assetClass, action: rec.action, entry: rec.entry, stopLoss: rec.stopLoss, targets: rec.targets, underlyingStop: rec.underlyingStop,
      status: STATUS_LABEL[d.status], reason: rec.reason,
      events: events.map((e) => ({ version: e.version, at: e.at, kind: e.kind, label: EVENT_LABEL[e.kind], reason: e.reason, stopLoss: e.newLevels?.stopLoss ?? null })),
    }));
    archive = { recs, focus };
  }
  const result = buildOverlays(prefs, {
    chart,
    positions: positions as unknown as OverlayPosition[],
    scan: last ? { at: last.at, rows: last.rows as OverlayScanRow[] } : null,
    fills,
    paperAvailable: paper,
    archive,
  });
  return json({ ...base, chart, result });
});

export const PUT = adminHandler(async ({ body, user }) => {
  const b = (body ?? {}) as { ws?: unknown; prefs?: unknown };
  const ws = sanitizeWorkspace(b.ws);
  const prefs = sanitizeOverlayPrefs(b.prefs);
  await saveChartOverlays(user.id, ws, prefs);
  return json({ ok: true, ws, prefs });
});
