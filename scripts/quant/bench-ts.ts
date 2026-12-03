/**
 * TypeScript-side benchmark for comparison with the Python engine (4.1A.1.6): the app's own validated
 * indicator library (lib/ta) on the same scan-sized workload, in-process (what the app does today).
 *   node --experimental-strip-types scripts/quant/bench-ts.ts
 */
import * as ta from "../../lib/ta/indicators.ts";

function series(n: number, seed: number) {
  let x = seed + 1, p = 100;
  const rnd = () => (x = (x * 9301 + 49297) % 233280) / 233280;
  const c: number[] = [], h: number[] = [], l: number[] = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    p *= 1 + (rnd() - 0.5) * 0.024;
    c.push(p);
    h.push(Math.max(o, p) * 1.005);
    l.push(Math.min(o, p) * 0.995);
  }
  return { c, h, l };
}
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
function time(fn: () => void, reps = 5) {
  fn();
  const t: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  return median(t);
}
const scan = (k: number) => {
  const data = Array.from({ length: k }, (_, i) => series(250, i));
  return time(() => {
    for (const s of data) {
      ta.ema(s.c, 20);
      ta.rsi(s.c, 14);
      ta.atr(s.h, s.l, s.c, 14);
      ta.macd(s.c);
      ta.bollinger(s.c, 20, 2);
      ta.adx(s.h, s.l, s.c, 14);
    }
  }, 3);
};
console.log(`Node ${process.version}`);
console.log("| Workload | ms |\n|---|---|");
for (const n of [1_000, 10_000, 100_000]) {
  const s = series(n, 1);
  console.log(`| lib/ta EMA + RSI + ATR + MACD + Bollinger + ADX, ${n.toLocaleString("en-US")} bars | ${time(() => { ta.ema(s.c, 20); ta.rsi(s.c, 14); ta.atr(s.h, s.l, s.c, 14); ta.macd(s.c); ta.bollinger(s.c, 20, 2); ta.adx(s.h, s.l, s.c, 14); }).toFixed(1)} |`);
}
for (const k of [50, 500]) console.log(`| scan: ${k} instruments × 6 indicators × 250 bars (in-process) | ${scan(k).toFixed(0)} |`);
