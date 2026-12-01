import { test } from "node:test";
import assert from "node:assert/strict";
import { bsGreeks, bsPrice } from "../lib/options/bs.ts";
import { buildPlan, chainMetrics, technicals, type AgentChain, type AgentLeg, type Bar } from "../lib/agent/engine.ts";
import { addTradingDays, exitTime, istDate, tradeMath } from "../lib/agent/payoff.ts";
import { defaultLevels, evaluate, freshAlerts, marketOpen, type Position } from "../lib/agent/rules.ts";
import { ParseError, parseBought, parseExpiry } from "../lib/agent/commands.ts";

// Monday 30-Nov-2026 11:00 IST
const NOW = new Date("2026-11-30T05:30:00Z");

function chain(spot = 25800, opts: { putOiBias?: number; callOiBias?: number } = {}): AgentChain {
  const T = 1.2 / 365;
  const rows = [];
  for (let i = -15; i <= 15; i++) {
    const k = 25800 + i * 50;
    const leg = (right: "CE" | "PE"): AgentLeg => {
      const iv = 0.13 + 0.9 * Math.log(k / spot) ** 2;
      const px = Math.max(0.05, bsPrice({ S: spot, K: k, T, r: 0.065, sigma: iv, right }));
      const g = bsGreeks({ S: spot, K: k, T, r: 0.065, sigma: iv, right });
      const centre = right === "CE" ? 26000 : 25600;
      const oi = 4e6 * Math.exp(-(((k - centre) / 300) ** 2)) * (right === "CE" ? opts.callOiBias ?? 1 : opts.putOiBias ?? 1);
      return { ltp: px, bid: px * 0.995, ask: px * 1.005, oi, oiChange: oi * 0.2, volume: oi * 3, change: right === "PE" ? -1 : 1, iv, ...g };
    };
    rows.push({ strike: k, ce: leg("CE"), pe: leg("PE") });
  }
  return { underlying: "NIFTY", expiry: "2026-12-01", spot, lotSize: 75, rows };
}

function bars(trend: "up" | "down", n = 60): Bar[] {
  const t0 = Date.parse("2026-11-30T03:45:00Z") / 1000;
  return Array.from({ length: n }, (_, i) => {
    // moderate trend ending near spot, with enough noise that RSI stays ~55-75
    const drift = (i - n + 1) * 1.6;
    const c = 25800 + (trend === "up" ? drift : -drift) + Math.sin(i * 1.7) * 9;
    return { t: t0 + i * 300 - 3600 * 24, o: c - 2, h: c + 6, l: c - 6, c, v: 0 };
  });
}

test("chain metrics find OI walls, PCR and max pain", () => {
  const m = chainMetrics(chain());
  assert.equal(m.atm, 25800);
  assert.equal(m.step, 50);
  assert.equal(m.resistance, 26000);
  assert.equal(m.support, 25600);
  assert.ok(m.maxPain! >= 25600 && m.maxPain! <= 26000);
  assert.ok(m.pcrNear! > 0.8 && m.pcrNear! < 1.25);
  assert.ok(m.atmIv! > 12 && m.atmIv! < 14);
});

test("technicals detect trend direction", () => {
  const up = technicals(bars("up"));
  const dn = technicals(bars("down"));
  assert.ok(up.available && up.emaTrend === "up");
  assert.ok(dn.available && dn.emaTrend === "down");
  assert.equal(technicals(bars("up", 10)).available, false);
});

test("bullish setup builds a consistent CE plan with trade math", () => {
  const p = buildPlan(chain(25800, { putOiBias: 1.4 }), bars("up"), "intraday", NOW);
  assert.equal(p.action, "BUY");
  assert.equal(p.contract!.right, "CE");
  assert.ok(p.stopLoss! < p.entryLow! && p.entryLow! < p.entryHigh! && p.entryHigh! < p.target1! && p.target1! < p.target2!);
  const d = Math.abs(p.contract!.delta);
  assert.ok(d >= 0.35 && d <= 0.72, `delta ${d}`);
  assert.ok(p.tradeMath && p.tradeMath.lotSize === 75);
});

