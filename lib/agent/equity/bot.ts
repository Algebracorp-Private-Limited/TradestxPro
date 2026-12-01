import "server-only";
import { ParseError, parseExpiry } from "../commands.ts";
import { num, parseStockBuy } from "./parse.ts";
import { istDate } from "../payoff.ts";
import { esc } from "../telegram";
import { HORIZON_LABEL } from "./engine.ts";
import {
  analyseStock, buyStock, cancelEquityScan, continueEquityScan, equityRunState, fmtHolding, getEquity, listHoldings, saveEquity, sellStock,
  startEquityScan, updateHolding, type StockAnalysis,
} from "./service";

// Telegram commands for the Equity Agent (stocks you buy and hold ~3 months).

export const STOCK_HELP = `<b>Equity Agent (stocks, ~3-month holds)</b>
/stock RELIANCE – full analysis: verdict, buy zone, stop, targets, Claude's read of the latest results
/stockbuy RELIANCE @1450 qty 10 – log a buy (optional: <code>sl 1340</code> <code>t1 1650</code> <code>t2 1800</code> <code>12m</code>)
/stocks – your holdings with P&amp;L and advice
/stocksell 4 1520 – log the sale of #4 (price optional)
/stocksl 4 1400 – change the stop-loss of #4
/stockscan – scan your equity selection now · /stockscan TCS INFY – just those
/stockscan on · /stockscan off – start / stop the daily scan
/stockpause 10dec · /stockresume – pause the daily scan until a date`;

export const STOCK_MENU = [
  ["stock", "Analyse a stock: /stock RELIANCE"], ["stockbuy", "Log a stock buy: /stockbuy TCS @3500 qty 5"], ["stocks", "Stock holdings and P&L"],
  ["stocksell", "Log a stock sale: /stocksell <id> [price]"], ["stocksl", "Stock stop-loss: /stocksl <id> <price>"], ["stockscan", "Scan stocks now, or /stockscan on | off"],
  ["stockpause", "Pause the daily stock scan: /stockpause 10dec"], ["stockresume", "Resume the daily stock scan"],
].map(([command, description]) => ({ command, description }));

export const STOCK_SLOW = new Set(["stock", "stockscan"]);

export function analysisMessage(a: StockAnalysis) {
  const p = a.plan;
  const v = a.verdict;
  const lines = [
    `📊 <b>${esc(a.symbol)}</b> · ${esc(a.name)}${a.sector ? ` <i>(${esc(a.sector)})</i>` : ""}`,
    `₹${a.price} (${esc(a.priceSource)}) · score <b>${a.score.total}</b>/100 · conviction <b>${a.conviction}</b> · ${HORIZON_LABEL[a.horizon]}`,
    `<b>Rules: ${p.action}</b> – ${esc(p.summary)}`,
  ];
  if (v) {
    lines.push(`<b>Claude: ${v.verdict}</b> (${v.confidence}%) – ${esc(v.headline)}`);
    lines.push(`Growth: ${esc(v.fundamentals.growth)}`, `Valuation: ${esc(v.fundamentals.valuation)}`);
    if (v.verdict === "BUY" && v.entry_low) lines.push(`Claude levels: buy ₹${v.entry_low}–${v.entry_high} · SL ₹${v.stop_loss} · T1 ₹${v.target1} · T2 ₹${v.target2}`);
    if (v.risks.length) lines.push(`Risks: ${esc(v.risks.slice(0, 3).join("; "))}`);
  } else if (a.claudeError) lines.push(`<i>${esc(a.claudeError)}</i>`);
  if (p.action === "BUY") lines.push(`Size: ~${p.qty} shares ≈ ₹${(p.investment ?? 0).toLocaleString("en-IN")} · max loss ≈ ₹${(p.maxLoss ?? 0).toLocaleString("en-IN")}`);
  if (a.score.flags.length) lines.push(`⚑ ${esc(a.score.flags.slice(0, 3).join(" · "))}`);
  lines.push(`<i>Full explanation on the Equity AI page → My Equity Agent.</i>`);
  return lines.join("\n");
}

