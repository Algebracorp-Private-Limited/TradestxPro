import "server-only";
import { db } from "../../db";
import { lastEodCloses } from "../market-data/data.ts";
import { agentGate } from "../../agent/owner-gate.ts";
import { ownerUserId } from "../../agent/store";
import { archiveReady, listArchive, type ArchiveEntry } from "../../agent/archive/store";
import { istDay, parseFilter, recCode } from "../../agent/archive/model";
import { RESTRICTED_NOTICE } from "../present";
import { marketBrief } from "./market-server";
import { technicalResearch } from "./mtf-server";
import { optionsIntelligence } from "./options-server";
import { xstrategyWorkspace } from "./xstrategy-server";
import { loadRiskConfig, portfolioState } from "./xrisk-server";
import { monitorState } from "./monitor-server";
import { workerHealth } from "./monitor-schedule";
import { filterRows, rowLinks, toRow, type Row } from "./opportunity-centre";
import { EXAMPLES, EXECUTION_REFUSAL, parseIntent, type Intent, type Ref } from "./chat-intents";

/** One chat answer. Every line is taken from an engine or the archive; `sources` names them. */
export type ChatAnswer = {
  intent: Intent["kind"]; lines: string[]; table: { head: string[]; rows: ChatCell[][] } | null;
  links: { label: string; href: string }[]; sources: string[]; notices: string[]; generatedAt: string;
};

const INDEX_SERIES: Record<string, string> = { NIFTY: "NSEIDX:NIFTY 50", BANKNIFTY: "NSEIDX:NIFTY BANK", FINNIFTY: "NSEIDX:NIFTY FINANCIAL SERVICES", MIDCPNIFTY: "NSEIDX:NIFTY MIDCAP SELECT" };
const isCrypto = (s: string) => /^(BTC|ETH|SOL|XRP)USD$/.test(s);
export const seriesOf = (s: string) => INDEX_SERIES[s] ?? (isCrypto(s) ? `DELTA:${s}` : `NSE:${s}`);
const num = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: d }));
const inr = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `₹${Math.round(v).toLocaleString("en-IN")}`);
const ist = (s: string) => new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/** A table cell: a value, or a link the chat renders as one (only to the app's own pages). */
export type ChatCell = string | number | null | { label: string; href: string };

const base = (intent: Intent["kind"], now: Date): ChatAnswer => ({ intent, lines: [], table: null, links: [], sources: [], notices: [], generatedAt: now.toISOString() });

async function entries(acct: number, now: Date): Promise<{ list: ArchiveEntry[]; ready: boolean }> {
  const sql = await db();
  const ready = await archiveReady(sql).catch(() => false);
  if (!ready) return { list: [], ready };
  const today = istDay(now), from = istDay(new Date(now.getTime() - 60 * 86_400_000));
  return { list: await listArchive(sql, acct, { ...parseFilter({}, today), from, to: today }, 500).catch(() => []), ready };
}

function find(list: ArchiveEntry[], ref: Ref): ArchiveEntry | null {
  if (ref.code) { const id = Number(ref.code.split("-")[1]); return list.find((e) => e.rec.id === id) ?? null; }
  if (ref.symbol) return list.find((e) => e.rec.underlying.toUpperCase() === ref.symbol) ?? null; // newest first
  return list[0] ?? null;
}

const levels = (r: Row, actionable: boolean) => (actionable ? [r.entry, r.stop, r.t1, r.t2].map((v) => num(v)) : ["restricted", "restricted", "restricted", "restricted"]);

