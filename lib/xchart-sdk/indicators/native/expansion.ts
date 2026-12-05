/**
 * Catalogue expansion 2 (Phase 4.1A.3A): 81 further mathematically distinct indicators.
 *
 * Each is a published, named indicator with its own formula (no parameter variants, aliases or
 * components of indicators already in the catalogue). Conventions that published references leave open
 * (seeding, start-up bars, division by zero) are fixed here and stated in `conventions`; the Python engine
 * implements the same specification independently and the two are cross-validated.
 */
import { defineNative, histo, len, line, num, out, K } from "./define.ts";

const { ema, sma, lag, highest, lowest, rolling, reducer, sum, src, atr, trueRange, stdev } = K;
const hi = src("high"), lo = src("low"), cl = src("close"), op = src("open"), vol = src("volume"), bench = src("benchmark");
const hlc3 = src("hlc3");
const SQ2PI = Math.SQRT2 * Math.PI;
/** Element-wise map that has no value when any input has none (comparisons with NaN would otherwise give 0). */
const map = (id: string, deps: K.NodeDef[], f: (a: number[]) => number) => K.map(`x2:${id}`, deps, (a) => (a.some(Number.isNaN) ? NaN : f(a)));
const periods = num("periods", 252, "Periods per year", 1, 1_000_000, 1);
const rf = num("rf", 0, "Risk-free rate (% per year)", -100, 100, 0.1);
const ret = (x: K.NodeDef) => map("ret", [x, lag(x, 1)], ([a, b]) => a / b - 1);
const START = "The recursion starts at the first bar where every input exists; earlier bars have no value.";
const BENCH = "Requires a benchmark series (chart.setBenchmarkSeries). A missing value restarts the window.";

// ---------------------------------------------------------------------------------------------- helpers
type HS = { xs: number[][]; ys: number[]; j: number };
/**
 * Recursive filter over its inputs: f receives x(d, k) = input d, k bars ago; y(k) = own output k bars ago;
 * j = number of earlier bars (0 on the first bar where every input exists). A bar with a missing input
 * has no value and leaves the state unchanged.
 */
const hist = (id: string, deps: K.NodeDef[], keep: number, f: (x: (d: number, k: number) => number, y: (k: number) => number, j: number) => number) =>
  reducer<HS>(`hist:${id}`, deps, () => ({ xs: [], ys: [], j: 0 }), (s, _i, _r, v) => {
    for (const a of v) if (Number.isNaN(a)) return NaN;
    s.xs.unshift(v.slice());
    if (s.xs.length > keep + 1) s.xs.pop();
    const y = f((d, k) => (k < s.xs.length ? s.xs[k][d] : NaN), (k) => (k - 1 < s.ys.length ? s.ys[k - 1] : NaN), s.j);
    s.ys.unshift(y);
    if (s.ys.length > keep) s.ys.pop();
    s.j++;
    return y;
  }, (s) => ({ xs: s.xs.map((a) => a.slice()), ys: s.ys.slice(), j: s.j }));

/** EMA with smoothing α, seeded with the SMA of the first n values (custom α, e.g. DecisionPoint's 2/n). */
const seeded = (x: K.NodeDef, n: number, alpha: number) =>
  reducer<{ c: number; s: number; p: number }>(`seeded:${n}:${alpha}`, [x], () => ({ c: 0, s: 0, p: NaN }), (st, _i, _r, [v]) => {
    if (Number.isNaN(v)) return st.c >= n ? st.p : NaN;
    if (st.c < n) {
      st.s += v;
      st.c++;
      if (st.c < n) return NaN;
      st.p = st.s / n;
      return st.p;
    }
    st.p = alpha * v + (1 - alpha) * st.p;
    return st.p;
  }, (st) => ({ ...st }));

const ssCoef = (n: number) => {
  const a1 = Math.exp(-SQ2PI / n), c2 = 2 * a1 * Math.cos(SQ2PI / n), c3 = -a1 * a1;
  return { c1: 1 - c2 - c3, c2, c3 };
};
/** Ehlers' two-pole Super Smoother; the first two bars pass the input through. */
const superSmoother = (x: K.NodeDef, n: number) => {
  const { c1, c2, c3 } = ssCoef(n);
  return hist(`ss:${n}`, [x], 2, (X, Y, j) => (j < 2 ? X(0, 0) : (c1 * (X(0, 0) + X(0, 1))) / 2 + c2 * Y(1) + c3 * Y(2)));
};
/** Ehlers' two-pole high-pass filter (cut-off period n); 0 on the first two bars. */
const highPass2 = (x: K.NodeDef, n: number) => {
  const w = SQ2PI / n, a = (Math.cos(w) + Math.sin(w) - 1) / Math.cos(w);
  return hist(`hp2:${n}`, [x], 2, (X, Y, j) => (j < 2 ? 0 : (1 - a / 2) ** 2 * (X(0, 0) - 2 * X(0, 1) + X(0, 2)) + 2 * (1 - a) * Y(1) - (1 - a) ** 2 * Y(2)));
};
/** Least squares of window values (k bars ago) against t = n−1−k (oldest t = 0). */
const fit = (g: (k: number) => number, n: number) => {
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let t = 0; t < n; t++) { const y = g(n - 1 - t); sx += t; sy += y; sxx += t * t; sxy += t * y; }
  const den = n * sxx - sx * sx, b = den === 0 ? 0 : (n * sxy - sx * sy) / den, a = (sy - b * sx) / n;
  let ssr = 0;
  for (let t = 0; t < n; t++) ssr += (g(n - 1 - t) - a - b * t) ** 2;
  return { a, b, ssr, sxx: sxx - (sx * sx) / n };
};
const arr = (g: (d: number, k: number) => number, n: number, d = 0) => Array.from({ length: n }, (_, k) => g(d, k));
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pctile = (v: number[], q: number) => { const s = [...v].sort((a, b) => a - b), r = (s.length - 1) * q, a = Math.floor(r), b = Math.ceil(r); return s[a] + (s[b] - s[a]) * (r - a); };
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sampleVar = (v: number[]) => { const m = mean(v); return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1); };
/** Window prices oldest → newest; returns (annualised growth, drawdowns from the running peak, as fractions). */
const pathStats = (g: (d: number, k: number) => number, n: number, per: number) => {
  const p = arr(g, n).reverse();
  let peak = p[0];
  const dd = p.map((x) => { peak = Math.max(peak, x); return x / peak - 1; });
  return { growth: (p[n - 1] / p[0]) ** (per / (n - 1)) - 1, dd };
};
const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

