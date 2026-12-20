// MKT-01 Market Overview: the widget registry, the NSE session status and the saved-layout rules.
// Pure and client-safe: the service fills the widgets, the page lays them out.
import { TradingCalendar } from "../xchart-sdk/calendar/index.ts";

/**
 * One overview widget. `source` names where its figures come from. An `unavailable` widget has no data source
 * configured: the page shows the reason, never placeholder figures.
 */
export type OverviewWidget = {
  id: WidgetId; label: string; purpose: string; source: string; href: string | null;
  unavailable: string | null;
};

export const WIDGET_IDS = [
  "indices", "session", "breadth", "sentiment", "sectors", "gainers", "losers", "active", "fno", "heatmap",
  "news", "announcements", "economic", "ai",
] as const;
export type WidgetId = (typeof WIDGET_IDS)[number];

/** Why market news is not shown: MKT-18 needs a licensed source with redistribution rights. */
export const OVERVIEW_NEWS_UNAVAILABLE =
  "No licensed news source with redistribution rights is configured, so no news is shown. News arrives with XNews Intelligence (MKT-18) once a source is licensed.";
export const OVERVIEW_ANNOUNCEMENTS_UNAVAILABLE =
  "Corporate announcements need NSE/BSE announcement data under terms that allow showing it to every user. None is configured (MKT-20), so none are shown.";
export const OVERVIEW_ECONOMIC_UNAVAILABLE =
  "No economic-calendar source is configured (MKT-21), so no economic events are shown. Events are never typed in or estimated.";
export const OVERVIEW_SENTIMENT_UNAVAILABLE =
  "Market Sentiment (MKT-08) is not built yet. Until then the overview shows the breadth figures it would be built from, and no composite score.";

export const OVERVIEW_WIDGETS: readonly OverviewWidget[] = [
  { id: "indices", label: "Major indices", purpose: "Your dashboard indices: live with a connected broker, otherwise NSE's end-of-day close.", source: "Broker quotes, else NSE daily index file", href: "/markets/indices", unavailable: null },
  { id: "session", label: "Market session", purpose: "Whether NSE's equity market is in pre-open, normal or closing session, or closed, and when it next opens.", source: "NSE session timings (holidays unverified without a calendar dataset)", href: null, unavailable: null },
  { id: "breadth", label: "Market breadth", purpose: "Advances, declines, new highs and lows, and the share of stocks above their averages for the latest session.", source: "NSE equity bhavcopy (shared equity scope)", href: "/markets/breadth", unavailable: null },
  { id: "sentiment", label: "Market sentiment", purpose: "A sentiment summary from breadth, volatility and derivatives positioning.", source: "MKT-08 (not built)", href: null, unavailable: OVERVIEW_SENTIMENT_UNAVAILABLE },
  { id: "sectors", label: "Sector performance", purpose: "Today's change of every NSE sectoral index, best to worst.", source: "NSE daily index file", href: "/markets/sectors", unavailable: null },
  { id: "gainers", label: "Top 10 gainers", purpose: "The ten largest rises against NSE's previous close.", source: "NSE equity bhavcopy", href: "/markets/movers", unavailable: null },
  { id: "losers", label: "Top 10 losers", purpose: "The ten largest falls against NSE's previous close.", source: "NSE equity bhavcopy", href: "/markets/movers", unavailable: null },
  { id: "active", label: "Most active", purpose: "The most traded stocks by turnover (or by volume when turnover is not loaded).", source: "NSE equity bhavcopy and PR bundle", href: "/markets/movers", unavailable: null },
  { id: "fno", label: "F&O pulse", purpose: "Previous-session derivatives activity: contracts traded, put-call ratio by open interest, and stock-futures build-up counts.", source: "NSE F&O bhavcopy", href: "/derivatives", unavailable: null },
  { id: "heatmap", label: "Market heatmap", purpose: "Sectors shaded by the average change of their stocks; open the full heatmap for every stock.", source: "NSE equity bhavcopy (shared equity scope)", href: "/markets/heatmap", unavailable: null },
  { id: "news", label: "Latest market news", purpose: "Headlines from a licensed news source.", source: "MKT-18 (no licensed source)", href: null, unavailable: OVERVIEW_NEWS_UNAVAILABLE },
  { id: "announcements", label: "Corporate announcements", purpose: "Exchange filings: results, board meetings, dividends.", source: "MKT-20 (no source)", href: null, unavailable: OVERVIEW_ANNOUNCEMENTS_UNAVAILABLE },
  { id: "economic", label: "Economic events", purpose: "Upcoming economic releases and policy dates.", source: "MKT-21 (no source)", href: null, unavailable: OVERVIEW_ECONOMIC_UNAVAILABLE },
  { id: "ai", label: "AI market read", purpose: "The existing market analysis card: Claude's write-up when configured, otherwise the rule-based read. Not a probability of profit.", source: "Existing analysis service (/api/ai/analysis)", href: null, unavailable: null },
];

/** A saved layout: widget order and the hidden set. */
export type OverviewLayout = { order: WidgetId[]; hidden: WidgetId[] };
export const DEFAULT_LAYOUT: OverviewLayout = { order: [...WIDGET_IDS], hidden: [] };

/**
 * Cleans a saved layout: unknown ids and repeats are dropped, and widgets missing from the saved order (new ones)
 * are appended in registry order, so every widget can always be shown again.
 */
export function sanitizeLayout(v: unknown): OverviewLayout {
  const known = new Set<string>(WIDGET_IDS);
  const o = (v && typeof v === "object" ? v : {}) as { order?: unknown; hidden?: unknown };
  const list = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).filter((s): s is WidgetId => typeof s === "string" && known.has(s)))];
  const order = list(o.order);
  for (const id of WIDGET_IDS) if (!order.includes(id)) order.push(id);
  return { order, hidden: list(o.hidden) };
}

/** Moves a widget one place up (-1) or down (+1) in the order. */
export function moveWidget(l: OverviewLayout, id: WidgetId, dir: -1 | 1): OverviewLayout {
  const i = l.order.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= l.order.length) return l;
  const order = [...l.order];
  [order[i], order[j]] = [order[j], order[i]];
  return { ...l, order };
}

export type SessionStatus = {
  state: "pre" | "regular" | "post" | "closed";
  label: string; localDate: string; localTime: string;
  /** "trading" / "non-trading" / "unknown" (no holiday calendar loaded: weekday holidays are unverified). */
  day: "trading" | "non-trading" | "unknown"; dayNote: string;
  nextOpen: string | null; note: string;
};

const LABEL: Record<SessionStatus["state"], string> = { pre: "Pre-open session", regular: "Market open", post: "Closing session", closed: "Market closed" };

/** NSE equity session at an instant, from the shared trading calendar. */
export function sessionStatus(now: Date, cal = new TradingCalendar("NSE")): SessionStatus {
  const t = Math.floor(now.getTime() / 1000);
  const date = cal.localDate(t);
  const st = cal.sessionAt(t);
  const day = cal.dayStatus(date);
  const next = st === "regular" ? null : cal.nextOpen(t);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: cal.timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  return {
    state: st, label: LABEL[st], localDate: date, localTime: `${time} IST`,
    day: day.status, dayNote: day.reason,
    nextOpen: next === null ? null : new Date(next * 1000).toISOString(),
    note: "Pre-open 09:00–09:15, normal 09:15–15:30, closing session 15:40–16:00 IST.",
  };
}
