"use client";

import { useMemo } from "react";
import type { EngineLayer } from "../engine";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { gammaLevels, levelDrawings } from "@/lib/xchart-pro/gamma/levels";
import { flowChainFromAnalyze, premiumFlow, type PremiumFlow } from "@/lib/xchart-pro/gamma/flow";
import { cumulativeByStrike, exposureSurface, type CumulativeProfile, type ExposureSurface } from "@/lib/xchart-pro/gamma/profiles";
import { useJson } from "./use-chart-vision";
import { chainFromAnalyze, exposureProfile, fmtInr, greekExposure, GREEK_KINDS, kindInfo, SIGN_SCENARIOS, type AnalyzeResponse, type GreekKind } from "@/lib/xchart-pro/gamma/exposure";

/** XGamma colours: purple for positive (or unsigned) exposure, slate for negative. No green/red: sign is not direction. */
const POS = "#8B5CF6", NEG = "#94a3b8";
/** Text-label layers of the exposure and flow views (strike values, wall and flip names), so a caller can hide labels and keep the bars and lines. */
export const GEX_LABEL_LAYERS: WeakSet<EngineLayer> = new WeakSet();
export const isGexLabelLayer = (l: EngineLayer) => GEX_LABEL_LAYERS.has(l);

/** view: modelled Greek exposure (B.42–B.44) or observed options flow with estimated premium (B.45). */
/** profile (B.46): the exposure profile shown under the totals: across spot (B.43), spot × IV, or cumulative by strike. */
export type ExposureProfileKind = "spot" | "surface" | "cumulative";
export type GexSettings = { expiry: string | null; scenario: string; greek: GreekKind; view: "exposure" | "flow"; profile: ExposureProfileKind };
export const DEFAULT_GEX: GexSettings = { expiry: null, scenario: "unsigned", greek: "gamma", view: "exposure", profile: "spot" };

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
    // B.45 flow uses only observed fields (volume, OI change, price); no model, no sign scenario.
    const flow = o.settings.view === "flow" ? premiumFlow(flowChainFromAnalyze(data)) : null;
    // B.46 profiles, computed only when shown.
    const surface = o.settings.view === "exposure" && o.settings.profile === "surface" ? exposureSurface(chain, kind, sc.sign) : null;
    const cumulative = o.settings.view === "exposure" && o.settings.profile === "cumulative" ? cumulativeByStrike(chain, kind, sc.sign) : null;
    return { chain, kind, gex: greekExposure(chain, kind, sc.sign), profile: exposureProfile(chain, kind, { sign: sc.sign }), levels, flow, surface, cumulative };
  }, [data, sc, o.settings.greek, o.settings.view, o.settings.profile]);

  const layers: EngineLayer[] = useMemo(() => {
    if (calc?.flow) return calc.flow.status === "ok" ? flowLayers(calc.flow.value) : [];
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
    GEX_LABEL_LAYERS.add(labels);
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
    GEX_LABEL_LAYERS.add(labels); GEX_LABEL_LAYERS.add(levelLabels);
    return [bars, levelLines, labels, levelLabels];
  }, [calc]);

  return { data, error, loading, calc, scenario: sc, layers };
}

/**
 * B.45 flow bars: at each strike, estimated call premium (purple, upper half of the strike's slot) and put premium (slate, lower half),
 * from the right edge; length ∝ premium. Labels for the three largest legs sit above the candles.
 */
