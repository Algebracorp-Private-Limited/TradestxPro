# Python analytics architecture (Phase 4.1A.1)

Status: package 4.1A.1.2 delivers the foundation. Later packages extend it, as marked below.

## 1. Role

| Concern | Engine |
|---|---|
| Interactive chart indicators, real-time incremental updates, drawing tools, chart rendering | **TypeScript (XChart)**, unchanged. No Python request is made per tick or cursor move. |
| Batch scanning of large universes, independent validation, statistics, advanced volatility, derivatives pricing, optimisation, portfolio risk, backtesting | **Python quant engine** (`services/quant-engine`) |
| External reference data | Only where justified (evaluated in 4.1A.1.5) |

## 2. Service layout

```
services/quant-engine/
  app/main.py           FastAPI app factory: request-id envelope, body-size limit, error classification
  app/api/v1.py         versioned routes (/v1/...)
  app/api/stats.py      statistics, volatility-model and regime routes (/v1/stats, /v1/volatility, /v1/regime; 4.1A.3B)
  app/api/deps.py       authentication + rate limit dependency
  app/core/config.py    environment configuration (limits, token)
  app/core/security.py  constant-time bearer check, per-client token bucket
  app/core/runtime.py   calculations in a worker thread with a timeout
  app/core/errors.py    classified errors (400/401/404/413/422/429/504/500)
  app/core/logging.py   JSON log lines with the request id
  app/indicators/       registry (metadata) + calculation service
  app/stats/            statistics and econometrics on statsmodels, volatility models on arch, regime evidence (4.1A.3B);
                        the libraries are imported inside functions so start-up is unchanged
  app/schemas/          Pydantic request/response models (the versioned contract)
  tests/                pytest: service behaviour and independent NumPy references
  scripts/export_openapi.py   writes or checks docs/project/quant-engine-openapi.json
  Dockerfile, pyproject.toml, uv.lock, .python-version (3.12)
```

These directories are added by later packages:
- `patterns/`, `statistics/` and `validation/` (4.1A.1.3)
- `options/`, `futures/`, `volatility/` and `risk/` (4.1A.1.4)
- `scanning/` and `providers/` (4.1A.1.5)
- `monitoring/` (4.1A.1.6)

## 3. Security controls (implemented)

- **Authentication:**
  - shared service token, compared in constant time (`hmac.compare_digest`)
  - fails closed when no token is configured
  - refuses to start in production without one
- **Rate limiting:** token bucket per `X-Client-Id`, per process.
- **Input limits:**
  - body size; a POST without `Content-Length` is rejected with 411
  - series length and batch size
  - parameter ranges
  - strictly increasing time
  - equal column lengths
  - no infinite values; high must be ≥ low
  - prices (open, high, low, close, benchmark) must be positive and volume non-negative; use `null` for a missing bar. The TypeScript router enforces the same rule, so both engines refuse the same requests.
- **Timeouts:** calculations run in a worker thread with a wall-clock timeout (504). Python threads can't be killed, so the input limits are what bound the residual work. In containers, set `--memory` and `--cpus` (the CI container job runs with 512 MB and 1 CPU).
- **Error sanitisation:** unexpected exceptions return a generic 500 with the request id. The exception message isn't logged either, because it can contain input data.
- **No code execution:** no user-supplied code is ever executed; indicators come only from the registry.
- **Container:** runs as a non-root user, with a health check.
- **Dependency audit:** pip-audit in CI fails on any known vulnerability.

## 4. Deployment options

Measured runtime size: about **211 MB** installed (about 60 MB zipped) for numpy, scipy, TA-Lib, FastAPI, pydantic and uvicorn.

| Option | Fits? | Cost | Notes |
|---|---|---|---|
| A. Separate Vercel project (Python runtime), root `services/quant-engine` | Yes. Vercel's documented limit for Python functions is 500 MB uncompressed. 4.1A.1.3–4 add statsmodels, arch and QuantLib, so the size must be re-measured. | No new service. Vercel's terms restrict the Hobby plan to non-commercial use, so a commercial launch needs Pro (listed at USD 20 per member per month; verify current pricing). | Serverless means cold starts and per-request limits; the per-process rate limiter isn't shared. |
| B. Container (the `Dockerfile`) on a managed container platform | Yes | Free tiers exist on some platforms; otherwise roughly USD 5–30 per month for 0.5–1 vCPU and 512 MB–1 GB, depending on vendor and region. **Get a quote; nothing has been provisioned.** | Persistent process; better for large scans and long computations. |
| C. Run inside the Next.js functions | No | — | Not practical. |

**Recommendation:**
- Start with option A for private testing; no paid change is needed while the site stays private.
- Move to B when large-universe scans or backtests need longer CPU time than serverless allows.
- Either way, the owner must create the deployment and set `QUANT_ENGINE_TOKEN` in both apps.

## 5. Calculation routing (4.1A.1.5)

A router in the Next.js app will choose the engine for each calculation:
- the TypeScript engine for interactive and per-chart work;
- the Python engine for batch work and validation;
- reference APIs only when justified.

The choice weighs latency need, engine availability, validation status, entitlement and cost. When an engine is unavailable, the router returns an explicit "unavailable" result, never stale or invented numbers.
