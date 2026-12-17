"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ChartEngine, CrosshairInfo } from "../engine";
import { syncIndex, tfSeconds, type CrossBus } from "@/lib/xchart-pro/templates/xtemplates";

/**
 * Links one chart's crosshair to the others on `bus` (B.67). Another chart's crosshair time is mapped to the bar of
 * this chart that contains it (`syncIndex`) and drawn as a dashed line with no price line, because prices of two
 * instruments or timeframes are not comparable. Returns the handler for this chart's own `onCrosshair`.
 */
export function useCrossSync(bus: CrossBus, enabled: boolean, source: number, tf: string, times: readonly number[], engineRef: React.RefObject<ChartEngine | null>) {
  const st = useRef({ enabled, tf, times });
  const applied = useRef<number | null>(null);
  useEffect(() => {
    st.current = { enabled, tf, times };
  });
  useEffect(() => bus.subscribe((m) => {
    if (m.source === source) return;
    const s = st.current;
    const idx = s.enabled && m.t !== null ? syncIndex(s.times, m.t, tfSeconds(m.tf), tfSeconds(s.tf)) : null;
    if (idx === applied.current) return;
    applied.current = idx;
    engineRef.current?.setCrosshair(idx === null ? null : { index: idx, price: null });
  }), [bus, source, engineRef]);
  useEffect(() => {
    if (enabled) return;
    applied.current = null;
    engineRef.current?.setCrosshair(null);
    bus.emit({ source, t: null, tf });
  }, [enabled, bus, source, tf, engineRef]);
  return useCallback((c: CrosshairInfo) => {
    if (st.current.enabled) bus.emit({ source, t: c?.bar ? c.bar.t : null, tf: st.current.tf });
  }, [bus, source]);
}
