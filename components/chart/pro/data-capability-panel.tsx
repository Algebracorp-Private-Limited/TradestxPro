"use client";

import { useEffect, useMemo, useState } from "react";
import { CLASS_LABEL, DATA_FIELDS, FEATURE_MATRIX, INTERPRETATION_RULES, capabilitySummary, testResult, type DataField } from "@/lib/xchart-pro/data-capability";
import type { ProbeReport } from "@/lib/xchart-pro/dhan-probe";
import { VERIFIED_CAPABILITIES } from "@/lib/xchart-pro/contracts/market-data";
import { orderFlowModes, type FlowFeature, type FlowMode } from "@/lib/xchart-pro/microstructure/trades";

/**
 * XChart → Data capability (B.32): the Dhan/NSE data register, the feature matrix and the owner's read-only probe.
 * The last probe report is kept in this browser only (it holds shapes and counts, no prices).
 */
const KEY = "txp.xpro.dataProbe.v1";
type Tab = "fields" | "features" | "probe";

const AVAIL: Record<DataField["availability"], { label: string; cls: string }> = {
  documented: { label: "Documented", cls: "bg-up/15 text-up" },
  derived: { label: "Derived", cls: "bg-accent/15 text-accent" },
  "not-documented": { label: "Not available", cls: "bg-down/15 text-down" },
  external: { label: "NSE", cls: "bg-white/10 text-soft" },
};
const FLOW_NAME: Record<FlowFeature, string> = {
  footprint: "Footprint", "cumulative-delta": "Cumulative delta", "big-trades": "Big Trades", "time-and-sales": "Time and sales",
  dom: "Depth of market", "liquidity-heatmap": "Liquidity heatmap", iceberg: "Iceberg detection", queue: "Queue position",
};
const FLOW_MODE: Record<FlowMode["mode"], { label: string; cls: string }> = {
  true: { label: "Observed data", cls: "bg-up/15 text-up" },
  approximate: { label: "Approximation", cls: "bg-gold/15 text-gold" },
  unavailable: { label: "Unavailable", cls: "bg-white/10 text-soft" },
};
/** Today's eligibility: the app has verified OHLCV, volume and OI only, and no feed is running (B.33). */
const FLOW_TODAY = Object.entries(orderFlowModes({ have: VERIFIED_CAPABILITIES })) as [FlowFeature, FlowMode][];

const INTEG: Record<DataField["integration"]["status"], string> = {
  integrated: "In the app",
  partial: "Partly in the app",
  "not-integrated": "Not in the app yet",
  "not-available": "—",
};

function fieldResult(f: DataField, report: ProbeReport | null): string {
  if (!report) return testResult(f);
  const seen = report.observations.map((o) => o.fields[f.id]).filter(Boolean);
  const day = report.at.slice(0, 10);
  if (seen.includes("present")) return `Verified present (probe ${day})`;
  if (seen.length) return `Probed ${day}: ${seen.includes("empty") ? "empty response" : "not in response"}`;
  return testResult(f);
}

