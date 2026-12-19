/** Markdown for the generated signal documents (S.01). */
import { CHART_INDICATOR_BY_ID } from "../../ta/chart-catalog.ts";
import { ADDENDUM_ITEMS, ADDENDUM_STATUSES, CORRECTIVE_PACKAGES, PROGRAMME_INTEGRATION } from "./addendum.ts";
import { NON_DIRECTIONAL_REASONS, SIGNAL_REGISTRY_VERSION, SIGNAL_RULES, distinctMethodCount, isFilteredVariant, signalInventory, type SignalFilters } from "./registry.ts";

const esc = (s: string) => s.replace(/\|/g, "\\|");
const filters = (f?: SignalFilters) =>
  !f ? "—" : [f.trendEma && `trend EMA(${f.trendEma})`, f.volume && `volume ≥ ${f.volume.mult}× SMA(${f.volume.length})`, f.mtf && `higher timeframe ×${f.mtf.factor}`, f.gate && `${f.gate.output} ≥ ${f.gate.min}`].filter(Boolean).join(", ");

export function renderSignalInventoryMarkdown(): string {
  const inv = signalInventory();
  const covered = inv.filter((r) => r.rules.length);
  const nd = inv.filter((r) => !r.rules.length);
  const L: string[] = [];
  L.push("# XChart indicator signal inventory", "");
  L.push("Generated from `lib/xchart-pro/signals/registry.ts` by `scripts/signal-inventory-md.ts` (S.01). Do not edit by hand.", "");
  L.push(`Registry version ${SIGNAL_REGISTRY_VERSION}. **${SIGNAL_RULES.length} signal rules** on **${covered.length} of ${inv.length} chart indicators**; **${distinctMethodCount()} distinct methods** once equivalent rules and filtered variants are excluded. The other ${nd.length} indicators are not directional and have no rule; the reason for each is listed below.`, "");
  L.push("Every rule reads the outputs of the same indicator calculation the chart draws (`lib/ta/chart-catalog.ts`). Signals are confirmed at the close of the signal bar and are available from that close; developing signals on the forming bar are shown only on request and are labelled. A SELL (bearish) signal is a direction, not an instruction to open a short position.", "");
  L.push("## Rules", "");
  L.push("| Rule | Indicator | Template | Bullish | Bearish | Filters | Data | Family | Note |", "|---|---|---|---|---|---|---|---|---|");
  for (const r of SIGNAL_RULES) {
    const note = r.equivalentTo ? `Same signals as \`${r.equivalentTo}\` (not counted)` : isFilteredVariant(r) ? "Filtered variant (not counted)" : "";
    L.push(`| \`${r.id}\` | ${esc(CHART_INDICATOR_BY_ID[r.indicator].name)} | ${r.template.kind} | ${esc(r.bullish)} | ${esc(r.bearish)} | ${esc(filters(r.filters))} | ${r.needs.join(", ")} | ${r.family} | ${note} |`);
  }
  L.push("", "## Indicators without a directional rule", "");
  L.push("| Indicator | Reason |", "|---|---|");
  for (const r of nd) L.push(`| ${esc(r.name)} (\`${r.id}\`) | ${NON_DIRECTIONAL_REASONS[r.nonDirectional!]} |`);
  L.push("", "## Methodology per rule", "");
  for (const r of SIGNAL_RULES) L.push(`- \`${r.id}\` — ${esc(r.methodology)} ${r.confirmation}${r.invalidation ? ` Invalidation: ${r.invalidation}` : ""}`);
  return L.join("\n");
}

export function renderAddendumStatusMarkdown(): string {
  const L: string[] = [];
  L.push("# XPattern AutoDraw, XIndicator Signals and XSignal Consensus: addendum status", "");
  L.push("Generated from `lib/xchart-pro/signals/addendum.ts` by `scripts/signal-inventory-md.ts`. Do not edit by hand.", "");
  L.push("Packages B.01–B.70 are all merged, so every requirement of the addendum is corrective work on a completed package. It is delivered in corrective packages S.01–S.07; the B.01–B.70 numbering is unchanged. Merging, deployment, production migrations and live trading still need owner authorisation; XScript (Phase 4.1Q) stays deferred.", "");
  L.push(`Statuses: ${ADDENDUM_STATUSES.join(", ")}.`, "");
  L.push("## Corrective packages", "", "| Package | Scope | Corrects |", "|---|---|---|");
  for (const p of CORRECTIVE_PACKAGES) L.push(`| ${p.id} | ${esc(p.title)} | ${p.corrects.join(", ")} |`);
  L.push("", "## Requirements", "", "| Addendum item | Requirement | Package | Status | Evidence | Note |", "|---|---|---|---|---|---|");
  for (const i of ADDENDUM_ITEMS) L.push(`| ${i.id} | ${esc(i.title)} | ${i.pkg} | ${i.status} | ${esc(i.evidence)} | ${esc(i.note ?? "")} |`);
  L.push("", "## Master programme integration (section G)", "", "| Package | Area | Corrected by | Evidence |", "|---|---|---|---|");
  for (const g of PROGRAMME_INTEGRATION) L.push(`| ${g.pkg} | ${esc(g.area)} | ${g.by.join(", ")} | ${esc(g.evidence)} |`);
  return L.join("\n");
}