test("bearish setup picks PE; mixed setup waits", () => {
  assert.equal(buildPlan(chain(25800, { callOiBias: 1.4 }), bars("down"), "intraday", NOW).contract?.right, "PE");
  const flat = buildPlan(chain(), [], "intraday", NOW);
  assert.equal(flat.action, "WAIT");
  assert.match(flat.summary, /No clear edge/);
});

test("trade math identities hold", () => {
  const T = years(NOW, "2026-12-01");
  const premium = bsPrice({ S: 25800, K: 25800, T, r: 0.065, sigma: 0.13, right: "CE" });
  const tm = tradeMath({ symbol: "NIFTY", spot: 25800, strike: 25800, right: "CE", premium, iv: 0.13, expiry: "2026-12-01", style: "intraday", lotSize: 75, stopLoss: premium * 0.7, target1: premium * 1.45, target2: premium * 1.75, now: NOW });
  assert.ok(Math.abs(tm.breakevenExpiry - (25800 + premium)) < 0.01);
  const atSpot = tm.curve.reduce((a, b) => (Math.abs(b.spot - 25800) < Math.abs(a.spot - 25800) ? b : a));
  assert.ok(Math.abs(atSpot.now) < 1, `now P&L at spot ${atSpot.now}`);
  assert.ok(atSpot.exit < 0, "time decay to exit is a loss");
  assert.ok(tm.breakevenExit! > 25800 && tm.breakevenExit! < tm.breakevenExpiry);
  const a = tm.attribution!;
  const approx = a.perLot.delta + a.perLot.gamma + a.perLot.theta;
  assert.ok(Math.abs(approx - a.modelTotalPerLot) / Math.abs(a.modelTotalPerLot) < 0.06, `${approx} vs ${a.modelTotalPerLot}`);
  assert.equal(tm.explain.theta.effect, "hurts");
  assert.equal(tm.scenarios.times.at(-1), "Exit 15:10");
});

test("trade math: T1 level is solved at exit time, so reaching it really pays T1 (overnight to expiry day)", () => {
  // 19:48 IST: an intraday plan exits next session at 15:10, minutes before expiry; decay is large.
  const late = new Date("2026-11-30T14:18:00Z");
  const premium = bsPrice({ S: 25812.4, K: 25850, T: years(late, "2026-12-01"), r: 0.065, sigma: 0.13, right: "CE" }); // fairly priced
  const t1 = premium * 1.4;
  const tm = tradeMath({ symbol: "NIFTY", spot: 25812.4, strike: 25850, right: "CE", premium, iv: 0.13, expiry: "2026-12-01", style: "intraday", lotSize: 75, stopLoss: premium * 0.72, target1: t1, target2: premium * 1.7, now: late });
  const a = tm.attribution!;
  assert.ok(Math.abs(a.modelTotalPerLot - (t1 - premium) * 75) < 5, `reaching the T1 level by exit should pay T1, got ${a.modelTotalPerLot}`);
  assert.ok(a.toSpot > tm.breakevenExit!, "T1 level must be above the exit breakeven");
  const flatAtExit = tm.scenarios.rows.find((r) => r.movePts === 0)!.pnl.at(-1)!;
  assert.ok(Math.abs(a.perLot.theta - flatAtExit) < 0.15 * Math.abs(flatAtExit), `theta ${a.perLot.theta} vs flat-at-exit ${flatAtExit}`);
  assert.match(tm.summary.find((x) => x.startsWith("Target 1"))!, /by your exit/);
});

test("trade math ignores levels that contradict the premium", () => {
  const tm = tradeMath({ symbol: "BANKNIFTY", spot: 58260, strike: 58400, right: "CE", premium: 933.8, iv: 0.13, expiry: "2026-12-29", style: "intraday", lotSize: 35, stopLoss: 32, target1: 68, now: NOW });
  assert.match(tm.summary[0], /not above the premium/);
  assert.equal(tm.attribution, null);
});

