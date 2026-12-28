/**
 * XScript (XA.06b): runs one of the built-in XScript examples on the chart's completed bars and reports its signals.
 *
 * XScript is the platform's own small language, run by a bounded interpreter (lib/xscript/xscript.ts): no system,
 * file or network access, a size limit on scripts and nothing evaluated as JavaScript. This engine runs the chosen
 * example as written, so the same script can be run across a whole index; the user's own scripts run in XScript Lab.
 * It reports what the script produced (its signals and the last value of each plot). A signal is a rule firing on a
 * bar; nothing here scores or ranks it.
 */
import { EXAMPLE_SCRIPTS, runXScript, XScriptError } from "../../xscript/xscript.ts";
import { FINANCIAL_COLORS } from "../../xchart-pro/tokens.ts";
import { day, empty, meta, num, type ModuleInput, type ModuleOutput, type Observation } from "./envelope.ts";

export const XSCRIPT_VERSION = "xscript-module-1";
export const XS_DEFAULTS = { script: 1 };
export type XSParams = typeof XS_DEFAULTS;
export const XS_MIN_BARS = 50;
export const XS_SCRIPTS = EXAMPLE_SCRIPTS.map((s) => s.name);

const LIMITATIONS = [
  "Runs a built-in example script as written; your own scripts run in XScript Lab.",
  "XScript is its own language; it is not compatible with other charting languages.",
  "A signal is a rule firing on a completed bar; it is not a recommendation and carries no score.",
];

export function runXScriptModule(input: ModuleInput, params: Partial<XSParams> = {}): ModuleOutput {
  const o = { ...XS_DEFAULTS, ...params };
  const k = Math.min(EXAMPLE_SCRIPTS.length, Math.max(1, Math.round(o.script))) - 1, ex = EXAMPLE_SCRIPTS[k];
  const bars = input.bars, n = bars.length;
  const method = `XScript example "${ex.name}" run by the bounded XScript interpreter on the completed bars; signals and plot values are the script's own output.`;
  if (n < XS_MIN_BARS) return empty(meta(input, "XScript", XSCRIPT_VERSION, method, o, "insufficient", LIMITATIONS), "insufficient", `${n} completed bars; XScript examples need at least ${XS_MIN_BARS}.`);
  let res;
  try {
    res = runXScript(ex.code, bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 })));
  } catch (e) {
    const why = e instanceof XScriptError ? e.message : "the script stopped";
    return empty(meta(input, "XScript", XSCRIPT_VERSION, method, o, "unavailable", [...LIMITATIONS, `Script error: ${why}`]), "unavailable", `The script did not run: ${why}.`);
  }
  const m = meta(input, "XScript", XSCRIPT_VERSION, method, o, "historical-only", LIMITATIONS);
  const marks = res.markers.filter((x) => x.index >= 0 && x.index < n).sort((a, b) => a.index - b.index);
  const lastMark = marks[marks.length - 1];
  const lastVals = res.plots.map((p) => ({ title: p.title, v: p.values[n - 1] }));
  const counts = new Map<string, number>();
  for (const x of marks) counts.set(x.text, (counts.get(x.text) ?? 0) + 1);
  const headline = lastMark
    ? `${ex.name}: last signal "${lastMark.text}" on ${day(bars[lastMark.index].t)} (${n - 1 - lastMark.index} bars ago); ${marks.length} signals in ${n} bars.`
    : `${ex.name}: no signals in ${n} bars; ${lastVals.map((p) => `${p.title} ${num(p.v)}`).join(", ") || "no plots"}.`;
  const metrics = [
    { label: "Script", value: ex.name, note: `example ${k + 1} of ${EXAMPLE_SCRIPTS.length}` },
    { label: "Last signal", value: lastMark ? `${lastMark.text} · ${day(bars[lastMark.index].t)}` : "none" },
    ...lastVals.slice(0, 2).map((p) => ({ label: p.title, value: num(p.v) })),
  ];
  const tables = [
    { title: "Signals by kind", head: ["Signal", "Count"], rows: [...counts].map(([t, c]) => [t, String(c)]) },
    { title: "Plots at the last completed bar", head: ["Plot", "Value"], rows: lastVals.map((p) => [p.title, num(p.v)]) },
    { title: "Inputs", head: ["Input", "Value"], rows: res.inputs.map((i) => [i.title, String(i.value)]) },
  ].filter((t) => t.rows.length);
  const observations: Observation[] = marks.slice(-15).map((x) => ({ t: bars[x.index].t, state: x.text, text: `${x.text} at close ${num(bars[x.index].c)}.` }));
  const drawings = marks.slice(-15).map((x) => ({ type: "text", points: [{ time: bars[x.index].t, price: x.position === "above" ? bars[x.index].h : bars[x.index].l }], style: { color: FINANCIAL_COLORS.neutral }, text: x.text }));
  return { meta: m, status: "ok", headline, metrics, tables, observations, drawings };
}
