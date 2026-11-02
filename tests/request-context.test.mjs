import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const result = await build({
  entryPoints: ["src/lib/functions/common.function.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { buildDynamicMessages } = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].text).toString("base64")
);
const template = [
  {
    role: "user",
    content: [
      { type: "text", text: "{{TEXT}}" },
      {
        type: "image_url",
        image_url: { url: "data:image/png;base64,{{IMAGE}}" },
      },
    ],
  },
];
const file = (id) => ({
  id,
  name: id + ".png",
  base64: id,
  type: "image/png",
  size: 1,
});
test("includes persisted screenshots on follow-ups without sending app metadata", () => {
  const result = buildDynamicMessages(
    template,
    [
      { role: "user", content: "First", attachedFiles: [file("image1")] },
      { role: "assistant", content: "Answer" },
    ],
    "Follow up",
  );
  assert.equal(
    result[0].content[1].image_url.url,
    "data:image/png;base64,image1",
  );
  assert.equal(result[1].content, "Answer");
  assert.equal(result[2].content[0].text, "Follow up");
  assert.ok(result.every((m) => !("attachedFiles" in m)));
});
test("bounds historical images and prioritizes current and recent attachments", () => {
  const history = Array.from({ length: 9 }, (_, i) => ({
    role: "user",
    content: String(i),
    attachedFiles: [file("image" + i)],
  }));
  const snapshot = JSON.stringify(history);
  const result = buildDynamicMessages(template, history, "Now", ["current"]);
  const images = result.flatMap((m) =>
    m.content.filter((p) => p.type === "image_url").map((p) => p.image_url.url),
  );
  assert.equal(images.length, 6);
  assert.ok(images[0].endsWith("image4"));
  assert.ok(images.at(-1).endsWith("current"));
  assert.equal(JSON.stringify(history), snapshot);
});
test("retains JPEG MIME types in provider-specific historical image blocks", () => {
  const claude = [
    {
      role: "user",
      content: [
        { type: "text", text: "{{TEXT}}" },
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/png",
            data: "{{IMAGE}}",
          },
        },
      ],
    },
  ];
  const result = buildDynamicMessages(
    claude,
    [
      {
        role: "user",
        content: "Photo",
        attachedFiles: [{ ...file("jpeg"), type: "image/jpeg" }],
      },
    ],
    "Follow up",
  );
  assert.equal(result[0].content[1].source.media_type, "image/jpeg");
  assert.equal(result[0].content[1].source.data, "jpeg");
});
test("literal image and text placeholders in multimodal user content stay literal", () => {
  const text = "Explain {{IMAGE}} {{TEXT}} {{API_KEY}} $& $$";
  const empty = buildDynamicMessages(template, [], text);
  assert.deepEqual(empty[0].content, [{ type: "text", text }]);
  const attached = buildDynamicMessages(template, [], text, ["png"]);
  assert.equal(attached[0].content[0].text, text);
  assert.equal(
    attached[0].content[1].image_url.url,
    "data:image/png;base64,png",
  );
});