test("exit times use trading days and avoid expiry day", () => {
  assert.equal(addTradingDays("2026-12-04", 1), "2026-12-07"); // Fri -> Mon
  assert.equal(istDate(exitTime("positional", NOW, "2026-12-29")), "2026-12-07");
  assert.equal(istDate(exitTime("positional", new Date("2026-12-03T05:30:00Z"), "2026-12-08")), "2026-12-07");
  assert.equal(istDate(exitTime("intraday", new Date("2026-12-04T09:50:00Z"), "2026-12-08")), "2026-12-07"); // Fri 15:20 -> Mon
});

const pos = (o: Partial<Position> = {}): Position => ({
  id: 1, symbol: "NIFTY", expiry: "2026-12-01", strike: 25900, right: "CE", qty: 75, style: "intraday", entryPrice: 70,
  entryTime: NOW.toISOString(), stopLoss: 52.5, initialSl: 52.5, target1: 96.25, target2: 113.75, underlyingStop: null,
  status: "OPEN", hwm: 70, t1Hit: false, lastLtp: 70, lastSpot: 25880, lastIv: 0.13, entryIv: 0.13, entryCtx: null, flatSince: null, ...o,
});

test("position rules: T1 books partial and moves SL, T2 and SL exit, trail follows", () => {
  let p = pos();
  const a1 = evaluate(p, 98, 25950, 0.13, NOW);
  assert.equal(a1.action, "BOOK_PARTIAL");
  assert.ok(a1.t1Hit && a1.stopLoss >= 70);
  p = { ...p, stopLoss: a1.stopLoss, t1Hit: true, hwm: a1.hwm };
  assert.equal(evaluate(p, 90, 25940, 0.13, NOW).action, "HOLD");
  assert.equal(evaluate(p, 115, 26010, 0.13, NOW).action, "EXIT");
  assert.equal(evaluate(pos(), 50, 25850, 0.13, NOW).alerts[0].code, "sl_hit");
  assert.equal(evaluate(pos({ underlyingStop: 25850 }), 65, 25840, null, NOW).action, "EXIT");
  assert.ok(evaluate(pos(), 72, 25890, 0.10, NOW).alerts.some((x) => x.code === "iv_crush"));
});

test("position rules: intraday square-off and positional pre-expiry", () => {
  assert.equal(evaluate(pos(), 72, 25890, 0.13, new Date("2026-11-30T09:45:00Z")).action, "EXIT"); // 15:15 IST
  assert.equal(evaluate(pos({ style: "positional", expiry: "2026-12-01" }), 72, 25890, 0.13, NOW).action, "EXIT");
});

test("alert cooldown and market hours", () => {
  const al = [{ level: "warn" as const, code: "late", message: "x" }];
  const t = NOW.getTime();
  const f1 = freshAlerts(al, {}, t);
  assert.equal(f1.fresh.length, 1);
  assert.equal(freshAlerts(al, f1.alerted, t + 60_000).fresh.length, 0);
  assert.equal(freshAlerts(al, f1.alerted, t + 16 * 60_000).fresh.length, 1);
  assert.equal(marketOpen(NOW), true);
  assert.equal(marketOpen(new Date("2026-12-05T05:30:00Z")), false); // Saturday
  assert.equal(marketOpen(new Date("2026-11-30T03:00:00Z")), false); // 08:30 IST
  const d = defaultLevels("intraday", 100);
  assert.ok(d.stopLoss < 100 && d.target1 > 100 && d.target2 > d.target1);
});

