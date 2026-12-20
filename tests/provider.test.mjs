import { build } from "esbuild";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const root = new URL("../", import.meta.url).pathname;
const out = join(await mkdtemp(join(tmpdir(), "nurikabe-test-")), "provider.mjs");
await build({
  entryPoints: [root + "src/lib/functions/ai-response.function.ts"],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "esm",
  plugins: [
    {
      name: "test-boundaries",
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(@\/lib|@tauri-apps\/api\/core|@tauri-apps\/plugin-http|tauri-plugin-keychain)$/,
          },
          (a) => ({ path: a.path, namespace: "test" }),
        );
        b.onLoad({ filter: /.*/, namespace: "test" }, (a) => ({
          contents:
            a.path === "@/lib"
              ? "export const getResponseSettings=()=>globalThis.testSettings??({});export const RESPONSE_LENGTHS=[];export const LANGUAGES=[];"
              : a.path.endsWith("/core")
                ? 'export const isTauri=()=>false; export class Channel{onmessage=()=>{}}; export const invoke=async(cmd,args)=>globalThis.testInvoke?globalThis.testInvoke(cmd,args):"test-key";'
                : a.path.endsWith("plugin-http")
                  ? "export const fetch=globalThis.fetch;"
                  : 'export const getItem=async()=>"test-key";',
        }));
      },
    },
  ],
});
const { fetchAIResponse } = await import(pathToFileURL(out));
async function request(handler, body) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const provider = {
    id: "test",
    curl: `curl ${url} -H 'Content-Type: application/json' -d '{"model":"{{MODEL}}","messages":[{"role":"user","content":"{{TEXT}}"}]}'`,
    responseContentPath: "choices[0].message.content",
    streaming: true,
  };
  try {
    await body((signal) =>
      fetchAIResponse({
        provider,
        selectedProvider: { provider: "test", variables: { model: "fixture" } },
        userMessage: "Test",
        signal,
      }),
    );
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}
const line = (text) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const collect = async (stream) => {
  let result = "";
  for await (const part of stream) result += part;
  return result;
};
test("streams chunks before request completion, including an unterminated final line", async () => {
  await request(
    (req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(line("first "));
      setTimeout(() => res.end(line("last") + "data: [DONE]"), 150);
    },
    async (stream) => {
      const it = stream()[Symbol.asyncIterator]();
      assert.equal((await it.next()).value, "first ");
      assert.equal(await collect({ [Symbol.asyncIterator]: () => it }), "last");
    },
  );
});
test("HTTP errors reject and produce no assistant answer", async () => {
  await request(
    (req, res) => {
      res.writeHead(401);
      res.end("Invalid key");
    },
    async (stream) => {
      let emitted = 0;
      await assert.rejects(async () => {
        for await (const x of stream()) {
          emitted += x.length;
        }
      }, /401/);
      assert.equal(emitted, 0);
    },
  );
});
test("provider errors after a partial response reject", async () => {
  await request(
    (req, res) => {
      res.writeHead(200);
      res.end(
        line("partial") + 'data: {"error":{"message":"quota exceeded"}}\n\n',
      );
    },
    async (stream) => {
      await assert.rejects(() => collect(stream()), /quota exceeded/);
    },
  );
});
test("cancel stops an in-flight response", async () => {
  await request(
    (req, res) => {
      res.writeHead(200);
      res.write(line("first"));
      const timer = setTimeout(() => res.end(line("late")), 1000);
      res.on("close", () => clearTimeout(timer));
    },
    async (stream) => {
      const abort = new AbortController();
      const it = stream(abort.signal)[Symbol.asyncIterator]();
      assert.equal((await it.next()).value, "first");
      abort.abort();
      await assert.rejects(() => it.next(), { name: "AbortError" });
    },
  );
});
test("empty and malformed streams fail clearly", async () => {
  for (const data of ["data: [DONE]\n\n", "data: {bad}\n\n"])
    await request(
      (req, res) => {
        res.writeHead(200);
        res.end(data);
      },
      async (stream) => {
        await assert.rejects(() => collect(stream()), /empty|malformed/);
      },
    );
});

test("expands trusted configuration without interpreting message or history placeholders", async () => {
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    assert.equal(req.headers.authorization, "Bearer synthetic-$&-{{MODEL}}");
    assert.equal(body.model, "fixture");
    assert.equal(body.messages[0].content, "Old {{API_KEY}} and $&");
    assert.equal(
      body.messages[1].content,
      "Literal {{API_KEY}} {{MODEL}} {{SYSTEM_PROMPT}} $& $$",
    );
    assert.ok(!raw.includes("synthetic-"));
    res.writeHead(200);
    res.end(line("safe") + "data: [DONE]\n\n");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const provider = {
    id: "test",
    curl: `curl ${url} -H 'Authorization: Bearer {{API_KEY}}' -d '{"model":"{{MODEL}}","messages":[{"role":"user","content":"{{TEXT}}"}]}'`,
    responseContentPath: "choices[0].message.content",
    streaming: true,
  };
  try {
    assert.equal(
      await collect(
        fetchAIResponse({
          provider,
          selectedProvider: {
            provider: "test",
            variables: { model: "fixture", api_key: "synthetic-$&-{{MODEL}}" },
          },
          history: [{ role: "user", content: "Old {{API_KEY}} and $&" }],
          userMessage: "Literal {{API_KEY}} {{MODEL}} {{SYSTEM_PROMPT}} $& $$",
        }),
      ),
      "safe",
    );
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test("a confirmed end completes without waiting for the server to close the connection", async () => {
  await request(
    (req, res) => {
      res.writeHead(200);
      res.write(line("finished") + "data: [DONE]\n\n");
    },
    async (stream) => {
      assert.equal(await collect(stream()), "finished");
    },
  );
});
test("request and body stalls time out through the actual fetch integration", async () => {
  globalThis.testSettings = {
    firstResponseSeconds: 0.025,
    idleSeconds: 0.025,
    requestSeconds: 0.2,
  };
  try {
    for (const phase of ["headers", "body"])
      await request(
        (req, res) => {
          if (phase === "body") {
            res.writeHead(200);
            res.write(line("partial"));
          }
        },
        async (stream) => {
          await assert.rejects(() => collect(stream()), /timed out/);
        },
      );
  } finally {
    delete globalThis.testSettings;
  }
});
test("cli providers stream channel text and surface cli errors", async () => {
  const provider = { id: "cli-claude", cli: "claude", curl: "", streaming: true };
  const run = (events) => {
    const calls = [];
    globalThis.testInvoke = async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "cli_complete") for (const e of events) { await new Promise((r) => setTimeout(r, 5)); args.onEvent.onmessage(e); }
    };
    return { calls, stream: fetchAIResponse({ provider, selectedProvider: { provider: "cli-claude", variables: { model: "haiku" } }, userMessage: "Hi", history: [{ role: "user", content: "Earlier" }, { role: "assistant", content: "Ok" }] }) };
  };
  try {
    const ok = run([{ kind: "text", text: "Rea" }, { kind: "text", text: "dy" }, { kind: "done" }]);
    assert.equal(await collect(ok.stream), "Ready");
    const req = ok.calls.find((c) => c.cmd === "cli_complete").args.request;
    assert.equal(req.cli, "claude"); assert.equal(req.model, "haiku");
    assert.match(req.prompt, /User: Earlier[\s\S]*Assistant: Ok[\s\S]*User: Hi$/);
    await assert.rejects(() => collect(run([{ kind: "error", message: "not signed in" }]).stream), /not signed in/);
  } finally { delete globalThis.testInvoke; }
});
