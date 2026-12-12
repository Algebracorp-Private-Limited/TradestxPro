"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { Footprint } from "@/lib/xchart-pro/flow/footprint";
import type { DepthSnapshot, QuoteEvent } from "@/lib/xchart-pro/contracts/market-data";
import { BOOK_LIMITS, MICRO_LIMITS, microstructurePayload, orderBookPayload } from "@/lib/intelligence/microstructure/payload";
import type { MicroConsensus } from "@/lib/intelligence/microstructure/consensus";
import type { BookConsensus } from "@/lib/intelligence/microstructure/orderbook-consensus";
import type { RosterEntry } from "@/lib/intelligence/ai-providers/consensus";
import { agreementText, PROVIDER_LABEL, rosterSummary } from "@/lib/xchart-pro/multi-ai";

const COLOR: Record<string, string> = {
  "buy-side": "#22c55e", "sell-side": "#ef4444", "two-sided": "#64748b",
  "bid-heavy": "#22c55e", "ask-heavy": "#ef4444", balanced: "#64748b", insufficient: "#eab308",
};
const btn = "rounded-md border border-line px-2.5 py-1 text-xs hover:border-accent disabled:opacity-50";
const name = (p: string) => PROVIDER_LABEL[p] ?? p;
const tag = (r: string | null) => r && <span className="rounded px-1.5 text-[11px] font-medium" style={{ color: COLOR[r], border: `1px solid ${COLOR[r]}` }}>{r}</span>;

type AnyConsensus = (MicroConsensus | BookConsensus) & { roster: RosterEntry[] };
type Resp<C> = { ok: boolean; error?: string; consensus: C | null; insufficient?: string; roster?: RosterEntry[]; consensusAllowed?: boolean };