test("telegram /bought parsing", () => {
  const today = "2026-11-30";
  assert.deepEqual(parseBought("/bought NIFTY 25900 CE @70 qty 75", today), { symbol: "NIFTY", style: "intraday", right: "CE", entryPrice: 70, qty: 75, strike: 25900 });
  const b = parseBought("/bought BANKNIFTY 58500PE 410 2 lots sl 330 t1 520", today);
  assert.equal(b.strike, 58500);
  assert.equal(b.lots, 2);
  assert.equal(b.entryPrice, 410);
  assert.equal(b.stopLoss, 330);
  const r = parseBought("/bought RELIANCE 1500 CE @23.5 qty 500 exp 30dec pos", today);
  assert.equal(r.expiry, "2026-12-30");
  assert.equal(r.style, "positional");
  assert.equal(parseBought("/bought NIFTY 25900CE", today).qty, undefined);
  assert.equal(parseBought("/bought NIFTY 25900 CE lots 3 at 70", today).lots, 3);
  assert.throws(() => parseBought("/bought NIFTY 25900 @70", today), ParseError);
  assert.throws(() => parseBought("/bought NIFTY 25900 CE 70 75 99", today), /Extra numbers/);
  assert.throws(() => parseBought("/bought NIFTY 25900 CE 70 banana", today), /banana/);
  assert.equal(parseExpiry("1dec", today), "2026-12-01");
  assert.equal(parseExpiry("05-01", today), "2027-01-05");
  assert.equal(parseExpiry("2026-12-29", today), "2026-12-29");
});

function years(now: Date, expiry: string) {
  return (Date.parse(`${expiry}T15:30:00+05:30`) - now.getTime()) / (365 * 86400_000);
}

// ------------------------------------------------------------------ scan selection, conviction, pause
import { conviction, resolveSelection, scanEstimate, scanRunState, selectionFromLegacy, type Universe } from "../lib/agent/scanplan.ts";

const U: Universe = {
  indices: [{ symbol: "NIFTY", name: "NIFTY 50" }, { symbol: "BANKNIFTY", name: "NIFTY BANK" }],
  sectors: [
    { sector: "Financial Services", stocks: [{ symbol: "HDFCBANK", name: "HDFC Bank" }, { symbol: "ICICIBANK", name: "ICICI Bank" }] },
    { sector: "Information Technology", stocks: [{ symbol: "INFY", name: "Infosys" }, { symbol: "TCS", name: "TCS" }] },
  ],
};

test("scan selection: indices + whole sectors + single stocks, de-duplicated, unknowns dropped", () => {
  assert.deepEqual(resolveSelection({ indices: ["NIFTY", "FAKEIDX"], sectors: ["Information Technology"], stocks: ["infy", "HDFCBANK", "NOTFNO"] }, U), ["NIFTY", "INFY", "TCS", "HDFCBANK"]);
  assert.deepEqual(resolveSelection({ indices: [], sectors: ["Nope"], stocks: [] }, U), []);
  assert.deepEqual(selectionFromLegacy(["NIFTY", "RELIANCE", "BANKNIFTY"], ["NIFTY", "BANKNIFTY"]), { indices: ["NIFTY", "BANKNIFTY"], sectors: [], stocks: ["RELIANCE"] });
});

test("conviction blends rule strength with Claude's confidence; not a probability", () => {
  assert.equal(conviction(80, { verdict: "TAKE", confidence: 80 }), 90); // rule 100, Claude 80
  assert.equal(conviction(-40, { verdict: "TAKE", confidence: 60 }), 55); // direction doesn't matter
  assert.equal(conviction(80, { verdict: "WAIT", confidence: 90 }), 0); // Claude says no -> no signal
  assert.equal(conviction(60, null), 68); // rules only: 75 x 0.9
  assert.ok(conviction(100, { verdict: "TAKE", confidence: 100 }) <= 100);
});

test("scan run state: stopped, paused through a date (inclusive), auto-resume after", () => {
  assert.equal(scanRunState({ enabled: false, pausedUntil: null }, "2026-12-01").state, "stopped");
  assert.equal(scanRunState({ enabled: true, pausedUntil: "2026-12-05" }, "2026-12-01").state, "paused");
  assert.equal(scanRunState({ enabled: true, pausedUntil: "2026-12-05" }, "2026-12-05").state, "paused");
  assert.equal(scanRunState({ enabled: true, pausedUntil: "2026-12-05" }, "2026-12-06").state, "running");
  assert.equal(scanRunState({ enabled: true, pausedUntil: null }, "2026-12-01").state, "running");
  assert.deepEqual(scanEstimate(40, 1), { jobs: 40, minutes: 7 });
  assert.deepEqual(scanEstimate(3, 2), { jobs: 6, minutes: 1 });
});
