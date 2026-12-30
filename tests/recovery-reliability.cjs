// Run with a Vite server on 127.0.0.1:1420. Uses synthetic prompts and AI responses.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const prompts = [
  { id: 1, name: "Code review", prompt: "Use TypeScript.\nExplain tradeoffs." },
  { id: 2, name: "Concise", prompt: "Answer in two sentences." },
];

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1120, height: 900 },
    });
    await context.addInitScript((rows) => {
      let nextId = 1;
      const callbacks = {};
      const events = {};
      window.calls = [];
      window.promptRows = rows;
      localStorage.setItem(
        "curl_selected_ai_provider",
        JSON.stringify({
          provider: "openai",
          variables: { api_key: "fixture-key", model: "fixture-model" },
        }),
      );
      localStorage.setItem("system_prompt", "Base instruction");
      localStorage.setItem("selected_system_prompt_id", "1");
      localStorage.setItem("chat_history_migrated_to_sqlite", "true");
      window.emitTest = (name, payload) =>
        callbacks[events[name]]?.({ event: name, payload, id: 1 });
      window.__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: "dashboard" },
          currentWebview: { label: "dashboard" },
        },
        transformCallback: (fn) => {
          const id = nextId++;
          callbacks[id] = fn;
          return id;
        },
        unregisterCallback: (id) => delete callbacks[id],
        invoke: async (cmd, args = {}) => {
          window.calls.push({ cmd, args });
          if (cmd === "load_recovery_draft") {
            if (localStorage.getItem("test-fail-recovery-read"))
              throw new Error("Synthetic recovery read failure");
            return JSON.parse(
              localStorage.getItem("test-draft-" + args.key) || "null",
            );
          }
          if (cmd === "save_recovery_draft") {
            if (window.failRecoverySave)
              throw new Error("Synthetic recovery save failure");
            localStorage.setItem(
              "test-draft-" + args.key,
              JSON.stringify({
                version: 1,
                savedAt: Date.now(),
                payload: args.payload,
              }),
            );
            return null;
          }
          if (cmd === "delete_recovery_draft") {
            localStorage.removeItem("test-draft-" + args.key);
            return null;
          }
          if (cmd === "plugin:event|listen") {
            events[args.event] = args.handler;
            return nextId++;
          }
          if (cmd === "plugin:sql|load") return "sqlite:nurikabe.db";
          if (cmd === "plugin:sql|select") {
            if (args.query.includes("system_prompts")) {
              if (window.failPrompts)
                throw new Error("Synthetic database failure");
              return window.promptRows;
            }
            if (args.query.includes("FROM conversations")) {
              if (
                window.savedConversation &&
                (!args.values?.[0] ||
                  window.savedConversation.id === args.values[0])
              ) {
                const saved = window.savedConversation;
                return [
                  {
                    id: saved.id,
                    title: saved.title,
                    created_at: saved.createdAt,
                    updated_at: saved.updatedAt,
                  },
                ];
              }
              return [
                {
                  id: args.values?.[0] || "fixture-chat",
                  title: "Fixture chat",
                  created_at: 1,
                  updated_at: 1,
                },
              ];
            }
            if (args.query.includes("FROM messages")) {
              return (window.savedConversation?.messages || []).map(
                (message) => ({
                  ...message,
                  conversation_id: window.savedConversation.id,
                  attached_files: message.attachedFiles
                    ? JSON.stringify(message.attachedFiles)
                    : null,
                  pinned_prompt: message.pinnedPrompt,
                }),
              );
            }
            return [];
          }
          if (cmd === "save_conversation_atomic") {
            if (window.failSave) throw new Error("Synthetic save failure");
            if (window.delaySave)
              await new Promise((resolve) => {
                window.finishSave = resolve;
              });
            window.savedConversation = args.conversation;
            return null;
          }
          if (cmd === "plugin:sql|execute") {
            if (args.query.includes("SELECT ?, ? WHERE NOT EXISTS")) {
              const [name, prompt] = args.values;
              if (
                !window.promptRows.some(
                  (row) =>
                    row.name.toLowerCase() === name.toLowerCase() ||
                    row.prompt.trim() === prompt,
                )
              ) {
                window.promptRows.push({
                  id:
                    Math.max(0, ...window.promptRows.map((row) => row.id)) + 1,
                  name,
                  prompt,
                });
              }
            }
            return [1, 1];
          }
          if (cmd === "check_system_audio_access") return true;
          if (cmd === "get_capture_status") return false;
          if (cmd === "get_input_devices" || cmd === "get_output_devices")
            return [];
          if (cmd === "get_vad_config") return { enabled: true };
          if (cmd === "get_app_version") return "0.1.9-test";
          if (cmd === "plugin:window|outer_position") return { x: 0, y: 0 };
          if (cmd === "plugin:window|outer_size")
            return { width: 1120, height: 900 };
          if (cmd === "plugin:window|scale_factor") return 1;
          return null;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: () => {},
      };
    }, prompts);

    const requests = [];
    let mode = "complete";
    let held;
    await context.route("https://api.openai.com/**", async (route) => {
      requests.push(JSON.parse(route.request().postData()));
      if (mode === "stall")
        await new Promise((resolve) => {
          held = resolve;
        });
      await route
        .fulfill({
          status: 200,
          contentType: "text/event-stream",
          body:
            mode === "partial"
              ? 'data: {"choices":[{"delta":{"content":"function solve() {"}}]}\n\n'
              : 'data: {"choices":[{"delta":{"content":"Complete answer"},"finish_reason":"stop"}]}\n\n',
        })
        .catch(() => {});
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    const input = () => page.getByPlaceholder(/Ask (me anything or @|a follow-up)/);
    await page.goto("http://127.0.0.1:1420/");
    await input().fill("@Code");
    await page
      .getByRole("option", { name: "Code review", exact: true })
      .click();
    await input().press("End");
    await input().press("Shift+Enter");
    await input().type("Draft after the prompt");
    const text = await input().inputValue();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0N8AAAAASUVORK5CYII=",
      "base64",
    );
    await page
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name: "screen.png",
        mimeType: "image/png",
        buffer: png,
      });
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem("test-draft-overlay") || "null")
          ?.payload?.attachedFiles?.length === 1,
    );
    await page.reload();
    await page.waitForFunction(
      (text) => document.querySelector("textarea")?.value === text,
      text,
    );
    assert.equal(requests.length, 0, "Recovery does not send");
    mode = "partial";
    await input().press("Enter");
    await page
      .getByText(/Incomplete response:/)
      .first()
      .waitFor();
    assert.equal(await input().inputValue(), text);
    assert.ok(
      await page.getByText("function solve() {", { exact: true }).count(),
    );
    assert.equal(
      await page.evaluate(
        () =>
          window.calls.filter((c) => c.cmd === "save_conversation_atomic")
            .length,
      ),
      0,
      "Partial answer not saved",
    );
    mode = "complete";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.waitForFunction(
      () => window.savedConversation?.messages.length === 2,
    );
    assert.equal(
      await page.evaluate(
        () => window.savedConversation.messages[0].pinnedPrompt,
      ),
      "Use TypeScript.\nExplain tradeoffs.",
    );
    await page.waitForFunction(
      () => !localStorage.getItem("test-draft-overlay"),
    );
    // A stalled response unblocks and preserves the exact draft for retry.
    await page.evaluate(() =>
      localStorage.setItem(
        "response_settings",
        JSON.stringify({
          firstResponseSeconds: 5,
          idleSeconds: 5,
          requestSeconds: 10,
          contextCharacters: 8000,
        }),
      ),
    );
    mode = "stall";
    await input().fill("Wait then retry");
    await input().press("Enter");
    await page.getByText("Connection lost. Retrying…").waitFor();
    await page.getByText(/Request timed out/).first().waitFor({ timeout: 30000 }); // after two automatic retries
    assert.equal(requests.filter((r) => JSON.stringify(r).includes("Wait then retry")).length, 3);
    assert.equal(await input().isDisabled(), false);
    assert.equal(await input().inputValue(), "Wait then retry");
    mode = "complete";
    held();
    await page.waitForTimeout(100);
    // Long-history request budgets preserve earlier @ prompts and recent turns.
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("newConversation")),
    );
    await input().fill("@Code");
    await page
      .getByRole("option", { name: "Code review", exact: true })
      .click();
    await input().type("First question");
    await input().press("Enter");
    await page.waitForFunction(
      () => document.querySelector("textarea").value === "",
    );
    for (let n = 0; n < 3; n++) {
      await input().fill("Question " + n + " " + "x".repeat(3500));
      await input().press("Enter");
      await page.waitForFunction(
        () => document.querySelector("textarea").value === "",
      );
    }
    await page.getByText(/Context shortened:/).waitFor();
    assert.ok(JSON.stringify(requests.at(-1)).includes("Use TypeScript."));
    assert.ok(!JSON.stringify(requests.at(-1)).includes("Question 0"));
    assert.equal(
      await page.evaluate(() => window.savedConversation.messages.length),
      8,
      "Stored history is not compacted",
    );
    // Existing-chat drafts survive reload and stay isolated from other chats.
    await page.goto("http://127.0.0.1:1420/chats/view/fixture-chat");
    const editor = () => page.getByPlaceholder("Type a message...");
    await editor().fill("Recovered editor draft");
    await page.waitForFunction(() =>
      localStorage.getItem("test-draft-chat-fixture-chat"),
    );
    await page.reload();
    await page.waitForFunction(
      () =>
        document.querySelector("textarea")?.value === "Recovered editor draft",
    );
    await page.goto("http://127.0.0.1:1420/chats/view/other-chat");
    assert.equal(await editor().inputValue(), "");
    await page.goBack();
    await page.waitForFunction(
      () =>
        document.querySelector("textarea")?.value === "Recovered editor draft",
    );
    await page.evaluate(() => (window.failRecoverySave = true));
    await editor().fill("Draft during disk failure");
    await page.getByText(/Draft recovery could not be saved/).waitFor();
    assert.equal(await editor().inputValue(), "Draft during disk failure");
    await page.evaluate(() => (window.failRecoverySave = false));
    await editor().fill("Draft after disk recovery");
    await page.waitForFunction(
      () =>
        JSON.parse(
          localStorage.getItem("test-draft-chat-fixture-chat") || "null",
        )?.payload.input === "Draft after disk recovery",
    );
    await page
      .getByText(/Draft recovery could not be saved/)
      .waitFor({ state: "hidden" });
    await page.evaluate(() =>
      localStorage.setItem("test-fail-recovery-read", "1"),
    );
    await page.reload();
    await page.getByText(/Draft recovery could not be read/).waitFor();
    await editor().fill("Typing after a failed recovery read");
    await page.waitForTimeout(400);
    assert.equal(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("test-draft-chat-fixture-chat"))
            .payload.input,
      ),
      "Draft after disk recovery",
      "Unread recovery file is preserved",
    );
    assert.deepEqual(errors, []);
    console.log(
      "Recovery and response integration passed: @ metadata, attachment restart recovery, incomplete answer visibility, manual retry, automatic retry after timeouts, bounded context, full stored history, and per-chat isolation.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
