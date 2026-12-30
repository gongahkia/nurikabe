import { RequestTimeoutError } from "./request-deadline";

const RETRY_DELAYS_MS = [500, 1500]; // two automatic retries, then the user decides
const DROPPED = /failed to fetch|load failed|networkerror|error sending request|connection (reset|refused|closed|aborted)|error decoding response body/i; // webview fetch and Tauri HTTP wording

export const isRetryable = (error: unknown): boolean =>
  error instanceof RequestTimeoutError ? error.retryable
    : !/^API request failed/.test(error instanceof Error ? error.message : "") && DROPPED.test(error instanceof Error ? error.message : String(error));

/** Restart a dropped or timed-out stream, but never once answer text has been shown. */
export async function* withAutoRetry(
  start: () => AsyncIterable<string>,
  { signal, onRetry, delays = RETRY_DELAYS_MS }: { signal?: AbortSignal; onRetry?: () => void; delays?: number[] } = {},
): AsyncGenerator<string> {
  for (let attempt = 0; ; attempt++) {
    let received = false;
    try {
      for await (const chunk of start()) { received = true; yield chunk; }
      return;
    } catch (error) {
      if (received || signal?.aborted || attempt >= delays.length || !isRetryable(error)) throw error;
      onRetry?.();
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new DOMException("Request cancelled", "AbortError")); };
        const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, delays[attempt]);
        signal?.addEventListener("abort", abort, { once: true });
      });
    }
  }
}
