// UI batch 1: market-watch row links and the specific reason when no option contract is selected.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { itemLinks } from "../lib/intelligence/xi/agent-dashboard.ts";
import { selectContract } from "../lib/intelligence/xi/options-research.ts";

test("market-watch rows link to the instrument's chart and the agent page's research", () => {
  const eq = itemLinks("equity", "RELIANCE");
  assert.match(eq.chart ?? "", /^\/charts\?/);
  assert.equal(eq.research, "/agent/xintelligence/equity?symbol=RELIANCE");
  assert.equal(itemLinks("stock_option", "M&M").research, "/agent/xintelligence/options?symbol=M%26M");
  assert.equal(itemLinks("index_future", "NIFTY").research, "/agent/xintelligence/futures?symbol=NIFTY");
  assert.deepEqual(itemLinks("equity", "<script>"), { chart: null, research: null });
  assert.equal(itemLinks("crypto", "BTCUSD").research, null);
});

test("no selected contract: the reason counts strikes without liquidity, unlikely targets and zero views", () => {
  const c = (o: object) => ({ expiry: "2026-12-31", strike: 100, moneyness: "ATM", score: 0, buyScore: 40, feasibility: "possible", notes: [], ...o }) as never;
  const r = selectContract([c({ notes: ["no OI or volume: excluded"] }), c({ feasibility: "unlikely" }), c({ buyScore: 0 })], "2026-12-31");
  assert.equal(r.selected, null);
  const t = r.why.join(" ");
  assert.match(t, /1 of 3 strikes had no open interest or volume/);
  assert.match(t, /1 of 3 strikes need a move to breakeven larger/);
  assert.match(t, /1 of 3 strikes scored zero on the contract view/);
  assert.match(selectContract([], null).why.join(" "), /No strike had a usable premium/);
});

test("discovery shows the options agent's own no-selection reason, and the direction gate names the threshold", () => {
  const d = readFileSync("lib/intelligence/xi/discovery.ts", "utf8");
  assert.match(d, /b\.noSelectionWhy/);
  const o = readFileSync("lib/intelligence/xi/options-research.ts", "utf8");
  assert.match(o, /between -0\.3 and \+0\.3/);
  assert.match(o, /noSelectionWhy: sel\.selected && right \? \[\] : sel\.why/);
});

test("split-layout and index charts keep sub-pane sizes; separator highlight is overlay-only", () => {
  for (const f of ["components/chart/pro/chart-cell.tsx", "components/index-chart.tsx"]) assert.match(readFileSync(f, "utf8"), /onPaneResize=/, f);
  const e = readFileSync("components/chart/engine.ts", "utf8");
  assert.doesNotMatch(e, /hoverSep = sep \? sepK : -1; this\.invalidate\(\)/, "hovering a separator must not force a full frame");
});
