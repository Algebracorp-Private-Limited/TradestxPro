"use client";

import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { tradeVisionGroups, type OptionVisionData, type OptionVisionLayers, type TradeVisionData } from "@/lib/xchart-pro/vision";
import { aiSignalsLine } from "@/lib/xchart-pro/signals/ai-context";
import { fmtPrice } from "../engine";

const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "–" : x.toFixed(d));
const qty = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "–" : Math.round(x).toLocaleString("en-IN"));
const px = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "–" : fmtPrice(x));
const ivPct = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "–" : `${(x * 100).toFixed(1)}%`);
const stripCls = "flex max-h-[40vh] items-start gap-3 overflow-y-auto border-b border-line bg-panel px-3 py-1.5 text-[11px] sm:max-h-none";
const selCls = "rounded border border-line bg-transparent px-1 py-0.5 text-[11px]";

/** OptionVision strip: the latest chain's analytics for the chart's F&O underlying, with chart-level toggles. */
export function OptionVisionStrip({ underlying, unavailable, data, error, loading, expiry, onExpiry, layers, onLayers, onClose }: {
  underlying: string | null; unavailable: string | null; data: OptionVisionData | null; error: string | null; loading: boolean;
  expiry: string | null; onExpiry(e: string): void; layers: OptionVisionLayers; onLayers(l: OptionVisionLayers): void; onClose(): void;
}) {
  const a = data?.analytics, em = a?.expectedMove;
  const time = data?.provenance?.exchangeTime ?? data?.provenance?.fetchedAt ?? null;
  return (
    <div role="region" aria-label="OptionVision" className={stripCls}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS.XGamma }}>OptionVision{underlying ? ` · ${underlying}` : ""}</span>
          {([["expectedMove", "Expected move (±1σ)"], ["straddle", "ATM straddle band"], ["maxPain", "Max pain"], ["concentration", "Largest OI strikes"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1 text-muted">
              <input type="checkbox" checked={layers[k]} onChange={(e) => onLayers({ ...layers, [k]: e.target.checked })} />
              {label}
            </label>
          ))}
          {data && data.expiries.length > 0 && (
            <>
              <label className="sr-only" htmlFor="ov-expiry">Expiry</label>
              <select id="ov-expiry" value={expiry ?? data.expiry} onChange={(e) => onExpiry(e.target.value)} className={selCls}>
                {data.expiries.map((e) => <option key={e} value={e}>Expiry {e}</option>)}
              </select>
            </>
          )}
          {underlying && <a href={`/ai-intelligence/option-chain?u=${encodeURIComponent(underlying)}`} className="text-muted underline decoration-dotted hover:text-soft">Open full chain</a>}
        </p>
        {unavailable && <p className="text-gold">Unavailable: {unavailable}</p>}
        {!unavailable && loading && <p className="text-muted">Loading the option chain…</p>}
        {!unavailable && error && <p className="text-gold">Unavailable: {error}</p>}
        {!unavailable && a && em && (
          <>
            <p className="font-mono text-muted">
              Expiry {data!.expiry}{data!.lotSize ? ` · lot ${data!.lotSize}` : ""} · spot {px(a.spot)} · ATM {px(em.atmStrike)} IV {ivPct(em.atmIv)} · straddle {px(em.straddle)} · ±1σ move {px(em.ivMove)}
              {" "}· put-call OI ratio {num(a.totals.pcrOi)} (volume {num(a.totals.pcrVolume)}) · skew {a.skew.skewPts === null ? "–" : `${num(a.skew.skewPts, 1)} pts`} · max pain {px(a.maxPain.strike)}
            </p>
            <p className="font-mono text-muted">
              Largest call OI {a.concentration.calls.map((r) => `${px(r.strike)} (${r.share ?? "–"}%)`).join(", ") || "–"} · largest put OI {a.concentration.puts.map((r) => `${px(r.strike)} (${r.share ?? "–"}%)`).join(", ") || "–"} · total OI calls {qty(a.totals.ceOi)}, puts {qty(a.totals.peOi)}
            </p>
            {data!.termStructure.length > 1 && (
              <p className="font-mono text-muted">Term structure (ATM IV): {data!.termStructure.map((t) => `${t.expiry} ${ivPct(t.atmIv)}`).join(" · ")}</p>
            )}
            <p className="text-muted" title={[em.assumption, a.skew.note, a.maxPain.note, a.outlook.positioning].join(" ")}>
              Source: {data!.source === "broker" ? "broker option chain" : "NSE F&O bhavcopy (end of day)"}{time ? ` · ${time}` : ""}. IV and Greeks are computed by TradestXPro (Black-Scholes). The expected move is market-implied, not a forecast; OI does not show who is long or short; max pain and OI strikes are descriptive, not support or resistance. Levels start at the last bar (current chain only).
            </p>
          </>
        )}
      </div>
      <button onClick={onClose} aria-label="Hide OptionVision" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
    </div>
  );
}

