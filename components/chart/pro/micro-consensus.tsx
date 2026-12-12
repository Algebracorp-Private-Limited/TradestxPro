"use client";

import { useMemo, useState } from "react";
import type { Footprint } from "@/lib/xchart-pro/flow/footprint";
import { MICRO_LIMITS, microstructurePayload } from "@/lib/intelligence/microstructure/payload";
import type { MicroConsensus } from "@/lib/intelligence/microstructure/consensus";
import type { RosterEntry } from "@/lib/intelligence/ai-providers/consensus";
import { agreementText, PROVIDER_LABEL, rosterSummary } from "@/lib/xchart-pro/multi-ai";

const COLOR: Record<string, string> = { "buy-side": "#22c55e", "sell-side": "#ef4444", "two-sided": "#64748b", insufficient: "#eab308" };
const btn = "rounded-md border border-line px-2.5 py-1 text-xs hover:border-accent disabled:opacity-50";
const name = (p: string) => PROVIDER_LABEL[p] ?? p;
const tag = (r: string | null) => r && <span className="rounded px-1.5 text-[11px] font-medium" style={{ color: COLOR[r], border: `1px solid ${COLOR[r]}` }}>{r}</span>;

type Resp = { ok: boolean; error?: string; consensus: (MicroConsensus & { roster: RosterEntry[] }) | null; insufficient?: string; roster?: RosterEntry[]; consensusAllowed?: boolean };

/**
 * Multi-AI microstructure analysis (B.49) inside the Footprint panel. On an explicit click it sends the per-bar
 * aggregates of the loaded footprint (at most 240 bars, no individual trades) to the server, which recomputes the
 * facts and asks each configured AI provider for an independent reading. Readings are counted, never averaged.
 */
export function MicroConsensusView({ fp }: { fp: Footprint }) {
  const payload = useMemo(() => microstructurePayload(fp), [fp]);
  const [state, setState] = useState<{ key: Footprint; loading: boolean; r: Resp | null; error: string | null } | null>(null);
  const cur = state?.key === fp ? state : null;
  const send = async () => {
    setState({ key: fp, loading: true, r: null, error: null });
    try {
      const res = await fetch("/api/intelligence/microstructure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: payload }) });
      const r = (await res.json()) as Resp;
      setState({ key: fp, loading: false, r, error: res.ok && r.ok ? null : r.error ?? `Request failed (${res.status}).` });
    } catch (e) {
      setState({ key: fp, loading: false, r: null, error: (e as Error).message });
    }
  };
  const c = cur?.r?.consensus ?? null;
  const roster = c ? rosterSummary(c.roster) : cur?.r?.roster ? rosterSummary(cur.r.roster) : null;
  const finals = payload.bars.filter((b) => b.final).length;
  return (
    <section data-testid="micro-consensus" aria-label="Multi-AI order-flow reading" className="space-y-2 rounded-lg border border-line p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Multi-AI order-flow reading</h3>
        <button onClick={() => void send()} disabled={cur?.loading} className={btn}>{cur?.loading ? "Asking each provider…" : cur?.r ? "Ask again" : "Send summary to configured AI providers"}</button>
      </div>
      <p className="text-muted">
        Sends a summary of the last {payload.bars.length} bar{payload.bars.length === 1 ? "" : "s"} ({finals} completed; bar times, prices, bid/ask/unknown volume, delta range, stacked-imbalance counts; at most {MICRO_LIMITS.maxBars}) to the
        server. No individual trades leave this browser. The server re-checks every bar, recomputes delta, per-session CVD and delta z-scores itself, and each configured AI provider reads the identical result on its own.
        Your data provider&apos;s terms may limit sharing derived data with third parties; send only what you are entitled to share.
      </p>
      {fp.basis === "snapshot-approximation" && <p className="text-gold">This footprint is an approximation from quote snapshots; the AI is told so.</p>}
      {cur?.error && <p role="alert" className="text-down">Unavailable: {cur.error}</p>}
      {cur?.r?.insufficient && <p className="text-gold">Not enough data: {cur.r.insufficient}.</p>}
      {cur?.r && cur.r.consensusAllowed === false && <p className="text-gold">AI research output is switched off for this deployment.</p>}
      {c && roster && (
        <div className="space-y-2">
          <p className="text-soft" data-testid="micro-agreement">{agreementText(c.reading)}</p>
          <p className="text-muted">
            Rule reading (deterministic, not counted as an AI opinion): {tag(c.rule.reading)} <span className="ml-1">{c.rule.rule}.</span>
            {" "}Summary: delta {c.facts.summary.delta} ({c.facts.summary.deltaPct ?? "—"}% of known-side volume), known side {c.facts.summary.knownSidePct ?? "—"}%, {c.facts.summary.finalBars} bars over {c.facts.summary.sessions} session{c.facts.summary.sessions === 1 ? "" : "s"}.
          </p>
          <ul className="space-y-1.5">
            {c.members.map((m) => (
              <li key={m.provider} className="rounded border border-line px-2 py-1.5">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-soft">{name(m.provider)}</span>
                  <span className="font-mono text-muted">{m.model ?? ""}{m.cached ? " · cached" : ""}</span>
                  {m.reading ? tag(m.reading) : <span className="text-gold">abstained: {m.reason}</span>}
                </p>
                {m.summary && <p className="text-muted">{m.summary}</p>}
                {m.observations.map((o, i) => <p key={i} className="text-muted">• {o.text} <span className="font-mono">[{o.evidence.join(", ")}]</span></p>)}
                {m.evidence.length > 0 && <p className="font-mono text-muted">evidence: {m.evidence.join(", ")}</p>}
              </li>
            ))}
          </ul>
          <p className="text-muted">
            Providers: {roster.configured.map((r) => `${r.label} (${r.model})`).join(", ") || "none configured"}.
            {roster.others.length > 0 && <span title={roster.others.map((r) => `${r.label}: ${r.reason}`).join("\n")}> Not taking part: {roster.others.map((r) => r.label).join(", ")}.</span>}
            {" "}Snapshot <span className="font-mono">{c.snapshotHash.slice(0, 12)}</span> · prompt {c.promptId}@{c.promptVersion} · facts {c.facts.version}.
          </p>
          <p className="text-muted">A reading describes the balance of buy- and sell-initiated volume in the past bars. It is not a forecast, carries no probability, and does not identify who traded. Disagreement is shown, not resolved. Research only, not investment advice.</p>
        </div>
      )}
      {!c && roster && <p className="text-muted">Providers: {roster.configured.map((r) => r.label).join(", ") || "none configured"}.</p>}
    </section>
  );
}
