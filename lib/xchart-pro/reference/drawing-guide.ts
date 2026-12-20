// Plain-language guide to every slot on the XChart PRO drawing rail, for the owner-only chart reference page.
// Each entry: purpose (why you would use it), does (what appears on the chart), means (how it is conventionally read).
// These are general technical-analysis conventions, written for this product; none of it is a forecast.

export type Guide = { purpose: string; does: string; means: string };

const g = (purpose: string, does: string, means: string): Guide => ({ purpose, does, means });

const AUTO_NOTE = "Computed from completed bars only; it redraws when new bars arrive, never using future bars.";

export const DRAWING_GUIDE: Readonly<Record<string, Guide>> = {
  cursor: g("Select, move and edit drawings.", "Turns off any drawing tool; clicking a drawing selects it and shows its handles.", "Not an analysis tool."),

  // Trendlines
  trendline: g("Mark the direction of a move.", "A straight line between two points you click.", "Price holding above a rising line is read as an intact up-trend; a close through it as a possible break."),
  ray: g("Project a trend line into the future.", "A line from the first point through the second, extended to the right.", "Shows where the trend line would be on future bars if the trend continues."),
  "info-line": g("Measure a move while drawing a line.", "A trend line labelled with price change, % change, bars and angle.", "A ruler: it describes the move, it does not interpret it."),
  "extended-line": g("Show a trend line across the whole chart.", "A line through two points, extended both ways.", "Useful to see whether old swing points line up with the same slope."),
  "trend-angle": g("Measure the steepness of a move.", "A trend line with its angle displayed.", "Steeper angles mean faster moves; very steep moves are often less sustainable."),
  "horizontal-line": g("Mark a price level.", "A horizontal line across the chart at one price.", "Commonly used for support, resistance, a stop or a target."),
  "horizontal-ray": g("Mark a level from a point onwards.", "A horizontal line starting at the clicked bar and extending right.", "Shows a level that matters from a specific event onwards."),
  "vertical-line": g("Mark a moment in time.", "A vertical line at one bar.", "Used for events: results, expiry, policy announcements."),
  "cross-line": g("Mark a price and a time together.", "A horizontal and a vertical line crossing at one point.", "Pins an exact bar and price for reference."),
  arrow: g("Point at something on the chart.", "A line with an arrow head.", "Annotation only."),
  "price-zone": g("Mark a band of prices rather than a single line.", "A shaded box between two prices, labelled support / resistance / supply / demand.", "Zones acknowledge that support and resistance are areas, not exact prices."),
  "auto-swing-trendline": g("Find trend lines automatically.", "Draws support and resistance lines through confirmed swing lows and highs.", AUTO_NOTE),
  "auto-support-zone": g("Find support areas.", "Shades price areas where several swing lows clustered.", "Areas where buying previously appeared; not a guarantee it appears again. " + AUTO_NOTE),
  "auto-resistance-zone": g("Find resistance areas.", "Shades price areas where several swing highs clustered.", "Areas where selling previously appeared. " + AUTO_NOTE),
  "auto-supply-zone": g("Find supply zones.", "Shades the base before a sharp fall.", "Conventionally an area where sellers overwhelmed buyers. " + AUTO_NOTE),
  "auto-demand-zone": g("Find demand zones.", "Shades the base before a sharp rise.", "Conventionally an area where buyers overwhelmed sellers. " + AUTO_NOTE),
  "auto-multi-touch": g("Find the trend line with the most touches.", "Draws the line touched by the most swing points.", "More touches is conventionally read as a more respected line. " + AUTO_NOTE),
  "auto-breakout": g("Find the line price has just broken.", "Draws the most recent trend line that a close crossed.", "A break is an event; follow-through is not implied. " + AUTO_NOTE),
  "auto-atr-trendline": g("Trend line that allows for volatility.", "Trend line with an ATR-sized tolerance band.", "Touches are counted within normal volatility, so noisy markets still fit. " + AUTO_NOTE),
  "auto-mtf-trendline": g("Higher-timeframe trend line on this chart.", "Fits the trend line on bars grouped 5× and draws it here.", "Shows the bigger-picture trend line. " + AUTO_NOTE),
  "auto-volume-trendline": g("Trend line weighted by volume.", "Regression line where high-volume bars count more.", "Emphasises prices where most trading happened. " + AUTO_NOTE),
  "auto-oi-trendline": g("Trend line confirmed by open interest.", "Keeps only swing points where futures OI rose.", "Needs futures OI history for the symbol."),
  "auto-vwap-trendline": g("Trend line aligned with VWAP.", "Keeps swing points close to the anchored VWAP.", "Where trend and volume-weighted price agree. " + AUTO_NOTE),
  "auto-regression-trendline": g("Best-fit line through price.", "Least-squares line through closes.", "The slope is the average trend over the window. " + AUTO_NOTE),
  "auto-quantile-trendline": g("Lines that bound most of price.", "10th and 90th percentile regression lines.", "About 80% of closes in the window lie between them. " + AUTO_NOTE),
  "auto-adaptive-trendline": g("Trend line that adapts its look-back.", "Chooses the window whose line fits best and draws it.", AUTO_NOTE),
  "auto-trend-strength": g("How strong is the trend?", "Overlay scoring trend strength from slope and fit quality.", "Higher means a cleaner, steadier trend; it is not a forecast. " + AUTO_NOTE),
  "auto-trend-exhaustion": g("Is the trend stretched?", "Overlay flagging moves far beyond their usual size.", "Stretched trends often pause; they can also keep going. " + AUTO_NOTE),
  "auto-liquidity-trendline": g("Trend line confirmed by order-book liquidity.", "Would keep swing points where resting depth was large.", "Needs a recorded market-depth feed."),
  "auto-orderflow-trendline": g("Trend line confirmed by order flow.", "Would keep swing points with aggressive buying or selling.", "Needs trade-by-trade data with aggressor side."),
  "auto-gamma-trendline": g("Trend line near option gamma levels.", "Would keep swing points near modelled gamma walls.", "Needs the XGamma exposure engine."),

  // Channels
  "parallel-channel": g("Contain a trend between two parallel lines.", "Trend line plus a parallel copy through a third point.", "Price near the upper line is at the top of its recent range, near the lower line at the bottom."),
  "regression-channel": g("Statistical trend channel.", "Regression line with bands at ±N standard deviations.", "Moves outside the bands are unusual relative to the window."),
  "flat-channel": g("Range with one flat side.", "One sloping line and one horizontal line.", "Used for ascending or descending triangles and flags."),
  "disjoint-channel": g("Channel whose sides have different slopes.", "Two independent lines.", "Converging sides suggest a wedge or triangle; diverging sides a broadening formation."),
  "atr-channel": g("Channel sized by volatility.", "Centre line with bands at ±N × ATR.", "Wider in volatile markets, narrower in calm ones."),
  "stdev-channel": g("Channel sized by price dispersion.", "Regression line with standard-deviation bands.", "Shows how far price normally strays from its trend."),
  "quantile-channel": g("Channel that resists outliers.", "Quantile regression lines.", "Less affected by single extreme bars than a standard-deviation channel."),
  "adaptive-channel": g("Channel with automatic look-back.", "Chooses the best-fitting window and draws its channel.", "Fits the current trend rather than a fixed length."),
  "volume-channel": g("Channel weighted by volume.", "Volume-weighted centre line with bands.", "Emphasises where most trading happened."),
  "vwap-channel": g("Distance from VWAP.", "Anchored VWAP with standard-deviation bands.", "Far from VWAP means price is stretched relative to the average traded price."),
  "keltner-channel": g("Keltner channel between two points.", "EMA centre with ATR bands over the drawn span.", "An anchored drawing; the Keltner indicator is the rolling version."),
  "donchian-channel": g("Highest high and lowest low over a span.", "Box from the span's high to its low.", "A break outside is a new range extreme."),
  "volatility-channel": g("Channel adjusted for changing volatility.", "Bands that widen and narrow with realised volatility.", "Shows when a move is large for current conditions."),
  "auto-oi-channel": g("Channel confirmed by OI.", "Channel through OI-confirmed swings.", "Needs futures OI history."),
  "auto-mtf-channel": g("Higher-timeframe channel.", "Fits the channel on grouped bars and draws it here.", AUTO_NOTE),
  "auto-liquidity-channel": g("Channel at liquidity levels.", "Would fit the channel to resting depth.", "Needs a recorded market-depth feed."),
  "auto-orderflow-channel": g("Channel confirmed by order flow.", "Would use aggressor-side volume.", "Needs trade-by-trade data."),
  "auto-gamma-channel": g("Channel at gamma levels.", "Would align the channel to modelled gamma walls.", "Needs the XGamma exposure engine."),

  // Fibonacci
  "fib-retracement": g("Find pullback levels in a move.", "Horizontal levels at 23.6, 38.2, 50, 61.8 and 78.6% of a swing.", "Traders watch these for pullbacks to pause; there is no physical reason they must."),
  "fib-extension": g("Project targets beyond a swing.", "Levels at 61.8, 100, 161.8% of the first leg, measured from the pullback.", "Common measured-move targets, not forecasts."),
  "fib-channel": g("Parallel lines at Fibonacci spacing.", "Copies of a trend line at Fibonacci multiples of a width.", "Possible support and resistance within a trend."),
  "fib-timezones": g("Fibonacci spacing in time.", "Vertical lines at 1, 2, 3, 5, 8, 13… bars from a start.", "Suggests times to watch for turns; weak evidence on its own."),
  "fib-fan": g("Fibonacci angles from a swing.", "Lines from the swing start through its Fibonacci retracement levels.", "Possible support and resistance that slope with time."),
  "fib-trend-time": g("Project a time ratio from a swing.", "Vertical lines at Fibonacci multiples of a swing's duration.", "Times to watch, measured from the swing."),
  "fib-circles": g("Price and time together.", "Circles at Fibonacci radii around a point.", "Combines price and time distance; depends on the chart's scale."),
  "fib-spiral": g("Golden spiral overlay.", "A logarithmic spiral from two points.", "Decorative and exploratory; little statistical support."),
  "fib-arcs": g("Fibonacci arcs from a swing.", "Arcs at Fibonacci distances from the swing end.", "Possible support and resistance curving with time."),
  "fib-wedge": g("Fibonacci levels inside a wedge.", "Fibonacci-spaced arcs between two converging lines.", "Possible reaction points within a wedge."),
  "fib-pitchfan": g("Fan from a pitchfork pivot.", "Lines from the pivot at Fibonacci ratios.", "Possible support and resistance from a pivot."),
  "auto-fib-retracement": g("Retracement on the latest swing, automatically.", "Finds the most recent confirmed swing and draws its levels.", AUTO_NOTE),
  "auto-fib-extension": g("Extension targets, automatically.", "Finds the latest three-point swing and draws extension levels.", AUTO_NOTE),
  "auto-fib-mtf": g("Where Fibonacci levels from several timeframes agree.", "Draws zones where retracements of different swings overlap.", "Overlaps are levels many traders may watch. " + AUTO_NOTE),
  "auto-fib-cluster": g("Clusters of Fibonacci levels.", "Zones where levels from several swings bunch together.", AUTO_NOTE),
  "auto-fib-volume": g("Fibonacci zones with volume behind them.", "Keeps levels near high-volume prices.", "Levels where significant trading happened. " + AUTO_NOTE),
  "auto-fib-oi": g("Fibonacci zones confirmed by OI.", "Keeps levels near large option OI strikes.", "Needs option-chain OI for the symbol."),
  "auto-fib-vwap": g("Fibonacci and VWAP together.", "Zones where a Fibonacci level is near the anchored VWAP.", AUTO_NOTE),
  "auto-fib-liquidity": g("Fibonacci and order-book liquidity.", "Would keep levels with large resting depth.", "Needs a recorded market-depth feed."),
  "auto-fib-gamma": g("Fibonacci and gamma levels.", "Would keep levels near modelled gamma walls.", "Needs the XGamma exposure engine."),
  "auto-fib-stats": g("How have Fibonacci levels behaved on this symbol?", "Reports how often price reacted at each level in past swings.", "Historical frequency on this symbol, not a probability of profit. " + AUTO_NOTE),
  "auto-fib-lifecycle": g("Is each Fibonacci zone still valid?", "Marks zones as fresh, tested or broken.", AUTO_NOTE),

  // Pitchfork
  pitchfork: g("Andrews pitchfork channel.", "A median line from a pivot through the midpoint of two later swings, with parallel tines.", "Price often oscillates around the median line; a break of a tine is a possible trend change."),
  "schiff-pitchfork": g("Pitchfork for flatter trends.", "Pitchfork with the pivot moved halfway towards the first swing.", "Same reading as Andrews; fits shallower trends better."),
  "modified-schiff-pitchfork": g("Pitchfork variant.", "Pivot moved halfway in price and time.", "Same reading as Andrews."),
  "inside-pitchfork": g("Pitchfork inside a range.", "Pitchfork anchored on inner swing points.", "Same reading as Andrews."),
  "auto-pitchfork": g("Pitchfork from the latest swings, automatically.", "Picks three confirmed swings and draws the pitchfork.", AUTO_NOTE),
  "auto-pitchfork-multi": g("Pitchfork with warning lines.", "Adds extra parallel lines beyond the tines.", AUTO_NOTE),
  "auto-pitchfork-volume": g("Pitchfork confirmed by volume.", "Keeps forks whose pivots had high volume.", AUTO_NOTE),
  "auto-pitchfork-oi": g("Pitchfork confirmed by OI.", "Keeps forks whose pivots had OI build-up.", "Needs futures OI history."),
  "auto-pitchfork-mtf": g("Higher-timeframe pitchfork.", "Built on grouped bars and drawn here.", AUTO_NOTE),
  "auto-pitchfork-volatility": g("Pitchfork scaled by volatility.", "Tines spaced by ATR.", AUTO_NOTE),
  "auto-pitchfork-liquidity": g("Pitchfork at liquidity levels.", "Would align tines with resting depth.", "Needs a recorded market-depth feed."),
  "auto-pitchfork-stats": g("How has price behaved around median lines?", "Reports how often price returned to the median line.", "Historical frequency on this symbol, not a probability. " + AUTO_NOTE),

  // Gann
  "gann-box": g("Divide a price and time range.", "A box split at Gann and Fibonacci fractions in price and time.", "Fractions are watched as possible reaction points."),
  "gann-square-fixed": g("Fixed Gann square.", "A square with a fixed price-per-bar ratio and its diagonals.", "Diagonals show where price and time are 'balanced' in Gann's terms."),
  "gann-square": g("Gann square from two points.", "A square with diagonals between the points.", "As above, scaled to your points."),
  "gann-fan": g("Gann angles from a pivot.", "Lines at 1×1, 1×2, 2×1… price-per-bar angles.", "Price above the 1×1 line is read as strong; below it as weak. Depends on the stored price-per-bar ratio."),
  "gann-grid": g("Grid of Gann angles.", "Repeated 1×1 lines across the chart.", "Possible reaction lines."),
  "gann-time-projection": g("Project Gann time intervals.", "Vertical lines at Gann divisions of a time span.", "Times to watch."),
  "gann-price-projection": g("Project Gann price intervals.", "Horizontal lines at Gann divisions of a price range.", "Prices to watch."),
  "gann-square-of-nine": g("Square of Nine levels.", "Levels from the square-root spiral of a pivot price.", "A traditional method with little statistical support."),
  "auto-gann-confluence": g("Where Gann angles from several pivots meet.", "Marks crossings of angles from recent pivots.", AUTO_NOTE),
  "auto-gann-matrix": g("Gann time–price grid, automatically.", "Grid from the latest swing.", AUTO_NOTE),
  "auto-gann-mtf": g("Higher-timeframe Gann.", "Angles from a higher-timeframe pivot.", AUTO_NOTE),
  "auto-gann-fib": g("Gann and Fibonacci agreement.", "Marks where Gann angles cross Fibonacci levels.", AUTO_NOTE),

  // Manual patterns
  xabcd: g("Draw a harmonic pattern.", "Five points X-A-B-C-D with the leg ratios shown.", "Ratios close to published windows (Gartley, Bat…) are read as a possible reversal at D."),
  cypher: g("Draw a Cypher harmonic.", "Five points with Cypher ratio checks.", "Possible reversal at D when the ratios fit."),
  abcd: g("Draw an AB=CD move.", "Four points with leg lengths compared.", "Equal legs suggest the move may complete at D."),
  "three-drives": g("Draw a three-drives pattern.", "Three pushes with their extension ratios.", "Three drives in one direction are read as a possible exhaustion."),
  "head-shoulders": g("Draw a head and shoulders.", "Shoulders, head and neckline points.", "A close through the neckline is the conventional confirmation of a reversal."),
  "triangle-pattern": g("Draw a triangle.", "Converging upper and lower lines with touches.", "A close outside the triangle is the conventional breakout."),

  // Elliott
  "elliott-impulse": g("Label a five-wave move.", "Labels 1-2-3-4-5 at your points, with rule checks.", "Elliott theory reads a completed five-wave move as followed by a correction. Labelling is subjective."),
  "elliott-correction": g("Label an ABC correction.", "Labels A-B-C.", "A completed correction is read as the trend possibly resuming."),
  "elliott-triangle": g("Label an ABCDE triangle.", "Labels five contracting waves.", "Usually read as occurring before the final move of a sequence."),
  "elliott-double-combo": g("Label a WXY combination.", "Labels W-X-Y.", "A complex sideways correction."),
  "elliott-triple-combo": g("Label a WXYXZ combination.", "Labels W-X-Y-X-Z.", "An extended sideways correction."),

  // Cycles
  "cyclic-lines": g("Repeat a time interval.", "Vertical lines every N bars from a start.", "Tests whether turns repeat at a fixed interval."),
  "time-cycles": g("Show cycles as arcs.", "Semicircles each N bars.", "As cyclic lines, drawn as arcs."),
  "sine-line": g("Fit a sine wave by hand.", "A sine curve with your period and amplitude.", "Exploratory; markets are not truly periodic."),
  "auto-dominant-cycle": g("Is there a real cycle in this price?", "Finds the strongest cycle and tests whether it is statistically significant.", "Only drawn when the cycle passes the significance test. " + AUTO_NOTE),

  // Forecasting
  forecast: g("Sketch a possible path.", "A line from the last bar to a point you choose, with change shown.", "A user scenario, not a model forecast."),
  "volatility-cone": g("Show a typical range of outcomes.", "Cone of ±1 and ±2 standard deviations of past returns, from a point.", "About how far price has usually moved over each horizon; not a prediction of direction."),
  "auto-volatility-cone": g("Volatility cone with a coverage check.", "Draws the cone and reports how often past prices stayed inside it.", "Coverage near the stated level means the cone has been well calibrated on this symbol. " + AUTO_NOTE),

  // Projections
  projection: g("Project a move.", "Copies the size of one move from a new starting point.", "Measured-move projection; not a forecast."),
  "bar-pattern": g("Copy a past bar sequence forward.", "Pastes a selected bar pattern after the last bar, clearly marked hypothetical.", "What it would look like if history repeated exactly; it will not."),
  "scenario-path": g("Draw a hypothetical path.", "A multi-point path marked hypothetical.", "A planning aid for 'what if' scenarios."),

  // Volume tools
  "anchored-vwap": g("Average traded price since an event.", "Volume-weighted average price from the bar you click.", "Price above it means buyers since that event are on average in profit."),
  "fixed-range-profile": g("Where trading happened in a range.", "Horizontal histogram of volume by price between two bars, with POC and value area.", "The point of control (POC) is the price with most volume; value area holds about 70%."),
  "anchored-profile": g("Volume profile from an event onwards.", "Volume-by-price from the clicked bar to the latest bar.", "Shows accepted and rejected prices since the event."),

  // Data-dependent tools
  "oi-profile": g("Open interest by price over a span.", "Would show OI by strike over the drawn range.", "Needs per-contract OI history; only the latest session is stored today."),
  "footprint-range": g("Buying and selling inside each bar.", "Would show bid and ask volume at each price.", "Needs trade-by-trade data with aggressor side."),
  "liquidity-zone": g("Where large resting orders sit.", "Would shade prices with heavy order-book depth.", "Needs a recorded market-depth feed."),
  "gamma-level": g("Option gamma walls and flip.", "One click pins the modelled call wall, put wall and gamma flip as lines.", "Modelled from option-chain OI and Greeks; an estimate, not actual dealer positioning."),

  // Position, measurement
  "long-position": g("Plan a long trade.", "Entry, stop and target boxes with risk/reward and P&L.", "A planning aid; the entry is your chosen price, not an execution."),
  "short-position": g("Plan a short trade.", "Entry, stop and target boxes for a short.", "A planning aid; cash-equity shorts are not carried overnight in India."),
  "price-range": g("Measure a price move.", "Shows the price and % change between two points.", "A ruler."),
  "date-range": g("Measure time.", "Shows bars and calendar time between two points.", "A ruler."),
  "date-price-range": g("Measure price and time together.", "Shows change, %, bars and time.", "A ruler."),

  // Shapes
  rectangle: g("Highlight an area.", "A box between two corners.", "Annotation, for example a consolidation range."),
  ellipse: g("Highlight an area.", "An ellipse in a box.", "Annotation."),
  triangle: g("Highlight a triangular area.", "A triangle through three points.", "Annotation."),
  polygon: g("Outline any area.", "A closed shape through your points.", "Annotation."),
  "rotated-rectangle": g("Highlight a sloping area.", "A box rotated to a trend.", "Annotation, for example a sloping consolidation."),
  circle: g("Circle a point of interest.", "A circle from a centre and radius.", "Annotation."),
  polyline: g("Connect several points.", "An open line through your points.", "Annotation, for example swing sequences."),
  path: g("Draw a path with an arrow.", "Connected segments ending in an arrow.", "Annotation."),
  arc: g("Draw an arc.", "A curve through three points.", "Annotation."),
  curve: g("Draw a smooth curve.", "A curve with one control point.", "Annotation, for example a rounding pattern."),
  "double-curve": g("Draw an S-curve.", "A curve with two control points.", "Annotation."),
  brush: g("Draw freehand.", "Freehand stroke.", "Annotation."),
  highlighter: g("Highlight freehand.", "Wide translucent stroke.", "Annotation."),
  "arrow-marker": g("Point at a bar.", "An arrow with an optional label.", "Annotation."),
  "arrow-up": g("Mark a bullish bar.", "Up-arrow under a bar.", "Annotation."),
  "arrow-down": g("Mark a bearish bar.", "Down-arrow above a bar.", "Annotation."),
  text: g("Write on the chart.", "Text at a point.", "Annotation."),
  "price-label": g("Label a price.", "A label pointing at a price.", "Annotation."),
  callout: g("Explain a point.", "A text box with a pointer.", "Annotation."),
  note: g("Leave a longer note.", "A note icon that opens text.", "Annotation."),
  "price-note": g("Note at a price.", "A note tied to a price level.", "Annotation."),
  comment: g("Comment on a bar.", "A speech bubble.", "Annotation."),
  signpost: g("Mark an event.", "A signpost with a label above a bar.", "Annotation."),
  flag: g("Flag a bar.", "A flag marker.", "Annotation."),
  icon: g("Place an icon.", "An icon at a point.", "Annotation."),
  emoji: g("Place an emoji.", "An emoji at a point.", "Annotation."),
  "ai-drawing": g("Ask AI to draw for you.", "Would let you click a point and ask a model to draw.", "AI drawings are added from AI Analysis → Multi-AI Consensus instead; this direct tool is not built."),
};

export const CONTROL_GUIDE: Readonly<Record<string, string>> = {
  magnet: "Snaps drawing points to the nearest open, high, low or close.",
  stay: "Keeps the tool active after a drawing, so you can draw several in a row.",
  "zoom-in": "Zooms the time axis in.",
  "zoom-out": "Zooms the time axis out.",
  "box-zoom": "Drag a rectangle to zoom to it; Esc cancels.",
  "reset-zoom": "Returns to the default view.",
  "lock-all": "Locks every drawing so it cannot be moved by accident.",
  "hide-all": "Hides every drawing without deleting it.",
  undo: "Undoes the last drawing change (Ctrl+Z).",
  redo: "Redoes it (Ctrl+Y).",
  delete: "Deletes the selected drawing (Del).",
  "delete-all": "Deletes every drawing on this chart.",
  "object-tree": "Lists every drawing and indicator so you can select, hide or delete it.",
};
