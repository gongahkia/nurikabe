import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
async function moduleAt(path) {
  const r = await build({
    entryPoints: [path],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(r.outputFiles[0].text).toString("base64")
  );
}
const { readResponseStream, checkCompletionReason, completionStatus } =
  await moduleAt("src/lib/functions/response-stream.ts");
const { requestDeadline } = await moduleAt(
  "src/lib/functions/request-deadline.ts",
);
const { withAutoRetry } = await moduleAt("src/lib/functions/auto-retry.ts");
const { budgetContext } = await moduleAt("src/lib/functions/context-budget.ts");
const { editedPromptPrefix } = await moduleAt(
  "src/lib/functions/prompt-prefix.ts",
);
const collect = async (s) => {
  let text = "";
  for await (const c of s) text += c;
  return text;
};
const stream = (data) =>
  new Response(data, { headers: { "Content-Type": "text/event-stream" } });
const sse = (v) => "data: " + JSON.stringify(v) + "\n\n";
const content = (v) =>
  v.choices?.[0]?.delta?.content ??
  v.delta?.text ??
  v.message?.content ??
  v.delta?.message?.content?.text ??
  "";
test("a truncated function remains partial and is never accepted as complete", async () => {
  let partial = "";
  await assert.rejects(async () => {
    for await (const c of readResponseStream(
      stream(sse({ choices: [{ delta: { content: "function solve() {" } }] })),
      content,
    ))
      partial += c;
  }, /Incomplete response/);
  assert.equal(partial, "function solve() {");
});
test("provider-specific completion markers and reasons", async () => {
  const protocols = [
    sse({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }),
    sse({ delta: { text: "ok" } }) +
      sse({ type: "message_delta", delta: { stop_reason: "end_turn" } }) +
      sse({ type: "message_stop" }),
    JSON.stringify({ message: { content: "ok" }, done: false }) +
      "\n" +
      JSON.stringify({ done: true, done_reason: "stop" }),
    sse({
      type: "content-delta",
      delta: { message: { content: { text: "ok" } } },
    }) + sse({ type: "message-end", delta: { finish_reason: "COMPLETE" } }),
  ];
  for (const data of protocols)
    assert.equal(
      await collect(readResponseStream(stream(data), content)),
      "ok",
    );
  for (const reason of [
    "length",
    "max_tokens",
    "MAX_TOKENS",
    "content_filter",
    "SAFETY",
    "tool_calls",
    "tool_use",
    "pause_turn",
    "ERROR",
  ])
    assert.throws(() => checkCompletionReason(reason), /Incomplete response/);
  assert.equal(
    completionStatus({ choices: [{ finish_reason: "length" }] }).reason,
    "length",
  );
});
test("length-limited final text stays visible but fails even with DONE", async () => {
  let partial = "";
  await assert.rejects(async () => {
    for await (const c of readResponseStream(
      stream(
        sse({
          choices: [{ delta: { content: "partial" }, finish_reason: "length" }],
        }) + "data: [DONE]\n",
      ),
      content,
    ))
      partial += c;
  }, /length/);
  assert.equal(partial, "partial");
});
test("first-response, idle, and total deadlines unblock stalled adapters", async () => {
  for (const kind of ["first", "idle", "total"]) {
    const d = requestDeadline(undefined, {
      firstResponseMs: kind === "first" ? 15 : 1000,
      idleMs: kind === "idle" ? 15 : 1000,
      totalMs: kind === "total" ? 15 : 1000,
    });
    if (kind === "idle") d.activity();
    try {
      await assert.rejects(() => d.wait(new Promise(() => {})), /timed out/);
      assert.equal(d.signal.aborted, true);
    } finally {
      d.dispose();
    }
  }
});
test("stream watchdog does not wait for a broken transport cancel promise", async () => {
  const d = requestDeadline(undefined, {
    firstResponseMs: 1000,
    idleMs: 15,
    totalMs: 1000,
  });
  const body = new ReadableStream({
    start(c) {
      c.enqueue(
        new TextEncoder().encode(
          sse({ choices: [{ delta: { content: "partial" } }] }),
        ),
      );
    },
    cancel() {
      return new Promise(() => {});
    },
  });
  try {
    await assert.rejects(
      () =>
        collect(
          readResponseStream(
            new Response(body),
            content,
            d.signal,
            () => d.activity(),
            (p) => d.wait(p),
          ),
        ),
      /timed out/,
    );
  } finally {
    d.dispose();
  }
});
test("manual cancellation remains an AbortError and deadline cleanup is safe", async () => {
  const c = new AbortController();
  const d = requestDeadline(c.signal, {
    firstResponseMs: 1000,
    idleMs: 1000,
    totalMs: 1000,
  });
  const pending = d.wait(new Promise(() => {}));
  c.abort();
  await assert.rejects(() => pending, { name: "AbortError" });
  d.dispose();
  const already = new AbortController();
  already.abort();
  const old = requestDeadline(already.signal, {
    firstResponseMs: 1000,
    idleMs: 1000,
    totalMs: 1000,
  });
  try {
    await assert.rejects(() => old.wait(Promise.resolve(1)), {
      name: "AbortError",
    });
  } finally {
    old.dispose();
  }
});
test("context budget retains every explicit prompt and recent complete turns without mutating history", () => {
  const history = [
    {
      role: "user",
      content: "first instructions\n" + "a".repeat(9000),
      pinnedPrompt: "first instructions",
    },
    { role: "assistant", content: "b".repeat(9000) },
    {
      role: "user",
      content: "later instructions\n" + "c".repeat(9000),
      pinnedPrompt: "later instructions",
    },
    { role: "assistant", content: "d".repeat(9000) },
    { role: "user", content: "recent question" },
    { role: "assistant", content: "recent answer" },
  ];
  const before = JSON.stringify(history);
  const result = budgetContext(history, "followup", "system", 8000);
  assert.ok(result.notice.omittedMessages >= 4);
  assert.deepEqual(
    result.history.map((m) => m.content),
    [
      "first instructions",
      "later instructions",
      "recent question",
      "recent answer",
    ],
  );
  assert.equal(JSON.stringify(history), before);
  assert.equal(
    budgetContext(history.slice(-2), "new", "system", 8000).notice,
    null,
  );
  assert.throws(
    () =>
      budgetContext(
        [
          {
            role: "user",
            content: "x".repeat(9000),
            pinnedPrompt: "x".repeat(9000),
          },
        ],
        "new",
        "system",
        8000,
      ),
    /Nothing has been sent/,
  );
});
test("legacy opening instructions stay, current attachments consume budget, and edits update pinned prefixes", () => {
  const result = budgetContext(
    [
      { role: "user", content: "legacy prompt" },
      { role: "assistant", content: "a".repeat(9000) },
      { role: "user", content: "recent" },
      { role: "assistant", content: "answer" },
    ],
    "new",
    "",
    8000,
    1,
  );
  assert.equal(result.history[0].content, "legacy prompt");
  assert.ok(result.notice);
  assert.equal(
    editedPromptPrefix("Prompt\n\nQuestion", "Prompt!\n\nQuestion", "Prompt"),
    "Prompt!",
  );
  assert.equal(
    editedPromptPrefix("Prompt\n\nQuestion", "Prompt\n\nChanged", "Prompt"),
    "Prompt",
  );
  assert.equal(
    editedPromptPrefix("Prompt\n\nQuestion", "replacement", "Prompt"),
    "",
  );
});
test("multimodal text blocks count toward the context budget", () => {
  const history = [
    { role: "user", content: "opening" },
    { role: "assistant", content: [{ type: "text", text: "x".repeat(9000) }] },
    { role: "user", content: "latest" },
    { role: "assistant", content: "answer" },
  ];
  const result = budgetContext(history, "next", "system", 8000);
  assert.ok(result.notice);
  assert.ok(!JSON.stringify(result.history).includes("x".repeat(9000)));
});
test("stale prompt metadata can never inject instructions absent from the chat text", () => {
  const history = [
    {
      role: "user",
      content: "Actual message",
      pinnedPrompt: "Unrelated stale instructions",
    },
    { role: "assistant", content: "x".repeat(9000) },
    { role: "user", content: "Recent" },
    { role: "assistant", content: "Answer" },
  ];
  const result = budgetContext(history, "Next", "", 8000);
  assert.ok(result.notice);
  assert.ok(
    !JSON.stringify(result.history).includes("Unrelated stale instructions"),
  );
});

test("dropped connections retry twice before an answer starts", async () => {
  let calls = 0, notices = 0;
  const flaky = (failures, error = new TypeError("Failed to fetch"), partial = "") => async function* () {
    calls++;
    if (partial) yield partial;
    if (calls <= failures) throw error;
    yield "ok";
  };
  const run = (make, signal) => collect(withAutoRetry(make, { delays: [1, 1], signal, onRetry: () => notices++ }));
  assert.equal(await run(flaky(2)), "ok");
  assert.deepEqual([calls, notices], [3, 2]);
  calls = 0;
  await assert.rejects(run(flaky(9, "error sending request for url")), (e) => /error sending request/.test(String(e)));
  assert.equal(calls, 3);
  for (const error of [new Error("API request failed (401): connection refused"), new Error("claude exited: Not signed in")]) {
    calls = 0;
    await assert.rejects(run(flaky(9, error)));
    assert.equal(calls, 1, "provider errors are not retried");
  }
  calls = 0;
  await assert.rejects(run(flaky(9, new TypeError("Failed to fetch"), "partial")));
  assert.equal(calls, 1, "a visible answer is never restarted");
  calls = 0;
  const controller = new AbortController();
  const stopped = collect(withAutoRetry(flaky(9), { delays: [1000], signal: controller.signal, onRetry: () => setTimeout(() => controller.abort(), 1) }));
  await assert.rejects(stopped, { name: "AbortError" });
  assert.equal(calls, 1, "stopping cancels the pending retry");
});
