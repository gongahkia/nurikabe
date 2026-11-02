import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const result = await build({
  entryPoints: ["src/lib/storage/draft-recovery.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  plugins: [
    {
      name: "native-boundary",
      setup(b) {
        b.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({
          path: "native",
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents:
            "export const invoke=(...args)=>globalThis.fixtureInvoke(...args);",
        }));
      },
    },
  ],
});
const { writeRecovery, readRecovery } = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].text).toString("base64")
);
test("serializes rapid writes and final deletion; reads wait for the pending write", async () => {
  const calls = [];
  let release;
  globalThis.fixtureInvoke = async (cmd, args) => {
    calls.push([cmd, args.payload]);
    if (args.payload === "first") await new Promise((r) => (release = r));
    return cmd === "load_recovery_draft"
      ? { version: 1, payload: "last" }
      : undefined;
  };
  const first = writeRecovery("overlay", "first");
  const second = writeRecovery("overlay", "last");
  const deletion = writeRecovery("overlay", null);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  release();
  await Promise.all([first, second, deletion]);
  assert.deepEqual(
    calls.map((x) => x[0]),
    ["save_recovery_draft", "save_recovery_draft", "delete_recovery_draft"],
  );
  calls.length = 0;
  const pending = writeRecovery("overlay", "first");
  const read = readRecovery("overlay");
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  release();
  await pending;
  assert.equal((await read).payload, "last");
  assert.equal(calls.at(-1)[0], "load_recovery_draft");
});
test("a failed disk write rejects clearly without poisoning later saves or cleanup", async () => {
  let failed = false;
  const calls = [];
  globalThis.fixtureInvoke = async (cmd) => {
    calls.push(cmd);
    if (!failed) {
      failed = true;
      throw new Error("Disk full");
    }
  };
  const a = writeRecovery("audio", { audio: "first" });
  const b = writeRecovery("audio", { audio: "next" });
  await assert.rejects(() => a, /Disk full/);
  await b;
  await writeRecovery("audio", null);
  assert.equal(calls.length, 3);
});
