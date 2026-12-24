/**
 * XI.21 conversation layer (pure): turns a question into one intent over the platform's own engines. Answers are
 * built only from verified engine and archive output, so the chat cannot invent or contradict a recommendation.
 * It has no execution intent: order requests are refused, and the refusal names the real (disabled) route.
 */

export type AssetFilter = "equity" | "futures" | "options" | "commodity" | "forex" | "crypto" | null;
export type Intent =
  | { kind: "recommendations"; day: "today" | "yesterday"; asset: AssetFilter; direction: "bullish" | "bearish" | null; awaiting: boolean }
  | { kind: "explain"; ref: Ref }
  | { kind: "changes"; ref: Ref; focus: "change" | "reversal" | "exit" }
  | { kind: "outcome"; ref: Ref }
  | { kind: "greeks"; symbol: string | null }
  | { kind: "chart"; symbol: string | null }
  | { kind: "indicators"; symbol: string | null }
  | { kind: "strategies"; symbol: string | null; backtest: boolean }
  | { kind: "portfolio" }
  | { kind: "market" }
  | { kind: "monitoring" }
  | { kind: "execution"; text: string }
  | { kind: "help" };
export type Ref = { code: string | null; symbol: string | null };

export const EXAMPLES = [
  "What opportunities has the Agent identified today?", "Show today's bullish equity setups.", "Show bearish futures opportunities.",
  "Show all stock options awaiting confirmation.", "Explain why this contract was selected: R20261224-3", "Explain the Greeks in rupees for NIFTY.",
  "Why has the Agent changed its recommendation on R20261224-3?", "What caused the reversal on RELIANCE?", "Why has the Agent suggested an exit on RELIANCE?",
  "Compare the original recommendation and final outcome of R20261224-3", "Show yesterday's recommendations.", "Open RELIANCE in XChart.",
  "Explain the technical indicators for HDFCBANK.", "Compare alternative strategies for RELIANCE.", "Backtest this strategy on BTCUSD.",
  "Show portfolio risks.", "Explain current market conditions.", "What is the monitor doing?",
];

const INDEX_ALIASES: Record<string, string> = {
  NIFTY: "NIFTY", "NIFTY 50": "NIFTY", NIFTY50: "NIFTY", BANKNIFTY: "BANKNIFTY", "BANK NIFTY": "BANKNIFTY", FINNIFTY: "FINNIFTY", MIDCPNIFTY: "MIDCPNIFTY", SENSEX: "SENSEX",
  BTC: "BTCUSD", BTCUSD: "BTCUSD", BITCOIN: "BTCUSD", ETH: "ETHUSD", ETHUSD: "ETHUSD", ETHEREUM: "ETHUSD", SOL: "SOLUSD", SOLUSD: "SOLUSD", XRP: "XRPUSD", XRPUSD: "XRPUSD",
};
const STOP = new Set(["THE", "A", "AN", "AND", "OR", "OF", "FOR", "ON", "IN", "TO", "ME", "SHOW", "ALL", "WHY", "WHAT", "HAS", "IS", "IT", "THIS", "AGENT", "EXPLAIN", "OPEN", "XCHART", "GREEKS", "RUPEES",
  "BACKTEST", "STRATEGY", "STRATEGIES", "COMPARE", "TODAY", "YESTERDAY", "EXIT", "REVERSAL", "BUY", "SELL", "PE", "CE", "CALL", "PUT", "I", "MY", "OPTIONS", "FUTURES", "EQUITY", "STOCK", "STOCKS", "AI"]);

export function refOf(q: string): Ref {
  const code = q.match(/\bR\d{8}-\d+\b/i)?.[0].toUpperCase() ?? null;
  return { code, symbol: symbolOf(q) };
}

/** An instrument named in the question: an index or crypto alias, else an upper-case NSE-style symbol. */
export function symbolOf(q: string): string | null {
  const up = q.toUpperCase();
  for (const [alias, sym] of Object.entries(INDEX_ALIASES).sort((a, b) => b[0].length - a[0].length)) if (new RegExp(`\\b${alias}\\b`).test(up)) return sym;
  const raw = q.match(/\b[A-Z][A-Z0-9&-]{2,19}\b/g) ?? [];
  return raw.find((t) => !STOP.has(t) && !/^R\d{8}/.test(t)) ?? null;
}

