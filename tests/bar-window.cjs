// Run with a Vite server on 127.0.0.1:1420, also with BROWSER=webkit, which is what the macOS app uses. Bar sizing, answer scrolling and custom providers that need no model or key.
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const http = require("node:http");

const LINES = 40;
const server = http.createServer(async (req, res) => { // streams slowly, like a real provider
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  if (body.includes("FAIL")) return res.writeHead(401, cors).end("Synthetic invalid key");
  res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
  for (let i = 1; i <= LINES; i++) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Line ${i} of the answer.\n\n` } }] })}\n\n`);
    await new Promise((r) => setTimeout(r, 40));
  }
  res.end("data: [DONE]\n\n");
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const webkit = process.env.BROWSER === "webkit";
  const browser = await playwright[webkit ? "webkit" : "chromium"].launch({ headless: true, executablePath: webkit ? process.env.WEBKIT_PATH : process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 600, height: 600 } });
    await context.addInitScript((url) => {
      let n = 1;
      window.heights = [];
      localStorage.setItem("chat_history_migrated_to_sqlite", "true");
      localStorage.setItem("curl_custom_ai_providers", JSON.stringify([{ id: "custom-fixture", isCustom: true, streaming: true, responseContentPath: "choices[0].message.content",
        curl: `curl ${url} -H 'Content-Type: application/json' -d '{"model":"written-in","messages":[{"role":"user","content":"{{TEXT}}"}]}'` }]));
      localStorage.setItem("curl_selected_ai_provider", JSON.stringify({ provider: "custom-fixture", variables: {} }));
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => n++,
        unregisterCallback: () => {},
        invoke: async (cmd, args = {}) => {
          if (cmd === "set_window_height") window.heights.push(args.height);
          if (cmd === "plugin:event|listen") return n++;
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
    }, `http://127.0.0.1:${server.address().port}/v1/chat/completions`);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [], failures = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const check = (ok, message) => { if (!ok) failures.push(message); }; // report every failure in one run
    const scroll = () => page.locator("[data-answer-panel] [data-slot=scroll-area-viewport]").evaluate((e) => ({ top: Math.round(e.scrollTop), fromEnd: Math.round(e.scrollHeight - e.clientHeight - e.scrollTop) }));
    const input = page.locator("[data-overlay-bar] textarea");

    await page.goto("http://127.0.0.1:1420/");
    await input.waitFor();
    await page.waitForTimeout(500);
    const placeholder = await input.getAttribute("placeholder");
    check(placeholder.startsWith("Ask me anything"), `A provider with its model written in counts as set up: "${placeholder}"`);

    await input.fill("Long answer");
    await input.press("Enter");
    await page.getByText(`Line ${LINES} of the answer.`).waitFor();
    await page.getByLabel("Stop answer").waitFor({ state: "detached" });
    await page.waitForTimeout(800);
    let at = await scroll();
    check(at.top > 0 && at.fromEnd < 40, `The view stays at the end when the answer finishes: ${JSON.stringify(at)}`);

    await input.fill("FAIL");
    await input.press("Enter");
    await page.getByRole("alert").waitFor();
    await page.waitForTimeout(800);
    at = await scroll();
    check(at.fromEnd < 5, `A failed follow-up scrolls its error into view: ${JSON.stringify(at)}`);
    await input.fill("");

    await page.locator("[data-answer-panel] [data-slot=scroll-area-viewport]").evaluate((e) => { e.scrollTop = 300; window.answerNode = document.querySelector("[data-answer]"); });
    await input.pressSequentially("follow up");
    await page.waitForTimeout(300);
    at = await scroll();
    check(at.top === 300, `Typing leaves the scroll position alone: ${JSON.stringify(at)}`);
    check(await page.evaluate(() => window.answerNode === document.querySelector("[data-answer]")), "Typing does not rebuild answers");

    const open = await page.evaluate(() => { const h = window.heights.at(-1); window.heights = []; return h; });
    await input.press("Escape");
    await page.locator("[data-answer-panel]").waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    const closing = await page.evaluate(() => window.heights);
    check(closing.at(-1) === 54, `The bar ends at its own height: ${closing}`);
    check(Math.max(...closing) <= open, `Closing never makes the window taller than ${open}: ${closing}`);

    await input.fill("FAIL");
    await input.press("Enter");
    await page.getByRole("alert").or(page.getByText("Finish setting up nurikabe")).first().waitFor();
    check(await page.getByText(/401/).count() > 0, "A request error is shown instead of the setup message");

    await page.goto("http://127.0.0.1:1420/dashboard");
    check(await page.getByText(/^Connected via/).waitFor({ timeout: 8000 }).then(() => true, () => false), "Setup checks and connects a provider that needs no model or key");
    check(await page.getByLabel("API key", { exact: true }).count() === 0, "Setup asks for a key only when the provider uses one");
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    console.log("Bar window passed: scroll position, closing height, and providers with a built-in model.");
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error.message ?? error); process.exit(1); });
