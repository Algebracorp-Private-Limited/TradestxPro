# Security assessment: Phase 4.1A.1 additions (4.1A.1.6)

**Scope.** This assessment covers what Phase 4.1A.1 added:
- the Python quant engine;
- its TypeScript client and calculation router;
- the Options Agent's conviction ideas;
- the readiness checks;
- the dependency upgrades.

The site-wide items (SEC-001 to SEC-004, SEC-007) stay scheduled for 4.1M. This document doesn't re-assess them.

**Method:** reading the code, automated tests, dependency audits (npm and pip-audit), and the browser tests. The assessment was done on 2026-12-02 on the branch. It is not a penetration test, and production was not tested.

## 1. Threat model

| Asset | Threat | Where it could happen |
|---|---|---|
| The engine's service token | Disclosure lets anyone use the engine's compute | Client bundle, logs, repository |
| Engine compute | Denial of service through very large or slow requests | Public engine endpoint |
| Engine correctness | Wrong numbers reaching users | Engine fault, version drift, network failure |
| Admin-only actionable output (buy/sell ideas) | Shown to people who must not see it, or shown while regulation flags are off | Agent pages, Telegram |
| Dependencies | Known vulnerabilities in npm and PyPI packages | Lockfiles |

## 2. Controls in place (with evidence)

| Control | Evidence |
|---|---|
| **Token auth.** Every `/v1` calculation route needs `Authorization: Bearer`, compared in constant time (`hmac.compare_digest`). In production the engine **refuses to start** without a token. | `app/core/security.py`, `app/main.py`; engine tests; CI contract test |
| **Live check that the engine refuses unauthenticated requests.** The readiness dashboard sends a request without the token and turns red if it succeeds. | `lib/readiness-quant.ts`; `tests/readiness-quant.test.ts` |
| **The token never reaches the browser.** It is read only on the server (`quantConfigFromEnv`); there is no `NEXT_PUBLIC_` variable; no client component imports `lib/quant`. | Code search on this branch |
| **HTTPS required** for the engine URL. The URL is parsed; plain HTTP is allowed only when the hostname is exactly `localhost`, `127.0.0.1` or `[::1]`, and URLs with embedded credentials are refused. Client timeout capped at 30 s. | `lib/quant/client.ts`; `tests/quant-router.test.ts` |
| **Per-client rate limit**: token bucket, 600 requests a minute by default. | `app/core/security.py` |
| **Size limits.** Body 8 MB; series 100,000 bars; batch 500 items and 2,000,000 output points; rolling work done in chunks. | `app/core/config.py`; tests |
| **Calculation timeout** of 10 s. **Uvicorn**: concurrency limit 64, keep-alive 5 s, no server header. **Container** runs as a non-root user and has a health check. | `app/core/runtime.py`, `Dockerfile` |
| **API docs disabled in production** (`docs_url=None`). | `app/main.py` |
| **Errors are contained.** A circuit breaker opens after 3 failures, for 60 s. TypeScript is the fallback. Engine-only analytics report unavailable instead of inventing values. Shadow mode compares results and logs disagreements. | `lib/quant/router.ts`; `tests/quant-router.test.ts` |
| **Actionable output stays behind flags.** Conviction ideas are generated only inside the admin-only Options Agent, which honours `ACTIONABLE_RECOMMENDATIONS`. There is no order execution. | `lib/agent/http.ts`, `lib/agent/service.ts`; PR #31 |
| **Signed-out visitors are redirected to `/login`** from `/agent`, `/admin/readiness`, `/markets` and `/ai-intelligence/equity`, and see no protected content. | `tests/app-browser.test.ts` (CI, Chromium, Firefox and WebKit) |
| **Dependency audits in CI.**<br>• pip-audit `--strict` on the engine's locked requirements (already in place).<br>• New: `npm audit --audit-level=high` in the `quality` job. | `.github/workflows/quant-engine-ci.yml`, `.github/workflows/xchart-ci.yml` |

## 3. Findings

| # | Severity | Finding | Status |
|---|---|---|---|
| F1 | **Critical** | **Next.js 16.1.6 had known advisories, including one rated critical** (HTTP request smuggling and others in that range). These are framework issues on the production path; there's no evidence they were exploited. | **Fixed on this branch:** the lockfile moves to Next 16.4.6. `next build`, 359 unit tests and the browser tests pass. **The fix reaches production only after merge and deploy.** |
| F2 | High | **postcss and sharp** (production dependencies) had high-severity advisories. | **Fixed on this branch:** postcss 8.5.23, sharp 0.35.6. |
| F3 | Moderate/low | **Development-only advisories**: cross-spawn, minimatch, typescript-eslint dependencies. | **Fixed on this branch.** `npm audit` reports 0 vulnerabilities. |
| F4 | Medium | **There was no npm dependency scan in CI** (SEC-005). | **Fixed on this branch:** the `quality` job fails on high or critical advisories. |
| F5 | Low | **A timed-out engine calculation keeps running** until it finishes, because Python threads can't be killed. Repeated slow requests could therefore hold a worker. | **Mitigated, not removed.** The size limits bound the worst case (largest measured calculations take under a second), and the rate limit and concurrency limit apply. On the host, also set a request timeout and a CPU and memory limit (`INFRASTRUCTURE_COST_MODEL.md`). |
| F6 | Low | **Rate limits are per process.** With 2 workers and several instances, the effective limit multiplies. | **Accepted for service-to-service use:** the token is the main control. Revisit if the engine is ever exposed beyond the app. |
| F8 | Medium | **The localhost exception matched a prefix**, so `http://localhost.example.com` (a remote host) passed, and the token would have been sent without TLS. Found in code review. | **Fixed** (hostname parsed and compared exactly; test added). The engine was never configured, so no token was exposed. |
| F7 | Info | **The engine isn't deployed**, so none of these controls has been observed in production. | Owner decision (cost model). After deploy, the readiness dashboard checks authentication and latency on every view. |

No secrets were added to the repository, logs or documents. The engine token is generated and stored by the owner on the host (Secret Manager or equivalent) and in Vercel's environment variables.

## 4. What remains for the owner
1. Approve the merge of the dependency upgrade. After deploy, confirm the site works (the readiness dashboard and a quick check of the main pages).
2. If the engine is hosted, generate a long random token, store it on both sides, set a request timeout on the platform, and watch the readiness check that unauthenticated requests are refused.
3. Site-wide security (authentication review, CSP inline scripts, shared rate limiting, retention) remains in 4.1M.
