# XChart PRO — No-code Strategy Builder (B.21)

## 1. What it is, and what it counts as

A form-based editor for the declarative `StrategySpec` the B.19 engine already runs. Users compose entry and exit rules from
price fields, the strategy indicator resolver (47 causal indicator blocks) and numbers, then set a stop, target, trailing
stop, time exit and intraday square-off. The result runs on the chart exactly like a library strategy.

**Counts:** the builder is a tool, not a strategy. User-made strategies are never added to the technical-strategy count
(67 stays 67). No new indicators, detectors or drawing tools.

| Piece | File |
|---|---|
| Builder model (pure): constructors, tree edits, strict shape check, validation, import/export, parameters | `lib/xchart-pro/strategy/builder.ts` |
| Builder UI (dialog) | `components/chart/pro/strategy-builder.tsx` |
| Saved strategies (account or browser) | `components/chart/pro/use-user-strategies.ts` |
| Server store | `lib/xchart-pro/strategy/user-store.ts` |
| API | `app/api/charts/strategies/route.ts` (GET / PUT / DELETE) |
| Migration (not applied to production) | `lib/migrations/011-user-strategies.ts` |
| Tests | `tests/xchart-pro-strategy-builder.test.ts` |

## 2. No code, by construction

- There is no code field. The spec is data, interpreted by the fixed B.03 rule evaluator and the B.19 engine.
- **Strict shape:** every object in a user spec may hold only the keys the contract defines, at every depth (spec,
  parameter definitions, conditions, comparisons, operands, indicator parameters, stop, target, trail). Anything else —
  `code`, `script`, `eval`, `__proto__` — is refused with an error naming the path.
- Strings are bounded (name 80, description 500, origin 200, parameter labels 40); a spec is at most 32,000 bytes.
- Rules keep the B.03 limits: at most 64 nodes and depth 8 per rule; offsets are integers 0–500 (past bars only).
- Indicator ids, outputs and parameters are checked against the resolver; parameter references must exist and their
  values must lie within their declared bounds.
- A static test checks that the builder, store, route and UI contain no `eval`, `Function`, dynamic `import()` or
  `dangerouslySetInnerHTML`.

## 3. Identity and separation from the library

- User strategy ids start with `u-`, so a user strategy can never replace or shadow a library strategy.
- Category is always "User-defined". Copying a library strategy ("Copy and edit") or importing JSON re-homes it under a
  new `u-` id and records where it came from in `origin`.
- A test copies all 66 library strategies through the builder and checks each copy validates and produces exactly the
  same trades as the original on the same bars.

## 4. Editing

- Conditions are trees: "All of" / "Any of" groups holding comparisons or further groups; any node can be negated
  ("not"). Edits are immutable path updates (`replaceAt`, `appendAt`, `removeAt`, `toggleNot`).
- Every number field can instead refer to one of up to 12 named parameters, which can then be changed on the chart
  without editing the rules. Removing a parameter replaces every reference with its default, so rules stay valid.
  Declared but unused parameters are reported as a warning.
- Each rule shows a plain-language description (e.g. "EMA(9) crosses above EMA(21)") and its node count and depth.
- Validation runs on every change with the same checks the server and the engine use; "Save and run" is disabled
  until the strategy is valid.

## 5. Persistence

- **Account:** `GET/PUT/DELETE /api/charts/strategies`, signed-in users only, rate-limited (60/min), body capped. Every
  write is re-validated on the server. A user only ever reads or writes their own rows. At most 50 strategies per user
  (editing an existing one at the limit is allowed). Last writer wins per strategy.
- **Not configured:** until migration 011 is applied the API returns 503, and strategies are kept in this browser only;
  the builder says which store is in use. When the account store becomes available, strategies made in the browser are
  uploaded once.
- Migration 011 has been applied only to local scratch databases in tests, never to production.

## 6. Running

Saved strategies appear under "My strategies" in the strategy picker and run through the same engine: signals at a
bar's close, fills at the next open, forming bar excluded, the same costs, slippage and observed statistics. Results
are historical simulations on the loaded bars, not probabilities or forecasts.

## 7. Limitations

- Fields offered are open, high, low, close and volume; OI, order-flow, Greeks and depth fields need data the chart
  does not have (B.23–B.42).
- Indicator-level stops (`stop.kind = "level"`) can be imported and kept but not created in the form.
- No multi-timeframe conditions (B.67) and no portfolio-level rules.
- Strategy testing beyond the on-chart run (walk-forward, optimisation) is B.22.
