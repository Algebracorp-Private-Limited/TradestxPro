"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { whenVisible } from "@/lib/client/visible";

type Item = {
  key: string;
  name: string;
  chartSymbol: string;
  live: { ltp: number; change: number | null; changePct: number | null } | null;
  eod: { close: number; changePct: number | null; date: string } | null;
};
type StripId = "primary" | "sectoral" | "global";
type StripData = { items: Item[]; broker: string | null; unavailable: string | null };
type Config = { show: Record<StripId, boolean>; speed: "slow" | "normal" | "fast"; hidden: string[] };

const STRIPS: { id: StripId; label: string; short: string }[] = [
  { id: "primary", label: "Indian indices", short: "India" },
  { id: "sectoral", label: "Sectoral indices", short: "Sectors" },
  { id: "global", label: "Global, commodities, currencies", short: "Global" },
];
const DEFAULT: Config = { show: { primary: true, sectoral: false, global: false }, speed: "normal", hidden: [] };
const SECONDS_PER_ITEM = { slow: 6, normal: 4, fast: 2.5 } as const;
const STORE = "txp.tickers";
const SHORT: Record<string, string> = { "NIFTY BANK": "BANK NIFTY", "NIFTY FINANCIAL SERVICES": "FIN NIFTY", "NIFTY HEALTHCARE INDEX": "NIFTY HEALTHCARE" };
const f2 = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

