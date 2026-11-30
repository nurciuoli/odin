import assert from "node:assert/strict";
import { test } from "node:test";
import { acpMcpServers, isCompactToolTitle, numberOf, optionFor, permissionOptions, scrubEnv, slashCommands, textField, textOf, toolResult } from "./shared.ts";

test("textOf flattens strings, arrays, text blocks, diffs and error shapes", () => {
  assert.equal(textOf("a"), "a");
  assert.equal(textOf(["a", { text: "b" }]), "ab");
  assert.equal(textOf({ type: "diff", path: "f.ts", oldText: "x", newText: "y" }), "f.ts\n---\nx\n+++\ny");
  assert.equal(textOf({ content: [{ text: "nested" }] }), "nested");
  assert.equal(textOf({ Error: "boom" }), "boom");
  assert.equal(textOf({ message: "hi" }), "hi");
  assert.equal(textOf(null), "");
  assert.equal(textOf(42), "");
});

test("toolResult truncates long output and flags it", () => {
  assert.deepEqual(toolResult("ok", true), { ok: true, text: "ok", truncated: false });
  const long = toolResult("x".repeat(1_000_000), false);
  assert.equal(long.ok, false);
  assert.equal(long.truncated, true);
  assert.ok(long.text.length < 1_000_000);
});

test("slashCommands keeps named commands and tags custom ones", () => {
  assert.deepEqual(slashCommands("nope"), []);
  assert.deepEqual(
    slashCommands([{ name: "init", description: "d", input: { hint: "h" } }, { name: "mine", _meta: { scope: "user" } }, { name: "" }, null]),
    [
      { name: "init", description: "d", argumentHint: "h", source: "builtin" },
      { name: "mine", description: "", argumentHint: "", source: "custom" },
    ],
  );
});

test("acpMcpServers maps stdio and http servers to wire lists", () => {
  assert.deepEqual(acpMcpServers(undefined), []);
  assert.deepEqual(
    acpMcpServers({
      local: { type: "stdio", command: "node", args: ["x"], env: { A: "1" } },
      remote: { type: "http", url: "https://e.test", headers: { H: "v" } },
    } as never),
    [
      { name: "local", command: "node", args: ["x"], env: [{ name: "A", value: "1" }] },
      { type: "http", name: "remote", url: "https://e.test", headers: [{ name: "H", value: "v" }] },
    ],
  );
});

test("permissionOptions and optionFor never broaden a once approval", () => {
  const options = permissionOptions([{ optionId: "a", kind: "allow_once" }, { optionId: "b", kind: "reject_once" }, { kind: "x" }, { optionId: "c" }]);
  assert.deepEqual(options, [{ optionId: "a", kind: "allow_once" }, { optionId: "b", kind: "reject_once" }, { optionId: "c", kind: "" }]);
  assert.equal(optionFor(options, "allow", "once"), "a");
  assert.equal(optionFor(options, "deny", "once"), "b");
  assert.equal(optionFor(options, "allow", "session"), "a");
  assert.equal(optionFor([{ optionId: "b", kind: "reject_once" }], "allow", "once"), null);
  assert.equal(optionFor(options.slice(1), "allow", "session"), null);
  assert.deepEqual(permissionOptions("x"), []);
});

test("small field helpers", () => {
  assert.equal(numberOf(3), 3);
  assert.equal(numberOf(NaN), 0);
  assert.equal(numberOf("3"), 0);
  assert.equal(textField("  hi "), "hi");
  assert.equal(textField(1), "");
  assert.equal(isCompactToolTitle("Read"), true);
  assert.equal(isCompactToolTitle(""), false);
  assert.equal(isCompactToolTitle("Execute `npm test`"), false);
  assert.equal(isCompactToolTitle("a\nb"), false);
  assert.equal(isCompactToolTitle("x".repeat(33)), false);
});

test("scrubEnv drops Odin's own tokens and keeps the rest", () => {
  const env = scrubEnv({ GITHUB_TOKEN: "a", GH_TOKEN: "b", ODIN_INGEST_TOKEN: "c", PATH: "/bin" });
  assert.deepEqual(env, { PATH: "/bin" });
});
