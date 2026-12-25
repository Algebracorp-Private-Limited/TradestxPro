import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";

/** Title and noindex only for administrators, so other users get no hint that the page exists. */
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Admin", robots: { index: false, follow: false } } : {};
}

const TOOLS = [
  { href: "/admin/chart-reference", title: "Chart reference and status", text: "Every indicator, pattern, drawing tool and menu on the chart: what it is for, what it does, what it means, and whether it works, with the evidence." },
  { href: "/agent/xintelligence", title: "XIntelligence", text: "Fifteen research agents over one shared market context, with independent verification and a master research view. Research only." },
  { href: "/agent/xintelligence/market", title: "Market intelligence", text: "The market environment before any instrument: regime, indices, breadth, sector rotation, movers, volatility and opportunities by horizon, with unmet confirmations." },
  { href: "/agent/xintelligence/technical", title: "Multi-timeframe technical intelligence", text: "Per-horizon execution, confirmation and higher timeframes; indicators grouped into independent evidence families, with at least five evaluated before a direction qualifies." },
  { href: "/agent/xintelligence/fundamentals", title: "Fundamental and valuation intelligence", text: "Statements, quality, DCF, cash-flow, dividend and relative valuation with bear, base and bull scenarios, peers, ownership and governance; technical analysis only sets timing." },
  { href: "/agent/xintelligence/equity", title: "Equity intelligence", text: "One stock across long-term, medium-term, swing, positional, intraday and scalping horizons: engine plans confirmed by the multi-timeframe profile, with fundamentals, relative strength and monitoring status." },
  { href: "/agent/xintelligence/futures", title: "Futures intelligence", text: "Index and stock futures: every expiry with the price/OI positioning matrix (an inference), rollover, basis and carry, per-lot P&L, and a plan confirmed by the multi-timeframe profile." },
  { href: "/agent/xintelligence/options", title: "Options intelligence", text: "Index and stock options: contract selection across strikes and expiries, the underlying/option/quant recommendation, Greeks per unit, lot and position (with Vanna, Charm, Vomma, Speed), scenarios, payoff, selling analysis and defined-risk strategies." },
  { href: "/agent/xintelligence/commodity", title: "Commodity intelligence", text: "Gold, silver, energy and base metals: futures curve, rollover, OI positioning, seasonality, macro drivers and a conditional plan. Needs an MCX data source; nothing is estimated without one." },
  { href: "/agent/xintelligence/forex", title: "Forex intelligence", text: "INR and cross currency pairs: curve and implied forward premium, OI positioning, volatility, currency strength, policy and macro drivers, and execution eligibility (exchange-traded only). Needs a currency-derivatives data source." },
  { href: "/agent/xintelligence/crypto", title: "Crypto intelligence", text: "Bitcoin, Ethereum, Solana and XRP on Delta Exchange public data: funding, basis, OI positioning, liquidity, multi-timeframe structure, correlation with Bitcoin and crypto risk controls. Crypto levels need their own flag." },
  { href: "/agent/xintelligence/cross-asset", title: "Cross-asset intelligence", text: "Equity/futures/options agreement, bank participation in BANKNIFTY, sector rotation with volume, VIX and option IV, crypto against NIFTY, and portfolio correlation and concentration, with rolling correlations that are never treated as rules." },
  { href: "/agent/xintelligence/strategy", title: "XStrategy", text: "Backtest and compare registry strategies on any instrument and timeframe: out-of-sample, walk-forward and overfitting checks, costs, benchmark, regime suitability, a repaint check and a version per run." },
  { href: "/agent/xintelligence/xrisk", title: "Scoring and XRisk", text: "Versioned research scores per trading category, and XRisk sizing and checks against your risk budget and open positions, at position, strategy and portfolio level." },
  { href: "/agent/xintelligence/centre", title: "XIntelligence — Opportunity Centre", text: "Every recorded recommendation by asset and horizon: original and current action, levels, conviction and monitoring status, with live monitoring, positions, watchlist, performance, health and the XChart toggle." },
  { href: "/agent/xintelligence/chat", title: "XIntelligence chat", text: "Ask about today's recommendations, changes, reversals, exits, Greeks in rupees, indicators, strategies, portfolio risk and the market. Answers come only from recorded research and the engines, with sources; no orders." },
  { href: "/agent/xintelligence/journal", title: "Agent performance and journal", text: "Research funnel, forward tests, paper trading, owner-recorded and verified execution kept apart; MAE/MFE, costs, expectancy, drawdown, directional accuracy, by strategy, asset and regime; improvement proposals that need owner review." },
  { href: "/agent/xalgo", title: "XAlgo control centre (private)", text: "Owner-only algorithmic trading infrastructure: research, paper and assisted modes, nine-step order workflow, idempotent OMS with reconciliation, read-only Dhan sync, private risk limits, audited emergency controls. Live execution disabled." },
  { href: "/admin/activation", title: "Production activation (owner)", text: "Market data by asset class with provider, entitlement, freshness, history and owner action; why Dhan needs a daily login and the automatic renewal; AI and quant engine status; owner research permissions and the owner-only activation plan." },
  { href: "/admin/compliance", title: "Regulatory and compliance control panel", text: "Certifications, registrations, approvals and documents with independent verification; requirements by service; fixed feature gates; audited activation requests that never unlock anything on their own; where authorisation is enforced." },
  { href: "/admin/monitor", title: "Administrator monitor", text: "Users, subscriptions and validity, plan entitlements, usage, AI consumption, broker access, system health, security incidents and the audit log." },
  { href: "/admin/database", title: "Database and migrations", text: "Which database this deployment uses, every migration against the live schema (tables, indexes, constraints, checksums), role permissions, the reviewed migration plan and the owner-only apply, and backup and recovery." },
  { href: "/agent/xintelligence/monitor", title: "Continuous monitoring", text: "Server-side worker health, the NSE-calendar schedule and the current action and severity for every open position." },
  { href: "/agent/archive", title: "Recommendation archive", text: "Every agent recommendation exactly as first made, with the append-only history of each later decision, daily research summaries and XChart evidence." },
  { href: "/admin/data-capabilities", title: "Data capabilities", text: "Which market data each broker and source gives the platform (live, end of day, model or unavailable), and what your connected brokers give today." },
  { href: "/admin/readiness", title: "Production readiness", text: "Configuration, data sources, migrations and feature flags for this deployment." },
  { href: "/admin/waitlist", title: "Algo trading waitlist", text: "Sign-ups for algo trading, with counts and a CSV export." },
  { href: "/agent", title: "Options Agent", text: "The owner's options agent: scans, positions and alerts." },
];

/** Admin hub: links to every admin-only page. Admins are the emails in ADMIN_EMAILS; everyone else gets a 404. */
export default async function AdminHome() {
  if (!isAdmin(await getSessionUser())) notFound();
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
        <p className="mt-1 text-sm text-muted">Only accounts listed in ADMIN_EMAILS can open these pages; everyone else sees &quot;page not found&quot;.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {TOOLS.map((t) => (
          <li key={t.href}>
            <Link href={t.href} className="block h-full rounded-xl border border-line bg-panel/60 p-4 hover:border-white/25">
              <span className="text-sm font-medium">{t.title} →</span>
              <span className="mt-1 block text-xs text-muted">{t.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
