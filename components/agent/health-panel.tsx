"use client";

import { useCallback, useEffect, useState } from "react";
import type { HealthReport, HealthLevel } from "@/lib/agent/health";
import { AGENT_THRESHOLDS, summarizeItems, TIER_LABEL, TIER_MEANING, type ResearchItem, type Tier } from "@/lib/agent/research";
import { api, Card } from "./ui";
import { chartHref, underlyingChartSymbol } from "@/lib/options/chart-links";

// XI.01 Agent Health and research tiers. Colours follow the platform system: green ok/bullish, red error/bearish,
// amber warnings and pending confirmation, blue data and monitoring, purple AI.

const LEVEL: Record<HealthLevel, { dot: string; text: string; label: string }> = {
  ok: { dot: "bg-emerald-500", text: "text-up", label: "OK" },
  warn: { dot: "bg-amber-500", text: "text-gold", label: "Check" },
  error: { dot: "bg-red-500", text: "text-down", label: "Action needed" },
  info: { dot: "bg-sky-500", text: "text-sky-500", label: "Info" },
};
const TIER: Record<Tier, string> = {
  qualified: "border-up/40 bg-up/10 text-up",
  awaiting: "border-gold/40 bg-gold/10 text-gold",
  developing: "border-sky-500/40 bg-sky-500/10 text-sky-500",
  rejected: "border-line bg-ink text-soft",
};
const TIERS: Tier[] = ["qualified", "awaiting", "developing", "rejected"];