// ---------------------------------------------------------------------------------------------- trend
export const TREND_2 = [
  defineNative({
    id: "frama", name: "Fractal Adaptive Moving Average", category: "Trend", pane: "overlay", source: true, params: [len("length", 16, "Length (even)", 4, 500)],
    description: "Ehlers' FRAMA: an EMA whose speed follows the fractal dimension of the high/low path.", outputs: [line("frama", "FRAMA", "#22d3ee")],
    meta: {
      formula: "h = ⌊n/2⌋; N1 = (HH − LL)/h over the latest h bars, N2 the same over the h bars before, N3 = (HH − LL)/(2h) over all 2h; D = (ln(N1+N2) − ln N3)/ln 2; α = clamp(exp(−4.6·(D − 1)), 0.01, 1); FRAMA = α·x + (1 − α)·FRAMA[1].",
      conventions: `D = 1 (α = 1) when N1 + N2 or N3 is zero. Seeded with x on the first bar with a dimension. ${START}`,
    },
    build: (p, x) => {
      const h = Math.floor(Number(p.length) / 2);
      const a = rolling(`frama-a:${h}`, [hi, lo], 2 * h, (g) => {
        const rng = (from: number, to: number) => { let H = -Infinity, L = Infinity; for (let k = from; k < to; k++) { H = Math.max(H, g(0, k)); L = Math.min(L, g(1, k)); } return H - L; };
        const n1 = rng(0, h) / h, n2 = rng(h, 2 * h) / h, n3 = rng(0, 2 * h) / (2 * h);
        const D = n1 + n2 > 0 && n3 > 0 ? (Math.log(n1 + n2) - Math.log(n3)) / Math.LN2 : 1;
        return Math.min(1, Math.max(0.01, Math.exp(-4.6 * (D - 1))));
      });
      return [out("frama", hist("frama", [x, a], 1, (X, Y, j) => (j === 0 ? X(0, 0) : X(1, 0) * X(0, 0) + (1 - X(1, 0)) * Y(1))))];
    },
  }),
  defineNative({
    id: "supersmoother", name: "Ehlers Super Smoother", category: "Trend", pane: "overlay", source: true, params: [len("length", 10, "Period", 2, 500)],
    description: "Two-pole Butterworth-style low-pass filter with minimal lag.", outputs: [line("ss", "Super Smoother", "#a3e635")],
    meta: { formula: "a = exp(−√2·π/n); c2 = 2a·cos(√2·π/n); c3 = −a²; c1 = 1 − c2 − c3; SS = c1·(x + x[1])/2 + c2·SS[1] + c3·SS[2].", conventions: `The first two bars pass the input through. ${START}` },
    build: (p, x) => [out("ss", superSmoother(x, Number(p.length)))],
  }),
  defineNative({
    id: "roofing", name: "Ehlers Roofing Filter", category: "Trend", pane: "separate", source: true, params: [len("hp", 48, "High-pass period", 2, 500), len("ss", 10, "Smoothing period", 2, 500)],
    description: "High-pass filter (removes trend) followed by a Super Smoother (removes noise).", outputs: [line("roof", "Roofing", "#f472b6")], levels: [0],
    meta: { formula: "HP = (1 − α/2)²·(x − 2x[1] + x[2]) + 2(1 − α)·HP[1] − (1 − α)²·HP[2], α = (cos(√2π/hp) + sin(√2π/hp) − 1)/cos(√2π/hp); Roof = SuperSmoother(HP, ss).", conventions: `HP = 0 on the first two bars. ${START}` },
    build: (p, x) => [out("roof", superSmoother(highPass2(x, Number(p.hp)), Number(p.ss)))],
  }),
  defineNative({
    id: "decycler", name: "Ehlers Decycler", category: "Trend", pane: "overlay", source: true, params: [len("length", 60, "High-pass period", 2, 500)],
    description: "Price minus its two-pole high-pass component: the trend with cycles removed.", outputs: [line("decycler", "Decycler", "#fbbf24")],
    meta: { formula: "Decycler = x − HP(x, n), HP the two-pole high-pass filter (see Roofing Filter).", conventions: `HP = 0 on the first two bars. ${START}` },
    build: (p, x) => [out("decycler", map("decycle", [x, highPass2(x, Number(p.length))], ([a, b]) => a - b))],
  }),
  defineNative({
    id: "laguerre", name: "Ehlers Laguerre Filter", category: "Trend", pane: "overlay", source: true, params: [num("gamma", 0.8, "Damping γ", 0, 0.99, 0.01)],
    description: "Four-element Laguerre filter: heavy smoothing with little data.", outputs: [line("laguerre", "Laguerre", "#c084fc")],
    meta: { formula: "L0 = (1−γ)x + γL0[1]; L1 = −γL0 + L0[1] + γL1[1]; L2 = −γL1 + L1[1] + γL2[1]; L3 = −γL2 + L2[1] + γL3[1]; Filter = (L0 + 2L1 + 2L2 + L3)/6.", conventions: `L0…L3 start at x on the first bar. ${START}` },
    build: (p, x) => [out("laguerre", laguerreNode(x, Number(p.gamma), "filter"))],
  }),
  defineNative({
    id: "swma", name: "Sine-Weighted Moving Average", category: "Trend", pane: "overlay", source: true, params: [len("length", 21)],
    description: "Moving average with sine-shaped weights (largest in the middle of the window).", outputs: [line("swma", "SWMA", "#38bdf8")],
    meta: { formula: "w_k = sin(π(k + 1)/(n + 1)), k = 0 … n−1; SWMA = Σ w_k·x_k / Σ w_k." },
    build: (p, x) => {
      const n = Number(p.length), w = Array.from({ length: n }, (_, k) => Math.sin((Math.PI * (k + 1)) / (n + 1))), ws = w.reduce((a, b) => a + b, 0);
      return [out("swma", rolling(`swma`, [x], n, (g) => { let v = 0; for (let k = 0; k < n; k++) v += w[k] * g(0, k); return v / ws; }))];
    },
  }),
  defineNative({
    id: "vhf", name: "Vertical Horizontal Filter", category: "Trend", pane: "separate", source: true, params: [len("length", 28)],
    description: "White's trending-versus-congestion measure.", outputs: [line("vhf", "VHF", "#f59e0b")],
    meta: { formula: "VHF = (highest(x, n) − lowest(x, n)) / Σ|x − x[1]| over n bars.", conventions: "No value when the sum of changes is zero." },
    build: (p, x) => { const n = Number(p.length); return [out("vhf", rolling("vhf", [x], n + 1, (g) => { let H = -Infinity, L = Infinity, s = 0; for (let k = 0; k < n; k++) { H = Math.max(H, g(0, k)); L = Math.min(L, g(0, k)); s += Math.abs(g(0, k) - g(0, k + 1)); } return s === 0 ? NaN : (H - L) / s; }))]; },
  }),
  defineNative({
    id: "rwi", name: "Random Walk Index", category: "Trend", pane: "separate", params: [len("length", 14)],
    description: "Poulos: how far price moved compared with a random walk of the same volatility.", outputs: [line("high", "RWI High", "#22c55e"), line("low", "RWI Low", "#ef4444")], levels: [1],
    meta: { formula: "RWI High = (H − L[n]) / (ATR(n)·√n); RWI Low = (H[n] − L) / (ATR(n)·√n); ATR = Wilder.", conventions: "No value when ATR is zero." },
    build: (p) => {
      const n = Number(p.length), a = atr(n), s = Math.sqrt(n);
      return [out("high", map(`rwih:${n}`, [hi, lag(lo, n), a], ([h, l, v]) => (v === 0 ? NaN : (h - l) / (v * s)))), out("low", map(`rwil:${n}`, [lag(hi, n), lo, a], ([h, l, v]) => (v === 0 ? NaN : (h - l) / (v * s))))];
    },
  }),
  defineNative({
    id: "pfe", name: "Polarized Fractal Efficiency", category: "Trend", pane: "separate", source: true, params: [len("length", 10), len("smooth", 5, "Smoothing")],
    description: "Hannula: efficiency of the price path (straight-line distance over path length), signed by direction.", outputs: [line("pfe", "PFE", "#14b8a6")], levels: [0],
    meta: { formula: "raw = 100·sign(x − x[n])·√((x − x[n])² + n²) / Σ_{k=0}^{n−1} √((x[k] − x[k+1])² + 1); PFE = EMA(raw, smooth)." },
    build: (p, x) => {
      const n = Number(p.length);
      const raw = rolling("pfe", [x], n + 1, (g) => { let path = 0; for (let k = 0; k < n; k++) path += Math.sqrt((g(0, k) - g(0, k + 1)) ** 2 + 1); const d = g(0, 0) - g(0, n); return (100 * sign(d) * Math.sqrt(d * d + n * n)) / path; });
      return [out("pfe", ema(raw, Number(p.smooth)))];
    },
  }),
  defineNative({
    id: "evwma", name: "Elastic Volume Weighted Moving Average", category: "Trend", pane: "overlay", source: true, params: [len("length", 20)],
    description: "Fries: a moving average that advances by each bar's share of recent volume.", outputs: [line("evwma", "EVWMA", "#e879f9")],
    meta: { formula: "V = Σ volume over n bars; EVWMA = ((V − v)·EVWMA[1] + v·x) / V.", conventions: `Seeded with x on the first bar with V; unchanged when V = 0. ${START}` },
    build: (p, x) => [out("evwma", hist(`evwma`, [x, vol, sum(vol, Number(p.length))], 1, (X, Y, j) => (j === 0 ? X(0, 0) : X(2, 0) === 0 ? Y(1) : ((X(2, 0) - X(1, 0)) * Y(1) + X(1, 0) * X(0, 0)) / X(2, 0))))],
  }),
  defineNative({
    id: "itrend", name: "Ehlers Instantaneous Trendline", category: "Trend", pane: "overlay", source: true, params: [num("alpha", 0.07, "α", 0.01, 1, 0.01)],
    description: "Ehlers' two-pole trendline from Cybernetic Analysis, with its trigger line.", outputs: [line("it", "iTrend", "#60a5fa"), line("trigger", "Trigger", "#f87171")],
    meta: { formula: "IT = (α − α²/4)x + 0.5α²·x[1] − (α − 0.75α²)·x[2] + 2(1 − α)·IT[1] − (1 − α)²·IT[2]; Trigger = 2·IT − IT[2].", conventions: `IT = x on the first two bars and (x + 2x[1] + x[2])/4 on bars 2–6. ${START}` },
    build: (p, x) => {
      const a = Number(p.alpha);
      const it = hist(`itrend:${a}`, [x], 2, (X, Y, j) => (j < 2 ? X(0, 0) : j < 7 ? (X(0, 0) + 2 * X(0, 1) + X(0, 2)) / 4 : (a - (a * a) / 4) * X(0, 0) + 0.5 * a * a * X(0, 1) - (a - 0.75 * a * a) * X(0, 2) + 2 * (1 - a) * Y(1) - (1 - a) ** 2 * Y(2)));
      return [out("it", it), out("trigger", map("trig2", [it, lag(it, 2)], ([u, v]) => 2 * u - v))];
    },
  }),
  defineNative({
    id: "ultsmoother", name: "Ehlers Ultimate Smoother", category: "Trend", pane: "overlay", source: true, params: [len("length", 20, "Period", 2, 500)],
    description: "Ehlers (2024): a smoother with zero lag in the pass band.", outputs: [line("us", "Ultimate Smoother", "#2dd4bf")],
    meta: { formula: "a = exp(−√2π/n); c2 = 2a·cos(√2π/n); c3 = −a²; c1 = (1 + c2 − c3)/4; US = (1 − c1)x + (2c1 − c2)x[1] − (c1 + c3)x[2] + c2·US[1] + c3·US[2].", conventions: `US = x on the first three bars. ${START}` },
    build: (p, x) => {
      const n = Number(p.length), a = Math.exp(-SQ2PI / n), c2 = 2 * a * Math.cos(SQ2PI / n), c3 = -a * a, c1 = (1 + c2 - c3) / 4;
      return [out("us", hist(`us:${n}`, [x], 2, (X, Y, j) => (j < 3 ? X(0, 0) : (1 - c1) * X(0, 0) + (2 * c1 - c2) * X(0, 1) - (c1 + c3) * X(0, 2) + c2 * Y(1) + c3 * Y(2))))];
    },
  }),
  defineNative({
    id: "gaussian", name: "Ehlers Gaussian Filter", category: "Trend", pane: "overlay", source: true, params: [len("length", 14, "Period", 2, 500)],
    description: "Two-pole Gaussian low-pass filter.", outputs: [line("gauss", "Gaussian", "#facc15")],
    meta: { formula: "β = (1 − cos(2π/n))/(√2 − 1); α = −β + √(β² + 2β); G = α²·x + 2(1 − α)·G[1] − (1 − α)²·G[2].", conventions: `G = x on the first two bars. ${START}` },
    build: (p, x) => {
      const n = Number(p.length), b = (1 - Math.cos((2 * Math.PI) / n)) / (Math.SQRT2 - 1), a = -b + Math.sqrt(b * b + 2 * b);
      return [out("gauss", hist(`gauss:${n}`, [x], 2, (X, Y, j) => (j < 2 ? X(0, 0) : a * a * X(0, 0) + 2 * (1 - a) * Y(1) - (1 - a) ** 2 * Y(2))))];
    },
  }),
  defineNative({
    id: "butterworth", name: "Ehlers Butterworth Filter", category: "Trend", pane: "overlay", source: true, params: [len("length", 14, "Period", 2, 500)],
    description: "Two-pole Butterworth low-pass filter.", outputs: [line("bw", "Butterworth", "#fb7185")],
    meta: { formula: "a = exp(−√2π/n); b = 2a·cos(√2π/n); c1 = (1 − b + a²)/4; BW = c1·(x + 2x[1] + x[2]) + b·BW[1] − a²·BW[2].", conventions: `BW = x on the first two bars. ${START}` },
    build: (p, x) => {
      const n = Number(p.length), a = Math.exp(-SQ2PI / n), b = 2 * a * Math.cos(SQ2PI / n), c1 = (1 - b + a * a) / 4;
      return [out("bw", hist(`bw:${n}`, [x], 2, (X, Y, j) => (j < 2 ? X(0, 0) : c1 * (X(0, 0) + 2 * X(0, 1) + X(0, 2)) + b * Y(1) - a * a * Y(2))))];
    },
  }),
  defineNative({
    id: "tdi", name: "Trend Detection Index", category: "Trend", pane: "separate", source: true, params: [len("length", 20)],
    description: "M. H. Pee: trend strength (TDI > 0 trending) and direction.", outputs: [line("tdi", "TDI", "#38bdf8"), line("dir", "Direction", "#f97316")], levels: [0],
    meta: { formula: "Mom = x − x[n]; TDI = |Σ_n Mom| − (Σ_{2n}|Mom| − Σ_n|Mom|); Direction = Σ_n Mom." },
    build: (p, x) => {
      const n = Number(p.length), m = map("mom", [x, lag(x, n)], ([a, b]) => a - b), am = map("abs", [m], ([v]) => Math.abs(v));
      const sm = sum(m, n);
      return [out("tdi", map("tdi", [sm, sum(am, 2 * n), sum(am, n)], ([s, a2, a1]) => Math.abs(s) - (a2 - a1))), out("dir", sm)];
    },
  }),
  defineNative({
    id: "ravi", name: "Range Action Verification Index", category: "Trend", pane: "separate", source: true, params: [len("fast", 7, "Fast"), len("slow", 65, "Slow")],
    description: "Chande: distance between a short and a long SMA, in % of the long one.", outputs: [line("ravi", "RAVI", "#a78bfa")],
    meta: { formula: "RAVI = 100·|SMA(x, fast) − SMA(x, slow)| / SMA(x, slow).", conventions: "No value when the slow SMA is zero." },
    build: (p, x) => [out("ravi", map("ravi", [sma(x, Number(p.fast)), sma(x, Number(p.slow))], ([a, b]) => (b === 0 ? NaN : (100 * Math.abs(a - b)) / b)))],
  }),
  defineNative({
    id: "tii", name: "Trend Intensity Index", category: "Trend", pane: "separate", source: true, params: [len("length", 60, "Length", 2)],
    description: "M. H. Pee: share of the last n/2 deviations from the SMA that are positive.", outputs: [line("tii", "TII", "#34d399")], levels: [20, 80], range: [0, 100],
    meta: { formula: "dev = x − SMA(x, n); m = ⌊n/2⌋; SD+ = Σ positive dev, SD− = Σ |negative dev| over the last m bars; TII = 100·SD+/(SD+ + SD−).", conventions: "TII = 50 when every deviation is zero. A deviation smaller than 1e-9 of the SMA counts as zero (rounding residue on unchanged closes)." },
    build: (p, x) => {
      const n = Number(p.length), m = Math.max(1, Math.floor(n / 2));
      const dev = map("tiidev", [x, sma(x, n)], ([a, b]) => (K.negligible(a - b, b) ? 0 : a - b));
      return [out("tii", rolling("tii", [dev], m, (g) => { let u = 0, d = 0; for (let k = 0; k < m; k++) { const v = g(0, k); if (v > 0) u += v; else d -= v; } return u + d === 0 ? 50 : (100 * u) / (u + d); }))];
    },
  }),
  defineNative({
    id: "hilo", name: "Gann HiLo Activator", category: "Trend", pane: "overlay", params: [len("length", 3)],
    description: "Trailing line at the SMA of lows in an up-trend and the SMA of highs in a down-trend.", outputs: [line("hilo", "HiLo", "#22c55e"), line("dir", "Direction", "#64748b")],
    meta: { formula: "Up when close > SMA(H, n)[1]; down when close < SMA(L, n)[1]; otherwise unchanged. HiLo = SMA(L, n) when up, SMA(H, n) when down.", conventions: "No value until the first change of state. A close within 1e-9 of the line does not count as crossing it." },
    build: (p) => {
      const n = Number(p.length), sh = sma(hi, n), sl = sma(lo, n);
      const dir = reducer<{ d: number }>(`hilo:${n}`, [cl, lag(sh, 1), lag(sl, 1)], () => ({ d: 0 }), (s, _i, _r, [c, h1, l1]) => {
        if (Number.isNaN(c) || Number.isNaN(h1) || Number.isNaN(l1)) return NaN;
        if (c > h1 && !K.negligible(c - h1, h1)) s.d = 1; else if (c < l1 && !K.negligible(l1 - c, l1)) s.d = -1;
        return s.d === 0 ? NaN : s.d;
      }, (s) => ({ ...s }));
      return [out("hilo", map("hilo", [dir, sh, sl], ([d, h, l]) => (d > 0 ? l : d < 0 ? h : NaN))), out("dir", dir)];
    },
  }),
];

