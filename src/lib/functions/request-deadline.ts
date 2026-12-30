export class RequestTimeoutError extends Error {
  readonly retryable: boolean;
  constructor(kind: string) {
    super(
      `Request timed out (${kind}). Your draft is preserved; retry when ready.`,
    );
    this.name = "RequestTimeoutError";
    this.retryable = kind !== "overall deadline"; // that limit covers the whole answer, so do not restart it
  }
}

/** Own the deadline rather than relying on a particular HTTP adapter's timeout. */
export function requestDeadline(
  parent: AbortSignal | undefined,
  limits: { firstResponseMs: number; idleMs: number; totalMs: number },
) {
  const controller = new AbortController();
  const abort = () =>
    controller.abort(
      parent?.reason ?? new DOMException("Request cancelled", "AbortError"),
    );
  parent?.addEventListener("abort", abort, { once: true });
  if (parent?.aborted) abort();
  const timeout = (kind: string) =>
    controller.abort(new RequestTimeoutError(kind));
  let idle = setTimeout(
    () => timeout("waiting for provider"),
    limits.firstResponseMs,
  );
  const total = setTimeout(() => timeout("overall deadline"), limits.totalMs);
  return {
    signal: controller.signal,
    activity() {
      clearTimeout(idle);
      idle = setTimeout(() => timeout("no data from provider"), limits.idleMs);
    },
    async wait<T>(promise: Promise<T>): Promise<T> {
      if (controller.signal.aborted) {
        void promise.catch(() => {});
        throw controller.signal.reason;
      }
      let listener: () => void = () => {};
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            listener = () => reject(controller.signal.reason);
            controller.signal.addEventListener("abort", listener, {
              once: true,
            });
          }),
        ]);
      } finally {
        controller.signal.removeEventListener("abort", listener);
      }
    },
    dispose() {
      clearTimeout(idle);
      clearTimeout(total);
      parent?.removeEventListener("abort", abort);
    },
  };
}
