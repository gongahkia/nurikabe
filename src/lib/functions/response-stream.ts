/** A transport EOF is not evidence that the model finished its answer. */
export class IncompleteResponseError extends Error {
  constructor(
    detail = "the connection ended before the provider confirmed completion",
  ) {
    super(
      `Incomplete response: ${detail}. Your draft is preserved; retry when ready.`,
    );
    this.name = "IncompleteResponseError";
  }
}

/** Validate stop reasons for both streamed and ordinary provider responses. */
export function completionStatus(value: any): {
  terminal: boolean;
  reason?: string;
} {
  const choice = value.choices?.[0];
  if (choice?.finish_reason != null)
    return { terminal: true, reason: choice.finish_reason };
  const candidate = value.candidates?.[0];
  if (candidate?.finishReason)
    return { terminal: true, reason: candidate.finishReason };
  if (value.type === "message_delta" && value.delta?.stop_reason)
    return { terminal: false, reason: value.delta.stop_reason };
  if (value.type === "message_stop") return { terminal: true };
  if (value.type === "message-end" || value.event_type === "stream-end")
    return {
      terminal: true,
      reason:
        value.delta?.finish_reason ??
        value.finish_reason ??
        value.response?.finish_reason,
    };
  if (value.done === true) return { terminal: true, reason: value.done_reason };
  if (value.finish_reason)
    return { terminal: true, reason: value.finish_reason };
  if (value.stop_reason) return { terminal: true, reason: value.stop_reason };
  return { terminal: false };
}

export function checkCompletionReason(reason?: string): void {
  if (
    reason &&
    !["stop", "end_turn", "stop_sequence", "complete", "completed"].includes(
      reason.toLowerCase(),
    )
  )
    throw new IncompleteResponseError(
      ["length", "max_tokens", "model_length"].includes(reason.toLowerCase())
        ? `the provider reached its output limit (${reason}); increase the output limit or request a shorter answer before retrying`
        : `the provider stopped with ${reason}`,
    );
}

export async function* readResponseStream(
  response: Response,
  content: (value: unknown) => string,
  signal?: AbortSignal,
  onActivity?: () => void,
  wait?: <T>(promise: Promise<T>) => Promise<T>,
): AsyncGenerator<string> {
  if (!response.body)
    throw new Error("The provider returned no response body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedContent = false;
  let terminal = false;
  let reason: string | undefined;
  const parse = (line: string): string => {
    const value = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
    if (!value || /^(event:|id:|retry:|:)/.test(value)) return "";
    if (value === "[DONE]") {
      terminal = true;
      return "";
    }
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error("The provider returned malformed streaming data.");
    }
    if (parsed.error)
      throw new Error(parsed.error.message || String(parsed.error));
    const status = completionStatus(parsed);
    terminal ||= status.terminal;
    reason = status.reason ?? reason;
    // Yield any final text before reporting an incomplete stop reason.
    return content(parsed) || "";
  };
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await (wait
        ? wait(reader.read())
        : reader.read());
      signal?.throwIfAborted();
      if (value?.length) onActivity?.();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      if (done && buffer.trim()) {
        lines.push(buffer);
        buffer = "";
      }
      for (const line of lines) {
        const delta = parse(line);
        if (delta) {
          receivedContent = true;
          yield delta;
        }
      }
      if (terminal || done) break;
    }
    checkCompletionReason(reason);
    if (!receivedContent)
      throw new Error(
        "The provider returned an empty response. Check the model and provider settings.",
      );
    if (!terminal) throw new IncompleteResponseError();
  } finally {
    signal?.removeEventListener("abort", cancel);
    // Do not let a stalled transport's cancel promise block releasing the UI.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
