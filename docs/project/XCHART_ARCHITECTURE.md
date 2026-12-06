# XChart PRO — Architecture (B.01 target; implemented incrementally in B.02–B.07)

## 1. Principles

1. **One engine per concern.** One rendering engine (`components/chart/engine.ts` + SDK `create-chart.ts`), one
   drawing engine (SDK `DrawingManager`), one market-data gateway (`lib/intelligence/market-data`, broker
   adapters), one backtester (`lib/intelligence/backtest`), one pricing engine (options/quant router). New modules
   extend these; none is duplicated per product brand.
2. **Logical coordinates only.** Anchors are (time | logical index, price, pane, scale); pixels are derived at
   render time.
3. **Provenance everywhere.** Every analytical object carries provider, instrument, exchange time, receipt time,
   quality, freshness, entitlement, observed/modelled flag, calculation version and missing-data flags.
4. **Declarative, validated objects.** Drawings, overlays, patterns, strategies, AI actions and snapshots are
   typed JSON validated by schema; no user/AI code is executed.
5. **Explicit unavailability.** Missing data → `unavailable` with the missing inputs and the blocking package.

## 2. Module identities (Section 2 of the brief)

Integrated capabilities within `/charts` — no new routes merely for branding.

| Group | Modules | Home in code (planned/actual) |
|---|---|---|
| Technical | XIndicators, XStrategy, XPattern, XDraw, XPattern Builder | `lib/ta`, `lib/xchart-sdk/indicators`, `lib/intelligence/strategy`, quant-engine patterns, `lib/xchart-sdk/drawings`, `lib/xchart-pro/analytics` |
| Microstructure | XVolume, XInterest, XFlow, XLiquidity, XTape, XTrade Intelligence | `lib/xchart-pro/contracts/market-data.ts` (B.03 contracts); engines B.23–B.41 |
| Original studies | XFrame, XReversal, XMarket Radar, XVolume Tracker, XFlow Momentum, XSmart Zones, XEffort | overlay contract `lib/xchart-pro/contracts/overlay.ts`; engines B.52–B.58 |
| Derivatives | XGamma Chain / Prime / Institutional | `lib/xchart-pro/contracts/xgamma.ts`; engines B.42–B.44, B.62–B.64; OptionVision |
| Research | XForecast, XStrategy Builder, XBacktest, XOptimizer, XReplay PRO, XScript | existing backtest/xscript + B.21–B.27 |
| Risk & productivity | XRisk, XPortfolio Risk, XPaper Trading, XFreeze, XTemplates, XTrade Sync (future, disabled) | risk/paper engines; `contracts/snapshot.ts` |
| AI | XChart AI, Multi-AI Consensus, AI Smart Drawings, AI Research Reports | `contracts/ai-drawing.ts`; 4.1G-O consensus |

## 3. Layers (B.03.3)

Eighteen ordered layers: base price · chart types · indicators · manual drawings · automatic drawings · candlestick
patterns · chart patterns · strategy signals · volume profiles · OI profiles · footprint cells · order-flow events ·
liquidity heatmaps · gamma overlays · statistical forecasts · risk/position overlays · AI annotations · frozen
snapshots. Each layer: order, visibility, opacity, clipping to its pane, and an *origin* class
(observed / manual / model / AI / frozen) rendered distinctly.

## 4. Drawing registry and instance schema (B.03.1)

Definition: id, name, category, icon, anchors, coordinate system, geometry, render, hit test, editing behaviour,
serialisation schema, default style, supported scales, required data capabilities, alert capabilities, version,
implementation status. Instance (schema v2): id, tool, owner, exchange, instrument id, symbol, expiry/strike,
chart id, pane id, anchors (time/logical + price), style, visibility, lock, z-order, group, timeframe visibility,
created/modified timestamps, schema version. v1 SDK drawings and legacy /charts drawings migrate losslessly.

## 5. Rendering technology

Canvas 2D remains (benchmarked in `docs/xchart/performance.md`: SDK renders 100k bars within budget; workers
already used for indicators). WebGL is **not** introduced in B.01–B.07; it will be evaluated in B.40 (heatmaps)
against measured Canvas workloads.

## 6. Analytics placement

Drawing geometry and small statistics (regression, quantile regression on ≤ a few thousand points, ATR, VWAP,
swing pivots) run in TypeScript next to the drawing engine for interactivity, with reference-implementation tests.
Heavy research statistics stay in the Python engine (4.1A router). Analytical generators return drawing specs plus
an overlay record; they never mutate charts directly.