/** Answer one question for the owner. `userId` is the signed-in owner; research runs on the owner account. */
export async function chat(userId: number, question: string, now = new Date()): Promise<ChatAnswer> {
  const intent = parseIntent(question.slice(0, 500));
  const a = base(intent.kind, now);
  const g = agentGate();
  const acct = (await ownerUserId().catch(() => null))?.id ?? userId;
  if (!g.actionable) a.notices.push(RESTRICTED_NOTICE);

  switch (intent.kind) {
    case "execution":
      a.lines.push(...EXECUTION_REFUSAL);
      a.links.push({ label: "Paper Trading", href: "/ai-intelligence/paper" }, { label: "Opportunity Centre", href: "/agent/xintelligence/centre" });
      return a;
    case "help":
      a.lines.push("I answer from the agents' recorded research, the live monitor and the platform's engines. I do not guess, and I cannot place orders. Try:");
      a.lines.push(...EXAMPLES.map((e) => `• ${e}`));
      return a;
    case "recommendations": {
      const { list, ready } = await entries(acct, now);
      a.sources.push("Recommendation archive (XI.20)", "XI.18 monitor");
      if (!ready) {
        a.lines.push("There are no recorded recommendations yet: this database does not have the recommendation archive (migrations 017 and 019 are not applied), so nothing the agents find can be saved or listed.");
        a.lines.push("The owner applies them from Admin → Database (review the plan, then apply with its token). The agents then record their setups each session once the scheduler runs (CRON_SECRET).");
        a.lines.push("Meanwhile, Market scan runs the equity engine on demand and shows today's setups directly.");
        a.links.push({ label: "Admin → Database", href: "/admin/database" }, { label: "Market scan", href: "/ai-intelligence/market-scan" });
        return a;
      }
      const mon = await monitorState(acct).catch(() => null);
      const day = intent.day === "today" ? istDay(now) : istDay(new Date(now.getTime() - 86_400_000));
      const todays = list.filter((e) => e.rec.researchDate === day);
      // Current price: the monitor's last read, else the last stored end-of-day close (stocks only; nothing substituted).
      const lastClose = await lastEodCloses(await db(), todays.filter((e) => e.rec.assetClass === "equity").map((e) => e.rec.underlying)).catch(() => new Map<string, number>());
      let rows = todays.map((e) => {
        const ref = [...e.events].reverse().find((x) => x.positionRef)?.positionRef ?? null;
        const d = ref && mon ? mon.decisions[ref] : undefined;
        const key = e.rec.assetClass === "equity" ? e.rec.underlying : e.rec.assetClass === "crypto" ? `DELTA:${e.rec.instrument.replace(/^DELTA:/, "")}` : null;
        const dec = d ?? (mon ? mon.decisions[`rec:${e.rec.id}`] : undefined);
        return toRow(e, dec ? { action: dec.action, severity: dec.severity, at: dec.at, reasons: dec.reasons } : null, (key ? mon?.evidence[key]?.price?.value ?? null : null) ?? (e.rec.assetClass === "equity" ? lastClose.get(e.rec.underlying) ?? null : null));
      });
      rows = filterRows(rows, { section: "overview", asset: intent.asset ?? "all", horizon: null }, day);
      if (intent.direction) rows = rows.filter((r) => r.direction === intent.direction);
      if (intent.awaiting) rows = rows.filter((r) => r.status === "open");
      const what = [intent.direction, intent.asset, intent.awaiting ? "awaiting confirmation" : null].filter(Boolean).join(" ");
      a.lines.push(rows.length ? `${rows.length} ${what ? `${what} ` : ""}recommendation${rows.length === 1 ? "" : "s"} recorded for ${day}.` : `No ${what ? `${what} ` : ""}recommendations were recorded for ${day}. That is a recorded result, not a gap: the agents only record setups that qualified.`);
      if (rows.length) a.table = {
        head: ["ID", "Instrument", "Asset", "Horizon", "Original", "Current", "Price", "Entry", "SL", "T1", "T2", "Conviction / evidence", "Explanation", "Chart"],
        rows: rows.map((r) => {
          const links = rowLinks(r);
          return [r.code, r.underlying, r.asset, r.horizon, r.originalAction, r.currentAction, r.currentPrice === null ? null : num(r.currentPrice), ...levels(r, g.actionable),
            r.conviction ?? (r.evidence ? `${r.evidence.for} for · ${r.evidence.against} against` : null),
            { label: "Full explanation", href: `/agent/archive?instrument=${encodeURIComponent(r.underlying)}&date=${r.researchDate}&rec=${r.id}#rec-${r.id}` },
            { label: "Chart", href: links.find((l) => l.id === "chart")!.href }];
        }),
      };
      a.links.push({ label: "Opportunity Centre", href: `/agent/xintelligence/centre?section=${intent.day === "today" ? "today" : "archive"}` }, { label: "Archive for that day", href: `/agent/archive?date=${day}` });
      return a;
    }
    case "explain": case "changes": case "outcome": {
      const { list, ready } = await entries(acct, now);
      a.sources.push("Recommendation archive (XI.20)");
      if (!ready) { a.lines.push("The recommendation archive is not set up on this database (migrations 017 and 019 are not applied; the owner applies them from Admin → Database)."); a.links.push({ label: "Admin → Database", href: "/admin/database" }); return a; }
      const e = find(list, intent.ref);
      if (!e) { a.lines.push(`I found no recorded recommendation${intent.ref.code ? ` ${intent.ref.code}` : intent.ref.symbol ? ` for ${intent.ref.symbol}` : ""} in the last 60 days. Name one by its ID (for example R20261224-3) or its instrument.`); return a; }
      const code = recCode(e.rec.id, e.rec.researchDate);
      const row = toRow(e, null, null);
      if (intent.kind === "explain") {
        a.lines.push(`${code}: ${e.rec.action} ${e.rec.instrument} (${e.rec.strategy}, ${e.rec.horizon}), recorded ${ist(e.rec.createdAt)} by the ${e.rec.agent} agent with conviction ${e.rec.conviction ?? "—"}.`);
        a.lines.push(`Recorded reason: ${e.rec.reason || "none recorded"}`);
        if (e.rec.aiModel) a.lines.push(`AI review at the time: ${e.rec.aiProvider ?? ""} ${e.rec.aiModel}.`);
      } else if (intent.kind === "changes") {
        const later = e.events.filter((x) => x.kind !== "ORIGINAL");
        const pick = intent.focus === "exit" ? later.filter((x) => /EXIT|CLOSED/.test(x.kind)) : later;
        const mon = await monitorState(acct).catch(() => null);
        const ref = [...e.events].reverse().find((x) => x.positionRef)?.positionRef;
        const dec = ref && mon ? mon.decisions[ref] : undefined;
        a.sources.push("XI.18 monitor");
        a.lines.push(`${code} was recorded as ${e.rec.action}; it is now ${row.currentAction}. The original is never overwritten.`);
        if (!pick.length && !dec) a.lines.push(intent.focus === "exit" ? "No exit has been recorded or suggested for it." : "It has no follow-up events: the recommendation has not changed.");
        for (const x of pick) a.lines.push(`• ${ist(x.at)} ${x.kind.replaceAll("_", " ")}: ${x.reason || "no reason recorded"}`);
        if (dec) {
          a.lines.push(`Monitor now: ${dec.action}${dec.severity ? ` (${dec.severity})` : ""}.`);
          for (const r of dec.reasons) a.lines.push(`• ${r}`);
          if (intent.focus === "reversal" && dec.severity === null) a.lines.push("The monitor has not recorded a reversal for it.");
        }
      } else {
        a.lines.push(`${code} original: ${e.rec.action} ${e.rec.instrument} at ${g.actionable ? num(e.rec.entry) : "restricted"}; stop ${g.actionable ? num(e.rec.stopLoss) : "restricted"}; targets ${g.actionable ? e.rec.targets.map((t) => num(t)).join(" / ") || "—" : "restricted"}.`);
        a.lines.push(`Final: ${row.currentAction}; status ${e.d.status}; outcome ${e.d.outcome ?? "not closed"}${e.d.pnlPct !== null && e.d.pnlPct !== undefined ? ` (${num(e.d.pnlPct)}%)` : ""}. Follow-ups: ${row.followUps}.`);
        if (e.d.status === "not_triggered" || e.d.status === "expired") a.lines.push("The entry never triggered, so it is not counted as a trade.");
      }
      a.links.push(...rowLinks(row).filter((l) => ["history", "chart", "research"].includes(l.id)));
      return a;
    }
    case "greeks": {
      const sym = intent.symbol ?? "NIFTY";
      const b = await optionsIntelligence(acct, sym, "positional", now);
      a.sources.push("Options intelligence (XI.10)");
      if ("error" in b) { a.lines.push(b.error); return a; }
      if (!b.selected) { a.lines.push(`No option contract qualified for ${sym} right now, so there are no Greeks to explain. ${b.verification.blocking.join(" ")}`.trim()); return a; }
      const c = b.selected.candidate as unknown as { strike: number; expiry: string; lot?: number };
      a.lines.push(`Greeks for the selected ${sym} ${c.strike} ${b.selected.right} ${c.expiry} contract (spot ${num(b.spot)}, chain ${b.chainSource ?? "—"}${b.chainTime ? ` at ${b.chainTime}` : ""}). Per lot is in rupees.`);
      a.table = { head: ["Greek", "Per unit", "Per lot", "Meaning"], rows: b.greeks.map((r) => [r.greek, num(r.perUnit, 4), r.perLot === null ? "—" : `${num(r.perLot)} ${r.unit}`, r.meaning]) };
      a.links.push({ label: "Options intelligence", href: `/agent/xintelligence/options?symbol=${encodeURIComponent(sym)}` });
      return a;
    }
    case "chart": {
      const sym = intent.symbol;
      if (!sym) { a.lines.push("Which instrument? For example: Open RELIANCE in XChart."); return a; }
      a.lines.push(`Opening ${sym} in XChart. Agent recommendations show there only if you turn on SHOW AGENT RECOMMENDATIONS ON XCHART.`);
      a.links.push({ label: `${sym} in XChart`, href: `/charts?symbol=${encodeURIComponent(seriesOf(sym))}&tf=1D` });
      return a;
    }
    case "indicators": {
      const sym = intent.symbol ?? "NIFTY";
      const assetClass = INDEX_SERIES[sym] ? "index" : isCrypto(sym) ? "crypto" : "equity";
      const t = await technicalResearch(acct, { symbol: sym, assetClass }, "swing", now);
      a.sources.push("Multi-timeframe technical intelligence (XI.06)");
      a.lines.push(`${sym} swing profile: ${t.qualification.summary}`);
      a.table = { head: ["Evidence group", "Timeframe", "Lean", "Note"], rows: t.votes.map((v) => [v.label, v.tf, v.lean ?? "—", v.note]) };
      if (t.qualification.unmet.length) a.lines.push(`Not yet met: ${t.qualification.unmet.join(" ")}`);
      a.links.push({ label: "Full technical research", href: `/agent/xintelligence/technical?symbol=${encodeURIComponent(sym)}&horizon=swing` });
      return a;
    }
    case "strategies": {
      const sym = intent.symbol ?? "NIFTY";
      const ids = ["ema-cross", "donchian-breakout", "bb-mean-reversion", "supertrend-trail"];
      const w = await xstrategyWorkspace(acct, seriesOf(sym), "1D", intent.backtest ? ids.slice(0, 2) : ids, {}, now);
      a.sources.push("XStrategy (XI.16), same engine as the XChart strategy tester");
      if (w.unavailable) { a.lines.push(`No bars for ${sym}: ${w.unavailable}`); return a; }
      a.lines.push(`${intent.backtest ? "Backtest" : "Comparison"} on ${w.bars} completed daily bars of ${sym}, with costs and slippage. Out-of-sample and walk-forward results are the ones to judge by; these are observed results, not forecasts.`);
      a.table = { head: ["Strategy", "Trades", "Net %", "OOS net %", "Max DD %", "Profit factor", "Overfitting (PBO)"], rows: w.results.map((r) => r.status === "ok" ? [r.name, r.full.trades, r.full.totalReturnPct, r.outOfSample.totalReturnPct, r.full.maxDrawdownPct, r.full.profitFactor, r.walkForward?.pbo ?? null] : [r.name, null, null, null, null, null, r.reason]) };
      a.links.push({ label: "Open in XStrategy", href: `/agent/xintelligence/strategy?series=${encodeURIComponent(seriesOf(sym))}&tf=1D&${ids.map((i) => `s=${i}`).join("&")}` });
      return a;
    }
    case "portfolio": {
      const [pf, cfg] = await Promise.all([portfolioState(acct, now), loadRiskConfig(acct)]);
      a.sources.push("XRisk (XI.17)", ...pf.sources);
      const exposure = pf.holdings.reduce((s, h) => s + h.notional, 0), atStop = pf.holdings.reduce((s, h) => s + (h.riskAtStop ?? 0), 0);
      a.lines.push(pf.holdings.length ? `${pf.holdings.length} open holding${pf.holdings.length === 1 ? "" : "s"}: exposure ${inr(exposure)} (${num((exposure / cfg.config.capital) * 100)}% of ${inr(cfg.config.capital)} capital), loss at stops ${inr(atStop)}.` : "No open positions are recorded, so there is no portfolio risk to report.");
      a.lines.push(`Realised today ${inr(pf.realisedToday)} against a daily limit of ${inr(cfg.config.dailyLossLimit)}; this week ${inr(pf.realisedWeek)} against ${inr(cfg.config.weeklyLossLimit)}.${cfg.saved ? "" : " (Default risk budget: not yet saved.)"}`);
      if (pf.holdings.length) a.table = { head: ["Instrument", "Notional", "Risk at stop", "Sector"], rows: pf.holdings.map((h) => [h.instrument, inr(h.notional), inr(h.riskAtStop), h.sector]) };
      const corr = Object.entries(pf.correlations).filter(([, v]) => v !== null && Math.abs(v) >= cfg.config.maxCorrelation);
      if (corr.length) a.lines.push(`High correlations: ${corr.map(([k, v]) => `${k} ${num(v)}`).join(", ")}.`);
      a.links.push({ label: "XRisk", href: "/agent/xintelligence/xrisk" });
      return a;
    }
    case "market": {
      const b = await marketBrief(acct, now);
      a.sources.push("Market intelligence (XI.05)");
      a.lines.push(b.classification ? `As of ${b.asOf ?? "—"}: ${b.classification.engineLabel}. ${b.classification.basis}` : `The market could not be classified: missing ${b.classificationMissing.join(", ")}.`);
      a.lines.push(`India VIX ${num(b.volatility.vix)}${b.volatility.vixPercentile !== null ? ` (percentile ${num(b.volatility.vixPercentile, 0)})` : ""}; realised volatility ${num(b.volatility.realisedVol)}%.`);
      if (b.breadth) a.lines.push(`Breadth ${b.breadth.asOf}: ${b.breadth.advances} advances, ${b.breadth.declines} declines; ${num(b.breadth.aboveEma50Pct)}% above the 50-day EMA.`);
      if (b.sectors.strongest.length) a.lines.push(`Strongest sectors: ${b.sectors.strongest.slice(0, 3).map((s) => s.sector).join(", ")}. Weakest: ${b.sectors.weakest.slice(0, 3).map((s) => s.sector).join(", ")}.`);
      if (b.verification.blocking.length) a.notices.push(...b.verification.blocking);
      a.links.push({ label: "Market intelligence", href: "/agent/xintelligence/market" });
      return a;
    }
    case "monitoring": {
      const m = await monitorState(acct).catch(() => null);
      a.sources.push("XI.18 monitor");
      const h = workerHealth(m?.beat ?? null, now);
      a.lines.push(`Monitor worker: ${h.label.replace(/\.$/, "")}.`);
      const ds = Object.values(m?.decisions ?? {});
      a.lines.push(ds.length ? `${ds.length} open item${ds.length === 1 ? "" : "s"} monitored.` : "No open positions are monitored right now.");
      if (ds.length) a.table = { head: ["Item", "Action", "Level", "Reason"], rows: ds.map((d) => [d.label, d.action, d.severity, d.reasons[0] ?? ""]) };
      a.links.push({ label: "Monitoring", href: "/agent/xintelligence/monitor" });
      return a;
    }
  }
}
