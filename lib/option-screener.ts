import "server-only";
import { db } from "./db";
import { istToday } from "./instrument-map.ts";
import { screenOptions, type OptFilters, type OptSort } from "./options/screener-core.ts";

export { OPT_SORTS, sanitizeOptFilters, type ExpiryOption, type OptFilters, type OptRow, type OptSort, type ScreenResult } from "./options/screener-core.ts";

/** Screens the newest F&O session; contracts that expired before today (India) are excluded. */
export async function runOptionScreener(f: OptFilters, sort: OptSort = "contracts", dir: "asc" | "desc" = "desc", limit = 300, offset = 0) {
  return screenOptions(await db(), f, sort, dir, limit, istToday(), offset);
}
