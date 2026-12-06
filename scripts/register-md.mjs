// Renders docs/project/MASTER_COMPLETION_REGISTER.md from docs/project/master-completion-register.json.
// The JSON is the source of truth: edit it, then run `node scripts/register-md.mjs`.
import { readFileSync, writeFileSync } from "node:fs";

const src = new URL("../docs/project/master-completion-register.json", import.meta.url);
const out = new URL("../docs/project/MASTER_COMPLETION_REGISTER.md", import.meta.url);
const reg = JSON.parse(readFileSync(src, "utf8"));
const rows = reg.requirements;
const esc = (s) => String(s ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
const list = (a) => (a?.length ? a.map(esc).join("<br>") : "—");
const count = (key) => rows.reduce((m, r) => ((m[r[key]] = (m[r[key]] ?? 0) + 1), m), {});

const lines = [];
lines.push(`# ${reg.title}`, "");
lines.push(`Audit date: ${reg.auditDate}. Baseline: \`${reg.baseline}\`. Generated from \`master-completion-register.json\` by \`scripts/register-md.mjs\`; do not edit by hand.`, "");
lines.push("**Definition of Done.** A requirement is COMPLETED only when every applicable criterion in the Phase 4.1 brief §5 is met with recorded evidence: working user workflow, integration, database, error/empty/unavailable states, authorisation, unit, integration and three-engine browser tests, independent financial validation, measured performance, security, no regressions, documentation, and verified production behaviour where authorised. Code existing, a merged PR, passing unit tests or a READY deployment are not enough on their own.", "");
lines.push("`status` is how far the implementation has got; `finalStatus` is the Definition-of-Done verdict.", "");

lines.push("## Summary", "");
const fs = count("finalStatus");
lines.push("| Final status | Requirements |", "|---|---|");
for (const s of reg.statusVocabulary) if (fs[s]) lines.push(`| ${s} | ${fs[s]} |`);
for (const s of Object.keys(fs)) if (!reg.statusVocabulary.includes(s)) throw new Error(`finalStatus ${s} is not in the status vocabulary`);
lines.push(`| **Total** | **${rows.length}** |`, "");
const ms = count("milestone");
lines.push("| Corrective milestone | Requirements |", "|---|---|");
for (const k of Object.keys(ms).sort()) lines.push(`| ${k} | ${ms[k]} |`);
lines.push("");
const pr = count("priority");
lines.push("| Priority | Requirements |", "|---|---|");
for (const k of Object.keys(pr).sort()) lines.push(`| ${k} | ${pr[k]} |`);
lines.push("", "P0: blocks a core workflow or causes wrong output or wasted spend. P1: required for the Phase 4 definition of done. P2: completeness and verification.", "");

if (rows.every((r) => r.closure)) {
  const c5 = reg.reconciliation?.closure4_1A_5;
  const tally = (f) => rows.reduce((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {});
  const table = (title, t) => {
    lines.push(`| ${title} | Requirements |`, "|---|---|");
    for (const [k, v] of Object.entries(t).sort((a, b) => b[1] - a[1])) lines.push(`| ${esc(k)} | ${v} |`);
    lines.push("");
  };
  lines.push("## Recalculated totals (4.1A.5.1)", "");
  if (c5) lines.push(esc(c5.method), "");
  const moved = tally((r) => `${r.legacyFinalStatus} → ${r.finalStatus}`);
  table("Previous verdict → 5.10 status", moved);
  table("Implementation", tally((r) => r.closure.implementation));
  table("Integration", tally((r) => r.closure.integration));
  table("Financial validation", tally((r) => r.closure.financialValidation));
  table("Deployment", tally((r) => r.closure.deployment));
  table("Production acceptance", tally((r) => (r.closure.productionAcceptance.startsWith("VERIFIED") ? "VERIFIED" : "NOT VERIFIED")));
  lines.push("## Closure record (4.1A.5.1)", "");
  lines.push("| ID | Original requirement | Phase / subphase | Implementation | Integration | Financial validation | Automated testing | Deployment | Production acceptance | Source evidence | Test evidence | PR | SHA | Remaining dependency | Owner action | Final status |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows) {
    const c = r.closure;
    lines.push(`| ${r.id} | ${esc(r.requirement)} | ${esc(r.phase)} / ${esc(r.milestone)} | ${c.implementation} | ${c.integration} | ${c.financialValidation} | ${esc(c.automatedTesting)} | ${c.deployment} | ${esc(c.productionAcceptance)} | ${list(r.sourceFiles)} | ${list(r.existingTests)} | ${esc(c.pr)} | ${esc(c.sha)} | ${esc(c.remainingDependency)} | ${esc(c.ownerAction)} | **${r.finalStatus}** |`);
  }
  lines.push("");
}

if (reg.historicalBaseline) {
  const h = reg.historicalBaseline;
  lines.push("## Historical baseline", "", `The first audit (${h.auditDate}, \`${h.baseline}\`) recorded ${h.total} requirements: ${Object.entries(h.finalStatusCounts).map(([k, v]) => `${v} ${k}`).join(", ")}. Those figures are history, not the current status.`, "");
}
if (reg.reconciliation) {
  const rc = reg.reconciliation;
  lines.push(`## Reconciliation ${rc.milestone} (${rc.date})`, "", esc(rc.method), "", `Pull requests reviewed: ${rc.prsReviewed.join(", ")}.`, "");
  lines.push("| ID | Previous → current | Source evidence | Test evidence | Deployment evidence | Financial validation | Remaining blockers | Owner actions | Revised acceptance |", "|---|---|---|---|---|---|---|---|---|");
  for (const r of rows.filter((x) => x.reconciliation && x.reconciliation.sourceEvidence)) {
    const c = r.reconciliation;
    lines.push(`| ${r.id} | ${c.previousFinalStatus} → ${r.finalStatus} | ${esc(c.sourceEvidence)} | ${esc(c.testEvidence)} | ${esc(c.deploymentEvidence)} | ${esc(c.financialValidationEvidence)} | ${list(c.remainingBlockers)} | ${list(c.ownerActions)} | ${esc(c.revisedAcceptanceCriteria)} |`);
  }
  lines.push("", "Requirements added in this reconciliation (missing from the original register): " + rows.filter((x) => x.reconciliation?.previousFinalStatus?.startsWith("(not")).map((x) => x.id).join(", ") + ".", "");
}

lines.push("## Failed and blocked requirements", "");
lines.push("| ID | Requirement | Final | Blocking dependency / action |", "|---|---|---|---|");
for (const r of rows.filter((x) => x.finalStatus === "FAILED" || x.finalStatus === "BLOCKED")) lines.push(`| ${r.id} | ${esc(r.requirement)} | ${r.finalStatus} | ${esc([...r.blockingDependencies, r.correctiveAction].filter(Boolean).join(" — "))} |`);
lines.push("");

lines.push("## Register", "");
const modules = [...new Set(rows.map((r) => `${r.phase} · ${r.module}`))];
for (const m of modules) {
  lines.push(`### ${m}`, "");
  lines.push("| ID | Requirement | Status | Final | Priority | Milestone | Production verification | Financial validation | Corrective action | Acceptance criteria |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows.filter((x) => `${x.phase} · ${x.module}` === m)) {
    lines.push(`| ${r.id} | ${esc(r.requirement)} | ${r.status} | ${r.finalStatus} | ${r.priority} | ${r.milestone} | ${esc(r.productionVerification)} | ${r.financialValidation} | ${esc(r.correctiveAction) || "—"} | ${esc(r.acceptanceCriteria) || "—"} |`);
  }
  lines.push("");
}

lines.push("## Evidence, sources and tests", "");
lines.push("| ID | Source files | API | Database | External | Existing tests | Missing tests | Evidence | Blocking |", "|---|---|---|---|---|---|---|---|---|");
for (const r of rows) lines.push(`| ${r.id} | ${list(r.sourceFiles)} | ${list(r.apiEndpoints)} | ${list(r.databaseDependencies)} | ${list(r.externalDependencies)} | ${list(r.existingTests)} | ${esc(r.missingTests) || "—"} | ${list(r.evidence)} | ${list(r.blockingDependencies)} |`);
lines.push("");

writeFileSync(out, lines.join("\n"));
console.log(`wrote ${rows.length} requirements`);