// ---------------------------------------------------------------------------------------------- momentum
export const MOMENTUM_2 = [
  defineNative({
    id: "qstick", name: "Qstick", category: "Momentum", pane: "separate", params: [len("length", 8)],
    description: "Chande: average of close − open.", outputs: [histo("qstick", "Qstick", "#22c55e")], levels: [0],
    meta: { formula: "Qstick = SMA(close − open, n)." },
    build: (p) => [out("qstick", sma(map("co", [cl, op], ([c, o]) => c - o), Number(p.length)))],
  }),
  defineNative({
    id: "imi", name: "Intraday Momentum Index", category: "Momentum", pane: "separate", params: [len("length", 14)],
    description: "Chande: an RSI of the open-to-close moves.", outputs: [line("imi", "IMI", "#f59e0b")], levels: [30, 70], range: [0, 100],
    meta: { formula: "G = Σ(close − open) over up bars, L = Σ(open − close) over down bars (n bars); IMI = 100·G/(G + L).", conventions: "IMI = 50 when G + L = 0." },
    build: (p) => { const n = Number(p.length); return [out("imi", rolling("imi", [cl, op], n, (g) => { let u = 0, d = 0; for (let k = 0; k < n; k++) { const v = g(0, k) - g(1, k); if (v > 0) u += v; else d -= v; } return u + d === 0 ? 50 : (100 * u) / (u + d); }))]; },
  }),
  defineNative({
    id: "laguerrersi", name: "Ehlers Laguerre RSI", category: "Momentum", pane: "separate", source: true, params: [num("gamma", 0.5, "Damping γ", 0, 0.99, 0.01)],
    description: "An RSI built from the four Laguerre filter elements.", outputs: [line("lrsi", "Laguerre RSI", "#f472b6")], levels: [20, 80], range: [0, 100],
    meta: { formula: "Laguerre elements L0…L3 (see Laguerre Filter); CU = Σ positive (L0 − L1, L1 − L2, L2 − L3), CD = Σ |negative|; LRSI = 100·CU/(CU + CD).", conventions: `L0…L3 start at x; LRSI = 50 when CU + CD = 0. ${START}` },
    build: (p, x) => [out("lrsi", laguerreNode(x, Number(p.gamma), "rsi"))],
  }),
  defineNative({
    id: "smi", name: "Stochastic Momentum Index", category: "Momentum", pane: "separate", params: [len("length", 10, "%K length"), len("smooth", 3, "Smoothing"), len("signal", 3, "Signal")],
    description: "Blau: close relative to the midpoint of the range, double-smoothed.", outputs: [line("smi", "SMI", "#60a5fa"), line("signal", "Signal", "#f97316")], levels: [-40, 40],
    meta: { formula: "M = (HH + LL)/2, R = HH − LL over n bars; SMI = 100·EMA(EMA(close − M, s), s) / (0.5·EMA(EMA(R, s), s)); Signal = EMA(SMI, signal).", conventions: "SMI = 0 when the smoothed range is zero." },
    build: (p) => {
      const n = Number(p.length), s = Number(p.smooth), hh = highest(hi, n), ll = lowest(lo, n);
      const num2 = ema(ema(map("smirel", [cl, hh, ll], ([c, h, l]) => c - (h + l) / 2), s), s), den = ema(ema(map("smirng", [hh, ll], ([h, l]) => h - l), s), s);
      const smi = map("smi", [num2, den], ([a, b]) => (b === 0 ? 0 : (100 * a) / (0.5 * b)));
      return [out("smi", smi), out("signal", ema(smi, Number(p.signal)))];
    },
  }),
  defineNative({
    id: "cfo", name: "Chande Forecast Oscillator", category: "Momentum", pane: "separate", source: true, params: [len("length", 14, "Length", 2, 500)],
    description: "Percentage gap between price and its one-bar-ahead linear-regression forecast.", outputs: [line("cfo", "CFO", "#14b8a6")], levels: [0],
    meta: { formula: "TSF = a + b·n from the least-squares line over the previous n bars (t = 0 … n−1), i.e. the forecast for this bar; CFO = 100·(x − TSF)/x.", conventions: "No value when x = 0." },
    build: (p, x) => {
      const n = Number(p.length);
      const tsf = rolling("tsf1", [lag(x, 1)], n, (g) => { const f = fit((k) => g(0, k), n); return f.a + f.b * n; });
      return [out("cfo", map("cfo", [x, tsf], ([a, b]) => (a === 0 ? NaN : (100 * (a - b)) / a)))];
    },
  }),
  defineNative({
    id: "dymoi", name: "Dynamic Momentum Index", category: "Momentum", pane: "separate", params: [len("base", 14, "Base length", 2, 100), len("std", 5, "Std dev length", 2, 100), len("avg", 10, "Average length", 2, 100), len("min", 5, "Minimum length", 2, 100), len("max", 30, "Maximum length", 2, 100)],
    description: "Chande: an RSI whose length shortens when volatility rises.", outputs: [line("dymoi", "DMI", "#fb923c")], levels: [30, 70], range: [0, 100],
    meta: { formula: "V = σ(close, std)/SMA(σ, avg); length = clamp(⌊base/V⌋, min, max); DMI = 100·Σup/(Σup + Σdown) of the close changes over that length (simple, unsmoothed RSI). σ = population.", conventions: "length = max when V = 0 (an average σ below 1e-9 of the close counts as zero: unchanged prices); DMI = 50 when there is no change. A value needs `max` + 1 bars with a defined length. A minimum above the maximum is treated as swapped." },
    build: (p) => {
      const mx = Math.max(Number(p.max), Number(p.min)), mn = Math.min(Number(p.max), Number(p.min)), base = Number(p.base), sd = stdev(cl, Number(p.std));
      const td = map(`dytd:${base}:${mn}:${mx}`, [sd, sma(sd, Number(p.avg)), cl], ([s, a, c]) => { const v = K.negligible(a, c) ? 0 : s / a; return v <= 0 ? mx : Math.min(mx, Math.max(mn, Math.floor(base / v))); });
      return [out("dymoi", rolling("dymoi", [cl, td], mx + 1, (g) => { const L = g(1, 0); let u = 0, d = 0; for (let k = 0; k < L; k++) { const v = g(0, k) - g(0, k + 1); if (v > 0) u += v; else d -= v; } return u + d === 0 ? 50 : (100 * u) / (u + d); }))];
    },
  }),
  defineNative({
    id: "psy", name: "Psychological Line", category: "Momentum", pane: "separate", source: true, params: [len("length", 12)],
    description: "Share of rising bars in the last n.", outputs: [line("psy", "PSY", "#eab308")], levels: [25, 75], range: [0, 100],
    meta: { formula: "PSY = 100·(number of bars with x > x[1] in the last n)/n." },
    build: (p, x) => { const n = Number(p.length); return [out("psy", rolling("psy", [x], n + 1, (g) => { let c = 0; for (let k = 0; k < n; k++) if (g(0, k) > g(0, k + 1)) c++; return (100 * c) / n; }))]; },
  }),
  defineNative({
    id: "cog", name: "Ehlers Center of Gravity", category: "Momentum", pane: "separate", source: true, params: [len("length", 10)],
    description: "Position-weighted balance point of the window: an oscillator with almost no lag.", outputs: [line("cog", "COG", "#22d3ee"), line("signal", "Signal", "#f87171")],
    meta: { formula: "COG = −Σ_{k=0}^{n−1} (k + 1)·x[k] / Σ x[k]; Signal = COG[1].", conventions: "No value when Σx = 0." },
    build: (p, x) => {
      const n = Number(p.length);
      const c = rolling("cog", [x], n, (g) => { let a = 0, b = 0; for (let k = 0; k < n; k++) { a += (k + 1) * g(0, k); b += g(0, k); } return b === 0 ? NaN : -a / b; });
      return [out("cog", c), out("signal", lag(c, 1))];
    },
  }),
  defineNative({
    id: "disparity", name: "Disparity Index", category: "Momentum", pane: "separate", source: true, params: [len("length", 14, "Length", 2)],
    description: "Distance of price from its SMA, in %.", outputs: [histo("disparity", "Disparity", "#22c55e")], levels: [0],
    meta: { formula: "Disparity = 100·(x − SMA(x, n))/SMA(x, n).", conventions: "No value when the SMA is zero." },
    build: (p, x) => [out("disparity", map("disp", [x, sma(x, Number(p.length))], ([a, b]) => (b === 0 ? NaN : (100 * (a - b)) / b)))],
  }),
  defineNative({
    id: "pgo", name: "Pretty Good Oscillator", category: "Momentum", pane: "separate", source: true, params: [len("length", 14, "Length", 2)],
    description: "Mark Johnson: distance from the SMA in units of average true range.", outputs: [line("pgo", "PGO", "#c084fc")], levels: [-3, 3],
    meta: { formula: "PGO = (x − SMA(x, n)) / EMA(TR, n); TR of the first bar = H − L.", conventions: "No value when the EMA of TR is zero." },
    build: (p, x) => { const n = Number(p.length); return [out("pgo", map("pgo", [x, sma(x, n), ema(trueRange(false), n)], ([a, b, c]) => (c === 0 ? NaN : (a - b) / c)))]; },
  }),
  defineNative({
    id: "gapo", name: "Gopalakrishnan Range Index", category: "Momentum", pane: "separate", params: [len("length", 5, "Length", 2, 500)],
    description: "Log of the n-bar range scaled by log n: a measure of erratic movement.", outputs: [line("gapo", "GAPO", "#f97316")],
    meta: { formula: "GAPO = ln(HH − LL)/ln n over n bars.", conventions: "No value when HH = LL." },
    build: (p) => { const n = Number(p.length); return [out("gapo", map("gapo", [highest(hi, n), lowest(lo, n)], ([h, l]) => (h - l > 0 ? Math.log(h - l) / Math.log(n) : NaN)))]; },
  }),
  defineNative({
    id: "cybercycle", name: "Ehlers Cyber Cycle", category: "Momentum", pane: "separate", source: true, params: [num("alpha", 0.07, "α", 0.01, 1, 0.01)],
    description: "Ehlers' high-pass cycle component of a 4-bar smoothed price.", outputs: [line("cycle", "Cycle", "#38bdf8"), line("trigger", "Trigger", "#f87171")], levels: [0],
    meta: { formula: "S = (x + 2x[1] + 2x[2] + x[3])/6; Cycle = (1 − α/2)²(S − 2S[1] + S[2]) + 2(1 − α)Cycle[1] − (1 − α)²Cycle[2]; Trigger = Cycle[1].", conventions: `Cycle = 0 on the first two bars and (x − 2x[1] + x[2])/4 on bars 2–6. ${START}` },
    build: (p, x) => {
      const a = Number(p.alpha);
      const c = hist(`cyber:${a}`, [x], 6, (X, Y, j) => {
        if (j < 2) return 0;
        if (j < 7) return (X(0, 0) - 2 * X(0, 1) + X(0, 2)) / 4;
        const S = (k: number) => (X(0, k) + 2 * X(0, k + 1) + 2 * X(0, k + 2) + X(0, k + 3)) / 6;
        return (1 - a / 2) ** 2 * (S(0) - 2 * S(1) + S(2)) + 2 * (1 - a) * Y(1) - (1 - a) ** 2 * Y(2);
      });
      return [out("cycle", c), out("trigger", lag(c, 1))];
    },
  }),
  defineNative({
    id: "bandpass", name: "Ehlers Bandpass Filter", category: "Momentum", pane: "separate", source: true, params: [len("length", 20, "Period", 2, 500), num("bandwidth", 0.3, "Bandwidth", 0.05, 1, 0.05)],
    description: "Two-pole band-pass filter centred on a chosen cycle period.", outputs: [line("bp", "Bandpass", "#a3e635")], levels: [0],
    meta: { formula: "L = cos(2π/P); G = cos(BW·2π/P); S = 1/G − √(1/G² − 1); BP = 0.5(1 − S)(x − x[2]) + L(1 + S)·BP[1] − S·BP[2].", conventions: `BP = 0 on the first two bars. ${START} The filter is stable only while G > 0, i.e. bandwidth < P/4; outside that range it has no value.` },
    build: (p, x) => {
      const P = Number(p.length), L = Math.cos((2 * Math.PI) / P), G = Math.cos((Number(p.bandwidth) * 2 * Math.PI) / P), S = 1 / G - Math.sqrt(1 / (G * G) - 1);
      const stable = Number(p.bandwidth) < P / 4;
      return [out("bp", hist(`bp:${P}:${p.bandwidth}`, [x], 2, (X, Y, j) => (!stable ? NaN : j < 2 ? 0 : 0.5 * (1 - S) * (X(0, 0) - X(0, 2)) + L * (1 + S) * Y(1) - S * Y(2))))];
    },
  }),
  defineNative({
    id: "reflex", name: "Ehlers Reflex", category: "Momentum", pane: "separate", source: true, params: [len("length", 20, "Length", 2, 500)],
    description: "Ehlers (2020): cycle component measured against the straight line between two filtered points.", outputs: [line("reflex", "Reflex", "#60a5fa")], levels: [0],
    meta: { formula: "F = SuperSmoother(x, n/2); slope = (F[n] − F)/n; Sum = Σ_{k=1}^{n}(F + k·slope − F[k])/n; MS = 0.04·Sum² + 0.96·MS[1]; Reflex = Sum/√MS.", conventions: `MS starts at 0; Reflex = 0 when MS = 0. A Sum below 1e-9 of F counts as zero (rounding residue of the filter on unchanged prices). ${START}` },
    build: (p, x) => [out("reflex", flexNode(x, Number(p.length), true))],
  }),
  defineNative({
    id: "trendflex", name: "Ehlers Trendflex", category: "Momentum", pane: "separate", source: true, params: [len("length", 20, "Length", 2, 500)],
    description: "Ehlers (2020): trend component of the filtered price, normalised by its own power.", outputs: [line("trendflex", "Trendflex", "#f472b6")], levels: [0],
    meta: { formula: "F = SuperSmoother(x, n/2); Sum = Σ_{k=1}^{n}(F − F[k])/n; MS = 0.04·Sum² + 0.96·MS[1]; Trendflex = Sum/√MS.", conventions: `MS starts at 0; Trendflex = 0 when MS = 0. A Sum below 1e-9 of F counts as zero (rounding residue of the filter on unchanged prices). ${START}` },
    build: (p, x) => [out("trendflex", flexNode(x, Number(p.length), false))],
  }),
  defineNative({
    id: "ebsw", name: "Ehlers Even Better Sinewave", category: "Momentum", pane: "separate", source: true, params: [len("hp", 40, "High-pass period", 2, 500), len("ss", 10, "Smoothing period", 2, 500)],
    description: "Normalised cycle wave (−1 … +1) of high-pass filtered, smoothed price.", outputs: [line("wave", "Wave", "#22d3ee")], levels: [-0.9, 0.9], range: [-1, 1],
    meta: { formula: "α = (1 − sin(2π/hp))/cos(2π/hp); HP = 0.5(1 + α)(x − x[1]) + α·HP[1]; F = SuperSmoother(HP, ss); Wave = ((F + F[1] + F[2])/3)/√((F² + F[1]² + F[2]²)/3).", conventions: `HP = 0 on the first bar; Wave = 0 when the power is zero. ${START}` },
    build: (p, x) => {
      const w = (2 * Math.PI) / Number(p.hp), a = (1 - Math.sin(w)) / Math.cos(w);
      const hp = hist(`ebswhp:${p.hp}`, [x], 1, (X, Y, j) => (j === 0 ? 0 : 0.5 * (1 + a) * (X(0, 0) - X(0, 1)) + a * Y(1)));
      const f = superSmoother(hp, Number(p.ss));
      return [out("wave", rolling("ebsw", [f], 3, (g) => { const wv = (g(0, 0) + g(0, 1) + g(0, 2)) / 3, pw = (g(0, 0) ** 2 + g(0, 1) ** 2 + g(0, 2) ** 2) / 3; return pw > 0 ? wv / Math.sqrt(pw) : 0; }))];
    },
  }),
  defineNative({
    id: "dss", name: "Double Smoothed Stochastic", category: "Momentum", pane: "separate", params: [len("length", 13), len("smooth", 8, "Smoothing")],
    description: "Bressert: a stochastic of the EMA-smoothed stochastic, smoothed again.", outputs: [line("dss", "DSS", "#fbbf24")], levels: [20, 80], range: [0, 100],
    meta: { formula: "K1 = 100(C − LL)/(HH − LL) over n; X = EMA(K1, s); K2 = 100(X − min X)/(max X − min X) over n; DSS = EMA(K2, s).", conventions: "A stochastic of a flat range is 50." },
    build: (p) => {
      const n = Number(p.length), s = Number(p.smooth), st = (x: K.NodeDef, h: K.NodeDef, l: K.NodeDef, id: string) => map(`dssk:${id}`, [x, h, l], ([v, a, b]) => (a === b ? 50 : (100 * (v - b)) / (a - b)));
      const X = ema(st(cl, highest(hi, n), lowest(lo, n), "1"), s);
      return [out("dss", ema(st(X, highest(X, n), lowest(X, n), "2"), s))];
    },
  }),
  defineNative({
    id: "ttf", name: "Trend Trigger Factor", category: "Momentum", pane: "separate", params: [len("length", 15)],
    description: "M. H. Pee: buying versus selling power between the current and the previous n bars.", outputs: [line("ttf", "TTF", "#34d399")], levels: [-100, 100],
    meta: { formula: "BP = HH(current n) − LL(previous n); SP = HH(previous n) − LL(current n); TTF = 100·(BP − SP)/(0.5·(BP + SP)).", conventions: "No value when BP + SP = 0." },
    build: (p) => {
      const n = Number(p.length);
      return [out("ttf", rolling("ttf", [hi, lo], 2 * n, (g) => {
        let hc = -Infinity, lc = Infinity, hp = -Infinity, lp = Infinity;
        for (let k = 0; k < n; k++) { hc = Math.max(hc, g(0, k)); lc = Math.min(lc, g(1, k)); hp = Math.max(hp, g(0, k + n)); lp = Math.min(lp, g(1, k + n)); }
        const bp = hc - lp, sp = hp - lc;
        return bp + sp === 0 ? NaN : (100 * (bp - sp)) / (0.5 * (bp + sp));
      }))];
    },
  }),
  defineNative({
    id: "pmo", name: "Price Momentum Oscillator", category: "Momentum", pane: "separate", source: true, params: [len("first", 35, "First smoothing", 2), len("second", 20, "Second smoothing", 2), len("signal", 10, "Signal")],
    description: "DecisionPoint PMO: a double-smoothed 1-bar rate of change.", outputs: [line("pmo", "PMO", "#60a5fa"), line("signal", "Signal", "#f97316")], levels: [0],
    meta: { formula: "ROC = 100(x/x[1] − 1); PMO = CS(10·CS(ROC, first), second); Signal = EMA(PMO, signal). CS = custom smoothing with α = 2/n (not 2/(n + 1)), seeded with an SMA.", conventions: "Each smoothing is seeded with the SMA of its first n values. first and second are at least 2: at 1, α = 2 puts a pole at −1, which amplifies alternating returns instead of smoothing them." },
    build: (p, x) => {
      const a = Number(p.first), b = Number(p.second);
      const roc = map("roc1", [x, lag(x, 1)], ([u, v]) => 100 * (u / v - 1));
      const line1 = seeded(map("x10", [seeded(roc, a, 2 / a)], ([v]) => 10 * v), b, 2 / b);
      return [out("pmo", line1), out("signal", ema(line1, Number(p.signal)))];
    },
  }),
  defineNative({
    id: "dti", name: "Directional Trend Index", category: "Momentum", pane: "separate", params: [len("r", 14, "First smoothing"), len("s", 10, "Second smoothing"), len("u", 5, "Third smoothing")],
    description: "Blau: a triple-smoothed ratio of directional high/low movement.", outputs: [line("dti", "DTI", "#e879f9")], levels: [0], range: [-100, 100],
    meta: { formula: "HMU = max(H − H[1], 0); LMD = max(L[1] − L, 0); d = HMU − LMD; DTI = 100·EMA(EMA(EMA(d, r), s), u) / EMA(EMA(EMA(|d|, r), s), u).", conventions: "DTI = 0 when the denominator is zero." },
    build: (p) => {
      const tri = (x: K.NodeDef) => ema(ema(ema(x, Number(p.r)), Number(p.s)), Number(p.u));
      const d = map("dtid", [hi, lag(hi, 1), lo, lag(lo, 1)], ([h, h1, l, l1]) => Math.max(h - h1, 0) - Math.max(l1 - l, 0));
      return [out("dti", map("dti", [tri(d), tri(map("absd", [d], ([v]) => Math.abs(v)))], ([a, b]) => (b === 0 ? 0 : (100 * a) / b)))];
    },
  }),
  defineNative({
    id: "trendscore", name: "TrendScore", category: "Momentum", pane: "separate", source: true, params: [len("start", 11, "From bar"), len("end", 20, "To bar")],
    description: "Chande: count of how many past closes (bars start…end ago) the current close is above, minus below.", outputs: [histo("ts", "TrendScore", "#22c55e")], levels: [0],
    meta: { formula: "TS = Σ_{k=start}^{end} sign(x − x[k]).", conventions: "Requires start ≤ end; a reversed range is swapped." },
    build: (p, x) => {
      const a = Math.min(Number(p.start), Number(p.end)), b = Math.max(Number(p.start), Number(p.end));
      return [out("ts", rolling(`trendscore:${a}`, [x], b + 1, (g) => { let s = 0; for (let k = a; k <= b; k++) s += sign(g(0, 0) - g(0, k)); return s; }))];
    },
  }),
  defineNative({
    id: "williamsad", name: "Williams Accumulation/Distribution", category: "Momentum", pane: "separate", params: [],
    description: "Larry Williams: cumulative close position against the true range (no volume).", outputs: [line("wad", "WAD", "#38bdf8")],
    meta: { formula: "TRH = max(H, C[1]); TRL = min(L, C[1]); AD = C − TRL if C > C[1], C − TRH if C < C[1], else 0; WAD = Σ AD.", conventions: `Starts with the second bar. ${START}` },
    build: () => [out("wad", hist("wad", [hi, lo, cl, lag(cl, 1)], 1, (X, Y, j) => {
      const h = X(0, 0), l = X(1, 0), c = X(2, 0), c1 = X(3, 0);
      const ad = c > c1 ? c - Math.min(l, c1) : c < c1 ? c - Math.max(h, c1) : 0;
      return j === 0 ? ad : Y(1) + ad;
    }))],
  }),
];

