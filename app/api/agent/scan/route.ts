import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { patchState } from "@/lib/agent/store";
import { runScanNow, scanSymbols } from "@/lib/agent/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SYM = /^[A-Z0-9&-]{1,20}$/;

/**
 * action "quick": analyse up to 8 symbols now (rules only unless llm) and return rows; no Telegram.
 *   The dashboard calls this in batches to scan a whole sector.
 * action "run": start a full scan of the saved selection (or `symbols`) now; sends to Telegram when `send`.
 *   Large selections continue on the scheduler.
 * action "cancel": drop the running scan job.
 */
export const POST = adminHandler(async ({ user, body }) => {
  const b = (body ?? {}) as { action?: string; symbols?: unknown; styles?: unknown; llm?: unknown; send?: unknown };
  const symbols = Array.isArray(b.symbols) ? b.symbols.map((s) => String(s).trim().toUpperCase()).filter((s) => SYM.test(s)) : [];
  if (b.action === "quick") {
    if (!symbols.length) throw new Error("Pick at least one symbol.");
    const styles = Array.isArray(b.styles) ? b.styles.filter((s): s is "intraday" | "positional" => s === "intraday" || s === "positional") : [];
    return json({ ok: true, rows: await scanSymbols(user.id, symbols, styles.length ? styles : ["intraday"], b.llm === true) });
  }
  if (b.action === "run") return json({ ok: true, ...(await runScanNow(user.id, { send: b.send === true, symbols: symbols.length ? symbols : undefined })) });
  if (b.action === "cancel") {
    await patchState(user.id, { scanJob: null });
    return json({ ok: true });
  }
  throw new Error("Unknown action.");
});
