"use client";

import { useState } from "react";
import type { VerifyReport } from "@/lib/quant/verify";

/** "Verify the quant engine" on the readiness page: runs lib/quant/verify.ts on the server and shows each check. */
export function EngineVerify({ configured }: { configured: boolean }) {
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/admin/quant/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = (await r.json().catch(() => null)) as { report?: VerifyReport; error?: string } | null;
      if (!r.ok || !data?.report) setError(data?.error ?? `HTTP ${r.status}`);
      else setReport(data.report);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-panel" aria-label="Quant engine verification">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-sm font-medium text-soft">Quant engine end-to-end verification</h2>
          <p className="text-xs text-muted">Runs every engine endpoint from this server with the configured token, plus the refusals, timeout, fallback and circuit breaker. Synthetic and textbook inputs; nothing is stored.</p>
        </div>
        <button type="button" onClick={run} disabled={!configured || busy} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-white/5 disabled:opacity-50">
          {busy ? "Running…" : configured ? "Run verification" : "Engine not configured"}
        </button>
      </div>
      {error && <p className="px-4 py-3 text-sm text-down">{error}</p>}
      {report && (
        <div className="overflow-x-auto">
          <p className="px-4 pt-3 text-sm">
            <span className={report.failed ? "text-down" : "text-up"}>{report.passed} passed, {report.failed} failed</span>
            <span className="text-muted"> · {report.baseHost} · {new Date(report.finishedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</span>
          </p>
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>{["Check", "Endpoint", "Result", "HTTP", "ms", "Detail", "Revision"].map((h) => <th key={h} scope="col" className="px-4 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line align-top">
              {report.checks.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap px-4 py-2 font-medium">{c.id}</td>
                  <td className="min-w-[12rem] px-4 py-2 text-muted">{c.endpoint}</td>
                  <td className={`px-4 py-2 ${c.pass ? "text-up" : "text-down"}`}>{c.pass ? "Pass" : "Fail"}</td>
                  <td className="px-4 py-2 font-mono text-muted">{c.httpStatus ?? "—"}</td>
                  <td className="px-4 py-2 font-mono text-muted">{c.ms}</td>
                  <td className="min-w-[18rem] px-4 py-2 text-muted">{c.detail}</td>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-muted">{c.revision ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-3 text-xs text-muted">{report.note}</p>
        </div>
      )}
    </section>
  );
}
