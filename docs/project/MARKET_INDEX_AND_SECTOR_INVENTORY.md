# Market index and sector inventory (MKT-02, MKT-03)

Every index in NSE's daily index file as loaded on the scratch database for the NSE session of 18 Dec 2026, grouped by the family the terminal assigns (`lib/index-catalog.ts` `indexCategory`, from NSE's index naming). The list is not hardcoded: the hub, the sectors page and the sectoral ticker strip read `market_indices` on every request, so an index NSE adds or retires appears or disappears with the next end-of-day load.

## Summary

| Family | Indices | With constituent list | With listed F&O |
|---|---:|---:|---:|
| Broad market | 22 | 13 | 3 |
| Sectoral | 30 | 15 | 2 |
| Thematic | 49 | 0 | 0 |
| Strategy | 47 | 0 | 0 |
| Fixed income | 12 | 0 | 0 |
| Volatility & derivatives | 9 | 0 | 0 |
| **Total** | **169** | **28** | **5** |

## What each index offers in the terminal

| Feature | Source | Available for |
|---|---|---|
| Close, change, 1D–1Y and YTD performance | NSE daily index file (`candles` series `NSEIDX:<key>`) | every index that printed on the session and on the period's anchor session |
| Heatmap tile and performance table | same | every index |
| Price line, relative strength against NIFTY 50, technicals (EMA 20/50/200, RSI 14, trend, 52-week range) | stored daily closes | every index with history (52-week range needs 252 sessions) |
| P/E, P/B, dividend yield | NSE daily index file, latest session only | indices NSE publishes them for (no history stored) |
| Constituents, gainers and losers, breadth, F&O build-up | NSE constituent list + NSE equity bhavcopy + PR bundle + F&O bhavcopy | indices marked "Yes" under *Members* |
| Futures & options link | derivatives master (`UNDERLYING_INDEX`) | indices with an underlying listed below |
| Contribution analysis | needs free-float weights | **not available** — NSE's constituent files carry no weights |
| Sector news | needs a licensed news source | **not available** |
| Global indices, commodities, currencies strip | needs a licensed source with redistribution rights | **not available** |

An index is marked *stale* when its last print is older than the latest index session; its performance then shows n/a rather than a value from another date.

## Broad market (22)

| Key | Name | Members | F&O underlying | Valuation | Last print |
|---|---|---|---|---|---|
| NIFTY 100 | Nifty 100 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY 1000 | Nifty 1000 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY 200 | Nifty 200 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY 50 | Nifty 50 | Yes | NIFTY | P/E, P/B, DY | 2026-12-18 |
| NIFTY 500 | Nifty 500 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY LARGEMIDCAP 250 | NIFTY LargeMidcap 250 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MICROCAP 250 | Nifty Microcap 250 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP 100 | NIFTY Midcap 100 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP 150 | Nifty Midcap 150 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP 50 | Nifty Midcap 50 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP SELECT | Nifty Midcap Select | — | MIDCPNIFTY | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALLCAP 400 | Nifty MidSmallcap 400 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY NEXT 100 | Nifty Next 100 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY NEXT 50 | Nifty Next 50 | Yes | NIFTYNXT50 | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALLCAP 100 | NIFTY Smallcap 100 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALLCAP 250 | Nifty Smallcap 250 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALLCAP 50 | Nifty Smallcap 50 | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALLCAP 500 | Nifty Smallcap 500 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SME EMERGE | NIFTY SME EMERGE | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TOTAL MARKET | Nifty Total Market | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 LARGEMIDSMALL EQUAL-CAP WEIGHTED | Nifty500 LargeMidSmall Equal-Cap Weighted | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 MULTICAP 50:25:25 | Nifty500 Multicap 50:25:25 | — | — | P/E, P/B, DY | 2026-12-18 |

## Sectoral (30)

