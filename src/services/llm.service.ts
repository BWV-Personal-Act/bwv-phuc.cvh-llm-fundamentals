import { withRetry, type RetryOptions } from "../utils/retry.ts";
import type { Logger } from "../utils/logger.ts";
import type { ChatUsage } from "./token-monitor.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatResponse {
  choices: { message: { content: string | null }; finish_reason: string }[];
  usage?: ChatUsage;
}

// Only the slice of the OpenAI client we use, so tests can pass a fake.
export interface ChatClient {
  chat: { completions: { create(body: object, options: { timeout: number }): Promise<ChatResponse> } };
}

export interface LlmService {
  complete(messages: ChatMessage[]): Promise<ChatResponse>;
}

// No HTTP status = network error or timeout, also worth retrying.
const isRetryable = (e: any) => e.status === undefined || e.status === 429 || e.status >= 500;

function toUserMessage(e: any) {
  if (e.status === 401) return "Invalid or missing GROQ_API_KEY (HTTP 401).";
  if (e.status === 404) return "Model or endpoint not found (HTTP 404).";
  if (e.status === 429) return "Rate limit exceeded (HTTP 429). Please try again later.";
  if (e.status >= 500) return `Groq service unavailable (HTTP ${e.status}). Please try again later.`;
  if (e.name === "APIConnectionTimeoutError") return "Request timed out.";
  return `Request failed: ${e.message}`;
}

export function createLlmService({
  client,
  logger,
  model = "openai/gpt-oss-120b",
  timeoutMs = 15_000,
  retry = {},
}: {
  client: ChatClient;
  logger: Logger;
  model?: string;
  timeoutMs?: number;
  retry?: RetryOptions;
}): LlmService {
  return {
    async complete(messages) {
      try {
        return await withRetry(async (attempt) => {
          const start = Date.now();
          logger.info("llm.request", { attempt, model, messages: messages.length });
          const response = await client.chat.completions.create(
            { model, messages, reasoning_effort: "low", max_completion_tokens: 500 },
            { timeout: timeoutMs },
          );
          logger.info("llm.response", { attempt, ms: Date.now() - start, usage: response.usage });
          return response;
        }, {
          ...retry,
          isRetryable,
          onRetry: ({ attempt, delayMs, error }) =>
            logger.warn("llm.retry", { attempt, delayMs, status: error.status, error: error.message }),
        });
      } catch (error: any) {
        logger.error("llm.failed", { status: error.status, error: error.message });
        throw new Error(toUserMessage(error), { cause: error });
      }
    },
  };
}
