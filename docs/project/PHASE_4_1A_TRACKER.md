# Phase 4.1A final completion programme: implementation tracker

Updated after each package. Statuses use the programme's vocabulary (NOT STARTED, IMPLEMENTED, INTEGRATED, VALIDATED, DEPLOYED, OPERATIONALLY VERIFIED, COMPLETED, BLOCKED, FAILED). Requirement-level detail is in the milestone reports and the master completion register.

| Package | Subphase | Requirement | Status | Files | Tests executed | Result | PR | Commit | Remaining dependency | Owner action |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 (4.1A.2) | 2.1 | Deployment audit | COMPLETED | MILESTONE_4_1A_2_REPORT.md | GitHub API, source review | Not deployed; shadow path had no production callers | #41 | a321302 | — | — |
| 1 | 2.2–2.3 | Cloud Run and deployment configuration | IMPLEMENTED | deploy workflow, QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md | — | Checklist with verified names | #41 | a321302 | Google Cloud project, billing | Run gcp-setup.sh; set GitHub variables; approve deploy |
| 1 | 2.4–2.5 | Production verification and Vercel connectivity | VALIDATED (local) → BLOCKED | lib/quant/verify.ts, admin route, readiness panel | 22 checks vs local engine | 22/22 pass (local) | #41 | a321302 | Deployed engine | Run verification on /admin/readiness |
| 1 | 2.6 | Shadow mode and register | INTEGRATED → BLOCKED | lib/quant/shadow*.ts, migration 008, agent services | tests/quant-shadow.test.ts (12) | pass | #41 | a321302 | Deployed engine; migration 008; 14 days / 10 sessions | Apply migration 008; QUANT_ENGINE_MODE=shadow |
| 1 | 2.7 | Website verification (PR #39 features) | IMPLEMENTED → BLOCKED | — | — | — | #39 | 876eec0 | Deployed engine; connected broker | Check pages after deploy |
| 1 | 2.8 | Primary mode per calculation | NOT STARTED | QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §6 | — | none approved | — | — | Shadow results | Approve per calculation |
| 1 | 2.9 | Monitoring and cost controls | IMPLEMENTED | engine stats, readiness, docs | pytest (stats), node tests (detail) | pass | #41 | a321302 | Deployed engine | Budget alert; optional alert policies |
| 2 (4.1A.3A) | 3.1–3.4 | Indicators to 200+ (202 distinct, both engines) | VALIDATED (CI) → BLOCKED for deployment | native/expansion.ts, formulas_ext.py, MILESTONE_4_1A_3A_REPORT.md | cross-engine compare (13 runs per indicator), xchart-catalog streaming tests, pytest registry | 202/202 match | this PR | see PR | Deployed engine (Package 1) | Review and merge |
| 2 | 3.1–3.4 | Remaining chart patterns (cup and handle, inverted cup, rounding bottom/top, broadening) | VALIDATED (CI) → BLOCKED for deployment | app/patterns/chart.py | tests/test_patterns.py (shape, V rejection, no look-ahead) | pass | this PR | see PR | Deployed engine (Package 1) | Review and merge |
| 3 (4.1A.3B) | 3.5–3.7 | Statistics, econometrics, volatility, regimes | NOT STARTED | — | — | — | — | — | — | — |
| 4 (4.1A.3C) | 3.8–3.11 | Higher-order Greeks, strategy and portfolio optimisation, simulation | NOT STARTED | — | — | — | — | — | — | — |
| 5 (4.1A.4A) | 4.1–4.4 | Routing, caching, performance | NOT STARTED | — | — | — | — | — | — | — |
| 6 (4.1A.4B) | 4.5–4.12 | Application integration, AI acceptance, broker regression | NOT STARTED | — | — | — | — | — | — | Paid AI test budget; broker credentials (owner-operated) |
| 7 (4.1A.5) | 5.1–5.13 | Readiness, validation, security, final testing, closure | NOT STARTED | — | — | — | — | — | Packages 1–6; shadow period | Formal acceptance |
