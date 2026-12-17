const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface RetryOptions {
  maxAttempts?: number;
  baseMs?: number;
  capMs?: number;
  isRetryable?: (error: any) => boolean;
  onRetry?: (info: { attempt: number; delayMs: number; error: any }) => void;
  sleepFn?: (ms: number) => Promise<void>;
  random?: () => number;
}

// Exponential backoff with full jitter: delay = random(0, min(cap, base * 2^(attempt-1)))
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, {
  maxAttempts = 3,
  baseMs = 500,
  capMs = 8000,
  isRetryable = () => true,
  onRetry = () => {},
  sleepFn = sleep,
  random = Math.random,
}: RetryOptions = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryable(error)) throw error;
      const delayMs = Math.round(random() * Math.min(capMs, baseMs * 2 ** (attempt - 1)));
      onRetry({ attempt, delayMs, error });
      await sleepFn(delayMs);
    }
  }
}