/** Returns a reply, or undefined if the command isn't an Equity Agent command. */
export async function handleStockCommand(userId: number, cmd: string, args: string[], text: string): Promise<string | undefined> {
  switch (cmd) {
    case "stock":
    case "stk": {
      if (!args[0]) throw new ParseError("Usage: /stock RELIANCE (add <i>fresh</i> to redo the research)");
      return analysisMessage(await analyseStock(userId, args[0], { useClaude: true, fresh: args[1]?.toLowerCase() === "fresh" }));
    }
    case "stockbuy": {
      const b = parseStockBuy(text);
      const r = await buyStock(userId, { symbol: b.symbol, qty: b.qty!, entryPrice: b.price, horizon: b.horizon, stopLoss: b.sl, target1: b.t1, target2: b.t2 });
      return `✅ Tracking stock #${r.holding.id}\n${fmtHolding(r.holding)}${r.warning ? `\n⚠️ ${esc(r.warning)}` : ""}`;
    }
    case "stocks": {
      const open = await listHoldings(userId, "OPEN");
      if (!open.length) return "No stock holdings. Log one with /stockbuy";
      const total = open.reduce((s, h) => s + ((h.lastPrice ?? h.entryPrice) - h.entryPrice) * h.qty, 0);
      return open.map(fmtHolding).join("\n\n") + `\n\n<b>Total: ₹${Math.round(total).toLocaleString("en-IN")}</b>`;
    }
    case "stocksell": {
      const id = num(args[0], "the holding number, e.g. /stocksell 4 (see /stocks)");
      const h = await sellStock(userId, id, args[1] ? num(args[1], "the sale price") : null);
      return `Closed #${id} ${esc(h.symbol)} at ₹${h.exitPrice}: P&amp;L ₹${h.pnl.toLocaleString("en-IN")}`;
    }
    case "stocksl": {
      const id = num(args[0], "the holding number");
      const h = await updateHolding(userId, id, { stopLoss: num(args[1], "the new stop-loss") });
      return `Stop-loss of #${id} ${esc(h.symbol)} is now ₹${h.stopLoss}. Update the GTT/stop order with your broker too.`;
    }
    case "stockscan": {
      const { cfg } = await getEquity(userId);
      const a0 = (args[0] ?? "").toLowerCase();
      if (a0 === "on" || a0 === "start" || a0 === "off" || a0 === "stop") {
        const on = a0 === "on" || a0 === "start";
        await saveEquity(userId, { ...cfg, scan: { ...cfg.scan, enabled: on, pausedUntil: null } });
        if (!on) await cancelEquityScan(userId);
        return on ? `▶️ Daily stock scan on (${cfg.scan.time} IST). Holdings are always monitored.` : "⏹ Daily stock scan off. Holdings are still monitored.";
      }
      const syms = args.map((s) => s.toUpperCase()).filter((s) => /^[A-Z0-9&-]{1,20}$/.test(s));
      const job = await startEquityScan(userId, { scheduled: false, send: false, symbols: syms.length ? syms : undefined });
      // The webhook runs this after answering Telegram (up to 5 min): enough for the first Claude review.
      const res = await continueEquityScan(userId, 230_000).catch(() => null);
      const { state } = await getEquity(userId);
      const done = Boolean(res && res.done && state.lastScan && state.lastScan.at >= job.startedAt);
      const rows = done ? state.lastScan!.rows : state.job?.id === job.id ? state.job.rows : job.rows;
      const left = done ? 0 : state.job?.id === job.id ? state.job.queue.length : 0;
      const buys = rows.filter((r) => r.action === "BUY");
      const top = buys.slice(0, 10).map((r) => `• <b>${esc(r.symbol)}</b> score ${r.score} · conv ${r.conviction}${r.claude && "verdict" in r.claude ? ` · Claude ${r.claude.verdict} ${r.claude.confidence}%` : ""} · ₹${r.price} · buy ₹${r.entryLow}–${r.entryHigh} · SL ₹${r.stopLoss} · T1 ₹${r.target1}`);
      return [`🗂 <b>Stock scan</b>: ${job.total} → ${rows.length} in uptrend → ${buys.length} BUY setups`, ...top,
        left ? `<i>Claude still has ${left} to review; the scheduler finishes them during market hours and the page shows the results.</i>` : "", "Details: /stock SYMBOL"].filter(Boolean).join("\n");
    }
    case "stockpause": {
      const { cfg } = await getEquity(userId);
      const today = istDate(new Date());
      const until = args[0] ? parseExpiry(args[0], today) : today;
      if (until < today) throw new ParseError("Pick a date from today onwards, e.g. /stockpause 10dec");
      await saveEquity(userId, { ...cfg, scan: { ...cfg.scan, enabled: true, pausedUntil: until } });
      await cancelEquityScan(userId);
      return `⏸ Daily stock scan paused through ${until}. Holdings are still monitored.`;
    }
    case "stockresume": {
      const { cfg } = await getEquity(userId);
      const scan = { ...cfg.scan, enabled: true, pausedUntil: null };
      await saveEquity(userId, { ...cfg, scan });
      return `▶️ ${equityRunState(scan, istDate(new Date())).label}.`;
    }
    default:
      return undefined;
  }
}
