import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { isEnabled } from "@/lib/flags";
import { CONTROL_ACTIONS, MODES, SECTIONS, STEP_NAMES, modeAvailable, TERMINAL } from "@/lib/xalgo/core";
import { BROKERS, capabilities, type Capability } from "@/lib/xalgo/broker";
import { auditTrail, listOrders, loadState, orderStoreReady } from "@/lib/xalgo/server";
import { DHAN_READ_ONLY } from "@/lib/xalgo/dhan-readonly";
import { accountSummary, paperAvailable } from "@/lib/intelligence/paper/store";
import { portfolioState } from "@/lib/intelligence/xi/xrisk-server";
import { STRATEGIES } from "@/lib/xchart-pro/strategy/registry";
import { AlgorithmForm, AuthoriseButton, BrokerSync, EmergencyControls, ManualSignal, RiskConfigForm } from "@/components/agent/xalgo-actions";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "XAlgo control centre", robots: { index: false, follow: false } } : {};
}

type SectionId = (typeof SECTIONS)[number][0];

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const inr = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `₹${Math.round(x).toLocaleString("en-IN")}`);
const STATE_TONE: Record<string, string> = { FILLED: "text-up", REJECTED: "text-down", BLOCKED: "text-down", CANCELLED: "text-soft", EXPIRED: "text-soft", UNKNOWN: "text-amber-700", AWAITING_APPROVAL: "text-purple-700", PARTIALLY_FILLED: "text-sky-700", ACKNOWLEDGED: "text-sky-700" };
const CAP_TONE: Record<string, string> = { implemented: "bg-emerald-500/10 text-emerald-800", "read-only implemented": "bg-sky-500/10 text-sky-800", "not implemented": "bg-slate-500/10 text-soft", disabled: "bg-red-500/10 text-red-700" };
const CAPS: Capability[] = ["authentication", "connectivity", "funds", "margin", "holdings", "positions", "quotes", "order_book", "place", "modify", "cancel"];

