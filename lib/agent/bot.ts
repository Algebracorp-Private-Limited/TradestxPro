import "server-only";
import { getOptionChain } from "../options/chain";
import { ParseError, parseBought, parseExpiry } from "./commands.ts";
import { STYLES, type Style } from "./engine.ts";
import { istDate } from "./payoff.ts";
import * as store from "./store";
import { claudeConfigured, isLlmError } from "./llm";
import { actionable, analyse, askClaude, closePosition, editPosition, nextSlotLabel, openPosition, recoMessage, removePosition, runScanNow } from "./service";
import { getUniverse } from "./universe";
import { resolveSelection, scanEstimate, scanRunState } from "./scanplan.ts";
import { esc, tgApi } from "./telegram";
import { handleStockCommand, STOCK_HELP, STOCK_MENU, STOCK_SLOW } from "./equity/bot";

// Telegram commands for the Options Agent. Only TELEGRAM_CHAT_ID is answered (checked in the webhook).

export const HELP = `<b>Options Agent commands</b>

<b>Log a buy</b>
/bought NIFTY 25900 CE @70 qty 75
/bought BANKNIFTY 58500PE 410 2 lots sl 330 t1 520
/bought RELIANCE 1500 CE @23.5 2 lots exp 29dec pos
  • expiry optional (nearest for intraday, 4+ days out with <i>pos</i>)
  • qty: <code>qty 75</code>, <code>x75</code> or <code>2 lots</code> (default 1 lot)
  • optional: <code>sl</code> <code>t1</code> <code>t2</code> <code>spot</code> (spot invalidation)
  • price optional: the live price is used if you leave it out

<b>Manage</b>
/positions – open positions with live P&amp;L
/exit 3 82.5 – log exit of #3 (price optional = last price)
/sl 3 65 – change stop loss · /target 3 95 120 – change targets
/ask 3 – Claude's view on #3
/undo – delete the position you logged last (within 15 min)

<b>Analyse &amp; scan</b>
/analyse NIFTY – recommendation (add <i>pos</i> for positional)
/scan – scan your selection now · /scan NIFTY RELIANCE – just those
/scan sector Information Technology – a whole sector
/scan on · /scan off – start / stop the scheduled scans
/pause 10dec – no scans (no Claude cost) until that date · /resume
/sectors – F&amp;O sectors · /watch – show the scan selection
/watch NIFTY,RELIANCE – set indices + stocks · /watch +sector Automobile · /watch -sector Automobile
/alerts 85 – only alert trade ideas with conviction ≥ 85
/every 30 – scan interval (minutes) · /status – status

${STOCK_HELP}`;

export const MENU = [
  ["bought", "Log a buy: /bought NIFTY 25900 CE @70 qty 75"], ["positions", "Open positions and P&L"], ["exit", "Log exit: /exit <id> [price]"],
  ["sl", "Change SL: /sl <id> <price>"], ["target", "Change targets: /target <id> <t1> [t2]"], ["ask", "Ask Claude: /ask <id>"],
  ["analyse", "Recommendation: /analyse NIFTY [pos]"], ["scan", "Scan now, /scan sector <name>, /scan on | off"], ["pause", "Pause scans until a date: /pause 10dec"],
  ["resume", "Resume scans"], ["sectors", "F&O sectors"], ["watch", "Scan selection"], ["alerts", "Min conviction: /alerts 85"],
  ["every", "Scan interval: /every 15"], ["undo", "Delete last logged position"], ["status", "Status"], ["help", "All commands"],
].map(([command, description]) => ({ command, description })).concat(STOCK_MENU);

/** Commands that can take 30-60 s (Claude); the webhook answers Telegram first and runs these afterwards. */
export const SLOW = new Set(["analyse", "analyze", "a", "ask", "scan", ...STOCK_SLOW]);
/** Scan sub-commands that are instant (no slow path needed). */
export const isQuickScan = (args: string[]) => ["on", "start", "off", "stop"].includes((args[0] ?? "").toLowerCase());

