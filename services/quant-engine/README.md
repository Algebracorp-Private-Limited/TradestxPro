# TradestXPro quant engine

The internal Python analytics service, Phase 4.1A.1.2.

- **Not public.** Every route except `GET /v1/health` requires `Authorization: Bearer $QUANT_ENGINE_TOKEN`.
- **Doesn't replace XChart.** XChart's TypeScript indicator engine stays in charge of interactive charts and live updates. This service handles batch scanning, independent validation and heavier analytics.

## Run locally

```bash
cd services/quant-engine
uv sync --frozen
QUANT_ENGINE_TOKEN=dev-token uv run uvicorn app.main:app --port 8090
```

## Checks (the same as CI)

```bash
uv run ruff check . && uv run ruff format --check .
uv run mypy app
uv run pytest -q -p no:logging
uv run python scripts/export_openapi.py --check
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `QUANT_ENGINE_TOKEN` | — | Shared service token. **Required in production**: the app refuses to start without it. |
| `QUANT_ENGINE_ENV` | `development` | `production` turns off `/docs` and enforces the token. |
| `QUANT_ENGINE_MAX_BODY_BYTES` | 8000000 | Largest accepted request body. |
| `QUANT_ENGINE_MAX_SERIES_LEN` | 100000 | Most bars per series. |
| `QUANT_ENGINE_MAX_BATCH` | 500 | Most items per batch request. |
| `QUANT_ENGINE_MAX_BATCH_POINTS` | 2000000 | Max total output values (bars × output series) per batch, checked before calculating (bounds memory) |
| `QUANT_ENGINE_CALC_TIMEOUT_S` | 10 | Wall-clock limit per request's calculation. |
| `QUANT_ENGINE_RATE_PER_MINUTE` | 600 | Requests per minute per `X-Client-Id`, per process. |
| `QUANT_ENGINE_ALLOW_NO_AUTH` | — | `1` disables authentication. **Local tests only.** |

See `docs/project/PYTHON_ANALYTICS_ARCHITECTURE.md` and `docs/project/ANALYTICS_API_REFERENCE.md`.
