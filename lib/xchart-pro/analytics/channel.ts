/**
 * Channel and statistical range calculations (B.05). Pure functions over an anchored window of bars: a channel
 * drawn between two anchors reads only the bars between them (clipped to loaded data), so it can never use bars
 * after its right anchor. Every band is a statistical or volatility envelope, not a guaranteed price boundary.
 * Formulas: docs/project/XCHART_CHANNEL_METHODOLOGY.md.
 */
import { ok, unavailable, type Result } from "../contracts/provenance.ts";
import { wls, type OBar } from "./core.ts";
import { quantileLine } from "./trend.ts";

export type CBar = { o: number; h: number; l: number; c: number; v?: number; oi?: number };
export type ChannelMethod = "regression" | "stdev" | "atr" | "quantile" | "adaptive" | "volume" | "vwap" | "keltner" | "donchian" | "volatility";
export type ChannelParams = { multiplier?: number; quantile?: number; period?: number };

/** A fitted channel in absolute bar-index space. Straight channels extrapolate; curves exist only on [definedFrom, to]. */
export type Channel = {
  method: ChannelMethod;
  from: number;
  to: number;
  definedFrom: number;
  straight: boolean;
  upper(i: number): number;
  lower(i: number): number;
  mid(i: number): number;
  stats: Record<string, number | string | boolean>;
  label: string;
};

export const CHANNEL_DEFAULTS: Record<ChannelMethod, Required<ChannelParams>> = {
  regression: { multiplier: 2, quantile: 0.1, period: 14 },
  stdev: { multiplier: 2, quantile: 0.1, period: 14 },
  atr: { multiplier: 2, quantile: 0.1, period: 14 },
  quantile: { multiplier: 1, quantile: 0.1, period: 14 },
  adaptive: { multiplier: 2, quantile: 0.1, period: 20 },
  volume: { multiplier: 2, quantile: 0.1, period: 14 },
  vwap: { multiplier: 2, quantile: 0.1, period: 14 },
  keltner: { multiplier: 2, quantile: 0.1, period: 20 },
  donchian: { multiplier: 1, quantile: 0.1, period: 14 },
  volatility: { multiplier: 2, quantile: 0.1, period: 20 },
};
/** Longest window for the exact O(n² log n) quantile fit. */
export const QUANTILE_MAX_BARS = 600;

const r6 = (x: number) => +x.toFixed(6);
const tp = (b: CBar) => (b.h + b.l + b.c) / 3;
const finite = (b: CBar) => [b.o, b.h, b.l, b.c].every(Number.isFinite);

function straight(method: ChannelMethod, from: number, to: number, a: number, b: number, up: number, dn: number, stats: Channel["stats"], label: string): Channel {
  const mid = (i: number) => a + b * i;
  return { method, from, to, definedFrom: from, straight: true, mid, upper: (i) => mid(i) + up, lower: (i) => mid(i) - dn, stats, label };
}
function curve(method: ChannelMethod, from: number, to: number, M: number[], U: number[], L: number[], stats: Channel["stats"], label: string): Channel {
  const at = (arr: number[]) => (i: number) => (i >= from && i <= to ? arr[Math.round(i) - from] : NaN);
  const first = M.findIndex(Number.isFinite);
  return { method, from, to, definedFrom: first < 0 ? to + 1 : from + first, straight: false, mid: at(M), upper: at(U), lower: at(L), stats, label };
}

/** Wilder ATR over the window only (anchored), seeded with the mean of the first `n` true ranges. NaN during warm-up. */
export function windowAtr(w: readonly CBar[], n: number): number[] {
  const out = new Array<number>(w.length).fill(NaN);
  let sum = 0, atr = NaN;
  for (let j = 1; j < w.length; j++) {
    const tr = Math.max(w[j].h - w[j].l, Math.abs(w[j].h - w[j - 1].c), Math.abs(w[j].l - w[j - 1].c));
    if (j <= n) {
      sum += tr;
      if (j === n) out[j] = atr = sum / n;
    } else out[j] = atr = (atr * (n - 1) + tr) / n;
  }
  return out;
}

