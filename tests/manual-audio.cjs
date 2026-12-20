// Requires a dev/preview server on 127.0.0.1:1420. Desktop capture events and provider responses are simulated.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const context = await browser.newContext({
    viewport: { width: 1120, height: 900 },
  });
  await context.addInitScript(() => {
    let n = 1;
    const callbacks = {};
    const events = {};
    window.calls = [];
    window.sttActive = 0;
    window.sttMaximum = 0;
    window.emitTest = (name, payload) =>
      callbacks[events[name]]?.({ event: name, payload, id: 1 });
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "dashboard" },
        currentWebview: { label: "dashboard" },
      },
      transformCallback: (fn) => {
        const id = n++;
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
          if (window.freezeRecovery) return null;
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
          if (window.freezeRecovery) return null;
          localStorage.removeItem("test-draft-" + args.key);
          return null;
        }
        if (cmd === "plugin:event|listen") {
          events[args.event] = args.handler;
          return n++;
        }
        if (cmd === "check_system_audio_access") return true;
        if (cmd === "transcribe_local_audio") {
          if (window.failNextStt) {
            window.failNextStt = false;
            throw new Error("Synthetic transcription failure");
          }
          window.sttMaximum = Math.max(window.sttMaximum, ++window.sttActive);
          await new Promise((r) => setTimeout(r, 150));
          window.sttActive--;
          return (
            "Speech " +
            window.calls.filter((c) => c.cmd === "transcribe_local_audio")
              .length
          );
        }
        if (cmd === "plugin:sql|load") return "sqlite:nurikabe.db";
        if (cmd === "plugin:sql|select")
          return args.query.includes("FROM system_prompts")
            ? [
                {
                  id: 1,
                  name: "Audio brief",
                  prompt: "Only in this audio conversation.",
                },
              ]
            : [];
        if (cmd === "plugin:sql|execute") return [1, 1];
        if (
          cmd === "plugin:macos-permissions|check_screen_recording_permission"
        )
          return true;
        if (cmd === "capture_to_base64")
          return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0N8AAAAASUVORK5CYII=";
        if (
          cmd === "start_system_audio_capture" &&
          args.vadConfig?.enabled === false
        ) {
          if (window.delayCaptureStart)
            await new Promise((r) => setTimeout(r, window.delayCaptureStart));
          window.recordingId = args.recordingId;
          window.emitTest("continuous-recording-start", args.recordingId);
        }
        if (cmd === "manual_stop_continuous") {
          const id = args.recordingId;
          setTimeout(
            () =>
              window.emitTest("manual-audio-ready", {
                recording_id: id,
                audio_base64: window.testAudio,
                reason: "requested",
              }),
            20,
          );
        }
        if (cmd === "save_conversation_atomic" && window.failNextSave) {
          window.failNextSave = false;
          throw new Error("Synthetic save failure");
        }
        if (cmd === "get_app_version") return "0.1.9-personal";
        if (cmd === "local_whisper_status")
          return {
            available: true,
            model_ready: true,
            python_path: "/test/python",
            model: "tiny.en",
          };
        if (cmd === "warmup_local_whisper") return { ok: true };
        if (cmd === "personal_key_get") return "fixture-key";
        if (cmd === "get_capture_status") return false;
        if (cmd === "get_input_devices" || cmd === "get_output_devices")
          return [];
        if (cmd === "plugin:window|outer_position") return { x: 0, y: 0 };
        if (cmd === "plugin:window|outer_size")
          return { width: 1120, height: 900 };
        if (cmd === "plugin:window|scale_factor") return 1;
        if (cmd === "get_vad_config") return { enabled: true };
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await context.addInitScript(() => {
    localStorage.setItem(
      "curl_selected_ai_provider",
      JSON.stringify({
        provider: "openai",
        variables: { api_key: "fixture", model: "fixture" },
      }),
    );
    localStorage.setItem("system_prompt", "LEGACY_GLOBAL_PROMPT");
    localStorage.setItem("selected_system_prompt_id", "1");
    localStorage.setItem(
      "system_audio_context",
      JSON.stringify({
        useSystemPrompt: false,
        contextContent: "LEGACY_AUDIO_CONTEXT",
      }),
    );
  });
  // The first page was created before this initializer; initialize its provider on navigation.
  const requests = [];
  await context.route("https://api.openai.com/**", async (route) => {
    requests.push(JSON.parse(route.request().postData()));
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"choices":[{"delta":{"content":"One answer for the complete question"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto("http://127.0.0.1:1420/");
  const wav = fs.readFileSync("tests/fixtures/speech.wav").toString("base64");
  await page.evaluate((wav) => {
    window.testAudio = wav;
    window.finishManual = (reason, id = window.recordingId) => {
      window.emitTest("continuous-recording-stopped", id);
      window.emitTest("manual-audio-ready", {
        recording_id: id,
        audio_base64: window.testAudio,
        reason,
      });
    };
  }, wav);
  const sttCount = () =>
    page.evaluate(
      () =>
        window.calls.filter((c) => c.cmd === "transcribe_local_audio").length,
    );
  await page.getByTitle("Start system audio capture", { exact: true }).click();
  await page
    .getByRole("button", { name: "Manual send", exact: false })
    .waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.calls.filter((c) => c.cmd === "start_system_audio_capture")
          .length,
    ),
    0,
    "Manual session waits for Record",
  );
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .click();
  await page.waitForFunction(() => !!window.recordingId);
  // Pauses/stray auto events cannot submit while Manual send is selected.
  await page.evaluate(() => {
    window.emitTest("speech-detected", window.testAudio);
    window.emitTest("speech-detected", window.testAudio);
  });
  await page.waitForTimeout(150);
  assert.equal(await sttCount(), 0);
  assert.equal(requests.length, 0);
  // Hitting the time limit stops recording and holds a local draft.
  await page.evaluate(() => window.finishManual("limit"));
  await page
    .getByRole("button", { name: "Send recording", exact: true })
    .waitFor();
  assert.equal(await sttCount(), 0);
  assert.equal(requests.length, 0);
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  await page.getByText("Screenshot attached", { exact: true }).waitFor();
  // An error preserves the recording for retry, without sending anything to AI.
  await page.evaluate(() => (window.failNextStt = true));
  await page
    .getByRole("button", { name: "Send recording", exact: true })
    .click();
  await page
    .getByText("Synthetic transcription failure", { exact: true })
    .first()
    .waitFor();
  await page
    .getByRole("button", { name: "Send recording", exact: true })
    .waitFor();
  assert.equal(requests.length, 0);
  await page
    .getByRole("button", { name: "Send recording", exact: true })
    .evaluate((el) => {
      el.click();
      el.click();
    });
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .waitFor();
  assert.equal(requests.length, 1, "Double clicking sends one request");
  assert.ok(JSON.stringify(requests[0]).includes("Speech 2"));
  assert.ok(
    JSON.stringify(requests[0]).includes("data:image/png;base64,"),
    "Screenshot joins the audio transcript",
  );
  await page.getByRole("switch").click();
  await page.getByText("fixture", { exact: true }).first().waitFor();
  assert.equal(
    await page
      .getByText("fixture", { exact: true })
      .first()
      .evaluate((el) => getComputedStyle(el).textTransform),
    "none",
  );
  // Normal Stop & Send works even while the native capture is still starting.
  await page.evaluate(() => (window.delayCaptureStart = 200));
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Stop & Send", exact: true })
    .waitFor();
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.id = "typing-test";
    document.body.append(input);
    input.focus();
  });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  assert.equal(requests.length, 1, "Typing Enter does not send the audio");
  await page.getByRole("button", { name: "Stop & Send", exact: true }).click();
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .waitFor();
  assert.equal(requests.length, 2);
  await page.evaluate(() => (window.delayCaptureStart = 0));
  // Discarded/stale recordings cannot escape into a later recording.
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .click();
  const discardedId = await page.evaluate(() => window.recordingId);
  await page.evaluate(() => window.finishManual("limit"));
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .click();
  await page.evaluate((id) => window.finishManual("ended", id), discardedId);
  await page.waitForTimeout(100);
  assert.equal(requests.length, 2);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  // Auto reply still works; changing back to manual stops its capture and ignores its trailing events.
  await page.getByRole("button", { name: "Auto reply", exact: false }).click();
  await page.waitForFunction(
    () =>
      window.calls.filter(
        (c) =>
          c.cmd === "start_system_audio_capture" && c.args.vadConfig.enabled,
      ).length === 1,
  );
  await page.evaluate(() =>
    window.emitTest("speech-detected", window.testAudio),
  );
  await page.waitForFunction(
    () =>
      window.calls.filter((c) => c.cmd === "save_conversation_atomic")
        .length === 3,
  );
  await page.getByRole("button", { name: "Manual send", exact: false }).click();
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .waitFor();
  const before = await sttCount();
  await page.evaluate(() =>
    window.emitTest("speech-detected", window.testAudio),
  );
  await page.waitForTimeout(150);
  assert.equal(await sttCount(), before);
  assert.equal(requests.length, 3);
  // Saved global/context settings cannot leak into an audio conversation.
  assert.ok(
    requests.every(
      (r) =>
        !JSON.stringify(r).includes("LEGACY_GLOBAL_PROMPT") &&
        !JSON.stringify(r).includes("LEGACY_AUDIO_CONTEXT"),
    ),
  );
  await page
    .getByRole("button", { name: "Settings", exact: true })
    .last()
    .click();
  const contextInput = page.getByRole("combobox", {
    name: "Audio conversation context",
    exact: true,
  });
  assert.equal(await contextInput.inputValue(), "");
  await contextInput.fill("@");
  await page.getByRole("option", { name: "Audio brief", exact: true }).click();
  const sendRecording = async () => {
    const count = requests.length;
    await page
      .getByRole("button", { name: "Start Recording", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Stop & Send", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Start Recording", exact: true })
      .waitFor();
    assert.equal(requests.length, count + 1);
    return requests[requests.length - 1];
  };
  assert.ok(
    JSON.stringify(await sendRecording()).includes(
      "Only in this audio conversation.",
    ),
  );
  assert.equal(await contextInput.inputValue(), "");
  assert.ok(
    await page.evaluate(() =>
      window.calls
        .filter((c) => c.cmd === "save_conversation_atomic")
        .at(-1)
        .args.conversation.messages.some((m) =>
          m.content.includes("Only in this audio conversation."),
        ),
    ),
    "Explicit audio prompts are saved in chat history",
  );
  assert.ok(
    JSON.stringify(await sendRecording()).includes(
      "Only in this audio conversation.",
    ),
    "Intentional context stays in the same audio conversation",
  );
  await page.getByRole("button", { name: "New", exact: true }).click();
  assert.equal(await contextInput.inputValue(), "");
  assert.ok(
    !JSON.stringify(await sendRecording()).includes(
      "Only in this audio conversation.",
    ),
    "New audio conversations start without the previous context",
  );
  // A database failure preserves the audio and reuses the completed answer.
  await page.getByRole("button", { name: "Screenshot", exact: true }).click();
  await page.getByText("Screenshot attached", { exact: true }).waitFor();
  await page.evaluate(() => (window.failNextSave = true));
  const requestsBeforeFailure = requests.length;
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .click();
  await page.getByRole("button", { name: "Stop & Send", exact: true }).click();
  await page
    .getByText("Synthetic save failure", { exact: true })
    .first()
    .waitFor();
  await page
    .getByRole("button", { name: "Send recording", exact: true })
    .waitFor();
  assert.equal(requests.length, requestsBeforeFailure + 1);
  await page
    .getByRole("button", { name: "Send recording", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Start Recording", exact: true })
    .waitFor();
  assert.equal(
    requests.length,
    requestsBeforeFailure + 1,
    "Saving a completed audio answer retries without another AI request",
  );
  // Recover both an already-held draft and the native checkpoint of an interrupted recording.
  for (const checkpointOnly of [false, true]) {
    const beforeRestart = requests.length;
    await page.evaluate(
      ({ wav, checkpointOnly }) => {
        window.freezeRecovery = true;
        const audio = {
          recording_id: "recovery-recording",
          audio_base64: wav,
          reason: checkpointOnly ? "recovered" : "limit",
        };
        localStorage.setItem(
          "test-draft-audio",
          JSON.stringify({
            version: 1,
            savedAt: Date.now(),
            payload: {
              contextContent: "Recovered instructions",
              screenshotImage: null,
              conversationId: "",
              manualDraft: checkpointOnly ? null : audio,
              recordingId: audio.recording_id,
            },
          }),
        );
        if (checkpointOnly)
          localStorage.setItem(
            "test-draft-audio-recording",
            JSON.stringify({ version: 1, savedAt: Date.now(), payload: audio }),
          );
      },
      { wav, checkpointOnly },
    );
    await page.reload();
    await page
      .getByRole("button", { name: "Send recording", exact: true })
      .waitFor();
    await page.getByText(/Recovered recording\. Review context/).waitFor();
    await page.waitForTimeout(200);
    assert.equal(
      requests.length,
      beforeRestart,
      "Recovered audio never auto-sends",
    );
    assert.equal(
      await page.evaluate(
        () =>
          window.calls.filter((c) => c.cmd === "transcribe_local_audio").length,
      ),
      0,
      "Recovery never auto-transcribes",
    );
    assert.equal(
      await page.evaluate(
        () =>
          window.calls.filter((c) => c.cmd === "start_system_audio_capture")
            .length,
      ),
      0,
      "Recovery never restarts capture",
    );
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .last()
      .click();
    assert.equal(await contextInput.inputValue(), "Recovered instructions");
    if (checkpointOnly) {
      await page.getByRole("button", { name: "Discard", exact: true }).click();
      await page.waitForFunction(
        () => !localStorage.getItem("test-draft-audio-recording"),
      );
    } else {
      await page
        .getByRole("button", { name: "Send recording", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Start Recording", exact: true })
        .waitFor();
      assert.equal(requests.length, beforeRestart + 1);
      assert.ok(
        JSON.stringify(requests.at(-1)).includes("Recovered instructions"),
      );
      await page.waitForFunction(
        () =>
          !JSON.parse(localStorage.getItem("test-draft-audio") || "null")
            ?.payload?.manualDraft,
      );
    }
  }
  assert.deepEqual(errors, []);
  fs.mkdirSync("tests/artifacts", { recursive: true });
  await page.screenshot({ path: "tests/artifacts/manual-send.png" });
  fs.writeFileSync(
    "tests/artifacts/manual-audio-results.json",
    JSON.stringify(
      {
        passed: true,
        noSendOnPause: true,
        noSendOnLimit: true,
        retryPreservesRecording: true,
        screenshotIncluded: true,
        oneRequestPerSend: true,
        discardAndStaleIgnored: true,
        noSendWhileTyping: true,
        modeSwitchStopsAuto: true,
        noGlobalPrompt: true,
        conversationScopedContext: true,
        requests: requests.length,
        errors,
      },
      null,
      2,
    ),
  );
  await browser.close();
  console.log(
    "Manual audio passed: waits for Send, holds at limit, retries, attaches screenshot, discards safely, and switches modes.",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
