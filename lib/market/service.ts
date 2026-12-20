import "server-only";
import { db } from "../db";
import { CONSTITUENT_FILES, getConstituents } from "../constituents";
import {
  MAX_PAGE, MOVER_CATEGORIES, SECTOR_LISTS, WATCH_SORTS, availability, categoryUnavailable, listSectors, queryEquities, sanitizeEquityFilters,
  type MoverCategoryId, type WatchSort,
} from "./equities.ts";

/** Indices whose NSE constituent list we can load (the index filter). */
export const FILTER_INDICES = Object.keys(CONSTITUENT_FILES);

/** Loads the NSE lists the query joins (the sector lists, plus the requested index); each refreshes every 3 days. */
async function ensureLists(index?: string) {
  for (const k of new Set<string>([...SECTOR_LISTS, ...(index ? [index] : [])])) await getConstituents(k).catch(() => []);
}

type Body = { filters?: unknown; category?: unknown; sort?: unknown; dir?: unknown; limit?: unknown; offset?: unknown };

const limitOf = (v: unknown, fallback: number) => {
  if (v === "all") return MAX_PAGE;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_PAGE, Math.floor(n)) : fallback;
};

export async function runMovers(userId: number, b: Body) {
  const sql = await db();
  const filters = sanitizeEquityFilters(b.filters);
  if (filters.index && !Object.hasOwn(CONSTITUENT_FILES, filters.index)) filters.index = undefined;
  await ensureLists(filters.index);
  const a = await availability(sql);
  const id = MOVER_CATEGORIES.some((c) => c.id === b.category) ? (b.category as MoverCategoryId) : "gainers";
  const cat = MOVER_CATEGORIES.find((c) => c.id === id)!;
  const result = await queryEquities(sql, { filters, userId, category: id, limit: limitOf(b.limit, 10), offset: Number(b.offset) || 0 }, a);
  return {
    category: id,
    unavailable: categoryUnavailable(cat, a),
    categories: MOVER_CATEGORIES.map((c) => ({ ...c, unavailable: categoryUnavailable(c, a) })),
    sectors: await listSectors(sql),
    indices: FILTER_INDICES,
    ...result,
  };
}

export async function runWatch(userId: number, b: Body) {
  const sql = await db();
  const filters = sanitizeEquityFilters(b.filters);
  if (filters.index && !Object.hasOwn(CONSTITUENT_FILES, filters.index)) filters.index = undefined;
  await ensureLists(filters.index);
  const sort = WATCH_SORTS.includes(b.sort as WatchSort) ? (b.sort as WatchSort) : "symbol";
  const result = await queryEquities(sql, { filters, userId, sort, dir: b.dir === "desc" ? "desc" : "asc", limit: limitOf(b.limit, 100), offset: Number(b.offset) || 0 });
  return { sort, sectors: await listSectors(sql), indices: FILTER_INDICES, ...result };
}
