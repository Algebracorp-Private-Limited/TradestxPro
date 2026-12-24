import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PROFILES, HORIZONS, completedBars, sessionDate, breadthLean, barCloseTime, analyzeFrame, groupVote, qualify, combineProfile, CONTEXT_GROUPS, INDICATORS, INDICATOR_CLASSES,
  type FrameAnalysis, type GroupVote, type Reading, type Group,
} from "../lib/intelligence/xi/mtf.ts";
import { ResearchContext, type ContextSources } from "../lib/intelligence/xi/context.ts";
import { profileResearch } from "../lib/intelligence/xi/mtf-research.ts";
import type { Bar } from "../lib/intelligence/market-data/data.ts";

const DAY = 86400;
const T0 = Date.UTC(2025, 0, 6) / 1000; // a Monday
/** Deterministic daily bars on weekdays: a drift plus a wave; `vol` 0 removes volume. */
function series(n: number, drift: number, vol = 1, wave = 0.012): Bar[] {
  const out: Bar[] = [];
  let t = T0, c = 1000;
  while (out.length < n) {
    const d = new Date(t * 1000).getUTCDay();
    if (d !== 0 && d !== 6) {
      const i = out.length;
      const o = c;
      c = c * (1 + drift + wave * Math.sin(i / 5));
      out.push({ t, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: vol ? 100_000 + 20_000 * Math.cos(i / 3) + (c > o ? 30_000 : 0) : 0 });
    }
    t += DAY;
  }
  return out;
}
const asFrame = (a: ReturnType<typeof analyzeFrame>) => { assert.ok(!("insufficient" in a), JSON.stringify(a)); return a as FrameAnalysis; };
const lean = (a: FrameAnalysis, id: string) => a.readings.find((r) => r.id === id)?.lean;

test("each horizon has the programme's execution, confirmation and higher timeframes", () => {
  const shape = Object.fromEntries(HORIZONS.map((h) => [h, PROFILES[h].frames.map((f) => `${f.role}:${f.tf}`).join(" ")]));
  assert.deepEqual(shape, {
    scalping: "execution:1m confirmation:3m confirmation:5m higher:15m",
    intraday: "execution:5m confirmation:15m confirmation:30m higher:1h",
    positional: "execution:1h confirmation:4h higher:1D",
    swing: "execution:1D confirmation:1W higher:1M",
    investment: "execution:1D confirmation:1W higher:1M",
  });
  assert.equal(PROFILES.investment.fundamentals, true);
  assert.equal(INDICATOR_CLASSES.length, 10);
});

test("only completed bars are read: a forming intraday, daily, weekly or monthly bar is left out", () => {
  const at = (iso: string) => new Date(iso);
  const m5 = Date.parse("2026-12-18T04:00:00Z") / 1000; // 09:30 IST
  assert.equal(completedBars([{ t: m5 }], "5m", at("2026-12-18T04:04:00Z")).bars.length, 0);
  assert.equal(completedBars([{ t: m5 }], "5m", at("2026-12-18T04:05:00Z")).bars.length, 1);
  // The last hourly bar (15:15 IST) closes at the 15:30 session close, not at 16:15.
  const h = Date.parse("2026-12-18T09:45:00Z") / 1000;
  assert.equal(barCloseTime(h, "1h"), Date.parse("2026-12-18T10:00:00Z") / 1000);
  const d = Date.parse("2026-12-18T00:00:00Z") / 1000;
  assert.equal(completedBars([{ t: d }], "1D", at("2026-12-18T09:00:00Z")).dropped, 1, "today's daily bar before 15:30 IST");
  assert.equal(completedBars([{ t: d }], "1D", at("2026-12-18T10:00:00Z")).bars.length, 1);
  const mon = Date.parse("2026-12-14T00:00:00Z") / 1000;
  assert.equal(completedBars([{ t: mon }], "1W", at("2026-12-17T12:00:00Z")).bars.length, 0, "the week is not over on Thursday");
  assert.equal(completedBars([{ t: mon }], "1W", at("2026-12-18T10:00:00Z")).bars.length, 1);
  const dec = Date.parse("2026-12-01T00:00:00Z") / 1000;
  assert.equal(completedBars([{ t: dec }], "1M", at("2026-12-30T12:00:00Z")).bars.length, 0);
  assert.equal(completedBars([{ t: dec }], "1M", at("2026-12-31T10:00:00Z")).bars.length, 1, "31 Dec 2026 is the last weekday");
});