/** TradeVision strip: the validated chart spec on the terminal, layer toggles, analytics and the AI annotation. */
export function TradeVisionStrip({ code, unavailable, data, error, loading, horizon, onHorizon, visible, onVisible, annotate, onAnnotate, skipped, listed, onClose }: {
  code: string | null; unavailable: string | null; data: TradeVisionData | null; error: string | null; loading: boolean;
  horizon: string; onHorizon(h: string): void; visible: Record<string, boolean>; onVisible(v: Record<string, boolean>): void;
  annotate: boolean; onAnnotate(): void; skipped: { id: string; reason: string }[]; listed: { id: string; label: string }[]; onClose(): void;
}) {
  const spec = data?.spec ?? null;
  const groups = spec ? tradeVisionGroups([...spec.elements, ...(data?.annotation?.levels ?? [])]) : [];
  const an = spec?.analytics;
  const ann = data?.annotation ?? null;
  return (
    <div role="region" aria-label="TradeVision" className={stripCls}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS["XChart PRO"] }}>TradeVision{code ? ` · ${code}` : ""}</span>
          <label className="sr-only" htmlFor="tv-horizon">Horizon</label>
          <select id="tv-horizon" value={horizon} onChange={(e) => onHorizon(e.target.value)} className={selCls}>
            {[["intraday", "Intraday horizon"], ["swing", "Swing horizon"], ["positional", "Positional horizon"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {groups.map((g) => (
            <label key={g.key} className="flex items-center gap-1 text-muted">
              <input type="checkbox" checked={visible[g.key] !== false} onChange={(e) => onVisible({ ...visible, [g.key]: e.target.checked })} />
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: g.color }} />{g.label} ({g.count})
            </label>
          ))}
          {spec && <button onClick={onAnnotate} disabled={annotate} className="rounded-md border border-line px-2 py-0.5 hover:bg-white/5 disabled:opacity-50">{annotate ? (loading ? "Annotating…" : "Annotated") : "AI annotation"}</button>}
          {code && <a href={`/ai-intelligence/tradevision?symbol=${encodeURIComponent(code)}`} className="text-muted underline decoration-dotted hover:text-soft">Open TradeVision</a>}
        </p>
        {unavailable && <p className="text-gold">Unavailable: {unavailable}</p>}
        {!unavailable && loading && <p className="text-muted">{annotate ? "Requesting the annotation…" : "Building the chart spec…"}</p>}
        {!unavailable && error && <p className="text-gold">Unavailable: {error}</p>}
        {!unavailable && data && !spec && <p className="text-gold">Insufficient data: {(data.insufficient ?? []).join(", ") || "no spec"}.</p>}
        {!unavailable && spec && (
          <>
            <p className="font-mono text-muted">
              {spec.elements.length} validated elements{data!.setupStatus ? ` · setup ${data!.setupStatus}` : ""}
              {an?.regime ? ` · regime ${an.regime.label}` : ""}
              {an?.volatility ? ` · ${Object.entries(an.volatility.values).filter(([, v]) => v !== null).slice(0, 3).map(([k, v]) => `${k} ${num(v as number)}`).join(", ")}` : ""}
              {listed.length ? ` · indicators suggested: ${listed.map((l) => l.label).join(", ")}` : ""}
            </p>
            {ann && (
              <p className="text-muted">
                <span className="text-soft">{ann.source === "ai" ? `AI annotation (${ann.model ?? "model"})` : `Annotation (deterministic: ${ann.fallbackReason ?? "AI unavailable"})`}:</span> {ann.summary}
                {ann.rejected.length > 0 && <span className="text-gold"> Rejected AI output: {ann.rejected.length} item(s) failed validation or grounding.</span>}
              </p>
            )}
            {aiSignalsLine(data!.chartSignals) && <p className="text-muted">{aiSignalsLine(data!.chartSignals)}</p>}
            {data!.notices.map((n) => <p key={n} className="text-gold">{n}</p>)}
            {(skipped.length > 0 || (data!.specIssues?.length ?? 0) > 0) && (
              <p className="text-muted" title={[...skipped.map((s) => `${s.id}: ${s.reason}`), ...(data!.specIssues ?? []).map((s) => `${s.path}: ${s.message}`)].join("\n")}>
                Not drawn: {skipped.length} element(s) outside the loaded bars{data!.specIssues?.length ? `, ${data!.specIssues.length} rejected by the spec validator` : ""}.
              </p>
            )}
            <p className="text-muted">Levels and zones come from the deterministic engines and pass the same validator as AI output; AI levels are drawn only when grounded in computed values. Research only, not investment advice.</p>
          </>
        )}
      </div>
      <button onClick={onClose} aria-label="Hide TradeVision" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
    </div>
  );
}