export function DataCapabilityPanel({ onClose }: { onClose(): void }) {
  const [tab, setTab] = useState<Tab>("fields");
  const [report, setReport] = useState<ProbeReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sum = useMemo(() => capabilitySummary(), []);

  useEffect(() => {
    let saved: ProbeReport | null = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) saved = JSON.parse(raw) as ProbeReport;
    } catch {}
    if (saved) Promise.resolve().then(() => setReport(saved));
  }, []);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/xchart/data-probe", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; report?: ProbeReport; error?: string } | null;
      if (!res.ok || !j?.report) throw new Error(j?.error ?? `The probe could not run (HTTP ${res.status}).`);
      setReport(j.report);
      try { localStorage.setItem(KEY, JSON.stringify(j.report)); } catch {}
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 1));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  const tabBtn = (id: Tab, label: string) => (
    <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={`h-8 px-3 text-xs ${tab === id ? "border-b-2 border-accent font-medium" : "text-muted"}`}>{label}</button>
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Data capability" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="font-semibold">Data capability</h2>
            <p className="text-[11px] text-muted">
              {sum.fields} market-data fields from Dhan and NSE · {sum.integration.integrated ?? 0} in the app · {sum.availability["not-documented"] ?? 0} not offered by the provider
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded px-2 py-1 text-muted hover:bg-white/5">✕</button>
        </div>
        <div role="tablist" className="flex gap-1 border-b border-line px-3">
          {tabBtn("fields", "Data fields")}
          {tabBtn("features", "Features")}
          {tabBtn("probe", "Dhan probe")}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-3 text-sm">
          {tab === "fields" && (
            <table className="w-full border-collapse text-xs">
              <thead className="text-left text-muted">
                <tr><th className="py-1 pr-2 font-medium">Field</th><th className="py-1 pr-2 font-medium max-sm:hidden">Provider</th><th className="py-1 pr-2 font-medium">Status</th><th className="py-1 font-medium max-sm:hidden">Test result</th></tr>
              </thead>
              <tbody>
                {DATA_FIELDS.map((f) => (
                  <tr key={f.id} className="border-t border-line/60 align-top">
                    <td className="py-1.5 pr-2">
                      <div className="font-medium">{f.name}</div>
                      <div className="text-[11px] text-muted">{f.endpoint === "—" ? f.integration.note : f.endpoint}</div>
                      <div className="mt-1 text-[11px] sm:hidden">{fieldResult(f, report)}</div>
                    </td>
                    <td className="py-1.5 pr-2 text-muted max-sm:hidden">{f.provider}</td>
                    <td className="py-1.5 pr-2">
                      <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${AVAIL[f.availability].cls}`}>{AVAIL[f.availability].label}</span>
                      <div className="mt-0.5 text-[11px] text-muted">{INTEG[f.integration.status]}</div>
                    </td>
                    <td className="py-1.5 text-[11px] max-sm:hidden">{fieldResult(f, report)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === "features" && (
            <div className="space-y-3">
              <ul className="grid gap-1 text-[11px] text-muted sm:grid-cols-2">
                {Object.entries(CLASS_LABEL).map(([k, v]) => <li key={k}><b>{k}</b> — {v}</li>)}
              </ul>
              <table className="w-full border-collapse text-xs">
                <thead className="text-left text-muted"><tr><th className="py-1 pr-2 font-medium">Feature</th><th className="py-1 pr-2 font-medium">Class</th><th className="py-1 font-medium">Why</th></tr></thead>
                <tbody>
                  {FEATURE_MATRIX.map((r) => (
                    <tr key={r.feature} className="border-t border-line/60 align-top">
                      <td className="py-1.5 pr-2"><div className="font-medium">{r.feature}</div><div className="text-[11px] text-muted">Needs: {r.minimum}</div></td>
                      <td className="py-1.5 pr-2 font-mono font-semibold">{r.classes.join(" / ")}</td>
                      <td className="py-1.5 text-[11px]">{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div>
                <h3 className="mb-1 text-xs font-semibold">Order-flow modes today</h3>
                <p className="mb-1.5 text-[11px] text-muted">What each order-flow tool could run on with the data the app has now (verified OHLCV, volume and OI; no live feed running). A tool never shows observed results without observed data.</p>
                <table className="w-full border-collapse text-xs" data-testid="flow-modes">
                  <tbody>
                    {FLOW_TODAY.map(([k, m]) => (
                      <tr key={k} className="border-t border-line/60 align-top">
                        <td className="py-1.5 pr-2 font-medium">{FLOW_NAME[k]}</td>
                        <td className="py-1.5 pr-2"><span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold ${FLOW_MODE[m.mode].cls}`}>{FLOW_MODE[m.mode].label}</span></td>
                        <td className="py-1.5 text-[11px] text-muted">{m.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold">Rules</h3>
                <ol className="list-decimal space-y-0.5 pl-5 text-[11px] text-muted">{INTERPRETATION_RULES.map((r) => <li key={r}>{r}</li>)}</ol>
              </div>
            </div>
          )}
          {tab === "probe" && (
            <div className="space-y-3">
              <p className="text-xs text-muted">
                Checks what your Dhan Data API subscription actually returns. It uses only your own connected Dhan session and calls read-only market-data
                endpoints one at a time, within Dhan&apos;s published limits. The report keeps field names, counts and formats — never prices — and is saved
                in this browser only. It takes about 15 seconds.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={run} disabled={busy} className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">
                  {busy ? "Running…" : report ? "Run again" : "Run Dhan probe"}
                </button>
                {report && <button onClick={copy} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5">{copied ? "Copied" : "Copy report"}</button>}
                {report && <span className="text-[11px] text-muted">Last run {new Date(report.at).toLocaleString()} · {report.verified.length} fields confirmed</span>}
              </div>
              {error && <p role="alert" className="rounded-md border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">{error}</p>}
              {report && (
                <div className="space-y-2">
                  <p className="text-[11px] text-muted">Instruments: {report.targets.join(" · ")}</p>
                  {report.observations.map((o) => (
                    <div key={o.probe} className="rounded-lg border border-line p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium">{o.label}</span>
                        <span className={`text-[11px] font-semibold ${o.outcome === "ok" ? "text-up" : o.outcome === "error" ? "text-down" : "text-muted"}`}>
                          {o.outcome === "ok" ? "Data returned" : o.outcome === "no-data" ? "Empty" : o.outcome === "skipped" ? "Skipped" : "Error"}
                          {o.httpStatus ? ` · HTTP ${o.httpStatus}` : ""}{o.ms !== undefined ? ` · ${o.ms} ms` : ""}
                        </span>
                      </div>
                      {o.error && <p className="mt-1 text-[11px] text-muted">{o.error}</p>}
                      {o.facts.length > 0 && <ul className="mt-1 space-y-0.5 break-words font-mono text-[10px] text-muted">{o.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