test("no repainting or look-ahead: a reading at a bar never changes when later bars arrive or change", () => {
  const bars = series(320, 0.002);
  const k = 260;
  const early = asFrame(analyzeFrame(bars.slice(0, k + 1), "1D"));
  const full = asFrame(analyzeFrame(bars, "1D", k));
  assert.deepEqual(full, early);
  const changed = bars.map((b, i) => (i > k ? { ...b, h: b.h * 3, c: b.c * 2, v: b.v * 10 } : b));
  assert.deepEqual(asFrame(analyzeFrame(changed, "1D", k)), early, "bars after the reading bar are never read");
});

test("the trend indicators read a rising market as bullish and a falling one as bearish", () => {
  const up = asFrame(analyzeFrame(series(300, 0.003, 1, 0.002), "1D")), dn = asFrame(analyzeFrame(series(300, -0.003, 1, 0.002), "1D"));
  for (const id of ["ema-stack", "sma-50-200", "supertrend", "adx", "ichimoku"]) {
    assert.equal(lean(up, id), "bullish", `up ${id}`);
    assert.equal(lean(dn, id), "bearish", `down ${id}`);
  }
  assert.equal(groupVote("trend", "1D", up.readings).lean, "bullish");
  assert.equal(groupVote("trend", "1D", dn.readings).lean, "bearish");
  for (const r of up.readings) assert.ok(INDICATORS.some((d) => d.id === r.id), r.id);
});

test("an index without volume reports every volume reading as not evaluated, never as zero", () => {
  const a = asFrame(analyzeFrame(series(300, 0.002, 0), "1D"));
  for (const id of ["rel-volume", "obv", "mfi", "cmf", "volume-profile"]) assert.equal(lean(a, id), null, id);
  assert.equal(groupVote("volume", "1D", a.readings).lean, null);
  assert.equal(asFrame(analyzeFrame(series(300, 0.002), "1D")).readings.find((r) => r.id === "vwap")?.lean, null, "VWAP is not read on daily bars");
  assert.match(String((analyzeFrame(series(30, 0.002), "1D") as { insufficient: string }).insufficient), /at least 60/);
});

const R = (group: Group, id: string, l: Reading["lean"]): Reading => ({ id, name: id, group, classes: [], tf: "1D", value: "", lean: l, note: "" });
const V = (group: Group, l: GroupVote["lean"], directional = !CONTEXT_GROUPS.has(group)): GroupVote => ({ group, label: group, tf: "1D", lean: l, directional, supporting: [], contradicting: [], note: "" });

test("correlated indicators give one vote per group; context groups never vote", () => {
  const five = ["ema", "sma", "st", "adx", "ich"].map((id) => R("trend", id, "bullish"));
  const g = groupVote("trend", "1D", five);
  assert.equal(g.lean, "bullish");
  assert.equal(g.supporting.length, 5);
  assert.match(g.note, /one vote for the group/);
  const q = qualify([g]);
  assert.equal(q.evaluated, 1, "five trend indicators are one group, not five");
  assert.equal(q.status, "insufficient");
  const vol = groupVote("volatility", "1D", [R("volatility", "atr", "bullish")]);
  assert.equal(vol.lean, "neutral");
  assert.equal(vol.directional, false);
});