// ---------------------------------------------------------------------------------------------- volatility
export const VOLATILITY_2 = [
  defineNative({
    id: "volratio", name: "Volatility Ratio", category: "Volatility", pane: "separate", params: [len("length", 14)],
    description: "Schwager: today's true range relative to the previous bar's average true range.", outputs: [line("vr", "Volatility Ratio", "#f59e0b")], levels: [2],
    meta: { formula: "VR = TR / ATR(n)[1]; TR of the first bar = H − L; ATR = Wilder.", conventions: "No value when the previous ATR is zero." },
    build: (p) => [out("vr", map("vr", [trueRange(false), lag(atr(Number(p.length)), 1)], ([t, a]) => (a === 0 ? NaN : t / a)))],
  }),
  defineNative({
    id: "accbands", name: "Acceleration Bands", category: "Volatility", pane: "overlay", params: [len("length", 20), num("factor", 4, "Factor", 0, 50, 0.1)],
    description: "Headley: bands widened by each bar's relative range.", outputs: [line("upper", "Upper", "#22c55e"), line("mid", "Middle", "#94a3b8"), line("lower", "Lower", "#ef4444")],
    meta: { formula: "Upper = SMA(H·(1 + f·(H − L)/(H + L)), n); Middle = SMA(C, n); Lower = SMA(L·(1 − f·(H − L)/(H + L)), n).", conventions: "No value when H + L = 0." },
    build: (p) => {
      const n = Number(p.length), f = Number(p.factor), r = (h: number, l: number) => (h + l === 0 ? NaN : (h - l) / (h + l));
      return [out("upper", sma(map(`accu:${f}`, [hi, lo], ([h, l]) => h * (1 + f * r(h, l))), n)), out("mid", sma(cl, n)), out("lower", sma(map(`accl:${f}`, [hi, lo], ([h, l]) => l * (1 - f * r(h, l))), n))];
    },
  }),
  defineNative({
    id: "projbands", name: "Projection Bands", category: "Volatility", pane: "overlay", params: [len("length", 14, "Length", 2, 500)],
    description: "Widner: every high and low of the window projected to today along its regression slope; the bands are the extremes.", outputs: [line("upper", "Upper", "#22c55e"), line("lower", "Lower", "#ef4444")],
    meta: { formula: "b_H, b_L = least-squares slopes of highs and lows over n bars; Upper = max_k (H[k] + b_H·k); Lower = min_k (L[k] + b_L·k), k = 0 … n−1 bars ago." },
    build: (p) => {
      const n = Number(p.length);
      const band = (upper: boolean) => rolling(`proj:${upper}`, [upper ? hi : lo], n, (g) => { const b = fit((k) => g(0, k), n).b; let v = upper ? -Infinity : Infinity; for (let k = 0; k < n; k++) v = upper ? Math.max(v, g(0, k) + b * k) : Math.min(v, g(0, k) + b * k); return v; });
      return [out("upper", band(true)), out("lower", band(false))];
    },
  }),
  defineNative({
    id: "squeeze", name: "Squeeze Momentum", category: "Volatility", pane: "separate", params: [len("length", 20, "Length", 2), num("bbMult", 2, "Bollinger multiplier", 0.1, 10), num("kcMult", 1.5, "Keltner multiplier", 0.1, 10)],
    description: "Carter's TTM Squeeze: Bollinger Bands inside Keltner Channels (squeeze on) with a regression momentum.", outputs: [histo("mom", "Momentum", "#22c55e"), line("on", "Squeeze on", "#ef4444")], levels: [0],
    meta: { formula: "BB = SMA(C, n) ± bb·σ(C, n) (population σ); KC = SMA(C, n) ± kc·SMA(TR, n); On = 1 when BB lies inside KC, else 0; Momentum = linear-regression value at the current bar, over n bars, of C − ((HH + LL)/2 + SMA(C, n))/2.", conventions: "TR of the first bar = H − L." },
    build: (p) => {
      const n = Number(p.length), bm = Number(p.bbMult), km = Number(p.kcMult), m = sma(cl, n), sd = stdev(cl, n), rg = sma(trueRange(false), n);
      const on = map(`sqz:${bm}:${km}`, [m, sd, rg], ([a, s, r]) => (a - bm * s > a - km * r && a + bm * s < a + km * r ? 1 : 0));
      const d = map("sqzd", [cl, highest(hi, n), lowest(lo, n), m], ([c, h, l, a]) => c - ((h + l) / 2 + a) / 2);
      return [out("mom", rolling("sqzm", [d], n, (g) => { const f = fit((k) => g(0, k), n); return f.a + f.b * (n - 1); })), out("on", on)];
    },
  }),
  defineNative({
    id: "thermometer", name: "Market Thermometer", category: "Volatility", pane: "separate", params: [len("length", 22, "EMA length")],
    description: "Elder: how far the bar extends beyond the previous bar's range, with its EMA.", outputs: [histo("temp", "Temperature", "#f97316"), line("ema", "EMA", "#60a5fa")],
    meta: { formula: "T = 0 for an inside bar (H < H[1] and L > L[1]), otherwise max(|H − H[1]|, |L[1] − L|); EMA(T, n)." },
    build: (p) => { const t = map("therm", [hi, lo, lag(hi, 1), lag(lo, 1)], ([h, l, h1, l1]) => (h < h1 && l > l1 ? 0 : Math.max(Math.abs(h - h1), Math.abs(l1 - l)))); return [out("temp", t), out("ema", ema(t, Number(p.length)))]; },
  }),
  defineNative({
    id: "safezone", name: "SafeZone Stops", category: "Volatility", pane: "overlay", params: [len("length", 10), num("coef", 2.5, "Coefficient", 0.1, 10)],
    description: "Elder: stops placed at a multiple of the average penetration of the previous bar's low (high).", outputs: [line("long", "Long stop", "#22c55e"), line("short", "Short stop", "#ef4444")],
    meta: { formula: "Downside penetration p = L[1] − L when positive; Long = L − c·(Σp / number of penetrations) over n bars; upside penetration q = H − H[1] when positive; Short = H + c·(Σq / number of penetrations).", conventions: "The average is 0 when there was no penetration in the window." },
    build: (p) => {
      const n = Number(p.length), c = Number(p.coef);
      const z = (low: boolean) => rolling(`sz:${low}:${c}`, [low ? lo : hi], n + 1, (g) => { let s = 0, k2 = 0; for (let k = 0; k < n; k++) { const v = low ? g(0, k + 1) - g(0, k) : g(0, k) - g(0, k + 1); if (v > 0) { s += v; k2++; } } const a = k2 ? s / k2 : 0; return low ? g(0, 0) - c * a : g(0, 0) + c * a; });
      return [out("long", z(true)), out("short", z(false))];
    },
  }),
  defineNative({
    id: "volstop", name: "Volatility Stop", category: "Volatility", pane: "overlay", params: [len("length", 7), num("mult", 3, "ATR multiple", 0.1, 20)],
    description: "Wilder's volatility system: a stop at a multiple of ATR from the significant close, reversing on a close through it.", outputs: [line("stop", "Stop", "#f59e0b"), line("dir", "Direction", "#64748b")],
    meta: { formula: "ARC = m·ATR(n) (Wilder). Long: SIC = highest close since the reversal, Stop = SIC − ARC; a close below the stop reverses to short with SIC = close, Stop = SIC + ARC (and symmetrically).", conventions: `Starts long with SIC = close on the first bar with an ATR. ${START}` },
    build: (p) => {
      const m = Number(p.mult), n = Number(p.length);
      const run = (which: "stop" | "dir") => reducer<{ d: number; s: number }>(`volstop:${which}:${m}`, [cl, atr(n)], () => ({ d: 0, s: NaN }), (st, _i, _r, [c, a]) => {
        if (Number.isNaN(c) || Number.isNaN(a)) return NaN;
        const arc = m * a;
        if (st.d === 0) { st.d = 1; st.s = c; }
        let stop: number;
        if (st.d > 0) { st.s = Math.max(st.s, c); stop = st.s - arc; if (c < stop) { st.d = -1; st.s = c; stop = st.s + arc; } }
        else { st.s = Math.min(st.s, c); stop = st.s + arc; if (c > stop) { st.d = 1; st.s = c; stop = st.s - arc; } }
        return which === "stop" ? stop : st.d;
      }, (st) => ({ ...st }));
      return [out("stop", run("stop")), out("dir", run("dir"))];
    },
  }),
  defineNative({
    id: "fdi", name: "Fractal Dimension Index", category: "Volatility", pane: "separate", source: true, params: [len("length", 30, "Length", 3, 500)],
    description: "Sevcik's fractal dimension of the window: near 1 trending, near 1.5 random, near 2 choppy.", outputs: [line("fdi", "FDI", "#a78bfa")], levels: [1.5],
    meta: { formula: "Prices scaled to [0, 1] by the window range, time by n − 1; L = Σ_{k=1}^{n−1} √(Δy² + 1/(n − 1)²); FDI = 1 + (ln L + ln 2)/ln(2(n − 1)).", conventions: "A flat window has Δy = 0 (L = 1)." },
    build: (p, x) => {
      const n = Number(p.length);
      return [out("fdi", rolling("fdi", [x], n, (g) => {
        let H = -Infinity, L0 = Infinity;
        for (let k = 0; k < n; k++) { H = Math.max(H, g(0, k)); L0 = Math.min(L0, g(0, k)); }
        const r = H - L0, dt = 1 / (n - 1);
        let L = 0;
        for (let k = 0; k < n - 1; k++) { const dy = r === 0 ? 0 : (g(0, k) - g(0, k + 1)) / r; L += Math.sqrt(dy * dy + dt * dt); }
        return 1 + (Math.log(L) + Math.LN2) / Math.log(2 * (n - 1));
      }))];
    },
  }),
];

