"use client";

// "Stock basics" for the Equity Agent: everything the agent looks at, explained in plain language.

const SECTIONS: { title: string; items: [string, string][] }[] = [
  {
    title: "1. What you are buying",
    items: [
      ["Share (equity)", "A share is a small piece of ownership of a company. If the business earns more over time, the share usually becomes worth more; if it struggles, the price falls. You can lose part or all of what you put in."],
      ["Delivery (CNC)", "This agent is for delivery buying: you pay the full amount and the shares go to your demat account (settlement is T+1, the next trading day). No leverage, no short selling, no intraday."],
      ["Why 3 months", "Three months is long enough for a trend and a results season to play out, and short enough that a wrong idea is cut before it ties up money for long. A 12-month hold is allowed only when conviction is 90 or more, because a year exposes you to far more unknowns."],
      ["Market cap & index", "NIFTY 50 = the 50 largest, most liquid companies; NIFTY 100/200/500 add progressively smaller ones. Smaller companies can grow faster but swing more and are harder to sell in bad markets."],
    ],
  },
  {
    title: "2. Price and trend (what the chart says)",
    items: [
      ["Trend", "The direction prices have been moving. Most of a stock's gain over a few months comes from riding an existing uptrend, not from guessing the bottom of a downtrend."],
      ["200-day moving average", "Average of the last 200 closes (~10 months). Above it and rising = long-term uptrend. The agent will not recommend a BUY below it."],
      ["50-day moving average", "Average of the last 50 closes (~2.5 months): the medium-term trend that matters most for a 3-month hold. Healthy leaders often pull back to it and bounce."],
      ["Relative strength", "Stock return minus NIFTY return. Leaders (positive RS) tend to keep leading for a while; laggards often keep lagging."],
      ["52-week high", "Stocks near their yearly high have no trapped buyers above waiting to sell at break-even. Breakouts to new highs on strong volume are classic entries."],
      ["Volume", "How many shares trade. More volume on up days than down days suggests big investors are buying (accumulation)."],
      ["RSI", "A 0–100 gauge of recent speed. Above ~75 the stock is stretched; buying a dip is usually better than chasing."],
      ["Volatility & ATR", "How much the price normally swings. The stop-loss must sit outside normal daily noise (about 2+ ATR), otherwise it is hit for no reason."],
      ["Beta", "How strongly the stock follows the market. Beta 1.3 means a 5% NIFTY fall could mean ~6.5% for the stock."],
    ],
  },
  {
    title: "3. The business (what Claude reads for you)",
    items: [
      ["Revenue & profit growth", "Sales and net profit vs the same quarter last year (YoY). Rising earnings are what sustain a rising price over months."],
      ["Margins", "Profit as a % of sales (operating / EBITDA margin, net margin). Expanding margins = pricing power or efficiency; shrinking margins are an early warning."],
      ["ROE / ROCE", "Return on equity / capital employed: profit earned for each rupee in the business. Consistently above ~15% usually indicates a quality business."],
      ["Debt", "Debt-to-equity and interest cover. High debt makes a company fragile when rates rise or business slows (banks and NBFCs are judged differently: asset quality, NPAs, capital adequacy)."],
      ["Cash flow", "Operating cash flow should broadly match reported profit. Profit without cash is a red flag."],
      ["Valuation (P/E, P/B)", "Price-to-earnings = how many years of current profit you pay for. Compare with the sector and the stock's own history; a high P/E needs fast growth to justify it. Banks use price-to-book."],
      ["Promoter holding & pledge", "Promoters are the founders/controlling owners. Steady or rising holding is good; shares pledged for loans can be force-sold in a fall, which is a serious risk."],
      ["FII / DII", "Foreign and domestic institutions. Rising institutional ownership supports a trend; heavy selling can cap it."],
      ["Catalysts & events", "Results dates, large orders, approvals, policy changes. The agent prefers WAIT when results are due within days, because results can gap the price either way."],
    ],
  },
  {
    title: "4. The plan (how every recommendation is built)",
    items: [
      ["Entry zone", "A price range to buy in, not a single price. Use a limit order inside the zone. If the price runs above it, don't chase: wait for a pullback or skip the trade."],
      ["Stop-loss", "The price at which the idea is proven wrong. It sits under recent support, 6–12% below entry for 3 months. Place it with your broker as a GTT/stop order. Stocks can gap below a stop on bad news, so the loss can be bigger."],
      ["Targets", "T1 = 2× the risk (book a third to half and move the stop to your buy price, so the trade can no longer lose). T2 = 3.5× risk (5× for 12 months): book the rest or trail the stop under the 50-DMA."],
      ["Risk : reward", "With 1:2 you can be wrong more often than right and still make money: 4 wins of +2R and 6 losses of −1R = +2R."],
      ["Position size", "Shares = (capital × risk %) ÷ (entry − stop), capped by the maximum % of capital in one stock. Size comes from the risk, never from how much you like the idea."],
      ["Trailing stop", "As the price rises the agent raises the stop: to your buy price after +1R, then under the 50-DMA / 2.5 ATR below the high after +2R. You keep most of a big move without giving it all back."],
      ["Time exit", "If nothing has happened by the end of the holding period, the idea hasn't worked: exit and redeploy. The agent warns 10 trading days before."],
    ],
  },
  {
    title: "5. Scores and odds (how to read the numbers)",
    items: [
      ["Technical score (0–100)", "Trend 25 + momentum/relative strength 25 + nearness to highs 15 + accumulation 10 + risk 25. BUY needs 65+, price above the 200-DMA and at least ₹2 Cr of daily trading."],
      ["Claude confidence", "Claude's own 0–100 confidence after reading the latest results and news. Most good setups are 60–80; 90+ is rare by design."],
      ["Conviction", "½ technical score + ½ Claude's confidence (0 if Claude doesn't say BUY). It measures how strong and agreed-upon a setup is. It is NOT a probability of profit."],
      ["Odds shown", "From a no-trend random-walk model using the stock's own volatility. They show what is plausible by chance alone; the trend and the business are what should tilt the odds your way."],
    ],
  },
  {
    title: "6. Costs and taxes",
    items: [
      ["Charges", "Delivery: STT 0.1% on buy and on sell, stamp duty 0.015% on buy, exchange and SEBI fees, GST, and a DP charge per sell. Roughly 0.25–0.35% of the trade value for a round trip."],
      ["Short-term capital gains", "Shares sold within 12 months: 20% tax on the profit (from July 2024)."],
      ["Long-term capital gains", "Held more than 12 months: 12.5% on gains above ₹1.25 lakh in a year. Losses can be set off against gains. Check current rules or a tax adviser."],
      ["Dividends", "Taxed at your slab rate. Stocks go ex-dividend (price drops by the dividend) on the record date; splits and bonuses change the share count, not your value."],
    ],
  },
  {
    title: "7. What can go wrong",
    items: [
      ["Market-wide falls", "In a sharp NIFTY sell-off most stocks fall together; stops are the protection. Avoid putting more than you can afford to see fall 20–30% into one stock."],
      ["Gaps", "Prices can open far below the stop after results or news. Smaller, less liquid stocks gap more."],
      ["Data limits", "Prices come from NSE end-of-day files plus your broker's live quote. Claude's research uses public web sources; it can miss or misread something. Always check the sources linked with each analysis."],
      ["This is a tool, not advice", "The agent is for your own decisions. It never places orders. Past patterns do not guarantee future results."],
    ],
  },
];

export function EquityGuide() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Everything the Equity Agent looks at, explained from scratch. Each analysis also explains these terms with the actual numbers for that stock.</p>
      {SECTIONS.map((s) => (
        <details key={s.title} className="rounded-2xl border border-line bg-panel p-4" open={s.title.startsWith("4")}>
          <summary className="cursor-pointer text-base font-semibold">{s.title}</summary>
          <dl className="mt-3 grid gap-3 md:grid-cols-2">
            {s.items.map(([k, v]) => (
              <div key={k} className="rounded-lg border border-line bg-ink p-3">
                <dt className="text-sm font-semibold text-soft">{k}</dt>
                <dd className="mt-1 text-sm text-muted">{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>
  );
}
