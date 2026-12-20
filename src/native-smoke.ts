import { getItem, saveItem, removeItem } from "@/lib/personal-keys";
import { invoke } from "@tauri-apps/api/core";
import { fetchAIResponse } from "./lib/functions/ai-response.function";
import { getDatabase } from "./lib/database/config";
export async function nativeSmoke() {
  const config = await invoke<{ audio: string; endpoint: string } | null>(
    "native_smoke_config",
  );
  if (!config) return;
  const result: Record<string, unknown> = { started: new Date().toISOString() };
  try {
    result.ui = document.body.innerText;
    const testKey = `nurikabe.smoke.${crypto.randomUUID()}`;
    try {
      await saveItem(testKey, "synthetic-test-key");
      if ((await getItem(testKey)) !== "synthetic-test-key")
        throw new Error("Keychain roundtrip failed");
      result.keychain = true;
    } finally {
      await removeItem(testKey);
    }
    result.whisper = await invoke("local_whisper_status");
    result.devices = await invoke("get_output_devices");
    result.warmup = await invoke("warmup_local_whisper");
    const start = performance.now();
    result.transcript = await invoke<string>("transcribe_local_audio", {
      audioBase64: config.audio,
    });
    result.transcriptionSeconds = (performance.now() - start) / 1000;
    if (!String(result.transcript).toLowerCase().includes("meeting"))
      throw new Error("Unexpected local transcript");
    const provider = {
      id: "smoke",
      curl: `curl ${config.endpoint}/stream -H 'Content-Type: application/json' -d '{"messages":[{"role":"user","content":"{{TEXT}}"}]}'`,
      responseContentPath: "choices[0].message.content",
      streaming: true,
    };
    const chunks: string[] = [];
    for await (const part of fetchAIResponse({
      provider,
      selectedProvider: { provider: "smoke", variables: {} },
      userMessage: "Native test",
    }))
      chunks.push(part);
    result.streamChunks = chunks;
    if (chunks.join("") !== "Native streaming works")
      throw new Error("Native HTTP streaming failed");
    let failed = false;
    try {
      for await (const _ of fetchAIResponse({
        provider: {
          ...provider,
          curl: provider.curl.replace("/stream", "/failure"),
        },
        selectedProvider: { provider: "smoke", variables: {} },
        userMessage: "Error test",
      })) {
        /* should reject */
      }
    } catch (e) {
      failed = String(e).includes("401");
    }
    if (!failed) throw new Error("HTTP failure was not rejected");
    result.httpFailureHandled = true;
    const db = await getDatabase();
    const id = `smoke-${crypto.randomUUID()}`;
    const conversation = {
      id,
      title: "Native smoke",
      createdAt: 1,
      updatedAt: 2,
      messages: [
        {
          id: `${id}-message`,
          role: "user",
          content: "Original",
          timestamp: 1,
        },
      ],
    };
    try {
      await invoke("save_conversation_atomic", { conversation });
      let rejected = false;
      try {
        await invoke("save_conversation_atomic", {
          conversation: {
            ...conversation,
            title: "Broken replacement",
            messages: [...conversation.messages, ...conversation.messages],
          },
        });
      } catch {
        rejected = true;
      }
      const rows = await db.select<{ title: string }[]>(
        "SELECT title FROM conversations WHERE id=?",
        [id],
      );
      if (!rejected || rows[0]?.title !== "Native smoke")
        throw new Error("Atomic rollback failed");
      result.databaseRollback = true;
    } finally {
      await db.execute("DELETE FROM messages WHERE conversation_id=?", [id]);
      await db.execute("DELETE FROM conversations WHERE id=?", [id]);
    }
    result.passed = true;
  } catch (e) {
    result.passed = false;
    result.error = String(e);
  }
  await invoke("native_smoke_report", { report: result });
}