function readConfig(): Config {
  try {
    const c = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Config> | null;
    return c ? { show: { ...DEFAULT.show, ...c.show }, speed: c.speed ?? DEFAULT.speed, hidden: Array.isArray(c.hidden) ? c.hidden : [] } : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** Where a strip's prices come from and how fresh they are. */
/** Where a strip's prices come from, in full and in a short form for narrow screens. */
function sourceOf(d: StripData | undefined): { full: string; short: string } {
  if (!d) return { full: "…", short: "…" };
  if (d.broker && d.items.some((i) => i.live)) return { full: `Live · ${d.broker}`, short: "Live" };
  const dates = d.items.map((i) => i.eod?.date).filter((x): x is string => Boolean(x)).sort();
  if (!dates.length) return { full: "No data", short: "No data" };
  const last = day(dates[dates.length - 1]);
  return { full: `End of day · NSE close ${last}`, short: `EOD ${last}` };
}

function Tick({ t }: { t: Item }) {
  const price = t.live?.ltp ?? t.eod?.close ?? null;
  const pct = t.live ? t.live.changePct : t.eod?.changePct ?? null;
  const up = (pct ?? 0) >= 0;
  const tone = pct === null ? "text-muted" : up ? "text-up" : "text-down";
  const label = SHORT[t.key] ?? t.key;
  return (
    <Link
      href={t.chartSymbol ? `/charts?symbol=${encodeURIComponent(t.chartSymbol)}` : "/markets/indices"}
      className="flex shrink-0 items-baseline gap-2 rounded-md px-2.5 py-1 hover:bg-white/5 focus-visible:outline-2"
      title={`${t.name}: ${t.live ? "live" : t.eod ? `NSE close ${t.eod.date}` : "no data"}. Open chart.`}
    >
      <span className="font-medium text-soft">{label}</span>
      <span className="font-mono tabular-nums">{price === null ? "—" : f2(price)}</span>
      <span className={`font-mono tabular-nums ${tone}`}>{pct === null ? "" : `${up ? "▲" : "▼"} ${up ? "+" : ""}${pct.toFixed(2)}%`}</span>
    </Link>
  );
}

function Strip({ id, data, paused, speed, hidden }: { id: StripId; data: StripData | undefined; paused: boolean; speed: Config["speed"]; hidden: string[] }) {
  const items = (data?.items ?? []).filter((i) => !hidden.includes(i.key));
  const { label, short } = STRIPS.find((s) => s.id === id)!;
  if (data?.unavailable) {
    return (
      <div className="flex min-w-0 items-center text-[11px] text-muted" data-testid={`ticker-${id}`} title={data.unavailable}>
        <span className="shrink-0 border-r border-line px-2 text-[10px] font-medium uppercase tracking-wide" title={label}>{short}</span>
        <span className="truncate px-2 py-1">Not available: no licensed source with redistribution rights is configured (details in ticker settings).</span>
      </div>
    );
  }
  const src = sourceOf(data);
  // Scroll only when the strip has more than a handful of items; the list is duplicated so the loop is seamless.
  const scroll = items.length > 4;
  return (
    <div className="group flex items-center" data-testid={`ticker-${id}`} aria-label={`${label} ticker`}>
      <span className="shrink-0 border-r border-line px-2 text-[10px] font-medium uppercase tracking-wide text-muted" title={label}>{short}</span>
      <div className={`ticker-viewport relative min-w-0 flex-1 ${scroll ? "overflow-hidden" : "overflow-x-auto"}`}>
        <div
          className={`flex w-max ${scroll ? "ticker-track" : ""}`}
          style={scroll ? { animationDuration: `${items.length * SECONDS_PER_ITEM[speed]}s`, animationPlayState: paused ? "paused" : undefined } : undefined}
        >
          {items.map((t) => <Tick key={t.key} t={t} />)}
          {scroll && <div aria-hidden className="flex">{items.map((t) => <Tick key={`dup-${t.key}`} t={t} />)}</div>}
        </div>
      </div>
      <span className="shrink-0 px-2 text-[10px] text-muted" data-testid={`ticker-${id}-source`} title={src.full}>
        <span className="hidden sm:inline">{src.full}</span><span className="sm:hidden">{src.short}</span>
      </span>
    </div>
  );
}

/** Scrolling ticker strips (MKT-02): pause/resume, choose strips, speed and hidden items; each item opens its chart. */
export function TickerStrips() {
  const [config, setConfig] = useState<Config>(DEFAULT);
  const [data, setData] = useState<Partial<Record<StripId, StripData>>>({});
  const [userPaused, setUserPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const paused = userPaused || hovered;
  const [open, setOpen] = useState(false);
  const timers = useRef<Partial<Record<StripId, ReturnType<typeof setTimeout>>>>({});

  // Read the saved choices after hydration (the server renders the defaults).
  useEffect(() => { Promise.resolve().then(() => setConfig(readConfig())); }, []);
  const save = useCallback((c: Config) => {
    setConfig(c);
    try { localStorage.setItem(STORE, JSON.stringify(c)); } catch { /* private mode: keep for this visit */ }
  }, []);

  useEffect(() => {
    let alive = true;
    const active = STRIPS.filter((s) => config.show[s.id] || (open && s.id !== "primary")).map((s) => s.id);
    const load = async (id: StripId) => {
      try {
        const r = await fetch("/api/markets/tickers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ strip: id }) });
        const d = await r.json();
        if (!alive || !r.ok) return;
        setData((p) => ({ ...p, [id]: { items: d.items, broker: d.broker, unavailable: d.unavailable } }));
        if (!d.unavailable) timers.current[id] = setTimeout(() => whenVisible(() => load(id)), d.broker ? 15_000 : 120_000);
      } catch {
        if (alive) timers.current[id] = setTimeout(() => whenVisible(() => load(id)), 60_000);
      }
    };
    for (const id of active) load(id);
    const t = timers.current;
    return () => {
      alive = false;
      for (const k of Object.keys(t) as StripId[]) clearTimeout(t[k]);
    };
    // Reload only when the set of visible strips changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.show.primary, config.show.sectoral, config.show.global, open]);

  const shown = STRIPS.filter((s) => config.show[s.id]);
  const toggleHidden = (k: string) => save({ ...config, hidden: config.hidden.includes(k) ? config.hidden.filter((x) => x !== k) : [...config.hidden, k] });

  return (
    <div className="border-b border-line bg-panel/70 text-xs" aria-label="Market ticker">
      <div className="flex items-stretch">
        <div className="min-w-0 flex-1 divide-y divide-line/60" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}>
          {shown.length ? shown.map((s) => <Strip key={s.id} id={s.id} data={data[s.id]} paused={paused} speed={config.speed} hidden={s.id === "sectoral" ? config.hidden : []} />)
            : <p className="px-3 py-1.5 text-muted">All ticker strips are hidden.</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1 border-l border-line/60 px-2">
          <button type="button" onClick={() => setUserPaused((p) => !p)} className="rounded px-1.5 py-0.5 hover:bg-white/5" aria-pressed={userPaused} aria-label={userPaused ? "Resume tickers" : "Pause tickers"} title={userPaused ? "Resume" : "Pause"} data-testid="ticker-pause">
            {userPaused ? "▶" : "❚❚"}
          </button>
          <button type="button" onClick={() => setOpen((o) => !o)} className="rounded px-1.5 py-0.5 hover:bg-white/5" aria-expanded={open} aria-label="Configure tickers" title="Configure" data-testid="ticker-config">⚙</button>
        </div>
      </div>
      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3" data-testid="ticker-config-panel">
          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <legend className="sr-only">Strips</legend>
            {STRIPS.map((s) => (
              <label key={s.id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={config.show[s.id]} onChange={(e) => save({ ...config, show: { ...config.show, [s.id]: e.target.checked } })} />
                {s.label}
              </label>
            ))}
            <label className="flex items-center gap-1.5">Speed
              <select aria-label="Speed" value={config.speed} onChange={(e) => save({ ...config, speed: e.target.value as Config["speed"] })} className="rounded border border-line bg-panel px-1 py-0.5">
                <option value="slow">Slow</option><option value="normal">Normal</option><option value="fast">Fast</option>
              </select>
            </label>
          </fieldset>
          <p className="text-muted">
            Indian indices are your dashboard indices — <Link href="/dashboard" className="text-accent hover:underline">change them on the dashboard</Link>.
            Sectoral indices are every NSE sectoral index in the daily index file; untick any to hide it.
            These display choices are kept in this browser.
          </p>
          {data.sectoral && !data.sectoral.unavailable && (
            <div className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Sectoral indices shown">
              {data.sectoral.items.map((i) => (
                <label key={i.key} className="flex items-center gap-1">
                  <input type="checkbox" checked={!config.hidden.includes(i.key)} onChange={() => toggleHidden(i.key)} />{SHORT[i.key] ?? i.key}
                </label>
              ))}
            </div>
          )}
          {data.global?.unavailable && <p className="text-muted" data-testid="ticker-global-note"><b className="text-soft">Global strip:</b> {data.global.unavailable}</p>}
        </div>
      )}
    </div>
  );
}