const has = (q: string, re: RegExp) => re.test(q);

export function parseIntent(question: string): Intent {
  const q = question.trim();
  const l = q.toLowerCase();
  // Execution requests are refused before anything else: the chat is not a route around execution restrictions.
  if (has(l, /\b(place|execute|submit|send|fire)\b.*\border|\b(buy|sell|short|square off|close)\b.*\b(now|for me|lots?|qty|quantity|shares?|at market)\b|\bauto[- ]?trade\b|\bxalgo\b.*\b(start|run|enable|go live)\b|\b(enable|turn on)\b.*\blive (execution|trading)\b/)) return { kind: "execution", text: q };
  const ref = refOf(q);
  if (has(l, /\bgreek/)) return { kind: "greeks", symbol: ref.symbol };
  if (has(l, /\b(open|show)\b.*\b(xchart|chart)\b|\bin xchart\b/)) return { kind: "chart", symbol: ref.symbol };
  if (has(l, /\bbacktest/)) return { kind: "strategies", symbol: ref.symbol, backtest: true };
  if (has(l, /\b(alternative|compare)\b.*\bstrateg|\bstrategies\b/)) return { kind: "strategies", symbol: ref.symbol, backtest: false };
  if (has(l, /\bportfolio\b|\bexposure\b|\brisk(s)?\b(?!.*\breward)/)) return { kind: "portfolio" };
  if (has(l, /\bmarket (condition|regime|environment|today)|\bcurrent market\b|\bhow is the market\b/)) return { kind: "market" };
  if (has(l, /\breversal\b/)) return { kind: "changes", ref, focus: "reversal" };
  if (has(l, /\bexit\b/) && has(l, /\bwhy\b|\bsuggest/)) return { kind: "changes", ref, focus: "exit" };
  if (has(l, /\b(changed|change|updated|revised)\b/) && has(l, /\brecommendation|\bwhy\b/)) return { kind: "changes", ref, focus: "change" };
  if (has(l, /\b(outcome|result|final)\b/) && has(l, /\b(original|compare)\b/)) return { kind: "outcome", ref };
  if (has(l, /\bindicator|\btechnical\b/)) return { kind: "indicators", symbol: ref.symbol };
  if (has(l, /\bwhy\b.*\b(selected|chosen|recommend|contract)|\bexplain\b.*\b(contract|recommendation|selection)/) || (ref.code && has(l, /\bexplain|\bwhy\b/))) return { kind: "explain", ref };
  if (has(l, /\bmonitor(ing)?\b/) && !has(l, /\b(under monitoring)\b.*\bshow\b/)) return { kind: "monitoring" };
  if (has(l, /\b(opportunit|recommendation|setup|idea|signal|awaiting)/)) {
    const asset: AssetFilter = has(l, /\boption/) ? "options" : has(l, /\bfutures?\b/) ? "futures" : has(l, /\bcommodit/) ? "commodity" : has(l, /\b(forex|currency|fx)\b/) ? "forex" : has(l, /\bcrypto|bitcoin\b/) ? "crypto" : has(l, /\b(equity|stocks?|shares?)\b/) ? "equity" : null;
    return { kind: "recommendations", day: has(l, /\byesterday/) ? "yesterday" : "today", asset, direction: has(l, /\bbull/) ? "bullish" : has(l, /\bbear/) ? "bearish" : null, awaiting: has(l, /\bawaiting|\bconfirmation|\bnot (yet )?triggered/) };
  }
  return { kind: "help" };
}

export const EXECUTION_REFUSAL = [
  "The chat cannot place, modify or cancel orders, and it is not a route around execution restrictions.",
  "Live execution is disabled on this platform. Any future order path runs only through XAlgo: strategy rules, an independent XRisk check, execution mode and owner authorisation, then the order management system. The AI never calls a broker's order API.",
  "You can record a trade you placed yourself in the agent (Track Position), or simulate it in Paper Trading.",
];
