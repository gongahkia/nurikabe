// Run with a Vite server on 127.0.0.1:1420. Speech API keys live in the keyring, never in localStorage.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 1120, height: 900 } });
    await context.addInitScript(() => {
      let n = 1;
      const callbacks = {}, events = {};
      const keyring = () => JSON.parse(sessionStorage.getItem("keyring") || "{}"); // survives reloads, like the real one
      window.emitTest = (name, payload) => callbacks[events[name]]?.({ event: name, payload, id: 1 });
      if (!sessionStorage.getItem("seeded")) { // what an older version left behind
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("curl_selected_stt_provider", JSON.stringify({ provider: "openai-whisper", variables: { api_key: "legacy-plain-key", model: "whisper-1" } }));
        localStorage.setItem("vad_config", "{}");
        localStorage.setItem("system_audio_reply_mode", "auto");
      }
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "dashboard" }, currentWebview: { label: "dashboard" } },
        transformCallback: (fn) => { const id = n++; callbacks[id] = fn; return id; },
        unregisterCallback: (id) => delete callbacks[id],
        invoke: async (cmd, args = {}) => {
          if (cmd === "personal_key_save") {
            if (window.failKeyring) throw "Keychain could not save the key";
            sessionStorage.setItem("keyring", JSON.stringify({ ...keyring(), [args.key]: args.password }));
            return null;
          }
          if (cmd === "personal_key_get") return keyring()[args.key] ?? null;
          if (cmd === "personal_key_remove") { const k = keyring(); delete k[args.key]; sessionStorage.setItem("keyring", JSON.stringify(k)); return null; }
          if (cmd === "plugin:event|listen") { events[args.event] = args.handler; return n++; }
          if (cmd === "plugin:sql|load") return "sqlite:nurikabe.db";
          if (cmd === "plugin:sql|select") return [];
          if (cmd === "plugin:sql|execute") return [1, 1];
          if (cmd === "cli_status" || cmd === "get_input_devices" || cmd === "get_output_devices") return [];
          if (cmd === "check_system_audio_access") return true;
          if (cmd === "local_whisper_status") return { available: false, uv: true, model_ready: false, python_path: "", model: "tiny.en" };
          return null;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    });
    const auth = [];
    await context.route("https://api.openai.com/**", (route) => { auth.push(route.request().headers().authorization); return route.fulfill({ status: 200, contentType: "application/json", body: '{"text":"Transcribed speech"}' }); });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const stored = () => page.evaluate(() => JSON.stringify({ ...localStorage }));
    const keyring = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("keyring") || "{}"));
    const id = "nurikabe.stt.openai-whisper";

    await page.goto("http://127.0.0.1:1420/dashboard");
    await page.waitForFunction((id) => localStorage.getItem("curl_selected_stt_provider").includes("@keychain:" + id), id);
    assert.ok(!(await stored()).includes("legacy-plain-key"), "Old plain-text keys are moved out of localStorage");
    assert.equal((await keyring())[id], "legacy-plain-key");
    assert.ok((await stored()).includes("whisper-1"), "Other speech settings are kept");

    await page.getByRole("button", { name: "Speech settings", exact: true }).click();
    const field = page.getByLabel("Speech API key", { exact: true });
    await field.fill("new-speech-key");
    assert.ok(!(await stored()).includes("new-speech-key"), "Typing does not persist the key");
    await page.evaluate(() => (window.failKeyring = true));
    await page.getByTitle("Save API Key", { exact: true }).click();
    await page.getByText("Keychain could not save the key").waitFor();
    assert.ok(!(await stored()).includes("new-speech-key"), "A failed save never falls back to plain text");
    await page.evaluate(() => (window.failKeyring = false));
    await page.getByTitle("Save API Key", { exact: true }).click();
    await page.getByTitle("Remove API Key", { exact: true }).waitFor();
    assert.equal((await keyring())[id], "new-speech-key");
    assert.ok(!(await stored()).includes("new-speech-key"));

    await page.goto("http://127.0.0.1:1420/");
    await page.getByTitle("Start system audio capture", { exact: true }).click();
    await page.getByText("Listening...", { exact: true }).waitFor();
    await page.evaluate((wav) => window.emitTest("speech-detected", wav), fs.readFileSync("tests/fixtures/speech.wav").toString("base64"));
    await page.getByText("Transcribed speech").first().waitFor();
    assert.deepEqual(auth, ["Bearer new-speech-key"], "Transcription uses the key from the keyring");

    await page.goto("http://127.0.0.1:1420/dashboard");
    await page.getByRole("button", { name: "Speech settings", exact: true }).click();
    await page.getByTitle("Remove API Key", { exact: true }).click();
    await page.getByPlaceholder("Paste your API key").waitFor();
    assert.deepEqual(await keyring(), {}, "Removing a key deletes it from the keyring");
    assert.deepEqual(errors, []);
    console.log("Speech keys passed: migration, save, failed save, use in a request, and removal.");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
