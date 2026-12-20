import { Channel, invoke } from "@tauri-apps/api/core";
import { Message } from "@/types";

type CliEvent = { kind: "text"; text: string } | { kind: "done" } | { kind: "error"; message: string };

export const cliPrompt = (history: Message[], userMessage: string) => // cli takes one prompt: flatten prior turns
  history.length === 0 ? userMessage
    : `${history.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`).join("\n\n")}\n\nUser: ${userMessage}`;

export async function* cliResponse(p: {
  cli: string; model?: string; system?: string; prompt: string; images: string[];
  signal: AbortSignal; activity: () => void; wait: <T>(x: Promise<T>) => Promise<T>;
}): AsyncIterable<string> {
  const requestId = crypto.randomUUID();
  const queue: string[] = [];
  let finished = false, failure: Error | null = null, wake = () => {};
  const finish = (e: Error | null) => { finished = true; failure ??= e; wake(); };
  const channel = new Channel<CliEvent>();
  channel.onmessage = (e) => {
    if (e.kind === "text") { queue.push(e.text); wake(); }
    else finish(e.kind === "error" ? new Error(e.message) : null);
  };
  const cancel = () => void invoke("cli_cancel", { requestId }).catch(() => {});
  p.signal.addEventListener("abort", cancel);
  invoke("cli_complete", { request: { requestId, cli: p.cli, model: p.model, system: p.system, prompt: p.prompt, images: p.images }, onEvent: channel })
    .catch((e) => finish(new Error(String(e))));
  try {
    for (;;) {
      const next = new Promise<void>((r) => (wake = r)); // arm before checking to avoid lost wakeups
      if (queue.length) { p.activity(); yield queue.shift()!; continue; }
      if (finished) break;
      await p.wait(next);
    }
    if (failure) throw failure;
  } finally {
    p.signal.removeEventListener("abort", cancel);
    if (!finished) cancel();
  }
}
