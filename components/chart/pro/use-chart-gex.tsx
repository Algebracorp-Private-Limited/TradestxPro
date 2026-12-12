"use client";

import { useMemo } from "react";
import type { EngineLayer } from "../engine";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { gammaLevels, levelDrawings } from "@/lib/xchart-pro/gamma/levels";
import { useJson } from "./use-chart-vision";
import { chainFromAnalyze, exposureProfile, fmtInr, greekExposure, GREEK_KINDS, kindInfo, SIGN_SCENARIOS, type AnalyzeResponse, type GreekKind } from "@/lib/xchart-pro/gamma/exposure";

/** XGamma colours: purple for positive (or unsigned) exposure, slate for negative. No green/red: sign is not direction. */
const POS = "#8B5CF6", NEG = "#94a3b8";
export type GexSettings = { expiry: string | null; scenario: string; greek: GreekKind };
export const DEFAULT_GEX: GexSettings = { expiry: null, scenario: "unsigned", greek: "gamma" };

/**
 * Modelled Greek exposure on the chart (B.42 gamma; B.43 delta, vanna, charm, vega): the existing chain-analytics route (one request per underlying/expiry),
 * horizontal bars at each strike from the right edge of the price pane, length ∝ |exposure|. Current chain only.
 */
export function useChartGex(o: { enabled: boolean; underlying: string | null; settings: GexSettings }) {
  const url = o.enabled && o.underlying ? `/api/intelligence/option-chain/analyze?u=${encodeURIComponent(o.underlying)}${o.settings.expiry ? `&expiry=${o.settings.expiry}` : ""}` : null;
  const { data, error, loading } = useJson<AnalyzeResponse & { expiries: string[] }>(url);
  const sc = SIGN_SCENARIOS.find((s) => s.id === o.settings.scenario) ?? SIGN_SCENARIOS[0];
  const calc = useMemo(() => {
    if (!data) return null;
    // Valuation time = when the server received the chain (provenance.receivedAt), else the chain's exchange time.
    // Deterministic per response: the same response always gives the same numbers.
    const t = Date.parse(data.provenance?.receivedAt ?? "") || Date.parse(data.provenance?.exchangeTime ?? "");
    if (!Number.isFinite(t)) return null;
    const nowS = Math.floor(t / 1000);
    const chain = chainFromAnalyze(data, nowS);
    const kind = o.settings.greek;
    // B.44 levels (walls, flip, regime) belong to the gamma view only.
    const levels = kind === "gamma" ? gammaLevels(chain, { sign: sc.sign }) : null;
    return { chain, kind, gex: greekExposure(chain, kind, sc.sign), profile: exposureProfile(chain, kind, { sign: sc.sign }), levels };
  }, [data, sc, o.settings.greek]);

  const layers: EngineLayer[] = useMemo(() => {
    const g = calc?.gex;
    if (!g || g.status !== "ok") return [];
    const rows = g.value.result.byStrike.filter((x) => x.value !== 0);
    const max = Math.max(...rows.map((x) => Math.abs(x.value)), 0) || 1;
    const spot = g.value.spot, per = kindInfo(g.value.kind).per;
    const bars: EngineLayer = {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api;
        const span = Math.min(220, api.pane.width * 0.28), right = api.pane.width - 2;
        // Bar thickness: about 70% of the distance between neighbouring strikes on screen, 2–10 px.
        const ks = rows.map((r) => r.strike);
        let gap = Infinity;
        for (let i = 1; i < ks.length; i++) gap = Math.min(gap, Math.abs(api.yOfPrice(ks[i]) - api.yOfPrice(ks[i - 1])));
        const h = Math.max(2, Math.min(10, Number.isFinite(gap) ? gap * 0.7 : 6));
        ctx.save();
        for (const r of rows) {
          const y = api.yOfPrice(r.strike);
          if (y < -h || y > api.pane.height + h) continue;
          const w = Math.max(1, (Math.abs(r.value) / max) * span);
          ctx.globalAlpha = 0.55;
          ctx.fillStyle = r.value >= 0 ? POS : NEG;
          ctx.fillRect(Math.round(right - w), Math.round(y - h / 2), Math.round(w), Math.max(1, Math.round(h)));
        }
        ctx.globalAlpha = 1;
        ctx.textAlign = "left";
        const ys = Math.round(api.yOfPrice(spot)) + 0.5;
        ctx.strokeStyle = POS; ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(right - span, ys); ctx.lineTo(right, ys); ctx.stroke();
        ctx.restore();
      },
    };
    // Labels for the three largest strikes sit above the candles so they stay readable.
    const labels: EngineLayer = {
      pane: "main",
      z: "above",
      draw(api) {
        const { ctx } = api;
        const span = Math.min(220, api.pane.width * 0.28), right = api.pane.width - 2;
        ctx.save();
        const used: number[] = [];
        for (const t of g.value.top.slice(0, 3)) {
          const y = Math.round(api.yOfPrice(t.strike)) + 0.5;
          // Skip a label that would overlap one already drawn (strikes close together at this zoom).
          if (y < 0 || y > api.pane.height || used.some((u) => Math.abs(u - y) < 13)) continue;
          used.push(y);
          const txt = `${t.strike} · ${fmtInr(t.value)}${per ? ` ${per}` : ""}`;
          ctx.font = "10px ui-sans-serif, system-ui"; ctx.textAlign = "right";
          const tw = ctx.measureText(txt).width, tx = right - span - 6;
          ctx.globalAlpha = 0.85; ctx.fillStyle = api.theme.bg; ctx.fillRect(Math.round(tx - tw - 3), Math.round(y - 7), Math.round(tw + 6), 13);
          ctx.globalAlpha = 1; ctx.fillStyle = t.value >= 0 ? POS : NEG;
          ctx.fillText(txt, tx, y + 3);
        }
        ctx.restore();
      },
    };
    const lv = calc?.levels?.status === "ok" ? calc.levels.value : null;
    if (!lv) return [bars, labels];
    const marks: { price: number; text: string; dash: number[] }[] = [];
    if (lv.walls.call) marks.push({ price: lv.walls.call.strike, text: `Call wall ${lv.walls.call.strike} (modelled)`, dash: [6, 4] });
    if (lv.walls.put) marks.push({ price: lv.walls.put.strike, text: `Put wall ${lv.walls.put.strike} (modelled)`, dash: [6, 4] });
    if (lv.flip.value !== null) marks.push({ price: lv.flip.value, text: `Gamma flip ${lv.flip.value.toFixed(1)} (scenario)`, dash: [] });
    // Walls and the flip span the price pane; the flip's uncertainty band is a light shaded strip.
    const levelLines: EngineLayer = {
      pane: "main",
      z: "below",
      draw(api) {
        const { ctx } = api, w = api.pane.width;
        ctx.save();
        if (lv.flip.band) {
          const y0 = api.yOfPrice(lv.flip.band[1]), y1 = api.yOfPrice(lv.flip.band[0]);
          ctx.globalAlpha = 0.1; ctx.fillStyle = POS; ctx.fillRect(0, Math.min(y0, y1), w, Math.max(1, Math.abs(y1 - y0)));
          ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = POS; ctx.lineWidth = 1;
        for (const m of marks) {
          const y = Math.round(api.yOfPrice(m.price)) + 0.5;
          if (y < 0 || y > api.pane.height) continue;
          ctx.setLineDash(m.dash); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        ctx.restore();
      },
    };
    const levelLabels: EngineLayer = {
      pane: "main",
      z: "above",
      draw(api) {
        const { ctx } = api;
        ctx.save();
        ctx.font = "10px ui-sans-serif, system-ui"; ctx.textAlign = "left";
        // Labels sit just above their line; one that would collide with the previous label goes below its line.
        let prev = -Infinity;
        for (const m of [...marks].sort((x, z) => z.price - x.price)) {
          const y = Math.round(api.yOfPrice(m.price)) + 0.5;
          if (y < 8 || y > api.pane.height - 4) continue;
          const top = y - 14 < prev + 1 ? y + 2 : y - 14;
          prev = top + 12;
          const tw = ctx.measureText(m.text).width;
          ctx.globalAlpha = 0.85; ctx.fillStyle = api.theme.bg; ctx.fillRect(6, top, tw + 6, 12);
          ctx.globalAlpha = 1; ctx.fillStyle = POS; ctx.fillText(m.text, 9, top + 9);
        }
        ctx.restore();
      },
    };
    return [bars, levelLines, labels, levelLabels];
  }, [calc]);

  return { data, error, loading, calc, scenario: sc, layers };
}

const GREEK_SOURCE: Record<GreekKind, string> = {
  gamma: "Gamma from the broker where supplied, else Black-Scholes on each contract's IV.",
  delta: "Delta from the broker where supplied, else Black-Scholes on each contract's IV; a put's delta is negative, so call and put exposure partly offset even unsigned.",
  vanna: "Vanna (change of delta per vol point) from Black-Scholes on each contract's IV.",
  charm: "Charm (change of delta per calendar day that passes) from Black-Scholes on each contract's IV, holding spot and IV fixed.",
  vega: "Vega from the broker where supplied, else Black-Scholes on each contract's IV.",
};

type Calc = NonNullable<ReturnType<typeof useChartGex>["calc"]>;

/** Strip under the chart: totals, controls, top strikes, the spot profile and the assumptions. */
export function GexStrip({ calc, error, loading, unavailable, expiries, settings, onSettings, onClose, onPin }: { calc: Calc | null; error: string | null; loading: boolean; unavailable: string | null; expiries: string[]; settings: GexSettings; onSettings(s: GexSettings): void; onClose(): void; onPin?(d: DrawingSpec[]): void }) {
  const sel = "h-6 rounded border border-line bg-panel-2 px-1 text-[11px]";
  const g = calc?.gex.status === "ok" ? calc.gex.value : null;
  const prof = calc?.profile.status === "ok" ? calc.profile.value : null;
  const sc = SIGN_SCENARIOS.find((s) => s.id === settings.scenario) ?? SIGN_SCENARIOS[0];
  const info = kindInfo(settings.greek);
  const stamp = calc ? (calc.chain.source === "eod" ? `${calc.chain.provider} ${calc.chain.exchangeTime ? new Date(calc.chain.exchangeTime * 1000).toISOString().slice(0, 10) : ""} (end of day)` : `${calc.chain.provider} (live chain)`) : "";
  return (
    <div data-testid="gex-strip" role="region" aria-label="Greek exposure" className="space-y-1 border-t border-line px-3 py-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold" style={{ color: POS }}>XGamma · {info.label} (modelled)</span>
        <label className="inline-flex items-center gap-1 text-muted">Greek
          <select aria-label="Exposure Greek" className={sel} value={settings.greek} onChange={(e) => onSettings({ ...settings, greek: e.target.value as GreekKind })}>
            {GREEK_KINDS.map((k) => <option key={k.id} value={k.id}>{k.short} · {k.label}</option>)}
          </select>
        </label>
        {expiries.length > 0 && (
          <label className="inline-flex items-center gap-1 text-muted">Expiry
            <select aria-label="GEX expiry" className={sel} value={settings.expiry ?? calc?.chain.expiry ?? ""} onChange={(e) => onSettings({ ...settings, expiry: e.target.value || null })}>
              {expiries.slice(0, 12).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        )}
        <label className="inline-flex items-center gap-1 text-muted">Sign
          <select aria-label="GEX sign assumption" className={sel} value={settings.scenario} onChange={(e) => onSettings({ ...settings, scenario: e.target.value })}>
            {SIGN_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <button onClick={onClose} aria-label="Close Greek exposure" className="ml-auto text-muted hover:text-white">✕</button>
      </div>
      {unavailable ? <p className="text-muted">{unavailable}</p>
        : loading ? <p className="text-muted">Loading the option chain…</p>
        : error ? <p role="alert" className="text-down">{error}</p>
        : calc && calc.gex.status !== "ok" ? <p className="text-muted">{calc.gex.reason}</p>
        : g && (
          <>
            <p data-testid="gex-summary" className="text-soft">
              Total {fmtInr(g.result.total)}{info.per ? ` ${info.per}` : ""} (calls {fmtInr(g.callTotal)}, puts {fmtInr(g.putTotal)}) · spot {g.spot.toFixed(2)} · {calc!.chain.expiry} ({(g.T * 365).toFixed(1)} days) · {stamp}
            </p>
            <p className="text-soft">
              Largest: {g.top.slice(0, 3).map((t) => `${t.strike} (${fmtInr(t.value)}, ${(t.share * 100).toFixed(0)}%)`).join(" · ")}
              {" "}· coverage {(g.coverage.share * 100).toFixed(0)}% of OI ({g.coverage.contracts} contracts; Greeks {g.coverage.greeks.broker} from the broker, {g.coverage.greeks.model} computed{g.coverage.skipped ? `; ${g.coverage.skipped} without ${settings.greek === "vanna" || settings.greek === "charm" ? "IV" : settings.greek} left out` : ""})
            </p>
            {calc!.levels && <Levels calc={calc!} onPin={onPin} />}
            {prof && <Profile points={prof.points} spot={g.spot} signed={sc.id !== "unsigned" || settings.greek === "delta" || settings.greek === "vanna" || settings.greek === "charm"} />}
            <p className="text-muted">
              {sc.note} {info.formula} per strike, in {info.unit}; NSE OI is a quantity of the underlying, so no lot multiplier (lot {g.lotSize ?? "—"}). {GREEK_SOURCE[settings.greek]} Open interest does not show who holds which side: this is a model, not anyone&apos;s actual positions, and the sign of exposure says nothing about direction.
              {g.errors.length ? ` Contract check: ${g.errors.join("; ")}.` : ""}
            </p>
          </>
        )}
    </div>
  );
}

/** B.44: gamma walls, the flip with its uncertainty band, and the modelled regime under the selected scenario. */
function Levels({ calc, onPin }: { calc: Calc; onPin?(d: DrawingSpec[]): void }) {
  const r = calc.levels;
  if (!r) return null;
  if (r.status !== "ok") return <p className="text-muted">Levels: {r.reason}</p>;
  const v = r.value, pct = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(1)}%`;
  const asOf = calc.chain.exchangeTime ? new Date(calc.chain.exchangeTime * 1000).toISOString().slice(0, 10) : calc.chain.expiry;
  const drawings = levelDrawings(v, Math.floor(calc.chain.valuationTime), asOf);
  return (
    <div data-testid="gex-levels" className="space-y-0.5 text-soft">
      <p>
        Walls: call {v.walls.call ? `${v.walls.call.strike} (${(v.walls.call.share * 100).toFixed(0)}% of call exposure, ${pct(v.walls.call.distancePct)} from spot)` : "—"} · put {v.walls.put ? `${v.walls.put.strike} (${(v.walls.put.share * 100).toFixed(0)}% of put exposure, ${pct(v.walls.put.distancePct)})` : "—"}
        {" "}· largest observed OI: calls {v.walls.callOi?.strike ?? "—"}, puts {v.walls.putOi?.strike ?? "—"}
      </p>
      <p>
        Flip: {v.flip.value !== null
          ? `${v.flip.value.toFixed(1)} (${pct(((v.flip.value - v.spot) / v.spot) * 100)} from spot; band ${v.flip.band![0].toFixed(1)}–${v.flip.band![1].toFixed(1)} for IV ×${(1 - v.ivShift).toFixed(2)}–${(1 + v.ivShift).toFixed(2)}${v.flip.crossings.length > 1 ? `; ${v.flip.crossings.length} crossings in ±${v.rangePct}%` : ""})`
          : v.flip.reason}
        {" "}· by scenario: {v.flip.byScenario.map((b) => `${b.label.replace("Scenario: opposite side ", "")} ${b.flip !== null ? b.flip.toFixed(1) : "none"}`).join("; ")}
      </p>
      <p>
        Regime: <span className="font-semibold" style={{ color: v.regime.state === "negative" ? NEG : POS }}>{v.regime.state === "near-flip" ? "near the flip" : v.regime.state === "undefined" ? "not defined (unsigned)" : `${v.regime.state} modelled gamma`}</span>. {v.regime.text}
        {onPin && drawings.length > 0 && <button onClick={() => onPin(drawings)} className="ml-2 rounded border border-line px-1.5 hover:bg-white/5">Pin levels as drawings</button>}
      </p>
    </div>
  );
}

/** Exposure at hypothetical spot prices (IV and time fixed). */
function Profile({ points, spot, signed }: { points: { spot: number; value: number }[]; spot: number; signed: boolean }) {
  const W = 600, H = 70, pad = 2;
  const vs = points.map((p) => p.value), lo = Math.min(0, ...vs), hi = Math.max(0, ...vs), rng = hi - lo || 1;
  const x = (i: number) => (i / (points.length - 1)) * W, y = (v: number) => pad + (H - 2 * pad) * (1 - (v - lo) / rng);
  const sx = ((spot - points[0].spot) / (points[points.length - 1].spot - points[0].spot)) * W;
  return (
    <figure className="max-w-xl">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label={`Modelled exposure from ${points[0].spot.toFixed(0)} to ${points[points.length - 1].spot.toFixed(0)}`}>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="text-line" stroke="currentColor" vectorEffect="non-scaling-stroke" />
        <line x1={sx} x2={sx} y1="0" y2={H} className="text-muted" stroke="currentColor" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        <polyline points={points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")} fill="none" stroke={POS} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="text-muted">Total at spot {points[0].spot.toFixed(0)} – {points[points.length - 1].spot.toFixed(0)} (±10%), each contract&apos;s IV and time held fixed{signed ? "; the zero line is where the total changes sign (gamma levels are B.44)" : ""}. A model sensitivity, not a forecast.</figcaption>
    </figure>
  );
}
