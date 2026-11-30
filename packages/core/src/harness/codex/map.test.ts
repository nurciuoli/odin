import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEX_MODES, policy, userImageAt, userInput } from "./map.ts";

test("policy maps each supported mode to an approval policy and sandbox", () => {
  assert.deepEqual(policy("bypassPermissions"), { approvalPolicy: "never", sandbox: "danger-full-access" });
  assert.deepEqual(policy("plan"), { approvalPolicy: "on-request", sandbox: "read-only" });
  assert.deepEqual(policy("default"), { approvalPolicy: "untrusted", sandbox: "workspace-write" });
  for (const mode of CODEX_MODES) assert.ok(policy(mode).sandbox);
  assert.throws(() => policy("nope" as never), /does not support permission mode/);
});

test("userInput sends images as data URLs and other attachments as text blocks", () => {
  const input = userInput({
    text: "hi",
    attachments: [
      { name: "a.png", mediaType: "image/png", data: "QUJD" },
      { name: "n.txt", mediaType: "text/plain", data: "body" },
    ],
  } as never);
  assert.deepEqual(input, [
    { type: "text", text: "hi" },
    { type: "image", url: "data:image/png;base64,QUJD" },
    { type: "text", text: '<attachment name="n.txt">\nbody\n</attachment>' },
  ]);
  assert.deepEqual(userInput({ text: "x" } as never), [{ type: "text", text: "x" }]);
});

test("userImageAt returns the image at the transcript index", () => {
  const item = { content: [{ type: "text" }, { type: "image", url: "data:image/PNG;base64,QUJD", name: "a.png" }, { type: "inputImage", data: "REVG" }, { type: "image" }] };
  assert.deepEqual(userImageAt(item, 0), { name: "a.png", mediaType: "image/png", data: "QUJD", encoding: "base64" });
  assert.deepEqual(userImageAt(item, 1), { name: "Image", mediaType: "image/png", data: "REVG", encoding: "base64" });
  assert.equal(userImageAt(item, 2), null);
  assert.equal(userImageAt(item, 9), null);
  assert.equal(userImageAt(item, -1), null);
  assert.equal(userImageAt({}, 0), null);
});
