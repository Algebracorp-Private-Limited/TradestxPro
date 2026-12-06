// Typed client for the Python quant engine (services/quant-engine). Request types are generated from the
// engine's OpenAPI contract (lib/quant/types.gen.ts); response shapes the contract leaves open are typed
// here from the engine's documented output (docs/project/ANALYTICS_API_REFERENCE.md).
//
// Server-side only: it carries the service token. Never import it into a client component.

import type {
  ArimaRequest, AutocorrelationRequest, BatchRequest, BatchResponse, CalculateRequest, CalculateResponse, CandlestickRequest,
  ChangePointRequest, ChartPatternRequest, DecomposeRequest, EngleGrangerRequest, EtsRequest, EwmaRequest, FactorModelRequest,
  FuturesRequest, GarchRequest, HalfLifeRequest, JohansenRequest, MarketModelRequest, OptionsRequest, PayoffRequest,
  RealizedRequest, RegressionRequest, ReturnsRequest, RollingRegressionRequest, StationarityRequest, StatisticalRegimeRequest,
  SurfaceRequest, VarRequest, VolatilityModelRequest, VolatilityModelsRequest, VolRegimeRequest,
  PositionsRequest, ScenarioRequest, StrategyOptimizeRequest, CovarianceRequest, PortfolioOptimizeRequest,
  SimulatePortfolioRequest, SimulateStrategyRequest,
} from "./types.gen.ts";

export type QuantConfig = { baseUrl: string; token: string; timeoutMs: number; clientId: string; fetch?: typeof fetch };

/** HTTPS, or plain HTTP only when the parsed hostname is exactly this machine (no prefix match:
 *  http://localhost.example.com is a remote host and would receive the token without TLS). */