| Key | Name | Members | F&O underlying | Valuation | Last print |
|---|---|---|---|---|---|
| NIFTY AUTO | Nifty Auto | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY BANK | Nifty Bank | Yes | BANKNIFTY | P/E, P/B, DY | 2026-12-18 |
| NIFTY CAPITAL GOODS | Nifty Capital Goods | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CAPITAL MARKETS | Nifty Capital Markets | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CEMENT | Nifty Cement | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CHEMICALS | Nifty Chemicals | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CONSUMER DURABLES | Nifty Consumer Durables | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY ENERGY | Nifty Energy | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY FINANCIAL SERVICES | Nifty Financial Services | Yes | FINNIFTY | P/E, P/B, DY | 2026-12-18 |
| NIFTY FINANCIAL SERVICES 25/50 | Nifty Financial Services 25/50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY FINANCIAL SERVICES EX-BANK | Nifty Financial Services Ex-Bank | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY FMCG | Nifty FMCG | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY HEALTHCARE INDEX | Nifty Healthcare Index | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY HOSPITALS | Nifty Hospitals | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INSURANCE | Nifty Insurance | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY IT | Nifty IT | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MEDIA | Nifty Media | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY METAL | Nifty Metal | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALL FINANCIAL SERVICES | Nifty MidSmall Financial Services | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALL HEALTHCARE | Nifty MidSmall Healthcare | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALL IT & TELECOM | Nifty MidSmall IT & Telecom | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY NBFC | Nifty NBFC | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY OIL & GAS | Nifty Oil & Gas | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY PHARMA | Nifty Pharma | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY POWER | Nifty Power | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY PRIVATE BANK | Nifty Private Bank | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY PSU BANK | Nifty PSU Bank | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY REALTY | Nifty Realty | Yes | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TELECOMMUNICATIONS | Nifty Telecommunications | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 HEALTHCARE | Nifty500 Healthcare | — | — | P/E, P/B, DY | 2026-12-18 |

## Thematic (49)

| Key | Name | Members | F&O underlying | Valuation | Last print |
|---|---|---|---|---|---|
| NIFTY AI CATALYSTS | Nifty AI Catalysts | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY COMMERCIAL & TRANSPORT SERVICES | Nifty Commercial & Transport Services | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY COMMODITIES | Nifty Commodities | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CONGLOMERATE 50 | Nifty Conglomerate 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CONSTRUCTION | Nifty Construction | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CONSUMER SERVICES | Nifty Consumer Services | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CORE HOUSING | Nifty Core Housing | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY CPSE | Nifty CPSE | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY EV & NEW AGE AUTOMOTIVE | Nifty EV & New Age Automotive | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY GROWTH SECTORS 15 | Nifty Growth Sectors 15 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY HOUSING | Nifty Housing | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY HOUSING FINANCE | Nifty Housing Finance | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA CONSUMPTION | Nifty India Consumption | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA CORPORATE GROUP INDEX - ADITYA BIRLA GROUP | Nifty India Corporate Group Index - Aditya Birla Group | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA CORPORATE GROUP INDEX - MAHINDRA GROUP | Nifty India Corporate Group Index - Mahindra Group | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA CORPORATE GROUP INDEX - TATA GROUP | Nifty India Corporate Group Index - Tata Group | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA CORPORATE GROUP INDEX - TATA GROUP 25% CAP | Nifty India Corporate Group Index - Tata Group 25% Cap | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA DEFENCE | Nifty India Defence | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA DIGITAL | Nifty India Digital | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA FPI 150 | Nifty India FPI 150 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA INFRASTRUCTURE & LOGISTICS | Nifty India Infrastructure & Logistics | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA INTERNET | Nifty India Internet | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA MANUFACTURING | Nifty India Manufacturing | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA NEW AGE CONSUMPTION | Nifty India New Age Consumption | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA RAILWAYS PSU | Nifty India Railways PSU | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA SELECT 5 CORPORATE GROUPS (MAATR) | Nifty India Select 5 Corporate Groups (MAATR) | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA TOURISM | Nifty India Tourism | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INFRASTRUCTURE | Nifty Infrastructure | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY IPO | Nifty IPO | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALL INDIA CONSUMPTION | Nifty MidSmall India Consumption | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MNC | Nifty MNC | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MOBILITY | Nifty Mobility | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY NON-CYCLICAL CONSUMER | Nifty Non-Cyclical Consumer | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY PSE | Nifty PSE | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY REITS & INVITS | Nifty REITs & InvITs | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY REITS & INVITS 90:10 | Nifty REITs & InvITs 90:10 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY REITS & REALTY | Nifty REITs & Realty | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY RETAIL | Nifty Retail | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY RURAL | Nifty Rural | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SERVICES SECTOR | Nifty Services Sector | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALL FINANCE BANKS & MICROFINANCE INSTITUTIONS | Nifty Small Finance Banks & Microfinance Institutions | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SUGAR & ETHANOL | Nifty Sugar & Ethanol | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TRANSPORTATION & LOGISTICS | Nifty Transportation & Logistics | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY WAVES | Nifty Waves | — | — | — | 2026-12-18 |
| NIFTY100 ENHANCED ESG | NIFTY100 Enhanced ESG | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 ESG | NIFTY100 ESG | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 ESG SECTOR LEADERS | Nifty100 ESG Sector Leaders | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 MULTICAP INDIA MANUFACTURING 50:30:20 | Nifty500 Multicap India Manufacturing 50:30:20 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 MULTICAP INFRASTRUCTURE 50:30:20 | Nifty500 Multicap Infrastructure 50:30:20 | — | — | P/E, P/B, DY | 2026-12-18 |