// ---------------------------------------------------------------------------------------------- volume
export const VOLUME_2 = [
  defineNative({
    id: "bwmfi", name: "Market Facilitation Index", category: "Volume", pane: "separate", params: [],
    description: "Bill Williams: price range per unit of volume.", outputs: [histo("mfi", "MFI", "#22c55e")],
    meta: { formula: "BW MFI = (H − L)/V.", conventions: "No value when V = 0." },
    build: () => [out("mfi", map("bwmfi", [hi, lo, vol], ([h, l, v]) => (v === 0 ? NaN : (h - l) / v)))],
  }),
  defineNative({
    id: "vpci", name: "Volume Price Confirmation Indicator", category: "Volume", pane: "separate", params: [len("short", 5, "Short", 2), len("long", 20, "Long", 2)],
    description: "Dormeier: whether volume confirms the price trend.", outputs: [line("vpci", "VPCI", "#60a5fa")], levels: [0],
    meta: { formula: "VWMA(n) = Σ(C·V)/ΣV; VPC = VWMA(long) − SMA(C, long); VPR = VWMA(short)/SMA(C, short); VM = SMA(V, short)/SMA(V, long); VPCI = VPC·VPR·VM.", conventions: "No value when a volume sum or average is zero." },
    build: (p) => {
      const s = Number(p.short), l = Number(p.long), cv = map("cv", [cl, vol], ([c, v]) => c * v);
      const vw = (n: number) => map("vwma", [sum(cv, n), sum(vol, n)], ([a, b]) => (b === 0 ? NaN : a / b));
      return [out("vpci", map("vpci", [vw(l), sma(cl, l), vw(s), sma(cl, s), sma(vol, s), sma(vol, l)], ([wl, ml, ws, ms, vs, vl]) => (vl === 0 || ms === 0 ? NaN : (wl - ml) * (ws / ms) * (vs / vl))))];
    },
  }),
  defineNative({
    id: "twiggs", name: "Twiggs Money Flow", category: "Volume", pane: "separate", params: [len("length", 21)],
    description: "Colin Twiggs: Chaikin Money Flow on the true range with Wilder smoothing.", outputs: [line("tmf", "TMF", "#14b8a6")], levels: [0],
    meta: { formula: "TRH = max(H, C[1]); TRL = min(L, C[1]); AD = V·((C − TRL) − (TRH − C))/(TRH − TRL); TMF = Wilder(AD, n)/Wilder(V, n).", conventions: "AD = 0 when TRH = TRL; starts with the second bar; no value when the smoothed volume is zero." },
    build: (p) => {
      const n = Number(p.length);
      const ad = map("twad", [hi, lo, cl, lag(cl, 1), vol], ([h, l, c, c1, v]) => { const H = Math.max(h, c1), L = Math.min(l, c1); return H === L ? 0 : (v * (c - L - (H - c))) / (H - L); });
      const v1 = map("twv", [vol, lag(cl, 1)], ([v]) => v);
      return [out("tmf", map("tmf", [K.rma(ad, n), K.rma(v1, n)], ([a, b]) => (b === 0 ? NaN : a / b)))];
    },
  }),
  defineNative({
    id: "asi", name: "Accumulative Swing Index", category: "Volume", pane: "separate", params: [num("limit", 20, "Limit move (% of previous close)", 0.1, 100)],
    description: "Wilder's cumulative swing index.", outputs: [line("asi", "ASI", "#f59e0b")],
    meta: {
      formula: "K = max(|H − C[1]|, |L − C[1]|); R = |H − C[1]| − 0.5|L − C[1]| + 0.25|C[1] − O[1]| if |H − C[1]| is largest, |L − C[1]| − 0.5|H − C[1]| + 0.25|C[1] − O[1]| if |L − C[1]| is largest, else (H − L) + 0.25|C[1] − O[1]|; SI = 50·((C − C[1]) + 0.5(C − O) + 0.25(C[1] − O[1]))/R·K/T; ASI = Σ SI.",
      conventions: `T, Wilder's limit move, is taken as limit% of the previous close (equity markets have no fixed limit move; NSE price bands are up to 20%). SI = 0 when R = 0. Starts with the second bar. ${START}`,
    },
    build: (p) => {
      const lim = Number(p.limit) / 100;
      const si = map(`si:${lim}`, [op, hi, lo, cl, lag(op, 1), lag(cl, 1)], ([o, h, l, c, o1, c1]) => {
        const a = Math.abs(h - c1), b = Math.abs(l - c1), cc = Math.abs(c1 - o1), T = lim * c1;
        const R = a >= b && a >= h - l ? a - 0.5 * b + 0.25 * cc : b >= a && b >= h - l ? b - 0.5 * a + 0.25 * cc : h - l + 0.25 * cc;
        return R === 0 || T === 0 ? 0 : ((50 * (c - c1 + 0.5 * (c - o) + 0.25 * (c1 - o1))) / R) * (Math.max(a, b) / T);
      });
      return [out("asi", hist(`asi:${lim}`, [si], 1, (X, Y, j) => (j === 0 ? X(0, 0) : Y(1) + X(0, 0))))];
    },
  }),
  defineNative({
    id: "vzo", name: "Volume Zone Oscillator", category: "Volume", pane: "separate", params: [len("length", 14)],
    description: "Khalil & Steckler: share of volume on up-closes minus down-closes.", outputs: [line("vzo", "VZO", "#22c55e")], levels: [-40, 40],
    meta: { formula: "R = sign(C − C[1])·V; VZO = 100·EMA(R, n)/EMA(V, n).", conventions: "No value when the EMA of volume is zero." },
    build: (p) => { const n = Number(p.length); return [out("vzo", map("vzo", [ema(map("vzr", [cl, lag(cl, 1), vol], ([c, c1, v]) => sign(c - c1) * v), n), ema(vol, n)], ([a, b]) => (b === 0 ? NaN : (100 * a) / b)))]; },
  }),
  defineNative({
    id: "pzo", name: "Price Zone Oscillator", category: "Volume", pane: "separate", params: [len("length", 14)],
    description: "Khalil & Steckler: the Volume Zone Oscillator's method applied to price.", outputs: [line("pzo", "PZO", "#60a5fa")], levels: [-40, 40],
    meta: { formula: "R = sign(C − C[1])·C; PZO = 100·EMA(R, n)/EMA(C, n).", conventions: "No value when the EMA of the close is zero." },
    build: (p) => { const n = Number(p.length); return [out("pzo", map("pzo", [ema(map("pzr", [cl, lag(cl, 1)], ([c, c1]) => sign(c - c1) * c), n), ema(cl, n)], ([a, b]) => (b === 0 ? NaN : (100 * a) / b)))]; },
  }),
  defineNative({
    id: "vfi", name: "Volume Flow Indicator", category: "Volume", pane: "separate", params: [len("length", 130), num("coef", 0.2, "Cut-off coefficient", 0, 5, 0.05), num("vcoef", 2.5, "Volume cut-off", 0.1, 20), len("smooth", 3, "Smoothing")],
    description: "Katsanos: net volume of significant up and down moves, with volume spikes capped.", outputs: [line("vfi", "VFI", "#f472b6")], levels: [0],
    meta: { formula: "TP = (H + L + C)/3; cutoff = coef·σ(ln TP − ln TP[1], 30)·C; Vave = SMA(V, n)[1]; Vc = min(V, vcoef·Vave); flow = Vc if TP − TP[1] > cutoff, −Vc if < −cutoff, else 0; VFI = EMA(Σ_n flow / Vave, smooth). σ = population.", conventions: "No value when Vave = 0." },
    build: (p) => {
      const n = Number(p.length), co = Number(p.coef), vc = Number(p.vcoef), t1 = lag(hlc3, 1);
      const cut = map(`vficut:${co}`, [stdev(map("lntp", [hlc3, t1], ([a, b]) => Math.log(a) - Math.log(b)), 30), cl], ([s, c]) => co * s * c);
      const vave = lag(sma(vol, n), 1);
      const flow = map(`vfif:${vc}`, [hlc3, t1, cut, vol, vave], ([t, tp, c, v, va]) => { const x = Math.min(v, vc * va), mf = t - tp; return mf > c ? x : mf < -c ? -x : 0; });
      return [out("vfi", ema(map("vfi", [sum(flow, n), vave], ([s, va]) => (va === 0 ? NaN : s / va)), Number(p.smooth)))];
    },
  }),
  defineNative({
    id: "udvr", name: "Up/Down Volume Ratio", category: "Volume", pane: "separate", params: [len("length", 50)],
    description: "Volume on up-closes divided by volume on down-closes.", outputs: [line("udvr", "U/D ratio", "#22c55e")], levels: [1],
    meta: { formula: "U/D = Σ V on bars with C > C[1] / Σ V on bars with C < C[1] over n bars.", conventions: "No value when there was no down volume." },
    build: (p) => { const n = Number(p.length); return [out("udvr", rolling("udvr", [cl, lag(cl, 1), vol], n, (g) => { let u = 0, d = 0; for (let k = 0; k < n; k++) { if (g(0, k) > g(1, k)) u += g(2, k); else if (g(0, k) < g(1, k)) d += g(2, k); } return d === 0 ? NaN : u / d; }))]; },
  }),
];