test("a direction qualifies only with at least five independent groups evaluated and few opposing", () => {
  const four = [V("trend", "bullish"), V("momentum", "bullish"), V("volume", "bullish"), V("structure", "bullish")];
  assert.equal(qualify(four).status, "insufficient");
  assert.match(qualify(four).unmet[0], /Only 4 independent directional groups/);
  const ctxOnly = [...four, V("volatility", "neutral"), V("statistical", "neutral"), V("derivatives", "neutral")];
  assert.equal(qualify(ctxOnly).status, "insufficient", "context groups do not make up the five");
  const ok = qualify([...four.slice(0, 3), V("structure", "bearish"), V("alignment", "neutral")]);
  assert.equal(ok.status, "qualified");
  assert.equal(ok.direction, "bullish");
  assert.match(ok.summary, /not a probability/);
  const twoAgainst = qualify([V("trend", "bullish"), V("momentum", "bullish"), V("volume", "bullish"), V("structure", "bearish"), V("patterns", "bearish")]);
  assert.equal(twoAgainst.status, "not-qualified");
  const htf = qualify([V("trend", "bullish"), V("momentum", "bullish"), V("volume", "bullish"), V("structure", "neutral"), V("alignment", "bearish")]);
  assert.equal(htf.status, "not-qualified");
  assert.ok(htf.unmet.some((u) => /higher timeframes oppose/.test(u)));
  const weak = qualify([V("trend", "bullish"), V("momentum", "bullish"), V("volume", "neutral"), V("structure", "neutral"), V("alignment", "neutral")]);
  assert.equal(weak.status, "not-qualified");
});

test("an unavailable execution frame makes the profile insufficient, with the reason", () => {
  const r = combineProfile(PROFILES.intraday, PROFILES.intraday.frames.map((f) => ({ ...f, source: null, analysis: null, unavailable: "5m bars need a connected broker" })), []);
  assert.equal(r.qualification.status, "insufficient");
  assert.match(r.qualification.unmet[0], /5m.*connected broker/);
});

function fakeSources(opts: { intraday?: boolean; throwFutures?: boolean } = {}): ContextSources {
  const daily = series(300, 0.002);
  return {
    instrument: async () => ({ id: "NSE:TESTCO", assetClass: "equity", symbol: "TESTCO", name: "Test Co", industry: null, series: "NSE:TESTCO", underlying: "TESTCO" }),
    dailyBars: async () => ({ value: daily, provenance: { source: "test-eod", exchangeTime: "2026-01-01", receivedAt: "", ageSeconds: 0, freshness: "eod", entitlement: "public-eod", missing: [], validation: "valid" } }),
    frameBars: async (_s, tf) => {
      if (tf === "1D") return { bars: daily, source: "test-eod", provenance: null, unavailable: null };
      if (tf === "1W") return { bars: series(80, 0.01), source: "test-eod", provenance: null, unavailable: null };
      return { bars: [], source: null, provenance: null, unavailable: opts.intraday ? null : `${tf} bars need a connected broker` };
    },
    patterns: async () => ({ available: false, reason: "the Python quant engine is not configured" }),
    futures: async () => { if (opts.throwFutures) throw new Error("futures source down"); return { value: [], provenance: { source: "f", exchangeTime: null, receivedAt: "", ageSeconds: null, freshness: "unknown", entitlement: "public-eod", missing: [], validation: "valid" } }; },
    chain: async () => null, breadth: async () => null, sectorPerformance: async () => null, fundamentals: async () => null,
    recommendations: async () => ({ ready: false, recs: [] }),
  } as ContextSources;
}

test("the research runs on the shared context: frames load once, a failing optional source never stops it", async () => {
  const ctx = new ResearchContext({ symbol: "TESTCO", assetClass: "equity" }, fakeSources({ throwFutures: true }), new Date("2026-02-01T12:00:00Z"));
  const b = await profileResearch(ctx, "swing", ctx.now);
  assert.deepEqual(b.frames.map((f) => [f.tf, f.analysis ? "ok" : f.unavailable]), [["1D", "ok"], ["1W", "ok"], ["1M", "1M bars need a connected broker"]]);
  assert.equal(b.patterns.available, false);
  assert.ok(b.votes.some((v) => v.group === "patterns" && v.lean === null && /Not evaluated/.test(v.note)));
  assert.ok(["qualified", "not-qualified", "insufficient"].includes(b.qualification.status));
  assert.ok(ctx.stats().filter((s) => s.key.startsWith("frame:")).every((s) => s.computations === 1));
  const intraday = await profileResearch(new ResearchContext({ symbol: "TESTCO", assetClass: "equity" }, fakeSources(), new Date("2026-02-01T12:00:00Z")), "intraday", new Date("2026-02-01T12:00:00Z"));
  assert.equal(intraday.qualification.status, "insufficient");
});