/** Every analysed instrument of a scan, by tier, with what is still missing. Never an empty block. */
export function ResearchTiers({ items, onAnalyse }: { items: ResearchItem[]; onAnalyse?: (symbol: string) => void }) {
  const [open, setOpen] = useState<Tier | null>(null);
  const s = summarizeItems(items);
  return (
    <div className="mb-4" data-testid="research-tiers">
      <h4 className="font-semibold">Research from this scan</h4>
      <p className="mb-2 text-xs text-muted">
        Every analysed instrument is shown. A recommendation qualifies at conviction {AGENT_THRESHOLDS.qualify}+; Telegram uses your own alert threshold.
        These thresholds were not lowered: the tiers only show what was previously hidden.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TIERS.map((t) => (
          <button key={t} type="button" onClick={() => setOpen(open === t ? null : t)} aria-pressed={open === t} title={TIER_MEANING[t]}
            className={`rounded-xl border px-3 py-2 text-left ${TIER[t]} ${open === t ? "ring-2 ring-offset-1 ring-sky-400" : ""}`}>
            <p className="text-[11px] font-semibold uppercase tracking-wide">{TIER_LABEL[t]}</p>
            <p className="font-mono text-xl font-bold">{s.tiers[t]}</p>
          </button>
        ))}
      </div>
      {s.reasons.length > 0 && (
        <p className="mt-2 text-xs text-muted">Not qualified: {s.reasons.map((x) => `${x.label} ${x.count}`).join(" · ")}</p>
      )}
      {open && (
        <div className="mt-3 overflow-x-auto">
          <p className="mb-1 text-xs text-muted">{TIER_MEANING[open]}</p>
          <table className="w-full text-left text-xs">
            <thead className="text-muted"><tr><th className="py-1 pr-2">Symbol</th><th className="pr-2">Style</th><th className="pr-2">Bias</th><th className="pr-2">Strength</th><th className="pr-2">Conviction</th><th className="pr-2">Reason</th><th>Still needed</th></tr></thead>
            <tbody>
              {items.filter((c) => c.tier === open).map((c) => (
                <tr key={`${c.symbol}|${c.style}`} className="border-t border-line align-top">
                  <td className="py-1 pr-2 font-semibold">{onAnalyse ? <button type="button" className="underline decoration-dotted" onClick={() => onAnalyse(c.symbol)}>{c.symbol}</button> : c.symbol}</td>
                  <td className="pr-2">{c.style}</td>
                  <td className={`pr-2 font-mono ${c.score > 0 ? "text-up" : c.score < 0 ? "text-down" : ""}`}>{c.score > 0 ? "+" : ""}{c.score}</td>
                  <td className="pr-2 font-mono">{c.strength}</td>
                  <td className="pr-2 font-mono">{c.conviction || "–"}</td>
                  <td className="pr-2">{c.reason} <a href={chartHref(underlyingChartSymbol(c.symbol), c.style === "intraday" ? "15m" : "1D", "agent:options")} className="whitespace-nowrap text-sky-500 hover:underline">XChart →</a></td>
                  <td>{c.unmet.length ? c.unmet.join("; ") : "–"}</td>
                </tr>
              ))}
              {!s.tiers[open] && <tr><td colSpan={7} className="py-2 text-muted">None in this scan.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The Agent Health tab. */
export function HealthPanel({ onAnalyse }: { onAnalyse?: (symbol: string) => void }) {
  const [h, setH] = useState<(HealthReport & { account?: string }) | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api<HealthReport & { ok: true; account?: string }>("/api/agent/health").then((r) => { setH(r); setErr(""); }).catch((e) => setErr((e as Error).message)), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  if (err) return <Card><p className="text-sm text-down">Agent health could not be loaded: {err}</p></Card>;
  if (!h) return <Card><p className="text-sm text-muted">Loading agent health…</p></Card>;
  const r = h.research;
  return (
    <div className="space-y-5" data-testid="agent-health">
      {h.actions.length > 0 && (
        <Card className="border-down/50 bg-down/5">
          <h3 className="mb-2 font-semibold text-down">Administrator action required</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">{h.actions.map((a) => <li key={a}>{a}</li>)}</ul>
        </Card>
      )}
      <Card>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="font-semibold">Agent health {h.account && <span className="text-xs font-normal text-muted">· scheduler account: {h.account}</span>}</h3>
          <button type="button" onClick={load} className="rounded-lg border border-line px-3 py-1 text-xs hover:border-accent">Refresh</button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {h.items.map((i) => (
            <div key={i.key} className="rounded-xl border border-line bg-ink px-3 py-2" data-level={i.level}>
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${LEVEL[i.level].dot}`} aria-hidden />
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{i.label}</p>
                <span className={`ml-auto text-[10px] font-semibold ${LEVEL[i.level].text}`}>{LEVEL[i.level].label}</span>
              </div>
              <p className={`mt-1 text-sm font-semibold ${i.key === "ai" ? "text-violet-500" : ""}`}>{i.value}</p>
              {i.detail && <p className="mt-0.5 text-xs text-muted">{i.detail}</p>}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Updated {new Date(h.generatedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" })} IST. Monitoring of open positions runs on the server on every scheduler call; it does not need this page open.</p>
      </Card>
      <Card>
        <h3 className="mb-2 font-semibold">Last scan research</h3>
        {r ? (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Stat label="Selected" v={r.selected} cls="text-sky-500" />
              <Stat label="Analysed" v={r.analysed} cls="text-teal-500" />
              <Stat label="Failed to load" v={r.failed} cls={r.failed ? "text-down" : ""} />
              <Stat label="Qualified" v={r.tiers.qualified} cls="text-up" />
            </div>
            <ResearchTiers items={h.rows} onAnalyse={onAnalyse} />
          </>
        ) : (
          <p className="text-sm text-gold">{h.emptyReason ?? "No scan recorded."}</p>
        )}
      </Card>
    </div>
  );
}

const Stat = ({ label, v, cls = "" }: { label: string; v: number; cls?: string }) => (
  <div className="rounded-lg border border-line bg-ink px-3 py-2"><p className="text-[11px] uppercase tracking-wide text-muted">{label}</p><p className={`font-mono text-lg font-bold ${cls}`}>{v}</p></div>
);