const n = (s: string | undefined, what: string) => {
  const v = Number(String(s ?? "").replace(/[#₹,]/g, ""));
  if (!s || !Number.isFinite(v)) throw new ParseError(`Give ${what}`);
  return v;
};

function fmtPos(p: store.StoredPosition) {
  const ltp = p.lastLtp ?? p.entryPrice;
  const pnl = (ltp - p.entryPrice) * p.qty;
  const act = p.advice?.action ?? "HOLD";
  return `${pnl >= 0 ? "🟢" : "🔴"} <b>#${p.id} ${esc(p.symbol)} ${p.strike} ${p.right}</b> <i>${p.expiry} · ${p.style}</i>
   qty ${p.qty} · entry ${p.entryPrice.toFixed(2)} · LTP ${ltp.toFixed(2)}
   P&amp;L <b>₹${Math.round(pnl).toLocaleString("en-IN")}</b> (${((ltp / p.entryPrice - 1) * 100).toFixed(1)}%) · SL ${p.stopLoss.toFixed(2)} · T1 ${p.target1.toFixed(2)}${p.t1Hit ? " ✓" : ""} · T2 ${p.target2.toFixed(2)}
   Monitor: <b>${act.replace("_", " ")}</b>`;
}

async function snapExpiry(userId: number, symbol: string, style: Style, typed?: string) {
  const raw = await getOptionChain(userId, symbol);
  if (!raw?.expiries.length) throw new ParseError(`${symbol} has no option contracts.`);
  const today = istDate(new Date());
  const list = raw.expiries.filter((e) => e >= today);
  if (!typed) {
    const min = STYLES[style].minDaysToExpiry;
    const pick = list.find((e) => (Date.parse(e) - Date.parse(today)) / 86400_000 >= min) ?? list[list.length - 1];
    return { expiry: pick, lotSize: raw.lotSize, note: "" };
  }
  if (list.includes(typed)) return { expiry: typed, lotSize: raw.lotSize, note: "" };
  // A typed date just after a real expiry is almost always a typo or a holiday shift.
  const before = list.filter((e) => e < typed && (Date.parse(typed) - Date.parse(e)) / 86400_000 <= 3).pop();
  const pick = before ?? list.find((e) => e > typed);
  if (!pick) throw new ParseError(`No ${symbol} expiry near ${typed}. Available: ${list.slice(0, 4).join(", ")}`);
  return { expiry: pick, lotSize: raw.lotSize, note: `\n<i>${typed} isn't an expiry day for ${symbol}: using ${pick}.</i>` };
}

async function bought(userId: number, text: string) {
  const c = parseBought(text, istDate(new Date()));
  const { expiry, lotSize, note } = await snapExpiry(userId, c.symbol, c.style, c.expiry);
  let qty = c.qty;
  if (c.lots !== undefined) {
    if (!lotSize) throw new ParseError(`Lot size for ${c.symbol} unknown: give the quantity in units (qty 500).`);
    qty = c.lots * lotSize;
  }
  qty ??= lotSize ?? undefined;
  if (!qty) throw new ParseError(`Give a quantity for ${c.symbol} (e.g. qty 500).`);
  const { position, warning } = await openPosition(userId, {
    symbol: c.symbol, expiry, strike: c.strike, right: c.right, qty, style: c.style, entryPrice: c.entryPrice ?? null,
    stopLoss: c.stopLoss ?? null, target1: c.target1 ?? null, target2: c.target2 ?? null, underlyingStop: c.underlyingStop ?? null,
  });
  return `✅ <b>Monitoring started</b>\n${fmtPos(position)}${position.underlyingStop ? `\n   Spot stop ${position.underlyingStop}` : ""}${note}` +
    (c.entryPrice ? "" : "\n<i>No price given: used the live price.</i>") +
    (warning ? `\n⚠️ <b>${esc(warning)}</b> If it's a typo, /undo and log again.` : "") +
    `\nWrong? /undo · adjust: /sl ${position.id} &lt;price&gt;`;
}

async function pid(userId: number, s: string | undefined) {
  const id = n(s, "the position number, e.g. /exit 3 (see /positions)");
  const p = await store.getPosition(userId, id);
  if (!p) throw new ParseError(`No position #${id}`);
  return p;
}

export async function handleCommand(userId: number, text: string): Promise<string | null> {
  const t = text.trim();
  if (!t.startsWith("/")) return "Send /help to see commands.";
  const [head, ...args] = t.split(/\s+/);
  const cmd = head.slice(1).split("@")[0].toLowerCase();
  try {
    switch (cmd) {
      case "start":
      case "help":
        return HELP;
      case "bought":
      case "buy":
      case "b":
        return await bought(userId, t);
      case "positions":
      case "p":
      case "pos": {
        const open = await store.listPositions(userId, "OPEN");
        if (!open.length) return "No open positions. Log one with /bought";
        const total = open.reduce((a, p) => a + ((p.lastLtp ?? p.entryPrice) - p.entryPrice) * p.qty, 0);
        return open.map(fmtPos).join("\n\n") + `\n\n<b>Total open P&amp;L: ₹${Math.round(total).toLocaleString("en-IN")}</b>`;
      }
      case "exit":
      case "sold":
      case "close": {
        const p = await pid(userId, args[0]);
        const r = await closePosition(userId, p.id, args[1] ? n(args[1], "an exit price") : null);
        return `🏁 Closed #${p.id} ${esc(p.symbol)} ${p.strike} ${p.right} @ ${r.exitPrice.toFixed(2)} · P&amp;L <b>₹${Math.round(r.pnl).toLocaleString("en-IN")}</b>`;
      }
      case "sl": {
        const p = await pid(userId, args[0]);
        const sl = n(args[1], "a stop loss, e.g. /sl 3 65");
        await editPosition(userId, p.id, { stopLoss: sl });
        return `🛑 #${p.id} stop loss set to ${sl.toFixed(2)}`;
      }
      case "target":
      case "tgt": {
        const p = await pid(userId, args[0]);
        const t1 = n(args[1], "targets, e.g. /target 3 95 120");
        const t2 = args[2] ? n(args[2], "target 2") : undefined;
        await editPosition(userId, p.id, { target1: t1, ...(t2 !== undefined ? { target2: t2 } : {}) });
        return `🎯 #${p.id} targets: T1 ${t1.toFixed(2)}${t2 !== undefined ? ` · T2 ${t2.toFixed(2)}` : ""}`;
      }
      case "ask": {
        const p = await pid(userId, args[0]);
        const { claude } = await askClaude(userId, p.id);
        if (isLlmError(claude)) return `⚠️ ${esc(claude.error)}`;
        return `🤖 <b>Claude on #${p.id}: ${claude.action.replace("_", " ")}</b>${claude.new_stop_loss ? ` (new SL ${claude.new_stop_loss.toFixed(2)})` : ""}\n${esc(claude.headline)}\n${claude.rationale.map((r) => `• ${esc(r)}`).join("\n")}`;
      }
      case "undo": {
        const last = (await store.getSettings(userId)).state.lastLogged;
        if (!last || Date.now() - last.at > 15 * 60_000) return "Nothing to undo (only the position logged in the last 15 minutes).";
        await removePosition(userId, last.id, "Telegram /undo");
        await store.patchState(userId, { lastLogged: { id: 0, at: 0 } });
        return `↩️ Deleted position #${last.id}`;
      }
      case "analyse":
      case "analyze":
      case "a": {
        if (!args[0]) throw new ParseError("Usage: /analyse NIFTY [pos]");
        const style: Style = args.slice(1).some((a) => /^pos|swing/i.test(a)) ? "positional" : "intraday";
        const r = await analyse(userId, args[0], style, { useLlm: claudeConfigured() });
        if (actionable(r.plan, r.claude)) return recoMessage(r.plan, r.claude);
        const m = r.plan.metrics;
        const lines = [`⏸ <b>${esc(r.plan.symbol)}: no trade</b> (${style}, exp ${r.plan.expiry})`, `Spot ${m.spot} · PCR ${m.pcrNear ?? "–"} · support ${m.support ?? "–"} · resistance ${m.resistance ?? "–"}`, esc(r.plan.summary)];
        if (r.claude && !isLlmError(r.claude)) lines.push(`<i>Claude: ${r.claude.verdict}</i>: ${esc(r.claude.headline)}`, ...r.claude.rationale.slice(0, 3).map((x) => `• ${esc(x)}`));
        return lines.join("\n");
      }
      case "scan": {
        const s = await store.getSettings(userId);
        const a0 = (args[0] ?? "").toLowerCase();
        if (["on", "start", "off", "stop"].includes(a0)) {
          const enabled = a0 === "on" || a0 === "start";
          await store.saveConfig(userId, { scan: { ...s.scan, enabled, pausedUntil: null } });
          if (!enabled) await store.patchState(userId, { scanJob: null });
          return enabled ? `▶️ Scans started: every ${s.scan.interval} min. Next ${nextSlotLabel({ ...s.scan, enabled, pausedUntil: null })}.` : "⏹ Scans stopped. No scans (and no Claude cost) until /scan on. Open positions are still monitored.";
        }
        let symbols: string[] | undefined;
        if (a0 === "sector") {
          const want = args.slice(1).join(" ").toLowerCase();
          const sec = (await getUniverse()).sectors.find((x) => x.sector.toLowerCase().startsWith(want) || x.sector.toLowerCase().includes(want));
          if (!want || !sec) throw new ParseError("Which sector? See /sectors");
          symbols = sec.stocks.map((x) => x.symbol);
        } else if (args.length) symbols = args.join(",").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
        const r = await runScanNow(userId, { send: true, symbols });
        return r.done ? null : `⏳ Scanned ${r.total - (r.remaining ?? 0)}/${r.total}. The rest continues on the scheduler (market hours); results arrive here when done.`;
      }
      case "pause": {
        const s = await store.getSettings(userId);
        const today = istDate(new Date());
        const until = args[0] ? parseExpiry(args[0], today) : today;
        if (until < today) throw new ParseError("Pick a date from today onwards, e.g. /pause 10dec");
        await store.saveConfig(userId, { scan: { ...s.scan, enabled: true, pausedUntil: until } });
        await store.patchState(userId, { scanJob: null });
        return `⏸ Scans paused through ${until} (no Claude cost). They resume automatically the next trading day, or /resume now. Open positions are still monitored.`;
      }
      case "resume": {
        const s = await store.getSettings(userId);
        const scan = { ...s.scan, enabled: true, pausedUntil: null };
        await store.saveConfig(userId, { scan });
        return `▶️ Scans resumed. Next ${nextSlotLabel(scan)}.`;
      }
      case "sectors": {
        const u = await getUniverse();
        return `<b>F&amp;O sectors</b> (${u.sectors.reduce((a, x) => a + x.stocks.length, 0)} stocks)\n` + u.sectors.map((x) => `• ${esc(x.sector)} (${x.stocks.length})`).join("\n") +
          `\n\nIndex options: ${u.indices.map((i) => i.symbol).join(", ")}\nScan one: /scan sector Automobile · add to the selection: /watch +sector Automobile`;
      }
      case "watch": {
        const s = await store.getSettings(userId);
        const u = await getUniverse();
        const scan = { ...s.scan };
        const sign = args[0]?.toLowerCase();
        if (sign === "+sector" || sign === "-sector") {
          const want = args.slice(1).join(" ").toLowerCase();
          const sec = u.sectors.find((x) => x.sector.toLowerCase().startsWith(want) || x.sector.toLowerCase().includes(want));
          if (!want || !sec) throw new ParseError("Which sector? See /sectors");
          scan.sectors = sign === "+sector" ? [...new Set([...scan.sectors, sec.sector])] : scan.sectors.filter((x) => x !== sec.sector);
        } else if (args.length) {
          const idx = new Set(u.indices.map((i) => i.symbol));
          const syms = args.join(",").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
          scan.indices = syms.filter((x) => idx.has(x));
          scan.stocks = syms.filter((x) => !idx.has(x));
        }
        const count = resolveSelection(scan, u).length;
        if (args.length) {
          if (!count) throw new ParseError("That selects nothing. Use F&O symbols or /sectors names.");
          if (count > 120) throw new ParseError(`That selects ${count} symbols; the limit is 120.`);
          await store.saveConfig(userId, { scan });
        }
        const est = scanEstimate(count, scan.styles.length);
        return `👀 <b>Scan selection</b> (${count} symbols, ~${est.minutes} min per scan)\nIndices: ${scan.indices.join(", ") || "–"}\nSectors: ${scan.sectors.map(esc).join(", ") || "–"}\nStocks: ${scan.stocks.join(", ") || "–"}`;
      }
      case "alerts": {
        const s = await store.getSettings(userId);
        if (!args[0]) return `Trade alerts for conviction ≥ ${s.telegram.minConviction} (intraday ${s.telegram.newIntraday ? "on" : "off"}, positional ${s.telegram.newPositional ? "on" : "off"}). Exits ${s.telegram.exits ? "on" : "off"}, warnings ${s.telegram.warnings ? "on" : "off"}. Change: /alerts 85`;
        const minConviction = Math.min(100, Math.max(0, Math.round(n(args[0], "a number 0-100, e.g. /alerts 85"))));
        await store.saveConfig(userId, { telegram: { ...s.telegram, minConviction } });
        return `🎯 Trade ideas alerted at conviction ≥ ${minConviction}.${minConviction >= 90 ? " At 90+ expect very few alerts: it needs strong rules and high Claude confidence together." : ""}`;
      }
      case "every": {
        const s = await store.getSettings(userId);
        const interval = Math.max(5, Math.round(n(args[0], "minutes, e.g. /every 15")));
        await store.saveConfig(userId, { scan: { ...s.scan, interval } });
        return `⏱ Scanning every ${interval} min.`;
      }
      case "status": {
        const s = await store.getSettings(userId);
        const open = await store.listPositions(userId, "OPEN");
        const last = s.state.lastCron ? `${Math.round((Date.now() - s.state.lastCron.at) / 60_000)} min ago` : "never";
        const rs = scanRunState(s.scan, istDate(new Date()));
        const count = resolveSelection(s.scan, await getUniverse()).length;
        return `Claude: ${claudeConfigured() ? "✅ on" : "❌ no key"}\nScheduler last ran: ${last}\nOpen positions: ${open.length}\nScans: <b>${esc(rs.label)}</b> · ${count} symbols every ${s.scan.interval} min · next ${nextSlotLabel(s.scan)}\nTrade alerts: conviction ≥ ${s.telegram.minConviction}`;
      }
      default:
        return (await handleStockCommand(userId, cmd, args, t)) ?? `Unknown command ${esc(head)}. Send /help`;
    }
  } catch (e) {
    return (e instanceof ParseError ? "❓ " : "⚠️ ") + esc((e as Error).message);
  }
}

/** Registers the webhook (one update at a time, so commands run in order) and the command menu. */
export async function registerWebhook(origin: string) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return { ok: false, description: "Set TELEGRAM_WEBHOOK_SECRET first." };
  const hook = await tgApi("setWebhook", { url: `${origin}/api/agent/telegram`, secret_token: secret, allowed_updates: ["message"], max_connections: 1, drop_pending_updates: true });
  if (!hook.ok) return hook;
  await tgApi("setMyCommands", { commands: MENU });
  return { ok: true, description: `Webhook set to ${origin}/api/agent/telegram` };
}