## 7. Security and regulatory

Feature flags (`lib/flags.ts`: `ACTIONABLE_RECOMMENDATIONS`, `PERSONALIZED_RECOMMENDATIONS`) are preserved; drawing
and analytical tools are research illustrations, not recommendations. Imports are schema-validated and size-bounded;
ownership is enforced on server persistence when introduced (B.16).

## B.03 — Universal drawing and analytical architecture (implemented)

| Area | Module | Notes |
|---|---|---|
| Single drawing engine | `lib/xchart-sdk/drawings/manager.ts` (existing, reused) | /charts now renders and edits drawings with the SDK DrawingManager via `lib/xchart-pro/drawing-host.ts` + `components/chart/pro/use-chart-drawings.ts`. The legacy 5-tool /charts drawing path is no longer used for drawings (its saved drawings are migrated). No second engine was created. |
| Registry (B.03.1) | `lib/xchart-pro/registry.ts` | One definition per engine tool (27): name, category, icon, anchors, coordinate system, geometry, editing, serialization (v2), default style, style keys, scale semantics, supported scales, data requirements, alert capabilities, version, render/hit-test. Load-time check that every engine tool has metadata and vice versa. |
| Primitives (B.03.2) | `lib/xchart-pro/primitives.ts` | 24 declarative primitives (time/price coordinates) with validation, Canvas render and hit-test. Observed-data primitives (histogram/heatmap cells, trade markers, profile bars) require provenance. |
| Layers (B.03.3) | `lib/xchart-pro/layers.ts` | 18 ordered layers with origin (observed/manual/model/ai/frozen), visibility, opacity, pane clipping; origins carry distinct dash + label prefix. |
| Interaction (B.03.4) | SDK manager + hook | Create, preview, select, anchor edit, drag, undo/redo (100 steps), keyboard (Esc, Del, Ctrl+Z/Y, Ctrl+D, Shift+L), mouse/touch (pointer events), magnet (Ctrl bypass), stay-in-drawing, lock/hide all (single undo step), object tree, properties. Locked drawings refuse drag/delete; hidden drawings are not hit-tested. Pan/zoom/pane resize/high-DPI are the engine's. |
| Coordinates (B.03.5) | `lib/xchart-pro/time-axis.ts` | Anchors are UTC times + prices (never pixels); fractional bar index with median-step extrapolation (same as the SDK store). Scale semantics per tool; `unsupportedScale()` flags screen-space constructions on log/percent scales. |
| Market data (B.03.6) | `contracts/market-data.ts`, `contracts/provenance.ts` | Typed OHLCV/trade/quote/depth/order/OI/chain/Greeks/IV/basis/VAP/classified-volume/session contracts. Verified capabilities: OHLCV, volume, OI only. Missing data → explicit `unavailable(missing, blocker, reason)`. |
| Footprint readiness (B.03.7) | primitives + layers | Canvas 2D retained (no WebGL/Worker introduced without a measured need; benchmarks run at the B.07 milestone). |
| Overlay contract (B.03.8) | `contracts/overlay.ts` | Lifecycle FORMING→CONFIRMED→TESTED→WEAKENED→INVALIDATED/EXPIRED with legal transitions only and time order; strength 0–100 is a documented score, never a probability. |
| XGamma (B.03.9) | `contracts/xgamma.ts` | Units, sign assumption, model inputs, provenance; dealer-positioning and bullish/bearish labels refused unless source is verified-participant. |
| Patterns/strategies (B.03.10) | `contracts/rules.ts` | Declarative rules (≤64 nodes, depth 8, past-bar offsets only); evaluation uses data ≤ t and returns unavailable when a capability is missing. |
| XFreeze (B.03.11) | `contracts/snapshot.ts` | Snapshot references data by checksum (FNV-1a) and range; permanently frozen. |
| Persistence (B.03.12) | `lib/xchart-pro/instance.ts` | DrawingInstance schemaVersion 2 (owner, instrument, chart, pane, anchors, style, visibility, lock, layer order, group, timeframe visibility, timestamps). Legacy v0 `{kind,a,b}` and v1 SDK data migrate; safe import (1 MB, 500 drawings, schema validation, ownership rewritten to the importer, id de-duplication). Local storage only; server sync is B.16/B.67. No database migration. |
| AI drawings (B.03.13) | `contracts/ai-drawing.ts` | 12 declarative actions; evidence required; code-like content refused; evidence after the last bar refused; depth/chain-dependent actions unavailable until verified data exists. |
