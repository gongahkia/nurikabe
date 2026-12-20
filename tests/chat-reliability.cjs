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
          if (cmd === "load_recovery_draft")
            return JSON.parse(
              localStorage.getItem("test-draft-" + args.key) || "null",
            );
          if (cmd === "save_recovery_draft") {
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
    let releaseResponse;
    let holdResponse = false;
    await context.route("https://api.openai.com/**", async (route) => {
      requests.push(JSON.parse(route.request().postData()));
      if (holdResponse)
        await new Promise((resolve) => {
          releaseResponse = resolve;
        });
      await route
        .fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: 'data: {"choices":[{"delta":{"content":"Complete answer"}}]}\n\ndata: [DONE]\n\n',
        })
        .catch(() => {});
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0N8AAAAASUVORK5CYII=",
      "base64",
    );
    const waitFor = async (predicate) => {
      for (let i = 0; i < 200; i++) {
        if (predicate()) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error("Timed out waiting for synthetic provider");
    };
    const input = () => page.getByPlaceholder("Ask me anything or @...");
    const idle = async () =>
      page.waitForFunction(() => !document.querySelector("textarea").disabled);
    await page.goto("http://127.0.0.1:1420/");
    await input().fill("First question");
    await page.locator("input[type=file]").first().setInputFiles({
      name: "screen.png",
      mimeType: "image/png",
      buffer: png,
    });
    await page.waitForFunction(() => document.body.innerText.includes("1"));
    await page.evaluate(() => (window.failSave = true));
    await input().press("Enter");
    await page.getByText(/Your draft is preserved/).waitFor();
    assert.equal(await input().inputValue(), "First question");
    assert.equal(requests.length, 1);
    await page.evaluate(() => (window.failSave = false));
    await input().press("Enter");
    await idle();
    await page.waitForFunction(
      () => window.savedConversation?.messages.length === 2,
    );
    assert.equal(requests.length, 1, "Save retries reuse the completed answer");
    assert.equal(
      await page.evaluate(
        () => window.savedConversation.messages[0].attachedFiles.length,
      ),
      1,
    );
    const id = await page.evaluate(() => window.savedConversation.id);
    await input().fill("Second question");
    await input().press("Enter");
    await idle();
    await page.waitForFunction(
      () => window.savedConversation?.messages.length === 4,
    );
    assert.equal(
      await page.evaluate(() => window.savedConversation.id),
      id,
      "Retry retains the stable chat ID",
    );
    await input().press("Meta+k");
    await input().fill("Third question");
    await input().press("Enter");
    await idle();
    await page.waitForFunction(
      () => window.savedConversation?.messages.length === 6,
    );
    const last = requests.at(-1);
    assert.deepEqual(
      last.messages.filter((m) => m.role !== "system").map((m) => m.role),
      ["user", "assistant", "user", "assistant", "user"],
    );
    assert.ok(
      JSON.stringify(last).includes("data:image/png;base64,"),
      "Follow-ups retain the screenshot",
    );

    holdResponse = true;
    await input().fill("Old request");
    await input().press("Enter");
    await waitFor(() => !!releaseResponse);
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("newConversation")),
    );
    await input().fill("New draft");
    releaseResponse();
    releaseResponse = null;
    holdResponse = false;
    await page.waitForTimeout(100);
    assert.equal(await input().inputValue(), "New draft");
    assert.equal(
      await page.evaluate(() => window.savedConversation.messages.length),
      6,
      "Cancelled old request is not saved",
    );

    await page.evaluate(() => (window.delaySave = true));
    await input().fill("Slow save");
    await input().press("Enter");
    await page.waitForFunction(() => !!window.finishSave);
    assert.ok(
      await input().isDisabled(),
      "Input stays locked while persistence is pending",
    );
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("newConversation")),
    );
    await input().fill("Keep this draft");
    await page.evaluate(() => {
      window.delaySave = false;
      window.finishSave();
    });
    await page.waitForTimeout(100);
    assert.equal(
      await input().inputValue(),
      "Keep this draft",
      "Late saves cannot clear a new draft",
    );

    await page.goto("http://127.0.0.1:1420/chats/view/fixture-chat");
    const editor = () => page.getByPlaceholder("Type a message...");
    await editor().fill("Editor draft");
    await page.locator("input[type=file]").first().setInputFiles({
      name: "screen.png",
      mimeType: "image/png",
      buffer: png,
    });
    await page.evaluate(() => (window.failSave = true));
    await editor().press("Enter");
    await page.getByText(/Your draft is preserved/).waitFor();
    assert.equal(await editor().inputValue(), "Editor draft");
    const before = requests.length;
    await page.evaluate(() => (window.failSave = false));
    await editor().press("Enter");
    await page.waitForFunction(
      () => window.savedConversation?.messages.length === 2,
    );
    assert.equal(
      requests.length,
      before,
      "Editor save retry does not call the model again",
    );
    await page.waitForFunction(
      () => !document.querySelector("textarea").disabled,
    );
    holdResponse = true;
    await editor().fill("Stale editor request");
    await editor().press("Enter");
    await waitFor(() => !!releaseResponse);
    await page.evaluate(() => {
      history.pushState({}, "", "/chats/view/other-chat");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.waitForFunction(
      () => !document.querySelector("textarea").disabled,
    );
    await editor().fill("Other chat draft");
    releaseResponse();
    releaseResponse = null;
    holdResponse = false;
    await page.waitForTimeout(100);
    assert.equal(await editor().inputValue(), "Other chat draft");
    assert.deepEqual(errors, []);
    console.log(
      "Chat reliability passed: chronological requests, retained images, failed-save retry, pending-save isolation, and switching chats during requests.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