## Strategy (47)

| Key | Name | Members | F&O underlying | Valuation | Last print |
|---|---|---|---|---|---|
| NIFTY ALPHA 50 | Nifty Alpha 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY ALPHA LOW-VOLATILITY 30 | NIFTY Alpha Low-Volatility 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY ALPHA QUALITY LOW-VOLATILITY 30 | NIFTY Alpha Quality Low-Volatility 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY ALPHA QUALITY VALUE LOW-VOLATILITY 30 | NIFTY Alpha Quality Value Low-Volatility 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY DIVIDEND OPPORTUNITIES 50 | Nifty Dividend Opportunities 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY HIGH BETA 50 | Nifty High Beta 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY HIGH DIVIDEND YIELD 15 | Nifty High Dividend Yield 15 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY INDIA DEFENCE EQUAL WEIGHT | Nifty India Defence Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY LOW VOLATILITY 50 | Nifty Low Volatility 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP LIQUID 15 | Nifty Midcap Liquid 15 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP150 MOMENTUM 50 | Nifty Midcap150 Momentum 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDCAP150 QUALITY 50 | NIFTY Midcap150 Quality 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALLCAP400 50:50 | Nifty MidSmallcap400 50:50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY MIDSMALLCAP400 MOMENTUM QUALITY 100 | Nifty MidSmallcap400 Momentum Quality 100 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY QUALITY LOW-VOLATILITY 30 | NIFTY Quality Low-Volatility 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SHARIAH 25 | Nifty Shariah 25 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALLCAP250 MOMENTUM QUALITY 100 | Nifty Smallcap250 Momentum Quality 100 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY SMALLCAP250 QUALITY 50 | Nifty Smallcap250 Quality 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TOP 10 EQUAL WEIGHT | Nifty Top 10 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TOP 15 EQUAL WEIGHT | Nifty Top 15 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TOP 20 EQUAL WEIGHT | Nifty Top 20 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY TOTAL MARKET MOMENTUM QUALITY 50 | Nifty Total Market Momentum Quality 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 ALPHA 30 | NIFTY100 Alpha 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 EQUAL WEIGHT | Nifty100 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 LIQUID 15 | Nifty100 Liquid 15 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 LOW VOLATILITY 30 | Nifty100 Low Volatility 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY100 QUALITY 30 | NIFTY100 Quality 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY1000 EQUAL WEIGHT | Nifty1000 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY200 ALPHA 30 | Nifty200 Alpha 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY200 MOMENTUM 30 | Nifty200 Momentum 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY200 QUALITY 30 | NIFTY200 Quality 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY200 VALUE 30 | Nifty200 Value 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY50 EQUAL WEIGHT | NIFTY50 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY50 SHARIAH | Nifty50 Shariah | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY50 USD | Nifty50 USD | — | — | — | 2026-12-18 |
| NIFTY50 VALUE 20 | Nifty50 Value 20 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 AHIMSA | Nifty500 Ahimsa | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 EQUAL WEIGHT | Nifty500 Equal Weight | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 FLEXICAP QUALITY 30 | Nifty500 Flexicap Quality 30 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 GROWTH 50 | Nifty500 Growth 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 LOW VOLATILITY 50 | Nifty500 Low Volatility 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 MOMENTUM 50 | Nifty500 Momentum 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 MULTICAP MOMENTUM QUALITY 50 | Nifty500 Multicap Momentum Quality 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 MULTIFACTOR MQVLV 50 | Nifty500 Multifactor MQVLv 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 QUALITY 50 | Nifty500 Quality 50 | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 SHARIAH | Nifty500 Shariah | — | — | P/E, P/B, DY | 2026-12-18 |
| NIFTY500 VALUE 50 | NIFTY500 Value 50 | — | — | P/E, P/B, DY | 2026-12-18 |

