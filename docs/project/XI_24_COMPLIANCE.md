# XI.24 Regulatory, administration and compliance

## Audit (before building)

| Existing | Finding | Used |
|---|---|---|
| `lib/flags.ts` | Regulatory flags; LIVE_EXECUTION hard-off | Shown on both panels; not changed |
| `users.plan`, `trial_ends_at`, `lib/catalog.ts` PLANS | Plans are labels; there is no billing or entitlement code | New pure `entitlementsFor` maps plans to ordinary features |
| `audit_logs`, `ai_usage`, `broker_connections`, `sessions` | Data for monitoring | Read by `/admin/monitor` |
| `/admin/readiness` | System health | Summarised in the monitor |
| No compliance register existed | — | New |

## New

- `lib/compliance/register.ts` (pure):
  - 22 register items in 7 groups;
  - entry sanitising (verification can never be supplied when recording);
  - status: recorded / verified / expiring (≤ 60 days) / expired;
  - 8 requirement categories with the items each needs and a note;
  - the 9 feature gates;
  - `effectiveGate(id)`, which takes no register, plan or activation input;
  - `requestActivation`;
  - plan entitlements;
  - the 8 enforcement layers.
- `lib/compliance/server.ts`:
  - the register lives in `agent_settings.settings.compliance`, so no migration is needed;
  - functions: record, edit (clears verification), verify (separate step), remove, activation request;
  - everything is audited as `compliance.*`;
  - `adminMonitor()` covers users, subscriptions, usage, AI consumption, brokers, security incidents and the audit log.
- API `GET/POST /api/admin/compliance` (admins only). Verify and activate re-check the password.
- Pages:
  - `/admin/compliance`: gates, requirements by service, register, activation workflow, public algo architecture, enforcement layers.
  - `/admin/monitor`
- Nav and admin hub entries, browser paths.

## Rules enforced in code and tests

- Entering or verifying certification or registration information does not unlock anything. An activation request with every prerequisite verified is only *recorded*; the gate changes only through a reviewed release.
- NISM certification never satisfies a SEBI registration item.
- Expired items do not count.
- Plans change ordinary features only (indicators, layouts, screeners, Strategy Lab, XScript, AI report level, portfolio risk, paper). No plan has a field for any owner-only or regulated feature. An expired trial falls back to Essential; an unknown plan gets trial features.
- Authorisation is enforced at the frontend, backend, API, database, background worker, notification service, chat and broker integration. Each layer is tested.

## Limitations

- There are no payments: plan changes are made on the account. The entitlement map is not yet enforced in every module (chart indicator limits and similar); it is the single source to wire in when billing arrives.
- Requirement notes are a checklist to verify with a qualified adviser and against current SEBI, exchange, RBI and FIU-IND rules before any activation. They are not legal advice.
- Audit entries written outside a request (scripts) are skipped by `audit()`.