/** One explicit POST per click; state is tied to the input it was sent for, so new data clears old readings. */
function useReading<C>(key: unknown, body: () => unknown) {
  const [state, setState] = useState<{ key: unknown; loading: boolean; r: Resp<C> | null; error: string | null } | null>(null);
  const cur = state?.key === key ? state : null;
  const send = async () => {
    setState({ key, loading: true, r: null, error: null });
    try {
      const res = await fetch("/api/intelligence/microstructure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body()) });
      const r = (await res.json()) as Resp<C>;
      setState({ key, loading: false, r, error: res.ok && r.ok ? null : r.error ?? `Request failed (${res.status}).` });
    } catch (e) {
      setState({ key, loading: false, r: null, error: (e as Error).message });
    }
  };
  return { cur, send };
}

/** Shared frame: send button, disclosure, per-provider readings, agreement, rule reading and roster. */
function ReadingFrame({ testId, title, disclosure, warn, cur, send, ruleSummary, footer }: {
  testId: string; title: string; disclosure: ReactNode; warn?: ReactNode;
  cur: ReturnType<typeof useReading<AnyConsensus>>["cur"]; send(): Promise<void>;
  ruleSummary(c: AnyConsensus): ReactNode; footer: string;
}) {
  const c = cur?.r?.consensus ?? null;
  const roster = c ? rosterSummary(c.roster) : cur?.r?.roster ? rosterSummary(cur.r.roster) : null;
  return (
    <section data-testid={testId} aria-label={title} className="space-y-2 rounded-lg border border-line p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <button onClick={() => void send()} disabled={cur?.loading} className={btn}>{cur?.loading ? "Asking each provider…" : cur?.r ? "Ask again" : "Send summary to configured AI providers"}</button>
      </div>
      <p className="text-muted">{disclosure} Your data provider&apos;s terms may limit sharing derived data with third parties; send only what you are entitled to share.</p>
      {warn}
      {cur?.error && <p role="alert" className="text-down">Unavailable: {cur.error}</p>}
      {cur?.r?.insufficient && <p className="text-gold">Not enough data: {cur.r.insufficient}.</p>}
      {cur?.r && cur.r.consensusAllowed === false && <p className="text-gold">AI research output is switched off for this deployment.</p>}
      {c && roster && (
        <div className="space-y-2">
          <p className="text-soft" data-testid={`${testId}-agreement`}>{agreementText(c.reading)}</p>
          <p className="text-muted">Rule reading (deterministic, not counted as an AI opinion): {tag(c.rule.reading)} <span className="ml-1">{c.rule.rule}.</span> {ruleSummary(c)}</p>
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
          <p className="text-muted">{footer} It is not a forecast, carries no probability, and does not identify who traded. Disagreement is shown, not resolved. Research only, not investment advice.</p>
        </div>
      )}
      {!c && roster && <p className="text-muted">Providers: {roster.configured.map((r) => r.label).join(", ") || "none configured"}.</p>}
    </section>
  );
}

/**
 * Multi-AI order-flow reading (B.49) inside the Footprint panel. On an explicit click it sends the per-bar aggregates
 * of the loaded footprint (at most 240 bars, no individual trades); the server recomputes the facts.
 */
export function MicroConsensusView({ fp }: { fp: Footprint }) {
  const payload = useMemo(() => microstructurePayload(fp), [fp]);
  const { cur, send } = useReading<AnyConsensus>(fp, () => ({ input: payload }));
  const finals = payload.bars.filter((b) => b.final).length;
  return (
    <ReadingFrame testId="micro-consensus" title="Multi-AI order-flow reading" cur={cur} send={send}
      disclosure={<>Sends a summary of the last {payload.bars.length} bar{payload.bars.length === 1 ? "" : "s"} ({finals} completed; bar times, prices, bid/ask/unknown volume, delta range, stacked-imbalance counts; at most {MICRO_LIMITS.maxBars}) to the server. No individual trades leave this browser. The server re-checks every bar, recomputes delta, per-session CVD and delta z-scores itself, and each configured AI provider reads the identical result on its own.</>}
      warn={fp.basis === "snapshot-approximation" ? <p className="text-gold">This footprint is an approximation from quote snapshots; the AI is told so.</p> : undefined}
      ruleSummary={(c) => { const s = (c as MicroConsensus).facts.summary; return <>Summary: delta {s.delta} ({s.deltaPct ?? "—"}% of known-side volume), known side {s.knownSidePct ?? "—"}%, {s.finalBars} bars over {s.sessions} session{s.sessions === 1 ? "" : "s"}.</>; }}
      footer="A reading describes the balance of buy- and sell-initiated volume in the past bars." />
  );
}

/**
 * Multi-AI order-book reading (B.50) inside the Depth of Market analysis view. Sends the last depth snapshots (prices
 * and displayed sizes) and quote snapshots in that span; the server recomputes the B.41 analysis and B.48 event study.
 */
export function BookConsensusView({ snaps, quotes }: { snaps: DepthSnapshot[]; quotes: QuoteEvent[] }) {
  const payload = useMemo(() => orderBookPayload(snaps, quotes), [snaps, quotes]);
  const { cur, send } = useReading<AnyConsensus>(payload, () => ({ kind: "orderbook", input: payload }));
  return (
    <ReadingFrame testId="book-consensus" title="Multi-AI order-book reading" cur={cur} send={send}
      disclosure={<>Sends the last {payload.snaps.length} depth snapshot{payload.snaps.length === 1 ? "" : "s"} ({payload.levels} level{payload.levels === 1 ? "" : "s"} a side: prices and displayed sizes; at most {BOOK_LIMITS.maxSnapshots}) and {payload.quotes.length} quote snapshot{payload.quotes.length === 1 ? "" : "s"} from the same span to the server. The server re-checks them, recomputes the touch changes, withdrawn levels, refills and event outcomes itself, and each configured AI provider reads the identical result on its own.</>}
      ruleSummary={(c) => { const s = (c as BookConsensus).facts.summary; return <>Summary: mean imbalance {s.meanImbalance ?? "—"} over {s.twoSided} two-sided snapshots, bid-heavy {s.bidHeavySharePct ?? "—"}% / ask-heavy {s.askHeavySharePct ?? "—"}% of the time, median spread {s.medianSpreadBps ?? "—"} bps.</>; }}
      footer="A reading describes displayed resting liquidity in the past snapshots; displayed size is not traded volume and can be withdrawn." />
  );
}