## Fixed income (12)

| Key | Name | Members | F&O underlying | Valuation | Last print |
|---|---|---|---|---|---|
| NIFTY 10 YR BENCHMARK G-SEC | Nifty 10 yr Benchmark G-Sec | — | — | — | 2026-12-18 |
| NIFTY 10 YR BENCHMARK G-SEC (CLEAN PRICE) | Nifty 10 yr Benchmark G-Sec (Clean Price) | — | — | — | 2026-12-18 |
| NIFTY 11-15 YR G-SEC INDEX | Nifty 11-15 yr G-Sec Index | — | — | — | 2026-12-18 |
| NIFTY 15 YR AND ABOVE G-SEC INDEX | Nifty 15 yr and above G-Sec Index | — | — | — | 2026-12-18 |
| NIFTY 1D RATE INDEX | Nifty 1D Rate Index | — | — | — | 2026-12-18 |
| NIFTY 4-8 YR G-SEC INDEX | Nifty 4-8 yr G-Sec Index | — | — | — | 2026-12-18 |
| NIFTY 8-13 YR G-SEC | Nifty 8-13 yr G-Sec | — | — | — | 2026-12-18 |
| NIFTY BHARAT BOND INDEX - APRIL 2030 | Nifty BHARAT Bond Index - April 2030 | — | — | — | 2026-12-18 |
| NIFTY BHARAT BOND INDEX - APRIL 2031 | Nifty BHARAT Bond Index - April 2031 | — | — | — | 2026-12-18 |
| NIFTY BHARAT BOND INDEX - APRIL 2032 | Nifty BHARAT Bond Index - April 2032 | — | — | — | 2026-12-18 |
| NIFTY BHARAT BOND INDEX - APRIL 2033 | Nifty BHARAT Bond Index - April 2033 | — | — | — | 2026-12-18 |
| NIFTY COMPOSITE G-SEC INDEX | Nifty Composite G-sec Index | — | — | — | 2026-12-18 |

## Volatility & derivatives (9)

| Key | Name | Members | F&O underlying | Valuation | Last print |
|---|---|---|---|---|---|
| INDIA VIX | India VIX | — | — | — | 2026-12-18 |
| NIFTY 50 ARBITRAGE | Nifty 50 Arbitrage | — | — | — | 2026-12-18 |
| NIFTY 50 FUTURES INDEX | Nifty 50 Futures Index | — | — | — | 2026-12-18 |
| NIFTY 50 FUTURES TR INDEX | Nifty 50 Futures TR Index | — | — | — | 2026-12-18 |
| NIFTY50 DIVIDEND POINTS | Nifty50 Dividend Points | — | — | — | 2026-12-18 |
| NIFTY50 PR 1X INVERSE | Nifty50 PR 1x Inverse | — | — | — | 2026-12-18 |
| NIFTY50 PR 2X LEVERAGE | Nifty50 PR 2x Leverage | — | — | — | 2026-12-18 |
| NIFTY50 TR 1X INVERSE | Nifty50 TR 1x Inverse | — | — | — | 2026-12-18 |
| NIFTY50 TR 2X LEVERAGE | Nifty50 TR 2x Leverage | — | — | — | 2026-12-18 |

Index names are NSE's. NSE files are public end-of-day data; redistribution terms are being confirmed with NSE before public release.