test("XI.06 reuses the engines and keeps the owner-only, research-only boundaries", () => {
  const src = readFileSync("lib/intelligence/xi/mtf.ts", "utf8");
  assert.match(src, /STRATEGY_INDICATORS/);
  assert.match(src, /from "..\/..\/xchart-pro\/analytics\/core.ts"/);
  assert.doesNotMatch(src, /function (ema|sma|rsi|macd|atr|adx)\(/, "no second indicator engine");
  const sources = readFileSync("lib/intelligence/xi/sources.ts", "utf8");
  assert.match(sources, /res\.tf !== fetchTf/, "an end-of-day fallback is never passed off as an intraday frame");
  assert.match(sources, /completedBars\(raw, tf, now/);
  const research = readFileSync("lib/intelligence/xi/mtf-research.ts", "utf8");
  for (const s of [src, sources, research]) assert.doesNotMatch(s, /placeOrder|\/orders/i);
  const page = readFileSync("app/(terminal)/agent/xintelligence/technical/page.tsx", "utf8");
  assert.match(page, /if \(!isAdmin\(user\)\) notFound\(\)/);
  assert.match(readFileSync("app/api/agent/xintelligence/technical/route.ts", "utf8"), /adminHandler/);
  assert.match(readFileSync("lib/intelligence/xi/agents.ts", "utf8"), /profileResearch\(ctx, "swing"/, "the XI.04 Technical agent uses the swing profile");
});

test("blocked data never qualifies a direction: stale bars withhold the verdict but keep the readings", async () => {
  const src = fakeSources();
  const stale = { source: "test-eod 1D", exchangeTime: "2025-01-01", receivedAt: "", ageSeconds: 9e6, freshness: "stale" as const, entitlement: "public-eod" as const, missing: [], validation: "valid" as const };
  const up = series(300, 0.003, 1, 0.002), weekly = series(80, 0.01, 1, 0.002);
  src.frameBars = async (_s, tf) => (tf === "1D" ? { bars: up, source: "test-eod", provenance: stale, unavailable: null } : tf === "1W" ? { bars: weekly, source: "test-eod", provenance: null, unavailable: null } : { bars: [], source: null, provenance: null, unavailable: "none" });
  const fresh = { ...src, frameBars: async (s: string, tf: Parameters<NonNullable<ContextSources["frameBars"]>>[1]) => ({ ...(await src.frameBars!(s, tf)), provenance: null }) };
  const now = new Date("2026-02-01T12:00:00Z");
  const ok = await profileResearch(new ResearchContext({ symbol: "TESTCO", assetClass: "equity" }, fresh, now), "swing", now);
  const b = await profileResearch(new ResearchContext({ symbol: "TESTCO", assetClass: "equity" }, src, now), "swing", now);
  assert.equal(ok.qualification.status, "qualified", ok.qualification.summary);
  assert.ok(b.verification.blocking.some((x) => /test-eod 1D/.test(x)), JSON.stringify(b.verification));
  assert.equal(b.qualification.status, "not-qualified");
  assert.equal(b.qualification.direction, null);
  assert.match(b.qualification.unmet[0], /Verification blocks the data/);
  assert.ok(b.frames[0].analysis && b.frames[0].analysis.readings.length > 20, "the readings are still shown");
});

test("daily and higher frames are judged by trading session, so a completed Friday bar is current over the weekend", async () => {
  const sec = (iso: string) => Date.parse(iso) / 1000;
  assert.equal(sessionDate(sec("2026-12-19T12:00:00Z")), "2026-12-18", "Saturday: Friday's session");
  assert.equal(sessionDate(sec("2026-12-21T05:00:00Z")), "2026-12-18", "Monday before the close: still Friday");
  assert.equal(sessionDate(sec("2026-12-21T10:00:00Z")), "2026-12-21", "Monday after the close");
  const { provenance } = await import("../lib/intelligence/core/freshness.ts");
  const p = provenance({ source: "broker 1D", kind: "eod-file", exchangeTime: sessionDate(sec("2026-12-18T10:00:00Z")), entitlement: "user-broker-session", now: new Date("2026-12-20T08:00:00Z") });
  assert.equal(p.freshness, "eod", "Friday's completed bars on Sunday are not stale");
  const src = readFileSync("lib/intelligence/xi/sources.ts", "utf8");
  assert.match(src, /kind: bySession \? "eod-file" : "broker-quote"/);
  assert.match(src, /bySession = eod \|\| !isIntraday\(tf\)/);
});

test("breadth reads unanimous advances as bullish and unanimous declines as bearish; an empty session is not evaluated", () => {
  assert.deepEqual(breadthLean(40, 0), { lean: "bullish", ratio: null });
  assert.equal(breadthLean(0, 40).lean, "bearish");
  assert.deepEqual(breadthLean(0, 0), { lean: null, ratio: null });
  assert.equal(breadthLean(1350, 1723).lean, "bearish");
  assert.equal(breadthLean(1100, 1000).lean, "neutral");
  assert.equal(breadthLean(1300, 1000).lean, "bullish");
});

test("an end-of-day weekly or monthly bar is complete only once its final session's file is in", () => {
  const mon = Date.parse("2026-12-14T00:00:00Z") / 1000, prev = mon - 7 * 86400;
  const friEvening = new Date("2026-12-18T12:00:00Z");
  assert.equal(completedBars([{ t: prev }, { t: mon }], "1W", friEvening, "2026-12-17").bars.length, 1, "Friday's file not loaded: the week stays open");
  assert.equal(completedBars([{ t: prev }, { t: mon }], "1W", friEvening, "2026-12-18").bars.length, 2);
  assert.equal(completedBars([{ t: prev }, { t: mon }], "1W", friEvening).bars.length, 2, "broker weekly bars are built by the broker");
  const nov = Date.parse("2026-11-02T00:00:00Z") / 1000, dec = Date.parse("2026-12-01T00:00:00Z") / 1000;
  assert.equal(completedBars([{ t: nov }, { t: dec }], "1M", new Date("2026-12-31T12:00:00Z"), "2026-12-30").bars.length, 1);
  assert.match(readFileSync("lib/intelligence/xi/sources.ts", "utf8"), /completedBars\(raw, tf, now, eod && \(tf === "1W" \|\| tf === "1M"\)/);
});

test("only public end-of-day daily bars reach the shared pattern cache; broker bars are never cached as public", async () => {
  const seen: { tf: string; publicEod: boolean }[] = [];
  const src = fakeSources();
  const eodProv = { source: "x", exchangeTime: "2026-01-30", receivedAt: "", ageSeconds: 0, freshness: "eod" as const, entitlement: "public-eod" as const, missing: [], validation: "valid" as const };
  const daily = series(300, 0.002);
  src.patterns = async (_b, _i, tf, publicEod) => { seen.push({ tf, publicEod }); return { available: false, reason: "off" }; };
  const now = new Date("2026-02-01T12:00:00Z");
  src.frameBars = async (_s, tf) => (tf === "1D" ? { bars: daily, source: "eod", provenance: eodProv, unavailable: null } : { bars: [], source: null, provenance: null, unavailable: "none" });
  await profileResearch(new ResearchContext({ symbol: "TESTCO", assetClass: "equity" }, src, now), "swing", now);
  src.frameBars = async (_s, tf) => (tf === "1D" ? { bars: daily, source: "broker", provenance: { ...eodProv, entitlement: "user-broker-session" }, unavailable: null } : { bars: [], source: null, provenance: null, unavailable: "none" });
  await profileResearch(new ResearchContext({ symbol: "TESTCO", assetClass: "equity" }, src, now), "swing", now);
  assert.deepEqual(seen, [{ tf: "1D", publicEod: true }, { tf: "1D", publicEod: false }]);
  assert.match(readFileSync("lib/intelligence/xi/sources.ts", "utf8"), /const cacheAs = tf === "1D" && publicEod \? instrument : undefined/);
});
