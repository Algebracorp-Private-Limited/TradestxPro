// Which drawing-rail tools and quick-toolbar overlays the chart terminal treats as operational. Shared by the chart
// terminal and the owner-only chart reference, so the reference reports exactly what the chart offers.
import { REGISTERED_TOOL_IDS } from "./registry.ts";
import { AUTO_TOOLS } from "./auto-tools.ts";
import { VERIFIED_CAPABILITIES } from "./contracts/market-data.ts";

/** Manual tools plus automatic tools whose data capabilities are verified (others stay planned in the rail). */
// "gamma-level" (B.44) is handled by the terminal itself: it pins the modelled levels from the exposure strip.
export const RAIL_TOOL_IDS: ReadonlySet<string> = new Set([...REGISTERED_TOOL_IDS, "gamma-level", ...AUTO_TOOLS.filter((t) => t.requires.every((c) => VERIFIED_CAPABILITIES.has(c))).map((t) => t.id)]);

/** Quick-toolbar overlays the terminal can switch on (each shows its own data-availability state when switched on). */
export const QUICK_OVERLAYS: ReadonlySet<string> = new Set(["xframe", "xsmartzones", "xfreeze", "vp-daily", "vp-weekly", "vp-monthly", "vp-session", "vp-composite", "oi", "oi-change", "footprint", "bid-ask", "delta", "cvd", "absorption", "imbalance", "big-trades", "dom", "liquidity", "gex", "dex"]);