// ---------------------------------------------------------------------------------------------- statistics
const r1 = (x: K.NodeDef) => ret(x);
export const STATISTICS_2 = [
  defineNative({
    id: "spearman", name: "Spearman Rank Correlation (trend)", category: "Statistics", pane: "separate", source: true, params: [len("length", 20, "Length", 3, 500)],
    description: "Rank correlation between price and time over the window: +1 steadily rising, −1 steadily falling.", outputs: [line("rho", "ρ", "#38bdf8")], levels: [0], range: [-1, 1],
    meta: { formula: "ρ = Pearson correlation of the ranks of x (ties get their average rank) with the ranks of time (1 … n).", conventions: "No value when every x in the window is equal." },
    build: (p, x) => {
      const n = Number(p.length);
      return [out("rho", rolling("spearman", [x], n, (g) => {
        const v = arr(g, n).reverse(), idx = v.map((_, i) => i).sort((a, b) => v[a] - v[b]), rk = new Array<number>(n);
        for (let i = 0; i < n;) { let j = i; while (j + 1 < n && v[idx[j + 1]] === v[idx[i]]) j++; const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) rk[idx[k]] = r; i = j + 1; }
        const mt = (n + 1) / 2, mr = mean(rk);
        let c = 0, vr = 0, vt = 0;
        for (let i = 0; i < n; i++) { c += (rk[i] - mr) * (i + 1 - mt); vr += (rk[i] - mr) ** 2; vt += (i + 1 - mt) ** 2; }
        return vr === 0 ? NaN : c / Math.sqrt(vr * vt);
      }))];
    },
  }),
  defineNative({
    id: "entropy", name: "Shannon Entropy of Returns", category: "Statistics", pane: "separate", source: true, params: [len("length", 50, "Length", 5, 2000), len("bins", 10, "Bins", 2, 100)],
    description: "Normalised entropy of the return distribution: 0 = concentrated, 1 = spread evenly.", outputs: [line("entropy", "Entropy", "#c084fc")], range: [0, 1],
    meta: { formula: "Returns r = x/x[1] − 1 over n bars in B equal-width bins between their min and max (bin = min(⌊(r − min)/(max − min)·B⌋, B − 1)); H = −Σ p·ln p / ln B.", conventions: "H = 0 when every return is equal." },
    build: (p, x) => {
      const n = Number(p.length), B = Number(p.bins);
      return [out("entropy", rolling(`entropy:${B}`, [r1(x)], n, (g) => {
        const v = arr(g, n), mn = Math.min(...v), mx = Math.max(...v);
        if (mx === mn) return 0;
        const c = new Array<number>(B).fill(0);
        for (const r of v) c[Math.min(Math.floor(((r - mn) / (mx - mn)) * B), B - 1)]++;
        let h = 0;
        for (const k of c) if (k > 0) { const q = k / n; h -= q * Math.log(q); }
        return h / Math.log(B);
      }))];
    },
  }),
  defineNative({
    id: "varratio", name: "Variance Ratio", category: "Statistics", pane: "separate", source: true, params: [len("length", 60, "Length", 10, 2000), len("q", 2, "Horizon q", 2, 50)],
    description: "Lo–MacKinlay: q-bar return variance over q × 1-bar variance (1 = random walk, > 1 trending, < 1 mean-reverting).", outputs: [line("vr", "VR", "#f59e0b")], levels: [1],
    meta: { formula: "Log returns r over n bars, mean μ; σ1² = Σ(r − μ)²/n; σq² = Σ over overlapping q-sums (Σ_q r − qμ)²/(n − q + 1); VR = σq²/(q·σ1²).", conventions: "No value when σ1² = 0, or when q ≥ n (the window holds no two q-bar returns)." },
    build: (p, x) => {
      const n = Number(p.length), q = Number(p.q);
      const lr = map("lnret", [x, lag(x, 1)], ([a, b]) => Math.log(a / b));
      return [out("vr", rolling(`varratio:${q}`, [lr], n, (g) => {
        if (q >= n) return NaN;
        const v = arr(g, n).reverse(), mu = mean(v);
        const s1 = v.reduce((s, r) => s + (r - mu) ** 2, 0) / n;
        let sq = 0;
        for (let t = q - 1; t < n; t++) { let s = 0; for (let j = 0; j < q; j++) s += v[t - j]; sq += (s - q * mu) ** 2; }
        sq /= n - q + 1;
        return s1 === 0 ? NaN : sq / (q * s1);
      }))];
    },
  }),
  defineNative({
    id: "inforatio", name: "Information Ratio", category: "Statistics", pane: "separate", params: [len("length", 60, "Length", 3, 2000), periods], requires: ["benchmark"],
    description: "Annualised mean active return over tracking error against the benchmark.", outputs: [line("ir", "IR", "#22c55e")], levels: [0],
    meta: { formula: "a = r − r_benchmark (1-bar simple returns); IR = mean(a)/σ(a)·√P, σ with n − 1.", conventions: `No value when the tracking error is zero. ${BENCH}` },
    build: (p) => { const n = Number(p.length), P = Number(p.periods); return [out("ir", rolling(`ir:${P}`, [r1(cl), r1(bench)], n, (g) => { const a = Array.from({ length: n }, (_, k) => g(0, k) - g(1, k)), s = Math.sqrt(sampleVar(a)); return s === 0 ? NaN : (mean(a) / s) * Math.sqrt(P); }))]; },
  }),
  defineNative({
    id: "calmar", name: "Calmar Ratio", category: "Statistics", pane: "separate", source: true, params: [len("length", 252, "Length", 3, 5000), periods],
    description: "Annualised growth over the window divided by its maximum drawdown.", outputs: [line("calmar", "Calmar", "#14b8a6")],
    meta: { formula: "g = (x/x[n−1])^(P/(n−1)) − 1 over the n-bar window; MDD = largest fall from a running peak within the window (fraction); Calmar = g/|MDD|.", conventions: "No value when there was no drawdown." },
    build: (p, x) => { const n = Number(p.length), P = Number(p.periods); return [out("calmar", rolling(`calmar:${P}`, [x], n, (g) => { const s = pathStats(g, n, P), m = Math.min(...s.dd); return m === 0 ? NaN : s.growth / Math.abs(m); }))]; },
  }),
  defineNative({
    id: "omega", name: "Omega Ratio", category: "Statistics", pane: "separate", source: true, params: [len("length", 252, "Length", 3, 5000), num("threshold", 0, "Threshold (% per year)", -100, 100, 0.1), periods],
    description: "Keating & Shadwick: probability-weighted gains above a threshold over losses below it.", outputs: [line("omega", "Omega", "#a78bfa")], levels: [1],
    meta: { formula: "τ = threshold/100/P per bar; Ω = Σ max(r − τ, 0) / Σ max(τ − r, 0) over n returns.", conventions: "No value when no return fell below τ." },
    build: (p, x) => { const n = Number(p.length), t = Number(p.threshold) / 100 / Number(p.periods); return [out("omega", rolling(`omega:${t}`, [r1(x)], n, (g) => { let u = 0, d = 0; for (let k = 0; k < n; k++) { const v = g(0, k) - t; if (v > 0) u += v; else d -= v; } return d === 0 ? NaN : u / d; }))]; },
  }),
  defineNative({
    id: "treynor", name: "Treynor Ratio", category: "Statistics", pane: "separate", params: [len("length", 60, "Length", 3, 2000), rf, periods], requires: ["benchmark"],
    description: "Annualised excess return per unit of beta against the benchmark.", outputs: [line("treynor", "Treynor", "#f472b6")], levels: [0],
    meta: { formula: "β = cov(r, r_b)/var(r_b) (n − 1); Treynor = (mean(r) − rf/P)·P/β.", conventions: `No value when β = 0. ${BENCH}` },
    build: (p) => {
      const n = Number(p.length), P = Number(p.periods), f = Number(p.rf) / 100 / P;
      return [out("treynor", rolling(`treynor:${P}:${f}`, [r1(cl), r1(bench)], n, (g) => { const a = arr(g, n, 0), b = arr(g, n, 1), ma = mean(a), mb = mean(b); let c = 0, vb = 0; for (let k = 0; k < n; k++) { c += (a[k] - ma) * (b[k] - mb); vb += (b[k] - mb) ** 2; } const beta = vb === 0 ? 0 : c / vb; return beta === 0 ? NaN : ((ma - f) * P) / beta; }))];
    },
  }),
  defineNative({
    id: "capture", name: "Up/Down Capture Ratio", category: "Statistics", pane: "separate", params: [len("length", 60, "Length", 3, 2000)], requires: ["benchmark"],
    description: "Average return on the benchmark's up (down) bars as a % of the benchmark's average on those bars.", outputs: [line("up", "Up capture", "#22c55e"), line("down", "Down capture", "#ef4444")], levels: [100],
    meta: { formula: "Up = 100·mean(r | r_b > 0)/mean(r_b | r_b > 0); Down = 100·mean(r | r_b < 0)/mean(r_b | r_b < 0) (arithmetic means of 1-bar returns).", conventions: `No value when the benchmark had no up (down) bar in the window. ${BENCH}` },
    build: (p) => {
      const n = Number(p.length);
      const cap = (up: boolean) => rolling(`capture:${up}`, [r1(cl), r1(bench)], n, (g) => { let a = 0, b = 0, c = 0; for (let k = 0; k < n; k++) { const rb = g(1, k); if (up ? rb > 0 : rb < 0) { a += g(0, k); b += rb; c++; } } return c === 0 ? NaN : (100 * (a / c)) / (b / c); });
      return [out("up", cap(true)), out("down", cap(false))];
    },
  }),
  defineNative({
    id: "cv", name: "Coefficient of Variation", category: "Statistics", pane: "separate", source: true, params: [len("length", 20, "Length", 2, 2000)],
    description: "Standard deviation as a % of the mean.", outputs: [line("cv", "CV %", "#fbbf24")],
    meta: { formula: "CV = 100·σ(x, n)/mean(x, n), σ with n − 1.", conventions: "No value when the mean is zero." },
    build: (p, x) => { const n = Number(p.length); return [out("cv", rolling("cv", [x], n, (g) => { const v = arr(g, n), m = mean(v); return m === 0 ? NaN : (100 * Math.sqrt(sampleVar(v))) / m; }))]; },
  }),
  defineNative({
    id: "hvar", name: "Historical Value at Risk", category: "Statistics", pane: "separate", source: true, params: [len("length", 250, "Length", 10, 5000), num("confidence", 95, "Confidence %", 50, 99.9, 0.1)],
    description: "Loss not exceeded on the given share of bars, from the empirical return distribution.", outputs: [line("var", "VaR %", "#ef4444")],
    meta: { formula: "VaR = −100·q(1 − c), q the linearly interpolated percentile (rank (n − 1)·p) of the n 1-bar returns." },
    build: (p, x) => { const n = Number(p.length), q = 1 - Number(p.confidence) / 100; return [out("var", rolling(`hvar:${q}`, [r1(x)], n, (g) => -100 * pctile(arr(g, n), q)))]; },
  }),
  defineNative({
    id: "hes", name: "Historical Expected Shortfall", category: "Statistics", pane: "separate", source: true, params: [len("length", 250, "Length", 10, 5000), num("confidence", 95, "Confidence %", 50, 99.9, 0.1)],
    description: "Average loss on the bars at or beyond the Value-at-Risk percentile.", outputs: [line("es", "ES %", "#f97316")],
    meta: { formula: "ES = −100·mean(r | r ≤ q(1 − c)), q as in Historical VaR." },
    build: (p, x) => { const n = Number(p.length), q = 1 - Number(p.confidence) / 100; return [out("es", rolling(`hes:${q}`, [r1(x)], n, (g) => { const v = arr(g, n), t = pctile(v, q), tail = v.filter((r) => r <= t); return -100 * mean(tail); }))]; },
  }),
  defineNative({
    id: "martin", name: "Martin Ratio (Ulcer Performance Index)", category: "Statistics", pane: "separate", source: true, params: [len("length", 252, "Length", 3, 5000), rf, periods],
    description: "Annualised excess growth per unit of Ulcer Index (depth and duration of drawdowns).", outputs: [line("upi", "UPI", "#34d399")],
    meta: { formula: "g = 100·((x/x[n−1])^(P/(n−1)) − 1); UI = √(mean of dd²), dd = 100·(x/running peak − 1) within the window; UPI = (g − rf)/UI.", conventions: "No value when UI = 0." },
    build: (p, x) => {
      const n = Number(p.length), P = Number(p.periods), f = Number(p.rf);
      return [out("upi", rolling(`martin:${P}:${f}`, [x], n, (g) => { const s = pathStats(g, n, P), ui = Math.sqrt(mean(s.dd.map((d) => (100 * d) ** 2))); return ui === 0 ? NaN : (100 * s.growth - f) / ui; }))];
    },
  }),
  defineNative({
    id: "relstrength", name: "Comparative Relative Strength", category: "Statistics", pane: "separate", params: [len("length", 50, "Average length")], requires: ["benchmark"],
    description: "Price divided by the benchmark, with its moving average.", outputs: [line("rs", "RS", "#60a5fa"), line("rsma", "RS average", "#f97316")],
    meta: { formula: "RS = C/benchmark; RS average = SMA(RS, n).", conventions: `No value when the benchmark is zero. ${BENCH}` },
    build: (p) => { const rs = map("crs", [cl, bench], ([a, b]) => (b === 0 ? NaN : a / b)); return [out("rs", rs), out("rsma", sma(rs, Number(p.length)))]; },
  }),
  defineNative({
    id: "tailratio", name: "Tail Ratio", category: "Statistics", pane: "separate", source: true, params: [len("length", 250, "Length", 10, 5000)],
    description: "Size of the right tail (95th percentile return) relative to the left tail (5th).", outputs: [line("tail", "Tail ratio", "#22d3ee")], levels: [1],
    meta: { formula: "Tail = |q(0.95)|/|q(0.05)| of the n 1-bar returns (interpolated percentiles).", conventions: "No value when q(0.05) = 0." },
    build: (p, x) => { const n = Number(p.length); return [out("tail", rolling("tail", [r1(x)], n, (g) => { const v = arr(g, n), b = Math.abs(pctile(v, 0.05)); return b === 0 ? NaN : Math.abs(pctile(v, 0.95)) / b; }))]; },
  }),
  defineNative({
    id: "gainpain", name: "Gain-to-Pain Ratio", category: "Statistics", pane: "separate", source: true, params: [len("length", 252, "Length", 3, 5000)],
    description: "Schwager: sum of returns over the absolute sum of losing returns.", outputs: [line("gpr", "GPR", "#f59e0b")], levels: [0],
    meta: { formula: "GPR = Σ r / |Σ r<0| over n 1-bar returns.", conventions: "No value when there was no losing bar." },
    build: (p, x) => { const n = Number(p.length); return [out("gpr", rolling("gpr", [r1(x)], n, (g) => { let s = 0, l = 0; for (let k = 0; k < n; k++) { const v = g(0, k); s += v; if (v < 0) l -= v; } return l === 0 ? NaN : s / l; }))]; },
  }),
  defineNative({
    id: "halflife", name: "Mean-Reversion Half-Life", category: "Statistics", pane: "separate", source: true, params: [len("length", 100, "Length", 5, 5000)],
    description: "Bars for a deviation to halve, from the Ornstein–Uhlenbeck regression of changes on the previous level.", outputs: [line("hl", "Half-life", "#e879f9")],
    meta: { formula: "OLS of Δx_t on x_{t−1} (with intercept) over n changes: slope λ; half-life = −ln 2/λ.", conventions: "No value when λ ≥ 0 (no mean reversion) or the levels do not vary." },
    build: (p, x) => {
      const n = Number(p.length);
      return [out("hl", rolling("halflife", [x], n + 1, (g) => {
        let mz = 0, my = 0;
        for (let k = 0; k < n; k++) { mz += g(0, k + 1); my += g(0, k) - g(0, k + 1); }
        mz /= n; my /= n;
        let c = 0, v = 0;
        for (let k = 0; k < n; k++) { const z = g(0, k + 1) - mz; c += z * (g(0, k) - g(0, k + 1) - my); v += z * z; }
        if (v === 0) return NaN;
        const lam = c / v;
        return lam < 0 ? -Math.LN2 / lam : NaN;
      }))];
    },
  }),
  defineNative({
    id: "painindex", name: "Pain Index", category: "Statistics", pane: "separate", source: true, params: [len("length", 252, "Length", 2, 5000)],
    description: "Zephyr: average depth of drawdown from the running peak over the window.", outputs: [line("pain", "Pain index %", "#ef4444")],
    meta: { formula: "Pain = mean of |100·(x/running peak − 1)| within the n-bar window." },
    build: (p, x) => { const n = Number(p.length); return [out("pain", rolling("pain", [x], n, (g) => mean(pathStats(g, n, 1).dd.map((d) => Math.abs(100 * d)))))]; },
  }),
  defineNative({
    id: "mad", name: "Median Absolute Deviation", category: "Statistics", pane: "separate", source: true, params: [len("length", 20, "Length", 2, 2000)],
    description: "Robust dispersion: median distance from the median.", outputs: [line("mad", "MAD", "#94a3b8")],
    meta: { formula: "MAD = median(|x − median(x)|) over n bars (the median of an even count averages the middle two)." },
    build: (p, x) => { const n = Number(p.length); return [out("mad", rolling("mad", [x], n, (g) => { const v = arr(g, n), m = median(v); return median(v.map((a) => Math.abs(a - m))); }))]; },
  }),
  defineNative({
    id: "kratio", name: "K-Ratio", category: "Statistics", pane: "separate", source: true, params: [len("length", 252, "Length", 5, 5000)],
    description: "Kestner (2003): slope of the log-price regression over its standard error, scaled by √n.", outputs: [line("k", "K-ratio", "#2dd4bf")], levels: [0],
    meta: { formula: "OLS of ln x on t = 0 … n−1: slope b, SE(b) = √(SSR/(n − 2)/Σ(t − t̄)²); K = b/(SE(b)·√n).", conventions: "No value when SE(b) = 0 or when the window is flat (σ of ln x below 1e-9: the fit would be rounding residue)." },
    build: (p, x) => {
      const n = Number(p.length);
      return [out("k", rolling("kratio", [map("lnx", [x], ([v]) => Math.log(v))], n, (g) => { if (K.negligible(Math.sqrt(sampleVar(arr(g, n))), 1)) return NaN; const f = fit((k) => g(0, k), n), se = Math.sqrt(f.ssr / (n - 2) / f.sxx); return se === 0 ? NaN : f.b / (se * Math.sqrt(n)); }))];
    },
  }),
  defineNative({
    id: "ddduration", name: "Drawdown Duration", category: "Statistics", pane: "separate", source: true, params: [],
    description: "Bars since the series last stood at its running peak.", outputs: [line("bars", "Bars below peak", "#f97316")],
    meta: { formula: "0 when x ≥ running peak (the peak then updates); otherwise the previous count + 1.", conventions: `The running peak starts at the first value. ${START}` },
    build: (_p, x) => [out("bars", reducer<{ pk: number; c: number }>("dddur", [x], () => ({ pk: NaN, c: 0 }), (s, _i, _r, [v]) => {
      if (Number.isNaN(v)) return NaN;
      if (Number.isNaN(s.pk) || v >= s.pk) { s.pk = v; s.c = 0; } else s.c++;
      return s.c;
    }, (s) => ({ ...s })))],
  }),
];

