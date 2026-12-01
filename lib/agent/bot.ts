import "server-only";
import { getOptionChain } from "../options/chain";
import { ParseError, parseBought } from "./commands.ts";
import { STYLES, type Style } from "./engine.ts";
import { istDate } from "./payoff.ts";
import * as store from "./store";
import { claudeConfigured, isLlmError } from "./llm";
import { actionable, analyse, askClaude, closePosition, nextSlotLabel, openPosition, recoMessage, runScan } from "./service";
import { esc, tgApi } from "./telegram";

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
/scan – scan the watchlist now · /scan on · /scan off
/watch NIFTY,BANKNIFTY,RELIANCE – set the watchlist
/every 30 – scan interval (minutes)
/status – status`;

export const MENU = [
  ["bought", "Log a buy: /bought NIFTY 25900 CE @70 qty 75"], ["positions", "Open positions and P&L"], ["exit", "Log exit: /exit <id> [price]"],
  ["sl", "Change SL: /sl <id> <price>"], ["target", "Change targets: /target <id> <t1> [t2]"], ["ask", "Ask Claude: /ask <id>"],
  ["analyse", "Recommendation: /analyse NIFTY [pos]"], ["scan", "Scan now, or /scan on | off"], ["watch", "Watchlist: /watch NIFTY,BANKNIFTY"],
  ["every", "Scan interval: /every 15"], ["undo", "Delete last logged position"], ["status", "Status"], ["help", "All commands"],
].map(([command, description]) => ({ command, description }));

/** Commands that can take 30-60 s (Claude); the webhook answers Telegram first and runs these afterwards. */
export const SLOW = new Set(["analyse", "analyze", "a", "ask", "scan"]);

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
        await store.updatePosition(userId, p.id, { stopLoss: sl });
        return `🛑 #${p.id} stop loss set to ${sl.toFixed(2)}`;
      }
      case "target":
      case "tgt": {
        const p = await pid(userId, args[0]);
        const t1 = n(args[1], "targets, e.g. /target 3 95 120");
        const t2 = args[2] ? n(args[2], "target 2") : undefined;
        await store.updatePosition(userId, p.id, { target1: t1, ...(t2 !== undefined ? { target2: t2 } : {}) });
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
        await store.deletePosition(userId, last.id);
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
        if (args[0] && /^(on|off)$/i.test(args[0])) {
          const enabled = args[0].toLowerCase() === "on";
          await store.saveConfig(userId, { scan: { ...s.scan, enabled } });
          return enabled ? `✅ Auto-scan ON: ${s.scan.symbols.join(", ")} every ${s.scan.interval} min. Next ${nextSlotLabel(s.scan)}` : "⏹ Auto-scan OFF. /scan on to resume.";
        }
        await runScan(userId, { scheduled: false, send: true });
        return null; // the scan sends its own digest
      }
      case "watch": {
        const s = await store.getSettings(userId);
        if (!args.length) return `Watchlist: ${s.scan.symbols.join(", ")}. Change: /watch NIFTY,BANKNIFTY,RELIANCE`;
        const symbols = args.join(",").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
        if (symbols.length > 10) throw new ParseError("Max 10 symbols.");
        await store.saveConfig(userId, { scan: { ...s.scan, symbols } });
        return `👀 Watchlist: ${symbols.join(", ")}`;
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
        return `Claude: ${claudeConfigured() ? "✅ on" : "❌ no key"}\nScheduler last ran: ${last}\nOpen positions: ${open.length}\nAuto-scan: ${s.scan.enabled ? `every ${s.scan.interval} min · ${s.scan.symbols.join(", ")} · next ${nextSlotLabel(s.scan)}` : "off (/scan on)"}`;
      }
      default:
        return `Unknown command ${esc(head)}. Send /help`;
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
