/** Decode provider streams without turning transport failures into answers. */
export async function* readResponseStream(
  response: Response,
  content: (value: unknown) => string,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  if (!response.body)
    throw new Error("The provider returned no response body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedContent = false;
  const parse = (line: string): string => {
    const value = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
    if (!value || value === "[DONE]" || /^(event:|id:|retry:|:)/.test(value))
      return "";
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error("The provider returned malformed streaming data.");
    }
    if (parsed.error)
      throw new Error(parsed.error.message || String(parsed.error));
    return content(parsed) || "";
  };
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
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
      if (done) break;
    }
    if (!receivedContent)
      throw new Error(
        "The provider returned an empty response. Check the model and provider settings.",
      );
  } finally {
    signal?.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
