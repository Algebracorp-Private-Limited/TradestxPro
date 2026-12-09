/**
 * Adapter between the /charts ChartEngine and the single SDK drawing engine (B.03.4). The SDK DrawingManager
 * already owns creation, preview, selection, anchor editing, drag, undo/redo, keyboard, magnet snapping and
 * hit-testing; this adapter gives it the /charts geometry (bar index ↔ x, price ↔ y per pane and scale) and
 * time axis, so the /charts workspace no longer needs its own drawing engine. Pure: works with any object
 * exposing the engine's public geometry methods (unit-tested with a fake).
 */
import type { DrawingHost, Geo } from "../xchart-sdk/drawings/manager.ts";
import type { DrawingEvent } from "../xchart-sdk/drawings/types.ts";
import { timeAxis, type TimeAxis } from "./time-axis.ts";

export type EngineGeometry = {
  xOfIndex(i: number): number;
  getPlotWidth(): number;
  getPanes(): { id: string; top: number; height: number }[];
  priceToY(p: number, paneId?: string, scaleId?: string): number | null;
  yToPrice(y: number, paneId?: string, scaleId?: string): number | null;
  requestRedraw(): void;
};
export type HostBar = { t: number; o: number; h: number; l: number; c: number };

export type HostSource = {
  engine(): EngineGeometry | null;
  bars(): readonly HostBar[];
  fmt(p: number): string;
  timeLabel(t: number): string;
  emit(e: DrawingEvent): void;
};

/** Builds a DrawingHost; the time axis is cached per bar array (anchors are times, so a new array re-derives x). */
export function createDrawingHost(src: HostSource): DrawingHost {
  let cacheBars: readonly HostBar[] | null = null;
  let axis: TimeAxis = timeAxis([]);
  const ax = () => {
    const b = src.bars();
    if (b !== cacheBars) {
      cacheBars = b;
      axis = timeAxis(b.map((x) => x.t));
    }
    return axis;
  };
  return {
    indexOfTime: (t) => ax().indexOfTime(t),
    timeAt: (i) => ax().timeAt(i),
    domain: () => "time",
    bar: (i) => src.bars()[i],
    barCount: () => src.bars().length,
    geometry: (paneId = "main", scaleId = "right"): Geo | null => {
      const e = src.engine();
      if (!e) return null;
      const box = e.getPanes().find((p) => p.id === paneId);
      if (!box) return null;
      if (scaleId !== "right" && e.priceToY(1, paneId, scaleId) === null && e.priceToY(-1, paneId, scaleId) === null) return null;
      return {
        xOfIndex: (i) => e.xOfIndex(i),
        yOfPrice: (p) => e.priceToY(p, paneId, scaleId) ?? NaN,
        priceOfY: (y) => e.yToPrice(y, paneId, scaleId) ?? NaN,
        width: e.getPlotWidth(),
        top: box.top,
        height: box.height,
      };
    },
    fmt: (p) => src.fmt(p),
    timeLabel: (t) => src.timeLabel(t),
    redraw: () => src.engine()?.requestRedraw(),
    emit: (e) => src.emit(e),
  };
}