/** OLS of close on absolute bar index with population σ of residuals (the SDK regression channel's definition). */
function olsClose(w: readonly CBar[], off: number) {
  const xs = w.map((_, j) => off + j), ys = w.map((b) => b.c);
  const f = wls(xs, ys);
  if (!f) return null;
  const ssr = ys.reduce((s, y, j) => s + (y - f.intercept - f.slope * xs[j]) ** 2, 0);
  return { ...f, sdPop: Math.sqrt(ssr / ys.length) };
}

/**
 * Fits a channel of the given method to the window `w` (w[0] is absolute bar `off`). Returns an explicit
 * unavailable result when the data the method needs is missing; never substitutes another calculation.
 */
export function fitChannel(method: ChannelMethod, w: readonly CBar[], off: number, p: ChannelParams = {}): Result<Channel> {
  const d = CHANNEL_DEFAULTS[method];
  const k = p.multiplier ?? d.multiplier, n = w.length, to = off + n - 1;
  if (n < 3) return unavailable(["history"], "none", "Need at least 3 bars between the anchors");
  if (!w.every(finite)) return unavailable(["ohlcv"], "data", "Window contains bars without finite OHLC");
  const volShare = w.filter((b) => Number.isFinite(b.v) && (b.v as number) > 0).length / n;
  const needVolume = () => unavailable(["volume"], "data", `Volume is missing on ${Math.round((1 - volShare) * 100)}% of the window (index or derived series); a volume-weighted band would be misleading`);

  switch (method) {
    case "regression": {
      const f = olsClose(w, off)!;
      return ok(straight(method, off, to, f.intercept, f.slope, k * f.sdPop, k * f.sdPop, { slopePerBar: r6(f.slope), r2: r6(f.r2), tStat: r6(f.tStat), sigma: r6(f.sdPop), n }, `±${k}σ · R² ${f.r2.toFixed(2)} · ${n} bars`));
    }
    case "stdev": {
      const mu = w.reduce((s, b) => s + b.c, 0) / n;
      const sd = Math.sqrt(w.reduce((s, b) => s + (b.c - mu) ** 2, 0) / (n - 1));
      return ok(straight(method, off, to, mu, 0, k * sd, k * sd, { mean: r6(mu), sigma: r6(sd), n }, `mean ±${k}σ · ${n} bars`));
    }
    case "atr": {
      const per = p.period ?? d.period;
      if (n < per + 1) return unavailable(["history"], "none", `ATR(${per}) needs ${per + 1} bars between the anchors`);
      const f = olsClose(w, off)!, atr = windowAtr(w, per)[n - 1];
      return ok(straight(method, off, to, f.intercept, f.slope, k * atr, k * atr, { atr: r6(atr), slopePerBar: r6(f.slope), n }, `OLS ±${k}×ATR(${per}) · ${n} bars`));
    }
    case "quantile": {
      if (n > QUANTILE_MAX_BARS) return unavailable(["history"], "none", `Exact quantile fit is limited to ${QUANTILE_MAX_BARS} bars; shorten the anchored range`);
      const tau = p.quantile ?? d.quantile;
      const xs = w.map((_, j) => off + j), ys = w.map((b) => b.c);
      const lo = quantileLine(xs, ys, tau)!, md = quantileLine(xs, ys, 0.5)!, hi = quantileLine(xs, ys, 1 - tau)!;
      const below = ys.filter((y, j) => y < lo.intercept + lo.slope * xs[j] - 1e-9).length / n;
      const above = ys.filter((y, j) => y > hi.intercept + hi.slope * xs[j] + 1e-9).length / n;
      const ch: Channel = {
        method, from: off, to, definedFrom: off, straight: true,
        mid: (i) => md.intercept + md.slope * i, upper: (i) => hi.intercept + hi.slope * i, lower: (i) => lo.intercept + lo.slope * i,
        stats: { tau, shareBelow: r6(below), shareAbove: r6(above), n }, label: `q${Math.round(tau * 100)}/q50/q${Math.round((1 - tau) * 100)} · ${n} bars`,
      };
      return ok(ch);
    }
    case "adaptive": {
      const per = Math.min(p.period ?? d.period, n - 1);
      let path = 0;
      for (let j = n - per; j < n; j++) path += Math.abs(w[j].c - w[j - 1].c);
      const er = path > 0 ? Math.abs(w[n - 1].c - w[n - 1 - per].c) / path : 0;
      const hl = 50 - er * 45;
      const xs = w.map((_, j) => off + j), ys = w.map((b) => b.c), ws = xs.map((x) => 0.5 ** ((to - x) / hl));
      const f = wls(xs, ys, ws)!;
      const sw = ws.reduce((a, b) => a + b, 0);
      const sd = Math.sqrt(ys.reduce((s, y, j) => s + ws[j] * (y - f.intercept - f.slope * xs[j]) ** 2, 0) / sw);
      return ok(straight(method, off, to, f.intercept, f.slope, k * sd, k * sd, { efficiencyRatio: r6(er), halfLife: r6(hl), slopePerBar: r6(f.slope), sigma: r6(sd), n }, `adaptive (HL ${hl.toFixed(1)}) ±${k}σ`));
    }
    case "volume": {
      if (volShare < 0.8) return needVolume();
      const xs = w.map((_, j) => off + j), ys = w.map(tp), ws = w.map((b) => (Number.isFinite(b.v) ? Math.max(0, b.v as number) : 0));
      const f = wls(xs, ys, ws);
      if (!f) return unavailable(["volume"], "data", "Volume weights are degenerate");
      const sw = ws.reduce((a, b) => a + b, 0);
      const sd = Math.sqrt(ys.reduce((s, y, j) => s + ws[j] * (y - f.intercept - f.slope * xs[j]) ** 2, 0) / sw);
      return ok(straight(method, off, to, f.intercept, f.slope, k * sd, k * sd, { slopePerBar: r6(f.slope), r2: r6(f.r2), sigma: r6(sd), n }, `volume-weighted ±${k}σ · ${n} bars`));
    }
    case "vwap": {
      if (volShare < 0.8) return needVolume();
      const M: number[] = [], U: number[] = [], L: number[] = [];
      let sv = 0, spv = 0, sp2v = 0;
      for (const b of w) {
        const v = Number.isFinite(b.v) ? Math.max(0, b.v as number) : 0, x = tp(b);
        sv += v; spv += x * v; sp2v += x * x * v;
        if (sv <= 0) { M.push(NaN); U.push(NaN); L.push(NaN); continue; }
        const vwap = spv / sv, sd = Math.sqrt(Math.max(0, sp2v / sv - vwap * vwap));
        M.push(vwap); U.push(vwap + k * sd); L.push(vwap - k * sd);
      }
      return ok(curve(method, off, to, M, U, L, { vwap: r6(M[n - 1]), sigma: r6((U[n - 1] - M[n - 1]) / (k || 1)), n }, `anchored VWAP ±${k}σ`));
    }
    case "keltner": {
      const per = p.period ?? d.period, atrN = 10;
      if (n < Math.max(per, atrN + 1)) return unavailable(["history"], "none", `Keltner(${per}, ATR ${atrN}) needs ${Math.max(per, atrN + 1)} bars between the anchors`);
      const atr = windowAtr(w, atrN), a = 2 / (per + 1);
      const M: number[] = [], U: number[] = [], L: number[] = [];
      let ema = NaN;
      for (let j = 0; j < n; j++) {
        if (j === per - 1) ema = w.slice(0, per).reduce((s, b) => s + b.c, 0) / per;
        else if (j >= per) ema = a * w[j].c + (1 - a) * ema;
        const ok_ = j >= per - 1 && Number.isFinite(atr[j]);
        M.push(ok_ ? ema : NaN); U.push(ok_ ? ema + k * atr[j] : NaN); L.push(ok_ ? ema - k * atr[j] : NaN);
      }
      return ok(curve(method, off, to, M, U, L, { ema: r6(M[n - 1]), atr: r6(atr[n - 1]), n }, `EMA(${per}) ±${k}×ATR(${atrN}) · anchored`));
    }
    case "donchian": {
      let hi = -Infinity, lo = Infinity;
      for (const b of w) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); }
      const mid = (hi + lo) / 2;
      return ok(straight(method, off, to, mid, 0, hi - mid, mid - lo, { high: hi, low: lo, width: r6(hi - lo), widthPct: r6(((hi - lo) / mid) * 100), n }, `range ${n} bars`));
    }
    case "volatility": {
      const per = p.period ?? d.period;
      const f = olsClose(w, off)!;
      const lambda = 0.94, seedN = Math.min(20, n - 1);
      let v0 = 0;
      for (let j = 1; j <= seedN; j++) v0 += Math.log(w[j].c / w[j - 1].c) ** 2;
      let v = v0 / seedN;
      const M: number[] = [NaN], U: number[] = [NaN], L: number[] = [NaN];
      for (let j = 1; j < n; j++) {
        const r = Math.log(w[j].c / w[j - 1].c);
        if (j > seedN) v = lambda * v + (1 - lambda) * r * r;
        const m = f.intercept + f.slope * (off + j);
        const hw = k * Math.sqrt(v) * Math.sqrt(per) * m;
        M.push(j >= seedN ? m : NaN); U.push(j >= seedN ? m + hw : NaN); L.push(j >= seedN ? m - hw : NaN);
      }
      return ok(curve(method, off, to, M, U, L, { ewmaSigmaPerBar: r6(Math.sqrt(v)), horizonBars: per, slopePerBar: r6(f.slope), n }, `OLS ±${k}×EWMA σ·√${per}`));
    }
  }
}

