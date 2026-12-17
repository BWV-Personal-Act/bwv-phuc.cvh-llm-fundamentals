import { withRetry, type RetryOptions } from "../../utils/retry.ts";
import type { Logger } from "../../utils/logger.ts";
import type { EmbeddingProvider, EmbeddingStats } from "./embedding.provider.ts";

const VOYAGE_URL = "https://api.voyageai.com/v1/embeddings";

// USD per 1M tokens (docs.voyageai.com/docs/pricing, Dec 2026). Ignores the 200M free tokens.
const PRICE_PER_MILLION: Record<string, number> = {
  "voyage-4-lite": 0.02,
  "voyage-4": 0.06,
  "voyage-4-large": 0.12,
};

interface VoyageResponse {
  data: { embedding: number[]; index: number }[];
  model: string;
  usage: { total_tokens: number };
}

type InputType = "document" | "query";

export class VoyageApiError extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(`Voyage API HTTP ${status}: ${detail}`);
  }
}

// No HTTP status = network error or timeout, also worth retrying. 400/401/403 never succeed unchanged.
const isRetryable = (e: any) => e.status === undefined || e.status === 429 || e.status >= 500;

function toUserMessage(e: any) {
  if (e.status === 400) return `Invalid embedding request (HTTP 400): ${e.detail}`;
  if (e.status === 401) return "Invalid or missing VOYAGE_API_KEY (HTTP 401).";
  if (e.status === 403) return "Voyage refused this IP address (HTTP 403).";
  // detail says why, e.g. "no payment method: reduced limits of 3 RPM".
  if (e.status === 429) return `Voyage rate limit exceeded (HTTP 429): ${e.detail}`;
  if (e.status >= 500) return `Voyage service unavailable (HTTP ${e.status}). Please try again later.`;
  if (e.name === "TimeoutError") return "Embedding request timed out.";
  return `Embedding request failed: ${e.message}`;
}

export interface VoyageEmbeddingOptions {
  apiKey: string | undefined;
  logger: Logger;
  model?: string;
  dimensions?: number;
  batchSize?: number;
  timeoutMs?: number;
  retry?: RetryOptions;
  fetchFn?: typeof fetch;
}

export class VoyageEmbeddingService implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  private readonly apiKey: string;
  private readonly logger: Logger;
  private readonly batchSize: number;
  private readonly timeoutMs: number;
  private readonly retry: RetryOptions;
  private readonly fetchFn: typeof fetch;
  private stats: EmbeddingStats = { requests: 0, totalTokens: 0, estimatedCost: 0 };

  constructor({
    apiKey,
    logger,
    model = "voyage-4-lite",
    dimensions = 1024,
    // shortcut: batches by count only (API max 1000 inputs); assumes chunks are short.
    // Pack by token count if chunks grow (limit per request: 1M lite / 320K voyage-4 / 120K large).
    batchSize = 128,
    timeoutMs = 30_000,
    retry = {},
    fetchFn = fetch,
  }: VoyageEmbeddingOptions) {
    if (!apiKey) throw new Error("VOYAGE_API_KEY is not set");
    if (batchSize < 1 || batchSize > 1000) throw new Error("batchSize must be between 1 and 1000");
    this.apiKey = apiKey;
    this.logger = logger;
    this.model = model;
    this.dimensions = dimensions;
    this.batchSize = batchSize;
    this.timeoutMs = timeoutMs;
    this.retry = retry;
    this.fetchFn = fetchFn;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      vectors.push(...(await this.embed(texts.slice(i, i + this.batchSize), "document")));
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([text], "query");
    return vector!;
  }

  getStats(): EmbeddingStats {
    return { ...this.stats };
  }

  private async embed(input: string[], inputType: InputType): Promise<number[][]> {
    if (input.some((t) => typeof t !== "string" || !t.trim())) {
      throw new Error("Embedding input must be non-empty strings");
    }
    const body = await this.post(input, inputType);

    // Validate outside the retry loop: a malformed answer will not fix itself.
    const vectors = [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (vectors.length !== input.length) {
      throw new Error(`Voyage returned ${vectors.length} embeddings for ${input.length} inputs`);
    }
    const bad = vectors.find((v) => v.length !== this.dimensions);
    if (bad) throw new Error(`Expected ${this.dimensions}-dim embeddings, got ${bad.length}`);
    return vectors;
  }

  private async post(input: string[], inputType: InputType): Promise<VoyageResponse> {
    try {
      return await withRetry(async (attempt) => {
        const start = Date.now();
        this.logger.info("embedding.request", { attempt, model: this.model, inputType, inputs: input.length });
        const res = await this.fetchFn(VOYAGE_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ input, model: this.model, input_type: inputType, output_dimension: this.dimensions }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) {
          const detail = await res.json().then((b: any) => b?.detail ?? "", () => "");
          throw new VoyageApiError(res.status, String(detail));
        }
        const body = (await res.json()) as VoyageResponse;
        const usage = this.record(body.usage.total_tokens);
        this.logger.info("embedding.response", { attempt, ms: Date.now() - start, ...usage });
        return body;
      }, {
        ...this.retry,
        isRetryable,
        onRetry: ({ attempt, delayMs, error }) =>
          this.logger.warn("embedding.retry", { attempt, delayMs, status: error.status, error: error.message }),
      });
    } catch (error: any) {
      this.logger.error("embedding.failed", { status: error.status, error: error.message });
      throw new Error(toUserMessage(error), { cause: error });
    }
  }

  private record(tokens: number) {
    const estimatedCost = (tokens * (PRICE_PER_MILLION[this.model] ?? 0)) / 1_000_000;
    this.stats.requests++;
    this.stats.totalTokens += tokens;
    this.stats.estimatedCost += estimatedCost;
    return { model: this.model, tokens, estimatedCost };
  }
}
