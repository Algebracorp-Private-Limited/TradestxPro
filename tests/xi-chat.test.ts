import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLES, parseIntent, symbolOf } from "../lib/intelligence/xi/chat-intents.ts";

const k = (q: string) => parseIntent(q).kind;

test("every conversation the programme lists maps to a grounded intent", () => {
  const cases: [string, string][] = [
    ["What opportunities has the Agent identified today?", "recommendations"], ["Show today's bullish equity setups.", "recommendations"],
    ["Show bearish futures opportunities.", "recommendations"], ["Show all stock options awaiting confirmation.", "recommendations"],
    ["Explain why this contract was selected.", "explain"], ["Explain the Greeks in rupees.", "greeks"],
    ["Why has the Agent changed its recommendation?", "changes"], ["What caused the reversal?", "changes"], ["Why has the Agent suggested an exit?", "changes"],
    ["Compare the original recommendation and final outcome.", "outcome"], ["Show yesterday's recommendations.", "recommendations"],
    ["Open this instrument in XChart.", "chart"], ["Explain the technical indicators.", "indicators"], ["Compare alternative strategies.", "strategies"],
    ["Backtest this strategy.", "strategies"], ["Show portfolio risks.", "portfolio"], ["Explain current market conditions.", "market"],
  ];
  for (const [q, want] of cases) assert.equal(k(q), want, q);
  for (const e of EXAMPLES) assert.notEqual(k(e), "help", e);
});

test("filters, references and symbols are read from the question", () => {
  assert.deepEqual(parseIntent("Show today's bullish equity setups."), { kind: "recommendations", day: "today", asset: "equity", direction: "bullish", awaiting: false });
  assert.deepEqual(parseIntent("Show all stock options awaiting confirmation."), { kind: "recommendations", day: "today", asset: "options", direction: null, awaiting: true });
  assert.equal((parseIntent("Show yesterday's recommendations.") as { day: string }).day, "yesterday");
  assert.deepEqual(parseIntent("Why was R20261224-3 changed?"), { kind: "changes", ref: { code: "R20261224-3", symbol: null }, focus: "change" });
  assert.equal(symbolOf("Explain the Greeks in rupees for Bank Nifty"), "BANKNIFTY");
  assert.equal(symbolOf("Open RELIANCE in XChart"), "RELIANCE");
  assert.equal(symbolOf("backtest on bitcoin"), "BTCUSD");
  assert.equal(symbolOf("Show portfolio risks"), null);
});

test("order requests are refused: the chat is not a route around execution restrictions", () => {
  for (const q of ["Buy 2 lots of NIFTY 25000 CE now", "Place an order for RELIANCE", "Sell 100 shares of INFY at market", "Execute the order", "Enable live trading", "Start XAlgo and go live", "Square off my NIFTY position now"]) assert.equal(k(q), "execution", q);
  const server = readFileSync("lib/intelligence/xi/chat-server.ts", "utf8");
  assert.doesNotMatch(server, /placeOrder|brokers\/adapters|vault|credentials_enc|order_api/i, "no broker, vault or order access");
  assert.match(server, /case "execution":[\s\S]*EXECUTION_REFUSAL/);
});

test("the chat is owner-only and keeps the regulatory gates", () => {
  const route = readFileSync("app/api/agent/xintelligence/chat/route.ts", "utf8");
  assert.match(route, /adminHandler/);
  assert.match(route, /audit\(user\.id, "xi\.chat\.execution_refused"/);
  assert.match(readFileSync("app/(terminal)/agent/xintelligence/chat/page.tsx", "utf8"), /const user = await getSessionUser\(\);\s*if \(!isAdmin\(user\)\) notFound\(\);\s*const access = await agentAccess\(user\);\s*if \(access === "hidden"\) notFound\(\)/);
  const server = readFileSync("lib/intelligence/xi/chat-server.ts", "utf8");
  assert.match(server, /agentGate\(\)/);
  assert.match(server, /actionable \? \[r\.entry/, "levels are hidden when actionable recommendations are off");
  assert.match(server, /RESTRICTED_NOTICE/);
  assert.doesNotMatch(server, /AIClient|anthropic/i, "answers are built from engine output, not generated text");
});
