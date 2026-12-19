"use client";

import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { agreementText, drawingsToAdd, PROVIDER_LABEL, READING_COLOR, rosterSummary, type MultiAiConsensus } from "@/lib/xchart-pro/multi-ai";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { fmtPrice } from "../engine";

const stripCls = "flex max-h-[40vh] items-start gap-3 overflow-y-auto border-b border-line bg-panel px-3 py-1.5 text-[11px] sm:max-h-[34vh]";
const btn = "rounded-md border border-line px-2 py-0.5 hover:bg-white/5 disabled:opacity-50";
const name = (p: string) => PROVIDER_LABEL[p] ?? p;
const range = (lo: number, hi: number) => (Math.abs(hi - lo) < 1e-9 ? fmtPrice(lo) : `${fmtPrice(lo)}–${fmtPrice(hi)}`);

/**
 * XChart Multi-AI strip (B.29): each configured provider's independent reading of the same validated TradeVision
 * snapshot, side by side, with the agreement counted (never averaged) and each provider's grounded drawings
 * available to add as ordinary editable drawings.
 */
export function ConsensusStrip({ code, horizon, unavailable, requested, onRun, data, allowed, error, loading, onDraw, drawDisabled, signalsLine, onClose }: {
  code: string | null; horizon: string; unavailable: string | null; requested: boolean; onRun(): void;
  data: MultiAiConsensus | null; allowed: boolean; error: string | null; loading: boolean;
  onDraw(specs: DrawingSpec[]): number; drawDisabled: string | null; signalsLine?: string | null; onClose(): void;
}) {
  const roster = data ? rosterSummary(data.roster) : null;
  const add = (provider: string | null) => data && onDraw(drawingsToAdd(data, provider));
  return (
    <div role="region" aria-label="Multi-AI consensus" className={stripCls}>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS["XChart AI"] }}>Multi-AI consensus{code ? ` · ${code} · ${horizon} horizon` : ""}</span>
          {!unavailable && <button onClick={onRun} disabled={requested} className={btn}>{requested ? (loading ? "Asking each provider…" : "Readings received") : "Ask each configured AI"}</button>}
          {data && data.members.some((m) => m.drawings.length) && <button onClick={() => add(null)} disabled={!!drawDisabled} title={drawDisabled ?? undefined} className={btn}>Add all AI drawings</button>}
        </p>
        {unavailable && <p className="text-gold">Unavailable: {unavailable}</p>}
        {!unavailable && !requested && <p className="text-muted">Each configured provider reads the same validated TradeVision snapshot independently. One request per click; nothing runs on hover.</p>}
        {!unavailable && error && <p className="text-gold">Unavailable: {error}</p>}
        {!unavailable && requested && !loading && !error && !allowed && <p className="text-gold">AI research output is switched off for this deployment.</p>}
        {data && roster && (
          <>
            <p className="text-soft">{agreementText(data.reading)}</p>
            {signalsLine && <p className="text-muted">{signalsLine}</p>}
            <ul className="space-y-1">
              {data.members.map((m) => (
                <li key={m.provider} className="rounded border border-line px-2 py-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-soft">{name(m.provider)}</span>
                    <span className="font-mono text-muted">{m.model ?? ""}{m.cached ? " · cached" : ""}</span>
                    {m.reading ? <span className="rounded px-1.5 font-medium" style={{ color: READING_COLOR[m.reading], border: `1px solid ${READING_COLOR[m.reading]}` }}>{m.reading}</span> : <span className="text-gold">abstained: {m.reason}</span>}
                    {m.drawings.length > 0 && <button onClick={() => add(m.provider)} disabled={!!drawDisabled} title={drawDisabled ?? undefined} className={btn}>Add {m.drawings.length} drawing{m.drawings.length > 1 ? "s" : ""}</button>}
                  </p>
                  {m.summary && <p className="text-muted">{m.summary}</p>}
                  {m.evidence.length > 0 && <p className="font-mono text-muted">evidence: {m.evidence.join(", ")}</p>}
                  {m.drawings.map((d, i) => <p key={i} className="font-mono text-muted">{d.action.replace("draw-", "")} {range(d.low, d.high)} · from {d.evidence.join(", ")}</p>)}
                  {m.rejected.length > 0 && <p className="text-gold" title={m.rejected.join("\n")}>{m.rejected.length} drawing(s) rejected by grounding or validation.</p>}
                </li>
              ))}
            </ul>
            {data.drawingGroups.length > 0 && (
              <p className="text-muted">Drawings by agreement: {data.drawingGroups.map((g) => `${g.action.replace("draw-", "")} ${range(g.low, g.high)} (${g.providers.length} of ${g.of}: ${g.providers.map(name).join(", ")})`).join(" · ")}</p>
            )}
            <p className="text-muted">
              Providers: {roster.configured.map((r) => `${r.label} (${r.model})`).join(", ") || "none configured"}.
              {roster.others.length > 0 && <span title={roster.others.map((r) => `${r.label}: ${r.reason}`).join("\n")}> Not taking part: {roster.others.map((r) => r.label).join(", ")}.</span>}
              {" "}Snapshot <span className="font-mono">{data.snapshotHash.slice(0, 12)}</span> · prompt {data.promptId}@{data.promptVersion}.
            </p>
            <p className="text-muted">Readings interpret the engine&apos;s computed levels and zones; they are not forecasts, carry no probability, and disagreement is shown, not resolved. AI drawings are accepted only at prices of the elements they cite. Research only, not investment advice.</p>
          </>
        )}
      </div>
      <button onClick={onClose} aria-label="Hide multi-AI consensus" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
    </div>
  );
}