/** XI.23 XAlgo control centre (owner only). Research, paper and assisted modes; live execution is disabled. */
export default async function XAlgoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const raw = Array.isArray(sp.section) ? sp.section[0] : sp.section;
  const section: SectionId = SECTIONS.some(([k]) => k === raw) ? (raw as SectionId) : "overview";
  const ownerId = (await ownerUserId().catch(() => null))?.id ?? user!.id;
  const sql = await db();
  const [st, orders, ready, paperOk] = await Promise.all([loadState(ownerId), listOrders(ownerId), orderStoreReady(sql), paperAvailable(sql).catch(() => false)]);
  const paper = paperOk && ["overview", "paper", "positions", "portfolio", "performance"].includes(section) ? await accountSummary(sql, ownerId).catch(() => null) : null;
  const pf = ["positions", "portfolio", "capital"].includes(section) ? await portfolioState(ownerId).catch(() => null) : null;
  const trail = ["audit", "emergency", "overview"].includes(section) ? await auditTrail(100) : [];
  const c = st.controls, cfg = st.config;
  const open = orders.filter((o) => !TERMINAL.has(o.state));
  const live = isEnabled("LIVE_EXECUTION");

  return (
    <div className="space-y-4" data-testid="xalgo">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">XAlgo control centre</h1>
        <p className="text-sm text-muted">Private to the platform owner. Research, paper and assisted modes only. The AI never calls a broker&apos;s order API; every order passes the nine-step workflow, and nothing reaches a live broker in this release.</p>
      </header>
      <div className="flex flex-wrap gap-2 text-[11px]" data-testid="xalgo-status">
        <span className="rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-medium text-red-700">Live execution: DISABLED{live ? " (flag ignored)" : ""}</span>
        <span className={`rounded-full border px-2 py-0.5 ${c.algosPaused ? "border-red-500/40 bg-red-500/10 text-red-700" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800"}`}>Algorithms {c.algosPaused ? "paused" : "running"}</span>
        <span className={`rounded-full border px-2 py-0.5 ${c.newOrdersBlocked ? "border-red-500/40 bg-red-500/10 text-red-700" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800"}`}>New orders {c.newOrdersBlocked ? "blocked" : "allowed"}</span>
        <span className={`rounded-full border px-2 py-0.5 ${c.exposureBlocked ? "border-red-500/40 bg-red-500/10 text-red-700" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800"}`}>Exposure {c.exposureBlocked ? "blocked" : "allowed"}</span>
        <span className={`rounded-full border px-2 py-0.5 ${ready ? "border-sky-500/40 bg-sky-500/10 text-sky-800" : "border-amber-500/40 bg-amber-500/10 text-amber-700"}`}>Order store {ready ? "ready" : "not set up (migration 018)"}</span>
      </div>
      <nav className="flex flex-wrap gap-1 text-[11px]" aria-label="XAlgo sections">
        {SECTIONS.map(([k, label]) => <Link key={k} href={`?section=${k}`} className={`rounded border px-2 py-0.5 ${k === section ? "border-purple-600 bg-purple-600 text-white" : "border-line text-soft"}`}>{label}</Link>)}
      </nav>

      {section === "overview" && (
        <section className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[["Algorithms", st.algorithms.length, "text-purple-700"], ["Open orders", open.length, "text-sky-700"], ["Orders recorded", orders.length, "text-indigo-700"], ["Awaiting approval", orders.filter((o) => o.state === "AWAITING_APPROVAL").length, "text-purple-700"],
              ["Blocked", orders.filter((o) => o.state === "BLOCKED").length, "text-down"], ["Paper equity", inr(paper?.account.equity), "text-teal-700"], ["Paper P&L", inr(paper?.account.totalPnl), (paper?.account.totalPnl ?? 0) >= 0 ? "text-up" : "text-down"], ["Approved strategies", cfg.strategies.length, "text-purple-700"]].map(([k, v, t]) => (
              <p key={String(k)} className={`${card} py-2`}><span className="block text-[10px] uppercase tracking-wide text-muted">{k}</span><span className={`text-lg font-semibold ${t}`}>{v}</span></p>
            ))}
          </div>
          <div className={card}>
            <h2 className="mb-1 font-semibold">Execution modes</h2>
            <table className="w-full"><tbody>{MODES.map((m) => { const a = modeAvailable(m.key); return (
              <tr key={m.key} className="border-t border-line"><td className="py-1 pr-2 font-medium">{m.id}. {m.label}</td><td className="pr-2 text-soft">{m.detail}</td><td className={a.ok ? "text-emerald-700" : "font-medium text-red-700"}>{a.ok ? "Available (owner only)" : "DISABLED"}</td></tr>
            ); })}</tbody></table>
          </div>
          <div className={card}>
            <h2 className="mb-1 font-semibold">Order workflow</h2>
            <ol className="grid gap-1 sm:grid-cols-3">{STEP_NAMES.map((s, i) => <li key={s} className={`rounded border px-2 py-1 ${i === 2 ? "border-amber-500/40 bg-amber-500/5" : i === 4 ? "border-red-500/40 bg-red-500/5" : i >= 5 ? "border-slate-400/40 bg-slate-500/5 text-soft" : "border-sky-500/40 bg-sky-500/5"}`}>{i + 1}. {s}{i >= 5 && i <= 6 ? " — simulation/paper only" : ""}</li>)}</ol>
          </div>
        </section>
      )}

      {section === "builder" && (
        <section className={`${card} space-y-2`}>
          <h2 className="font-semibold">Strategy builder</h2>
          <p className="text-soft">An algorithm is a strategy from the shared registry ({STRATEGIES.length} strategies) applied to one series on completed daily bars. It runs in research (alerts), paper or assisted mode. Approve the strategy under Risk Configuration before it can produce orders. Rules are built and tested in <Link className="text-sky-700 underline" href="/agent/xintelligence/strategy">XStrategy</Link> and the <Link className="text-sky-700 underline" href="/charts">XChart strategy builder</Link>.</p>
          <AlgorithmForm strategies={STRATEGIES.filter((s) => !s.id.startsWith("study")).map((s) => ({ id: s.id, name: s.name }))} algorithms={st.algorithms.map((a) => ({ id: a.id, mode: a.mode }))} />
        </section>
      )}

      {section === "active" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Algorithms</h2>
          {st.algorithms.length ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[700px]"><thead className="text-muted"><tr>{["Id", "Strategy", "Series", "Mode", "Qty", "Enabled", "Approved", "Last run"].map((h) => <th key={h} className="pr-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody>{st.algorithms.map((a) => <tr key={a.id} className="border-t border-line"><td className="py-0.5 pr-2 font-medium">{a.id}</td><td className="pr-2">{a.strategy}</td><td className="pr-2">{a.series}</td><td className="pr-2 text-purple-700">{a.mode}</td><td className="pr-2">{a.qty}</td><td className="pr-2">{a.enabled ? "yes" : "no"}</td><td className={`pr-2 ${cfg.strategies.includes(a.strategy) ? "text-up" : "text-amber-700"}`}>{cfg.strategies.includes(a.strategy) ? "yes" : "not approved"}</td><td className="text-soft">{a.lastRun ? `${a.lastRun.at.slice(0, 16).replace("T", " ")} — ${a.lastRun.result}` : "never"}</td></tr>)}</tbody></table></div>
          ) : <p className="text-muted">No algorithms defined. Use Strategy Builder.</p>}
          {c.algosPaused && <p className="mt-2 text-red-700">Algorithms are paused by the emergency controls.</p>}
        </section>
      )}

      {section === "paper" && (
        <section className="space-y-3">
          <div className={card}><h2 className="mb-1 font-semibold">Send a signal through the pipeline</h2><ManualSignal /></div>
          <div className={card}>
            <h2 className="mb-1 font-semibold">Paper account</h2>
            {paper ? <p>Equity {inr(paper.account.equity)} · cash {inr(paper.account.cash)} · realised {inr(paper.account.realized)} · unrealised {inr(paper.account.unrealized)} · costs {inr(paper.account.costsPaid)}. <span className="text-muted">{paper.basis}</span> <Link className="text-sky-700 underline" href="/ai-intelligence/paper">Open paper trading</Link></p> : <p className="text-amber-700">Paper trading (migration 007) is not set up on this database.</p>}
          </div>
        </section>
      )}

      {section === "orders" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Order management</h2>
          {!ready && <p className="mb-2 text-amber-700">The order store (migration 018) is not set up: the pipeline still runs and is audited, but orders are not recorded.</p>}
          {orders.length ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[900px]"><thead className="text-muted"><tr>{["Client order id", "Mode", "Instrument", "Side", "Qty", "Filled", "State", "Route", "Latest event", ""].map((h) => <th key={h} className="pr-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody>{orders.map((o) => <tr key={o.id} className="border-t border-line align-top"><td className="py-0.5 pr-2 font-mono">{o.clientOrderId}</td><td className="pr-2">{o.mode}</td><td className="pr-2">{o.instrument}</td><td className={`pr-2 ${o.side === "BUY" ? "text-up" : "text-down"}`}>{o.side}</td><td className="pr-2">{o.qty}</td><td className="pr-2">{o.filledQty}{o.avgFillPrice ? ` @ ${o.avgFillPrice}` : ""}</td><td className={`pr-2 font-medium ${STATE_TONE[o.state] ?? ""}`}>{o.state}</td><td className="pr-2">{o.broker}</td><td className="pr-2 text-soft">{o.events.at(-1)?.note}</td><td>{o.state === "AWAITING_APPROVAL" && <AuthoriseButton orderId={o.id} />}</td></tr>)}</tbody></table></div>
          ) : <p className="text-muted">No XAlgo orders yet.</p>}
        </section>
      )}

      {section === "positions" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Positions</h2>
          <h3 className="mt-1 text-[11px] font-semibold text-teal-700">Paper</h3>
          {paper?.positions.length ? <ul>{paper.positions.filter((p) => p.qty !== 0).map((p) => <li key={p.instrument} className="border-t border-line py-0.5">{p.instrument} · {p.qty} @ {p.avgPrice} · mark {p.mark ?? "—"} <span className={(p.unrealized ?? 0) >= 0 ? "text-up" : "text-down"}>{inr(p.unrealized)}</span></li>)}</ul> : <p className="text-muted">No open paper positions.</p>}
          <h3 className="mt-2 text-[11px] font-semibold text-amber-700">Owner-recorded (agent monitors)</h3>
          {pf?.holdings.length ? <ul>{pf.holdings.map((h) => <li key={h.instrument} className="border-t border-line py-0.5">{h.instrument} · notional {inr(h.notional)}</li>)}</ul> : <p className="text-muted">None open.</p>}
          <p className="mt-2 text-muted">Broker positions: Broker Configuration → read-only sync.</p>
        </section>
      )}

      {section === "portfolio" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Portfolio</h2>
          <p>Realised today {inr(pf?.realisedToday)} (limit {inr(cfg.maxDailyLoss)}) · this week {inr(pf?.realisedWeek)} (limit {inr(cfg.maxWeeklyLoss)}) · paper equity {inr(paper?.account.equity)}.</p>
          <p className="mt-1 text-muted">Portfolio risk, correlations and limits are computed by <Link className="text-sky-700 underline" href="/agent/xintelligence/xrisk">XRisk</Link>, the same check used at step 3.</p>
        </section>
      )}

      {section === "broker" && (
        <section className="space-y-3">
          <div className={card}>
            <h2 className="mb-1 font-semibold">Broker adapters</h2>
            <p className="mb-2 text-soft">One adapter interface for every broker. Dhan is the first read-only adapter (GET {Object.values(DHAN_READ_ONLY).join(", ")}). Placing, modifying and cancelling are disabled for every broker. Connections and daily login are on the <Link className="text-sky-700 underline" href="/brokers">Brokers</Link> page; credentials stay in the encrypted vault and are never available to the AI or XScript.</p>
            <div className="overflow-x-auto"><table className="w-full min-w-[900px]"><thead className="text-muted"><tr><th className="pr-2 text-left font-medium">Broker</th>{CAPS.map((k) => <th key={k} className="pr-2 text-left font-medium">{k.replace("_", " ")}</th>)}</tr></thead>
              <tbody>{BROKERS.map((b) => { const cap = capabilities(b); return <tr key={b} className="border-t border-line"><td className="py-0.5 pr-2 font-medium capitalize">{b}</td>{CAPS.map((k) => <td key={k} className="pr-1"><span className={`rounded px-1 ${CAP_TONE[cap[k]]}`}>{cap[k]}</span></td>)}</tr>; })}</tbody></table></div>
          </div>
          <div className={card}><h2 className="mb-1 font-semibold">Read-only synchronisation</h2><BrokerSync /></div>
        </section>
      )}

      {section === "risk" && (
        <section className={`${card} space-y-2`}>
          <h2 className="font-semibold">Private risk configuration</h2>
          <p className="text-soft">Asset classes, instrument and strategy allowlists, capital, position, per-trade, daily and weekly loss limits, open positions, correlated exposure, slippage, leverage, trading hours, overnight, expiry and event rules, stop-loss and trailing-stop rules, data freshness and order rate. {st.configSaved ? "" : "Defaults shown: nothing is approved until you save a configuration."}</p>
          <RiskConfigForm config={cfg as unknown as Record<string, unknown>} />
        </section>
      )}

      {section === "capital" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Capital allocation</h2>
          <p>Maximum capital {inr(cfg.maxCapital)} · per position {inr(cfg.maxPositionValue)} · per-trade risk {inr(cfg.maxRiskPerTrade)} · correlated exposure {inr(cfg.maxCorrelatedExposure)} · leverage {cfg.maxLeverage}×.</p>
          {Object.keys(cfg.allocations).length ? <ul className="mt-1">{Object.entries(cfg.allocations).map(([k, v]) => <li key={k} className="border-t border-line py-0.5">{k}: {inr(v)}</li>)}</ul> : <p className="mt-1 text-muted">No per-strategy allocations: every approved strategy shares the maximum capital. Set them in Risk Configuration (&quot;allocations&quot;).</p>}
          <p className="mt-1 text-muted">Owner-recorded exposure now: {inr(pf?.holdings.reduce((a, h) => a + h.notional, 0))}.</p>
        </section>
      )}

      {section === "backtesting" && <section className={card}><h2 className="mb-1 font-semibold">Backtesting</h2><p>XAlgo uses the existing engines, not a new one: <Link className="text-sky-700 underline" href="/agent/xintelligence/strategy">XStrategy workspace</Link> (walk-forward, costs, slippage, versions) and the <Link className="text-sky-700 underline" href="/charts">XChart strategy tester and optimiser</Link>.</p></section>}
      {section === "replay" && <section className={card}><h2 className="mb-1 font-semibold">Market replay</h2><p>Bar-by-bar replay with no look-ahead is in <Link className="text-sky-700 underline" href="/charts">XChart</Link> (Replay). Archived recommendations open there from the <Link className="text-sky-700 underline" href="/agent/archive">recommendation archive</Link>.</p></section>}

      {section === "performance" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Algorithm performance</h2>
          {(() => {
            const by = new Map<string, { n: number; filled: number; blocked: number; rejected: number }>();
            for (const o of orders) { const x = by.get(o.strategy) ?? { n: 0, filled: 0, blocked: 0, rejected: 0 }; x.n++; if (o.state === "FILLED") x.filled++; if (o.state === "BLOCKED") x.blocked++; if (o.state === "REJECTED") x.rejected++; by.set(o.strategy, x); }
            return by.size ? <table className="w-full"><thead className="text-muted"><tr>{["Strategy", "Orders", "Filled", "Blocked", "Rejected"].map((h) => <th key={h} className="pr-2 text-left font-medium">{h}</th>)}</tr></thead><tbody>{[...by].map(([k, x]) => <tr key={k} className="border-t border-line"><td className="py-0.5 pr-2">{k}</td><td className="pr-2">{x.n}</td><td className="pr-2 text-up">{x.filled}</td><td className="pr-2 text-down">{x.blocked}</td><td className="pr-2 text-down">{x.rejected}</td></tr>)}</tbody></table> : <p className="text-muted">No orders yet.</p>;
          })()}
          <p className="mt-2 text-muted">Realised paper results by strategy, with costs and forward tests kept separate, are in the <Link className="text-sky-700 underline" href="/agent/xintelligence/journal">performance journal</Link>.</p>
        </section>
      )}

      {(section === "audit" || section === "emergency") && (
        <section className="space-y-3">
          {section === "emergency" && (
            <div className={card}>
              <h2 className="mb-1 font-semibold">Emergency controls</h2>
              <p className="mb-2 text-soft">Stopping takes effect at once. Releasing needs your password again. Blocking new orders never cancels an order or closes a position; cancelling is a separate, confirmed workflow, and positions are evaluated and closed only by you. An out-of-band stop is available at <code>POST /api/emergency/xalgo</code> with the XALGO_EMERGENCY_SECRET bearer token (stop only).</p>
              <EmergencyControls actions={Object.entries(CONTROL_ACTIONS).map(([id, a]) => ({ id, label: a.label, safe: a.safe, effect: a.effect }))} />
              {c.updatedAt && <p className="mt-2 text-muted">Last change {c.updatedAt.slice(0, 19).replace("T", " ")} UTC by {c.updatedBy}{c.reason ? ` — ${c.reason}` : ""}.</p>}
            </div>
          )}
          <div className={card}>
            <h2 className="mb-1 font-semibold">Execution audit log</h2>
            {trail.length ? <div className="overflow-x-auto"><table className="w-full min-w-[700px]"><tbody>{trail.map((t, i) => <tr key={i} className="border-t border-line align-top"><td className="py-0.5 pr-2 whitespace-nowrap text-muted">{t.at.slice(0, 19).replace("T", " ")}</td><td className={`pr-2 font-medium ${t.action.includes("control") ? "text-red-700" : t.action.includes("pipeline") ? "text-sky-700" : "text-purple-700"}`}>{t.action}</td><td className="font-mono text-[10px] text-soft">{JSON.stringify(t.detail).slice(0, 220)}</td></tr>)}</tbody></table></div> : <p className="text-muted">No XAlgo actions recorded yet.</p>}
          </div>
        </section>
      )}

      {section === "compliance" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Compliance management</h2>
          <ul className="space-y-0.5">
            {[["Private owner research", "OWNER ONLY", "text-purple-700"], ["Private owner paper trading", "OWNER ONLY", "text-purple-700"], ["Private owner live execution", "DISABLED PENDING SEPARATE AUTHORISATION", "text-red-700"], ["Public XAlgo", "DISABLED", "text-red-700"], ["Third-party account execution", "DISABLED", "text-red-700"]].map(([k, v, t]) => <li key={k} className="flex justify-between border-t border-line py-0.5"><span>{k}</span><span className={`font-medium ${t}`}>{v}</span></li>)}
          </ul>
          <p className="mt-2 text-muted">Public algorithmic trading requires exchange-approved strategies through a broker-hosted arrangement with an empanelled algo provider; a customer logging in through their own broker account does not remove those obligations. Approved strategy versions are the strategies listed in Risk Configuration.</p>
        </section>
      )}

      {section === "settings" && (
        <section className={card}>
          <h2 className="mb-1 font-semibold">Settings</h2>
          <ul className="space-y-0.5">
            <li>Live execution flag (TXP_FLAG_LIVE_EXECUTION): <b className="text-red-700">always off in this release</b>{live ? " — set in the environment but ignored" : ""}.</li>
            <li>Data freshness: prices older than {cfg.maxDataAgeSeconds} s are refused. Order rate: {cfg.maxOrdersPerMinute} per minute.</li>
            <li>Trading hours (IST): {cfg.tradingHours.start}–{cfg.tradingHours.end}. Overnight: {cfg.allowOvernight ? "allowed" : "not allowed"}. Event days: {cfg.blockOnEvents ? "blocked" : "allowed"}.</li>
            <li>Idempotency: one order per signal and mode (client order id), enforced in code and by a unique key in the database.</li>
            <li>Unknown broker states are reconciled before any retry; orders are never resubmitted automatically.</li>
          </ul>
        </section>
      )}
    </div>
  );
}
