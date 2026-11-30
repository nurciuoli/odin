import assert from "node:assert/strict";
import { test } from "node:test";
import { contentId, messageEntries, modelValue, permissionRequest, result, timestamp, tokenUsage, toolEntry } from "./map.ts";

const model = { providerID: "p", id: "m" };

test("small helpers", () => {
  assert.equal(timestamp(undefined), null);
  assert.equal(timestamp(0), "1970-01-01T00:00:00.000Z");
  assert.equal(modelValue(model), "p/m");
  assert.equal(contentId("msg", 2), "msg:2");
  assert.deepEqual(tokenUsage({ input: 1, output: 2, cache: { read: 3, write: 4 } } as never), { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 });
  const long = result("x".repeat(1_000_000), false);
  assert.equal(long.truncated, true);
  assert.equal(long.ok, false);
});

test("toolEntry has no result until the tool finishes and flags errors", () => {
  const base = { id: "t1", name: "read", time: { created: 0 } };
  const running = toolEntry({ ...base, state: { status: "streaming" } } as never);
  assert.equal(running.kind, "tool");
  assert.equal("result" in running, false);
  const done = toolEntry({ ...base, state: { status: "completed", input: { a: 1 }, content: [{ type: "text", text: "out" }, { type: "file", mime: "image/png" }] } } as never);
  assert.deepEqual((done as { result: unknown }).result, { text: "out\n[file: image/png]", ok: true, truncated: false });
  const failed = toolEntry({ ...base, state: { status: "error", input: {}, error: { message: "bad" }, content: [] } } as never);
  assert.deepEqual((failed as { result: unknown }).result, { text: "bad", ok: false, truncated: false });
});

test("messageEntries maps each message type", () => {
  const time = { created: 0 };
  const user = messageEntries({ type: "user", id: "u", time, text: "hi", files: [{ name: "a.txt", mime: "text/plain" }] } as never);
  assert.deepEqual(user[0], { at: "1970-01-01T00:00:00.000Z", parentToolUseId: null, kind: "user", id: "u", text: "hi", attachments: [{ name: "a.txt", mediaType: "text/plain" }] });
  const assistant = messageEntries({ type: "assistant", id: "a", time, model, content: [{ type: "reasoning", text: "t" }, { type: "text", text: "x" }] } as never);
  assert.deepEqual(assistant.map((e) => [e.kind, e.id]), [["thinking", "a:0"], ["assistant", "a:1"]]);
  assert.equal((assistant[1] as { model: string }).model, "p/m");
  const shell = messageEntries({ type: "shell", id: "s", time, command: "ls", status: "exited", exit: 1, output: { output: "o" } } as never);
  assert.equal((shell[0] as { result: { ok: boolean } }).result.ok, false);
  assert.deepEqual(messageEntries({ type: "idle", id: "i", time } as never), []);
  const compaction = messageEntries({ type: "compaction", id: "c", time, status: "failed", error: { message: "no" } } as never);
  assert.deepEqual([(compaction[0] as { level: string }).level, (compaction[0] as { text: string }).text], ["error", "Compaction failed: no"]);
  const synth = messageEntries({ type: "synthetic", id: "y", time, text: "t", metadata: { source: "subagent", agent: "ag" } } as never);
  assert.deepEqual([(synth[0] as { source: string }).source, (synth[0] as { from: string }).from], ["agent", "ag"]);
});

test("permissionRequest denies by default and offers always-allow only with saved patterns", () => {
  const plain = permissionRequest({ id: "p", action: "bash", resources: ["ls"] } as never, "s", "now");
  assert.equal(plain.canAlwaysAllow, false);
  assert.equal(plain.defaultToDeny, true);
  assert.equal(plain.title, "Allow bash?");
  const saved = permissionRequest({ id: "p", action: "bash", resources: [], save: ["ls *"], message: "ok?", source: { id: "tool1" } } as never, "s", "now");
  assert.equal(saved.canAlwaysAllow, true);
  assert.equal(saved.toolUseId, "tool1");
  assert.equal(saved.title, "ok?");
});