function secureEnough(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

/** Reads QUANT_ENGINE_URL / QUANT_ENGINE_TOKEN / QUANT_ENGINE_TIMEOUT_MS. null when the engine is not configured. */
export function quantConfigFromEnv(env: Record<string, string | undefined> = process.env): QuantConfig | null {
  const baseUrl = env.QUANT_ENGINE_URL?.trim();
  const token = env.QUANT_ENGINE_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  if (!secureEnough(baseUrl)) return null; // TLS except on this machine
  const t = Number(env.QUANT_ENGINE_TIMEOUT_MS);
  return { baseUrl: baseUrl.replace(/\/+$/, ""), token, timeoutMs: Number.isFinite(t) && t > 0 ? Math.min(t, 30_000) : 8_000, clientId: "tradestxpro-web" };
}

export class QuantError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  constructor(status: number, code: string, message: string, requestId: string | null) {
    super(message);
    this.name = "QuantError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
  /** Worth retrying elsewhere (fallback): timeouts, network errors, rate limits and server errors. */
  get transient() {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export type Provenance = { engine: string; engineVersion: string; library?: Record<string, string>; requestId: string | null; [k: string]: unknown };
export type GreeksOut = { delta: number; gamma: number; theta: number; vega: number; rho: number; vanna: number; volga: number; charm: number; speed: number; zomma: number; color: number; veta: number };
export type OptionResult = { input: Record<string, unknown>; sigma?: number; impliedVol?: number | null; price?: number; greeks?: GreeksOut; bounds?: [number, number]; note?: string; error?: string };
export type OptionsPriceResponse = { results: OptionResult[]; conventions: string; provenance: Provenance };
/** /v1/readiness. `deployment` and `stats` come from engines built after 4.1A.2 (absent on older ones). */
export type EngineReadiness = {
  status: string; engine: string; engineVersion: string; libraries: Record<string, string>; indicators: number; limits: Record<string, number>;
  deployment?: { service: string | null; revision: string | null; commit: string | null; python: string };
  stats?: { scope: string; startedAt: string; uptimeS: number; requests: number; calculations: number; calculationFailures: number; authFailures: number; rateLimited: number; lastSuccessfulCalculation: string | null; lastFailedCalculation: string | null; latencyMs: { samples: number; p50: number | null; p95: number | null; p99: number | null } };
};
export type Result<T> = { result: T; provenance: Provenance; disclaimer?: string };

let lastRevision: string | null = null;
/** The Cloud Run revision of the engine that last answered in this process (from its x-quant-revision header). */
export const lastEngineRevision = () => lastRevision;

export class QuantClient {
  private readonly cfg: QuantConfig;
  private revisionSink?: (revision: string | null) => void;
  constructor(cfg: QuantConfig) {
    this.cfg = cfg;
  }

  /**
   * A view of this client that reports, to `sink`, the revision of each engine response it receives
   * (null when the response carried none). Concurrent calls each see their own response's revision,
   * unlike the process-wide lastEngineRevision.
   */
  withRevisionSink(sink: (revision: string | null) => void): QuantClient {
    const c = Object.create(this) as QuantClient;
    c.revisionSink = sink;
    return c;
  }

  async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const requestId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const f = this.cfg.fetch ?? fetch;
    let res: Response;
    try {
      res = await f(`${this.cfg.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.cfg.token}`, "Content-Type": "application/json", "X-Request-ID": requestId, "X-Client-Id": this.cfg.clientId },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      const timeout = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
      throw new QuantError(timeout ? 408 : 0, timeout ? "timeout" : "network", timeout ? `quant engine did not answer within ${this.cfg.timeoutMs} ms` : `quant engine unreachable: ${(e as Error).message}`, requestId);
    }
    const revision = res.headers?.get?.("x-quant-revision") ?? null;
    if (revision) lastRevision = revision;
    this.revisionSink?.(revision);
    const data = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string }; requestId?: string }) | null;
    if (!res.ok) {
      throw new QuantError(res.status, data?.error?.code ?? "http_error", data?.error?.message ?? `quant engine HTTP ${res.status}`, data?.requestId ?? requestId);
    }
    if (data === null) throw new QuantError(502, "bad_response", "quant engine returned no JSON", requestId);
    return data;
  }

  health() { return this.request<{ status: string }>("GET", "/v1/health"); }
  readiness() { return this.request<EngineReadiness>("GET", "/v1/readiness"); }
  indicators() { return this.request<{ count: number; byCategory: Record<string, number>; byValidation: Record<string, number>; indicators: Record<string, unknown>[] }>("GET", "/v1/indicators"); }
  calculate(body: CalculateRequest) { return this.request<CalculateResponse>("POST", "/v1/indicators/calculate", body); }
  batch(body: BatchRequest) { return this.request<BatchResponse>("POST", "/v1/indicators/batch", body); }
  candlestick(body: CandlestickRequest) { return this.request<Result<Record<string, unknown>>>("POST", "/v1/patterns/candlestick", body); }
  chartPatterns(body: ChartPatternRequest) { return this.request<Result<{ detections: Record<string, unknown>[]; counts: Record<string, number>; swings: unknown[]; method: Record<string, unknown> }>>("POST", "/v1/patterns/chart", body); }
  optionsPrice(body: OptionsRequest) { return this.request<OptionsPriceResponse>("POST", "/v1/options/price", body); }
  payoff(body: PayoffRequest) { return this.request<Result<Record<string, unknown>>>("POST", "/v1/options/payoff", body); }
  surface(body: SurfaceRequest) { return this.request<Result<Record<string, unknown>>>("POST", "/v1/options/surface", body); }
  futures(body: FuturesRequest) { return this.request<Result<Record<string, unknown>>>("POST", "/v1/futures/analytics", body); }
  garch(body: GarchRequest) { return this.request<Result<Record<string, unknown>>>("POST", "/v1/volatility/garch", body); }
  valueAtRisk(body: VarRequest) { return this.request<Result<Record<string, unknown>>>("POST", "/v1/risk/var", body); }

  // Statistics, econometrics, volatility models and regime evidence (Phase 4.1A.3B). Results are open
  // records documented in ANALYTICS_API_REFERENCE.md; every one carries its sample size and limitations.
  private stat<T extends object>(path: string, body: T) { return this.request<Result<Record<string, unknown>>>("POST", path, body); }
  stationarity(body: StationarityRequest) { return this.stat("/v1/stats/stationarity", body); }
  engleGranger(body: EngleGrangerRequest) { return this.stat("/v1/stats/cointegration/engle-granger", body); }
  johansen(body: JohansenRequest) { return this.stat("/v1/stats/cointegration/johansen", body); }
  halfLife(body: HalfLifeRequest) { return this.stat("/v1/stats/half-life", body); }
  regression(body: RegressionRequest) { return this.stat("/v1/stats/regression", body); }
  rollingRegression(body: RollingRegressionRequest) { return this.stat("/v1/stats/regression/rolling", body); }
  marketModel(body: MarketModelRequest) { return this.stat("/v1/stats/market-model", body); }
  factorModel(body: FactorModelRequest) { return this.stat("/v1/stats/factor-model", body); }
  autocorrelation(body: AutocorrelationRequest) { return this.stat("/v1/stats/autocorrelation", body); }
  arima(body: ArimaRequest) { return this.stat("/v1/stats/arima", body); }
  ets(body: EtsRequest) { return this.stat("/v1/stats/ets", body); }
  decompose(body: DecomposeRequest) { return this.stat("/v1/stats/decompose", body); }
  volatilityModels(body: VolatilityModelsRequest) { return this.stat("/v1/volatility/models", body); }
  volatilityModel(body: VolatilityModelRequest) { return this.stat("/v1/volatility/model", body); }
  ewma(body: EwmaRequest) { return this.stat("/v1/volatility/ewma", body); }
  volatilityClustering(body: ReturnsRequest) { return this.stat("/v1/volatility/clustering", body); }
  realizedVolatility(body: RealizedRequest) { return this.stat("/v1/volatility/realized", body); }
  volatilityRegime(body: VolRegimeRequest) { return this.stat("/v1/volatility/regime", body); }
  statisticalRegime(body: StatisticalRegimeRequest) { return this.stat("/v1/regime/statistical", body); }
  changePoints(body: ChangePointRequest) { return this.stat("/v1/regime/change-points", body); }

  // Higher-order Greeks and positions, scenarios, strategy and portfolio optimisation, Monte Carlo (Phase 4.1A.3C).
  // Strategy results are never marked executable; simulation results carry `simulated: true`, the seed and
  // standard errors. Shapes are documented in ANALYTICS_API_REFERENCE.md.
  optionPositions(body: PositionsRequest) { return this.stat("/v1/options/positions", body); }
  optionScenarios(body: ScenarioRequest) { return this.stat("/v1/options/scenarios", body); }
  optimizeStrategy(body: StrategyOptimizeRequest) { return this.stat("/v1/strategy/optimize", body); }
  covariance(body: CovarianceRequest) { return this.stat("/v1/portfolio/covariance", body); }
  optimizePortfolio(body: PortfolioOptimizeRequest) { return this.stat("/v1/portfolio/optimize", body); }
  simulatePortfolio(body: SimulatePortfolioRequest) { return this.stat("/v1/simulation/portfolio", body); }
  simulateStrategy(body: SimulateStrategyRequest) { return this.stat("/v1/simulation/strategy", body); }
}