// ---------------------------------------------------------------- lifecycle and historical testing
export type ChannelLife = {
  breakoutAt: number | null; breakdownAt: number | null; retestAt: number | null; failAt: number | null; touchesUpper: number[]; touchesLower: number[];
};

/**
 * Walks bars (start, asOf]. Breakout/breakdown: `confirmBars` consecutive closes beyond the upper/lower boundary by more than
 * `tol`. Retest: after a break, a bar reaches back to the broken boundary within `tol` and closes on the break side.
 * Failure: after a break, a close back inside by more than `tol`. Touch: reaches a boundary within tol and closes inside.
 */
export function channelLifecycle(bars: readonly CBar[], ch: Channel, start: number, asOf: number, tol: number, confirmBars = 1): ChannelLife {
  const out: ChannelLife = { breakoutAt: null, breakdownAt: null, retestAt: null, failAt: null, touchesUpper: [], touchesLower: [] };
  let up = 0, dn = 0;
  for (let i = Math.max(start + 1, ch.definedFrom); i <= asOf; i++) {
    if (!ch.straight && i > ch.to) break;
    const u = ch.upper(i), l = ch.lower(i), b = bars[i];
    if (!Number.isFinite(u) || !Number.isFinite(l)) continue;
    const brk = out.breakoutAt ?? out.breakdownAt;
    if (brk === null) {
      up = b.c > u + tol ? up + 1 : 0;
      dn = b.c < l - tol ? dn + 1 : 0;
      if (up >= confirmBars) { out.breakoutAt = i; continue; }
      if (dn >= confirmBars) { out.breakdownAt = i; continue; }
      if (b.h >= u - tol && b.c <= u + tol) out.touchesUpper.push(i);
      if (b.l <= l + tol && b.c >= l - tol) out.touchesLower.push(i);
    } else if (out.failAt === null) {
      const isUp = out.breakoutAt !== null, edge = isUp ? u : l;
      if (isUp ? b.c < edge - tol : b.c > edge + tol) out.failAt = i;
      else if (out.retestAt === null && (isUp ? b.l <= edge + tol : b.h >= edge - tol)) out.retestAt = i;
    }
  }
  return out;
}

/** Share of closes inside [lower, upper] over [a, b] where the channel is defined (historical containment test). */
export function containment(bars: readonly CBar[], ch: Channel, a: number, b: number): { inside: number; n: number; share: number | null } {
  let inside = 0, n = 0;
  for (let i = Math.max(a, ch.definedFrom); i <= b && i < bars.length; i++) {
    if (!ch.straight && i > ch.to) break;
    const u = ch.upper(i), l = ch.lower(i);
    if (!Number.isFinite(u) || !Number.isFinite(l)) continue;
    n++;
    if (bars[i].c >= l && bars[i].c <= u) inside++;
  }
  return { inside, n, share: n ? inside / n : null };
}

/** Channel fitted on the anchored window of a full bar series (helper for automatic tools and alerts). */
export function fitOn(method: ChannelMethod, bars: readonly (CBar | OBar)[], from: number, to: number, p: ChannelParams = {}): Result<Channel> {
  return fitChannel(method, bars.slice(from, to + 1), from, p);
}
