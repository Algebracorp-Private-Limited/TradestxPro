"use client";

import { useMemo, useRef, useState } from "react";
import { PriceChart, type ActiveIndicator, type ChartStyle } from "../price-chart";
import { useBars } from "../use-bars";
import { SymbolSearch } from "../symbol-search";
import { IndicatorPicker } from "../indicator-picker";
import { newIndicator } from "@/lib/ta/indicator-settings";
import { TERMINAL_CHART_TYPES } from "@/lib/xchart-pro/chart-types";
import type { CellIndicator, ChartCellConfig } from "@/lib/xchart-pro/chart-grid";
import type { CrossBus } from "@/lib/xchart-pro/templates/xtemplates";
import type { ChartEngine } from "../engine";
import { useCrossSync } from "./cross-sync";

const EOD_TFS = ["1D", "1W", "1M"];
const LIVE_TFS = ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"];

export const toActive = (list: CellIndicator[], tag: string): ActiveIndicator[] =>
  list.map((x, i) => ({ uid: `${tag}-${i}-${x.id}`, id: x.id, params: { ...x.params }, placement: x.placement, hidden: x.hidden }));
export const toCell = (list: ActiveIndicator[]): CellIndicator[] =>
  list.map((x) => ({ id: x.id, params: { ...x.params }, ...(x.placement ? { placement: x.placement } : {}), ...(x.hidden ? { hidden: true } : {}) }));

/**
 * An additional chart in a multi-chart layout: its own symbol, timeframe, chart type and indicators, and the same
 * per-pane log/auto scales, axis stretching and panning as the main chart. Drawings and analytical panels stay on the
 * main chart.
 */
export function ChartCell({ index, cell, onChange, onRemove, onMakeMain, bus, linkCross = false, linkSymbol = false }: {
  index: number;
  /** Crosshair link (B.67): this chart shows the others' crosshair time and reports its own. */
  bus: CrossBus;
  linkCross?: boolean;
  /** Symbol link (B.67): the symbol follows the main chart, so the picker changes the main chart instead. */
  linkSymbol?: boolean;
  cell: ChartCellConfig;
  onChange: (c: ChartCellConfig) => void;
  onRemove: () => void;
  onMakeMain: () => void;
}) {
  const data = useBars(cell.symbol, cell.tf);
  // Sub-pane heights (drag the separators, as on the main chart); kept for this cell while the page is open.
  const [paneSizes, setPaneSizes] = useState<Record<string, number> | undefined>(undefined);
  const [picker, setPicker] = useState(false);
  const live = cell.symbol.startsWith("DELTA:");
  const tfs = data.tfs.length ? data.tfs : live ? LIVE_TFS : EOD_TFS;
  // A template or a linked symbol change can ask for a timeframe this source does not serve (broker data has no 1M);
  // the API would answer with another timeframe, so those bars are not drawn under this label.
  const tfMissing = data.status === "ready" && data.tfs.length > 0 && !data.tfs.includes(cell.tf);
  const active = useMemo(() => toActive(cell.indicators, `c${index}`), [cell.indicators, index]);
  const timeStyles = TERMINAL_CHART_TYPES.filter((t) => t.axis === "time");
  const style = timeStyles.some((t) => t.id === cell.style) ? (cell.style as ChartStyle) : "candles";
  const engineRef = useRef<ChartEngine | null>(null);
  const times = useMemo(() => data.bars.map((b) => b.t), [data.bars]);
  const onCross = useCrossSync(bus, linkCross, index, cell.tf, times, engineRef);

  return (
    <section aria-label={`Chart ${index + 1}: ${cell.symbol}`} className="flex h-full min-h-0 min-w-0 flex-col bg-panel">
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-1.5 py-1 text-[11px]">
        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-muted">{index + 1}</span>
        {(linkSymbol || linkCross) && <span data-testid={`xpro-cell-link-${index}`} title={`Linked to the main chart: ${[linkSymbol && "symbol", linkCross && "crosshair"].filter(Boolean).join(" and ")}`} className="rounded px-1 text-[10px] font-semibold" style={{ color: "#64748B" }}>⛓</span>}
        <SymbolSearch symbol={cell.symbol} name={data.name} buttonId={`xpro-cell-symbol-${index}`} onPick={(s) => onChange({ ...cell, symbol: s, tf: s.startsWith("DELTA:") ? "1h" : "1D" })} />
        <select aria-label={`Timeframe for chart ${index + 1}`} value={cell.tf} onChange={(e) => onChange({ ...cell, tf: e.target.value })} className="h-7 rounded-md border border-line bg-ink px-1.5 text-soft">
          {tfMissing && <option value={cell.tf}>{cell.tf} (not available)</option>}
          {tfs.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select aria-label={`Chart type for chart ${index + 1}`} value={style} onChange={(e) => onChange({ ...cell, style: e.target.value })} className="h-7 rounded-md border border-line bg-ink px-1.5 text-soft">
          {timeStyles.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <button onClick={() => setPicker(true)} className="h-7 rounded-md border border-line px-2 text-soft hover:bg-white/5">
          <span className="font-serif italic">ƒx</span>{cell.indicators.length ? <span className="ml-1 text-muted">{cell.indicators.length}</span> : null}
        </button>
        <span className="ml-auto flex items-center gap-0.5">
          <button onClick={onMakeMain} title="Make this the main chart (drawings, studies and panels)" className="h-7 rounded-md px-1.5 text-muted hover:bg-white/5 hover:text-soft">Main</button>
          <button onClick={onRemove} aria-label={`Delete chart ${index + 1}`} title="Delete this chart" className="h-7 w-7 rounded-md text-muted hover:bg-white/5 hover:text-down">✕</button>
        </span>
      </div>
      <div className="relative min-h-0 flex-1">
        {tfMissing ? (
          <div data-testid={`xpro-cell-tf-missing-${index}`} className="grid h-full place-items-center px-3 text-center text-xs text-muted">{`${data.source || "This source"} has no ${cell.tf} bars for ${cell.symbol}. Pick one of ${tfs.join(", ")}.`}</div>
        ) : data.status === "ready" && data.bars.length > 0 ? (
          <PriceChart bars={data.bars} style={style} indicators={active} onIndicatorsChange={(l) => onChange({ ...cell, indicators: toCell(l) })} tf={cell.tf} intraday={!["1D", "1W", "1M"].includes(cell.tf)} engineRef={engineRef} onCrosshair={onCross} paneSizes={paneSizes} onPaneResize={(sz) => setPaneSizes(Object.keys(sz).length ? sz : undefined)} className="h-full" />
        ) : (
          <div className="grid h-full place-items-center text-xs text-muted">{data.status === "error" ? data.error : data.status === "ready" ? "No price history for this symbol yet." : "Loading chart…"}</div>
        )}
      </div>
      {picker && (
        <IndicatorPicker
          active={active}
          onRemove={(uid) => onChange({ ...cell, indicators: toCell(active.filter((x) => x.uid !== uid)) })}
          onClose={() => setPicker(false)}
          onAdd={(def) => onChange({ ...cell, indicators: toCell([...active, newIndicator(def)]).slice(0, 30) })}
        />
      )}
    </section>
  );
}