// ---------------------------------------------------------------------------------------------- structure
export const STRUCTURE_2 = [
  defineNative({
    id: "gaps", name: "Price Gaps", category: "Structure", pane: "separate", params: [],
    description: "Size of each bar's gap from the previous bar's range (positive up, negative down).", outputs: [histo("gap", "Gap", "#22c55e"), line("pct", "Gap %", "#60a5fa")], levels: [0],
    meta: { formula: "Gap = L − H[1] when L > H[1]; H − L[1] when H < L[1]; else 0. Gap % = 100·Gap/C[1]." },
    build: () => {
      const g = map("gap", [hi, lo, lag(hi, 1), lag(lo, 1)], ([h, l, h1, l1]) => (l > h1 ? l - h1 : h < l1 ? h - l1 : 0));
      return [out("gap", g), out("pct", map("gappct", [g, lag(cl, 1)], ([a, c]) => (c === 0 ? NaN : (100 * a) / c)))];
    },
  }),
  defineNative({
    id: "tdsetup", name: "TD Sequential Setup", category: "Structure", pane: "separate", params: [len("lookback", 4, "Comparison lag", 1, 20)],
    description: "DeMark setup counts: consecutive closes below (buy setup) or above (sell setup) the close 4 bars earlier; 9 completes a setup.", outputs: [histo("buy", "Buy count", "#22c55e"), histo("sell", "Sell count", "#ef4444")], levels: [9],
    meta: { formula: "Buy count = consecutive bars with C < C[4] (0 otherwise); Sell count = consecutive bars with C > C[4].", conventions: "Raw consecutive counts (not reset at 9; a value of 9 or more is a completed setup). Countdown is not included." },
    build: (p) => {
      const k = Number(p.lookback);
      const cnt = (buy: boolean) => reducer<{ c: number }>(`td:${buy}:${k}`, [cl, lag(cl, k)], () => ({ c: 0 }), (s, _i, _r, [c, c4]) => {
        if (Number.isNaN(c) || Number.isNaN(c4)) return NaN;
        s.c = (buy ? c < c4 : c > c4) ? s.c + 1 : 0;
        return s.c;
      }, (s) => ({ ...s }));
      return [out("buy", cnt(true)), out("sell", cnt(false))];
    },
  }),
  defineNative({
    id: "heikinashi", name: "Heikin-Ashi", category: "Structure", pane: "overlay", params: [],
    description: "Averaged candles that filter noise from the trend.", outputs: [line("open", "HA open", "#94a3b8"), line("high", "HA high", "#22c55e"), line("low", "HA low", "#ef4444"), line("close", "HA close", "#60a5fa")],
    meta: { formula: "HA close = (O + H + L + C)/4; HA open = (HA open[1] + HA close[1])/2; HA high = max(H, HA open, HA close); HA low = min(L, HA open, HA close).", conventions: `HA open of the first bar = (O + C)/2. ${START}` },
    build: () => {
      const hc = map("hac", [op, hi, lo, cl], ([o, h, l, c]) => (o + h + l + c) / 4);
      const ho = hist("hao", [op, cl, hc], 1, (X, Y, j) => (j === 0 ? (X(0, 0) + X(1, 0)) / 2 : (Y(1) + X(2, 1)) / 2));
      return [out("open", ho), out("high", map("hah", [hi, ho, hc], ([h, a, b]) => Math.max(h, a, b))), out("low", map("hal", [lo, ho, hc], ([l, a, b]) => Math.min(l, a, b))), out("close", hc)];
    },
  }),
  defineNative({
    id: "fibretrace", name: "Auto Fibonacci Retracement", category: "Structure", pane: "overlay", params: [len("length", 100, "Look-back", 5, 2000)],
    description: "Fibonacci retracement levels of the n-bar swing, measured from its later extreme.", outputs: [line("l236", "23.6%", "#94a3b8"), line("l382", "38.2%", "#60a5fa"), line("l500", "50%", "#fbbf24"), line("l618", "61.8%", "#f97316"), line("l786", "78.6%", "#ef4444"), line("dir", "Swing direction", "#64748b")],
    meta: { formula: "HH, LL over n bars (the most recent bar where each occurred). Up-swing (HH later than or at LL): level = HH − r·(HH − LL); down-swing: level = LL + r·(HH − LL); r = 0.236, 0.382, 0.5, 0.618, 0.786. Direction +1 up, −1 down.", repaint: "Levels move whenever the look-back window gains a new extreme or drops an old one." },
    build: (p) => {
      const n = Number(p.length);
      const lv = (r: number | "dir") => rolling(`fib:${r}`, [hi, lo], n, (g) => {
        let H = -Infinity, L = Infinity, kh = 0, kl = 0;
        for (let k = n - 1; k >= 0; k--) { if (g(0, k) >= H) { H = g(0, k); kh = k; } if (g(1, k) <= L) { L = g(1, k); kl = k; } }
        const up = kh <= kl;
        return r === "dir" ? (up ? 1 : -1) : up ? H - r * (H - L) : L + r * (H - L);
      });
      return [out("l236", lv(0.236)), out("l382", lv(0.382)), out("l500", lv(0.5)), out("l618", lv(0.618)), out("l786", lv(0.786)), out("dir", lv("dir"))];
    },
  }),
  defineNative({
    id: "vprofile", name: "Rolling Volume Profile", category: "Structure", pane: "overlay", params: [len("length", 50, "Look-back", 5, 2000), len("bins", 24, "Price bins", 4, 200), num("area", 70, "Value area %", 10, 99, 1)],
    description: "Point of control and value area of the volume traded over the last n bars.", outputs: [line("poc", "POC", "#fbbf24"), line("vah", "VAH", "#22c55e"), line("val", "VAL", "#ef4444")],
    meta: {
      formula: "Bins of equal width between the window's LL and HH; each bar's volume goes to the bin of its typical price (H + L + C)/3 (bin = ⌊(TP − LL)/(HH − LL)·B⌋ clamped to 0 … B − 1, since the rounded TP of a bar can fall a hair outside its own range). POC = centre of the bin with most volume (lowest such bin on a tie). Value area: from the POC bin, repeatedly add the neighbouring bin with more volume (the upper one on a tie) until it holds area% of the total; VAH/VAL = its upper/lower edges.",
      conventions: "Volume is assigned by typical price, not distributed across each bar's range (a common approximation when only OHLCV bars are available). A flat window puts everything at that price. No value when the window's volume is zero.",
    },
    build: (p) => {
      const n = Number(p.length), B = Number(p.bins), A = Number(p.area) / 100;
      const prof = (which: "poc" | "vah" | "val") => rolling(`vp:${which}:${B}:${A}`, [hi, lo, hlc3, vol], n, (g) => {
        let H = -Infinity, L = Infinity, tot = 0;
        for (let k = 0; k < n; k++) { H = Math.max(H, g(0, k)); L = Math.min(L, g(1, k)); tot += g(3, k); }
        if (tot === 0) return NaN;
        if (H === L) return H;
        const w = (H - L) / B, v = new Array<number>(B).fill(0);
        for (let k = 0; k < n; k++) v[Math.max(0, Math.min(Math.floor(((g(2, k) - L) / (H - L)) * B), B - 1))] += g(3, k);
        let poc = 0;
        for (let b = 1; b < B; b++) if (v[b] > v[poc]) poc = b;
        if (which === "poc") return L + (poc + 0.5) * w;
        let a = poc, z = poc, s = v[poc];
        while (s < A * tot && (a > 0 || z < B - 1)) {
          const up = z < B - 1 ? v[z + 1] : -1, dn = a > 0 ? v[a - 1] : -1;
          if (up >= dn) { z++; s += v[z]; } else { a--; s += v[a]; }
        }
        return which === "vah" ? L + (z + 1) * w : L + a * w;
      });
      return [out("poc", prof("poc")), out("vah", prof("vah")), out("val", prof("val"))];
    },
  }),
];