function flowLayers(f: PremiumFlow): EngineLayer[] {
  const rows = f.byStrike.filter((x) => x.call.premium > 0 || x.put.premium > 0);
  const max = Math.max(...rows.flatMap((x) => [x.call.premium, x.put.premium]), 0) || 1;
  const geom = (api: Parameters<EngineLayer["draw"]>[0]) => {
    const span = Math.min(220, api.pane.width * 0.28), right = api.pane.width - 2;
    let gap = Infinity;
    for (let i = 1; i < rows.length; i++) gap = Math.min(gap, Math.abs(api.yOfPrice(rows[i].strike) - api.yOfPrice(rows[i - 1].strike)));
    return { span, right, h: Math.max(2, Math.min(12, Number.isFinite(gap) ? gap * 0.8 : 8)) };
  };
  const bars: EngineLayer = {
    pane: "main",
    z: "below",
    draw(api) {
      const { ctx } = api, { span, right, h } = geom(api), half = Math.max(1, Math.floor(h / 2));
      ctx.save();
      ctx.globalAlpha = 0.6;
      for (const r of rows) {
        const y = Math.round(api.yOfPrice(r.strike));
        if (y < -h || y > api.pane.height + h) continue;
        for (const [v, col, top] of [[r.call.premium, POS, y - half], [r.put.premium, NEG, y]] as const) {
          if (v <= 0) continue;
          const w = Math.max(1, (v / max) * span);
          ctx.fillStyle = col; ctx.fillRect(Math.round(right - w), top, Math.round(w), half);
        }
      }
      ctx.globalAlpha = 1;
      const ys = Math.round(api.yOfPrice(f.spot)) + 0.5;
      ctx.strokeStyle = POS; ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(right - span, ys); ctx.lineTo(right, ys); ctx.stroke();
      ctx.restore();
    },
  };
  const labels: EngineLayer = {
    pane: "main",
    z: "above",
    draw(api) {
      const { ctx } = api, { span, right } = geom(api);
      ctx.save();
      ctx.font = "10px ui-sans-serif, system-ui"; ctx.textAlign = "right";
      const used: number[] = [];
      for (const t of f.top.slice(0, 3)) {
        const y = Math.round(api.yOfPrice(t.strike)) + 0.5;
        if (y < 0 || y > api.pane.height || used.some((u) => Math.abs(u - y) < 13)) continue;
        used.push(y);
        const txt = `${t.strike} ${t.side === "call" ? "CE" : "PE"} · ${fmtInr(t.premium)} est. premium`;
        const tw = ctx.measureText(txt).width, tx = right - span - 6;
        ctx.globalAlpha = 0.85; ctx.fillStyle = api.theme.bg; ctx.fillRect(Math.round(tx - tw - 3), Math.round(y - 7), Math.round(tw + 6), 13);
        ctx.globalAlpha = 1; ctx.fillStyle = t.side === "call" ? POS : NEG;
        ctx.fillText(txt, tx, y + 3);
      }
      ctx.restore();
    },
  };
  GEX_LABEL_LAYERS.add(labels);
  return [bars, labels];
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
    <div data-testid="gex-strip" role="region" aria-label="Greek exposure" className="max-h-[30vh] space-y-1 overflow-y-auto border-t border-line px-3 py-1.5 text-[11px] sm:max-h-none">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold" style={{ color: POS }}>{settings.view === "flow" ? "XGamma · Options flow (observed volume, estimated premium)" : `XGamma · ${info.label} (modelled)`}</span>
        <label className="inline-flex items-center gap-1 text-muted">View
          <select aria-label="XGamma view" className={sel} value={settings.view} onChange={(e) => onSettings({ ...settings, view: e.target.value as GexSettings["view"] })}>
            <option value="exposure">Greek exposure</option>
            <option value="flow">Options and premium flow</option>
          </select>
        </label>
        {settings.view === "exposure" && <label className="inline-flex items-center gap-1 text-muted">Greek
          <select aria-label="Exposure Greek" className={sel} value={settings.greek} onChange={(e) => onSettings({ ...settings, greek: e.target.value as GreekKind })}>
            {GREEK_KINDS.map((k) => <option key={k.id} value={k.id}>{k.short} · {k.label}</option>)}
          </select>
        </label>}
        {expiries.length > 0 && (
          <label className="inline-flex items-center gap-1 text-muted">Expiry
            <select aria-label="GEX expiry" className={sel} value={settings.expiry ?? calc?.chain.expiry ?? ""} onChange={(e) => onSettings({ ...settings, expiry: e.target.value || null })}>
              {expiries.slice(0, 12).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        )}
        {settings.view === "exposure" && <label className="inline-flex items-center gap-1 text-muted">Profile
          <select aria-label="Exposure profile" className={sel} value={settings.profile} onChange={(e) => onSettings({ ...settings, profile: e.target.value as ExposureProfileKind })}>
            <option value="spot">Across spot</option>
            <option value="surface">Spot × IV</option>
            <option value="cumulative">Cumulative by strike</option>
          </select>
        </label>}
        {settings.view === "exposure" && <label className="inline-flex items-center gap-1 text-muted">Sign
          <select aria-label="GEX sign assumption" className={sel} value={settings.scenario} onChange={(e) => onSettings({ ...settings, scenario: e.target.value })}>
            {SIGN_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>}
        <button onClick={onClose} aria-label="Close Greek exposure" className="ml-auto text-muted hover:text-white">✕</button>
      </div>
      {unavailable ? <p className="text-muted">{unavailable}</p>
        : loading ? <p className="text-muted">Loading the option chain…</p>
        : error ? <p role="alert" className="text-down">{error}</p>
        : calc?.flow ? <Flow r={calc.flow} stamp={stamp} />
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
            {settings.profile === "spot" && prof && <Profile points={prof.points} spot={g.spot} signed={sc.id !== "unsigned" || settings.greek === "delta" || settings.greek === "vanna" || settings.greek === "charm"} />}
            {settings.profile === "surface" && calc!.surface && (calc!.surface.status === "ok" ? <Surface s={calc!.surface.value} per={info.per} /> : <p className="text-muted">{calc!.surface.reason}</p>)}
            {settings.profile === "cumulative" && calc!.cumulative && (calc!.cumulative.status === "ok" ? <Cumulative c={calc!.cumulative.value} spot={g.spot} per={info.per} /> : <p className="text-muted">{calc!.cumulative.reason}</p>)}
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

/** B.45: options flow and estimated premium flow of the current chain snapshot. */
function Flow({ r, stamp }: { r: NonNullable<Calc["flow"]>; stamp: string }) {
  if (r.status !== "ok") return <p className="text-muted">{r.reason}</p>;
  const f = r.value, t = f.totals, pct = (x: number) => `${(x * 100).toFixed(0)}%`, qty = (x: number) => Math.round(x).toLocaleString("en-IN");
  const mz = (k: "call" | "put") => `ITM ${pct(f.moneyness[k].itm.share)} · near ${pct(f.moneyness[k].atm.share)} · OTM ${pct(f.moneyness[k].otm.share)}`;
  return (
    <div data-testid="flow-panel" className="space-y-0.5 text-soft">
      <p data-testid="flow-summary">
        Estimated premium: calls <span style={{ color: POS }}>{fmtInr(t.callPremium)}</span>, puts <span style={{ color: NEG }}>{fmtInr(t.putPremium)}</span> (put/call {t.premiumPcr ?? "—"}) · volume calls {qty(t.callVolume)}, puts {qty(t.putVolume)} (put/call {t.volumePcr ?? "—"}) · spot {f.spot.toFixed(2)} · {f.expiry} · {stamp}
      </p>
      <p>By moneyness (±{f.settings.atmBandPct}% of spot is near the money): calls {mz("call")}; puts {mz("put")}</p>
      <p>Premium of the net OI change: calls {fmtInr(t.callOiChangePremium)}, puts {fmtInr(t.putOiChangePremium)} (positive = open interest added in the session, negative = reduced)</p>
      <p>Largest: {f.top.slice(0, 4).map((x) => `${x.strike} ${x.side === "call" ? "CE" : "PE"} ${fmtInr(x.premium)} (${pct(x.share)})`).join(" · ")}</p>
      <p data-testid="flow-activity">
        Volume ≥ {f.settings.unusualRatio}× OI (and ≥ {pct(f.settings.minVolumeShare)} of its side&apos;s volume): {f.activity.length ? f.activity.map((a) => `${a.strike} ${a.side === "call" ? "CE" : "PE"} ${a.volOi}× (${fmtInr(a.premium)})`).join(" · ") : "none"}
      </p>
      <details className="text-muted">
        <summary className="cursor-pointer">Method and limits: estimated premium; no trades, sides or participants</summary>
        Premium is estimated as session volume × {f.priceBasis}; it is not the exchange&apos;s reported turnover, which uses each trade&apos;s own price. Volume and OI are quantities of the underlying (lot {f.lotSize ?? "—"}).
        {" "}Coverage: {f.coverage.priced} of {f.coverage.legsWithVolume} contracts with volume have a price ({pct(f.coverage.pricedVolumeShare)} of volume){f.coverage.unpriced ? `; ${f.coverage.unpriced} without a price left out of premium` : ""}.
        {" "}{f.text} High volume relative to OI is a descriptive screen, not evidence of who traded.
      </details>
    </div>
  );
}

/** B.46: model total on a grid of spot (columns) and IV multiplier (rows). Purple positive, slate negative; opacity ∝ |value|. */
function Surface({ s, per }: { s: ExposureSurface; per: string }) {
  const W = 600, rowH = 14, padL = 44, H = s.ivScales.length * rowH + 14;
  const cw = (W - padL) / s.spots.length, m = Math.max(Math.abs(s.min), Math.abs(s.max)) || 1;
  const xOf = (S: number) => padL + ((S - s.spots[0]) / (s.spots[s.spots.length - 1] - s.spots[0])) * (W - padL - cw) + cw / 2;
  const rows = [...s.ivScales.keys()].reverse(); // highest IV on top
  return (
    <figure data-testid="gex-surface" className="max-w-xl">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Modelled exposure for spot ${s.spots[0].toFixed(0)} to ${s.spots[s.spots.length - 1].toFixed(0)} and IV × ${s.ivScales[0]} to ${s.ivScales[s.ivScales.length - 1]}`}>
        {rows.map((iv, r) => (
          <g key={iv}>
            <text x={padL - 4} y={r * rowH + rowH - 4} textAnchor="end" className="fill-current text-muted" fontSize="9">IV ×{s.ivScales[iv].toFixed(2)}</text>
            {s.values[iv].map((v, k) => <rect key={k} x={padL + k * cw} y={r * rowH} width={cw - 0.5} height={rowH - 1} fill={v >= 0 ? POS : NEG} fillOpacity={0.12 + 0.78 * (Math.abs(v) / m)}><title>{`spot ${s.spots[k].toFixed(1)}, IV ×${s.ivScales[iv].toFixed(2)}: ${fmtInr(v)}${per ? ` ${per}` : ""}`}</title></rect>)}
            {s.zeros[iv].map((z) => <line key={z} x1={xOf(z)} x2={xOf(z)} y1={r * rowH} y2={r * rowH + rowH - 1} stroke="currentColor" strokeWidth="1.5" className="text-soft" />)}
          </g>
        ))}
        <line x1={xOf(s.spot)} x2={xOf(s.spot)} y1="0" y2={s.ivScales.length * rowH} stroke="currentColor" strokeDasharray="2 2" className="text-muted" />
        <text x={padL} y={H - 2} fontSize="9" className="fill-current text-muted">{s.spots[0].toFixed(0)}</text>
        <text x={W} y={H - 2} fontSize="9" textAnchor="end" className="fill-current text-muted">{s.spots[s.spots.length - 1].toFixed(0)}</text>
      </svg>
      <figcaption className="text-muted">
        Model total at spot ±{s.rangePct}% (columns) with every contract&apos;s IV scaled by the row multiplier, time to expiry fixed; range {fmtInr(s.min)} to {fmtInr(s.max)}{per ? ` ${per}` : ""}.
        {s.zeros.some((z) => z.length) ? ` Short vertical marks: where the total changes sign at that IV (${s.ivScales.map((m, i) => `×${m.toFixed(2)}: ${s.zeros[i].length ? s.zeros[i].map((z) => z.toFixed(0)).join("/") : "none"}`).join("; ")}).` : " The total keeps one sign across the grid."} A model sensitivity, not a forecast.
      </figcaption>
    </figure>
  );
}

/** B.46: running sum of per-strike exposure from the lowest strike up, with the exposure-weighted median strike. */
function Cumulative({ c, spot, per }: { c: CumulativeProfile; spot: number; per: string }) {
  const W = 600, H = 70, pad = 3, pts = c.points;
  if (pts.length < 2) return <p className="text-muted">Too few strikes for a cumulative profile.</p>;
  const vs = pts.map((p) => p.cumulative), lo = Math.min(0, ...vs), hi = Math.max(0, ...vs), rng = hi - lo || 1;
  const k0 = pts[0].strike, k1 = pts[pts.length - 1].strike;
  const x = (k: number) => ((k - k0) / (k1 - k0)) * W, y = (v: number) => pad + (H - 2 * pad) * (1 - (v - lo) / rng);
  return (
    <figure data-testid="gex-cumulative" className="max-w-xl">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label={`Cumulative modelled exposure by strike from ${k0} to ${k1}`}>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="text-line" stroke="currentColor" vectorEffect="non-scaling-stroke" />
        {spot >= k0 && spot <= k1 && <line x1={x(spot)} x2={x(spot)} y1="0" y2={H} className="text-muted" stroke="currentColor" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />}
        {c.medianStrike !== null && <line x1={x(c.medianStrike)} x2={x(c.medianStrike)} y1="0" y2={H} stroke={POS} strokeDasharray="4 2" vectorEffect="non-scaling-stroke" />}
        <polyline points={pts.map((p) => `${x(p.strike).toFixed(1)},${y(p.cumulative).toFixed(1)}`).join(" ")} fill="none" stroke={POS} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="text-muted">
        Running total from strike {k0} up to {k1}: {fmtInr(c.total)}{per ? ` ${per}` : ""} at the top · half of the absolute exposure lies at or below {c.medianStrike ?? "—"} (dashed purple; dotted = spot)
        {c.signChanges.length ? ` · running total changes sign near ${c.signChanges.map((k) => k.toFixed(0)).join(", ")}` : ""}. Describes where the modelled exposure sits across strikes; not a level forecast.
      </figcaption>
    </figure>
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