// ---------------------------------------------------------------------------------------------- shared nodes
function laguerreNode(x: K.NodeDef, g: number, which: "filter" | "rsi"): K.NodeDef {
  return reducer<{ L: number[] }>(`laguerre:${which}:${g}`, [x], () => ({ L: [] }), (s, _i, _r, [v]) => {
    if (Number.isNaN(v)) return NaN;
    if (s.L.length === 0) s.L = [v, v, v, v];
    else {
      const [p0, p1, p2, p3] = s.L;
      const l0 = (1 - g) * v + g * p0, l1 = -g * l0 + p0 + g * p1, l2 = -g * l1 + p1 + g * p2, l3 = -g * l2 + p2 + g * p3;
      s.L = [l0, l1, l2, l3];
    }
    const [l0, l1, l2, l3] = s.L;
    if (which === "filter") return (l0 + 2 * l1 + 2 * l2 + l3) / 6;
    let cu = 0, cd = 0;
    for (const d of [l0 - l1, l1 - l2, l2 - l3]) { if (d > 0) cu += d; else cd -= d; }
    return cu + cd === 0 ? 50 : (100 * cu) / (cu + cd);
  }, (s) => ({ L: s.L.slice() }));
}

function flexNode(x: K.NodeDef, n: number, reflex: boolean): K.NodeDef {
  const f = superSmoother(x, n / 2);
  const s = rolling(`flex:${reflex}`, [f], n + 1, (g) => {
    const slope = (g(0, n) - g(0, 0)) / n;
    let v = 0;
    for (let k = 1; k <= n; k++) v += reflex ? g(0, 0) + k * slope - g(0, k) : g(0, 0) - g(0, k);
    return K.negligible(v / n, g(0, 0)) ? 0 : v / n;
  });
  return reducer<{ ms: number }>(`flexms:${reflex}`, [s], () => ({ ms: 0 }), (st, _i, _r, [v]) => {
    if (Number.isNaN(v)) return NaN;
    st.ms = 0.04 * v * v + 0.96 * st.ms;
    return st.ms > 0 ? v / Math.sqrt(st.ms) : 0;
  }, (st) => ({ ...st }));
}

export const EXPANSION_2 = [...TREND_2, ...MOMENTUM_2, ...VOLATILITY_2, ...VOLUME_2, ...STATISTICS_2, ...STRUCTURE_2];
