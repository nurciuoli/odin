import assert from "node:assert/strict";
import { test } from "node:test";
import { addSettings, deepEqual, formatJson, fragmentSize, mcpEntry, parseJsonObject, presentSettings, removeMcpEntry, removeSettings, setMcpEntry } from "./merge.ts";

test("deepEqual ignores key order", () => {
  assert.equal(deepEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }), true);
  assert.equal(deepEqual({ a: 1 }, { a: 2 }), false);
  assert.equal(deepEqual([1], [1, 2]), false);
  assert.equal(deepEqual({ a: 1 }, { b: 1 }), false);
});

test("parseJsonObject handles missing, empty, invalid and non-object files", () => {
  assert.equal(parseJsonObject(null, ".mcp.json"), null);
  assert.deepEqual(parseJsonObject("  ", ".mcp.json"), {});
  assert.deepEqual(parseJsonObject('{"a":1}', ".mcp.json"), { a: 1 });
  assert.throws(() => parseJsonObject("{", ".mcp.json"), /\.mcp\.json is not valid JSON/);
  assert.throws(() => parseJsonObject("[]", ".mcp.json"), /must hold a JSON object/);
  assert.equal(formatJson({ a: 1 }), '{\n  "a": 1\n}\n');
});

test("MCP entries are set and removed without touching the rest or the input", () => {
  const doc = { other: true, mcpServers: { a: { url: "x" } } };
  const next = setMcpEntry(doc, "b", { url: "y" });
  assert.deepEqual(next, { other: true, mcpServers: { a: { url: "x" }, b: { url: "y" } } });
  assert.deepEqual(doc.mcpServers, { a: { url: "x" } });
  assert.deepEqual(mcpEntry(next, "b"), { url: "y" });
  assert.equal(mcpEntry(next, "zzz"), null);
  assert.equal(mcpEntry(null, "a"), null);
  assert.deepEqual(setMcpEntry(null, "a", { url: "x" }), { mcpServers: { a: { url: "x" } } });
  assert.deepEqual(removeMcpEntry(next, "a"), { other: true, mcpServers: { b: { url: "y" } } });
  assert.throws(() => mcpEntry({ mcpServers: [] }, "a"), /mcpServers must be an object/);
});

test("addSettings appends only what is missing and reports it", () => {
  const spec = { permissions: { allow: ["Bash(ls)", "Read"] }, hooks: { PreToolUse: [{ matcher: "Bash" }] } };
  const first = addSettings({ permissions: { allow: ["Read"] } }, spec);
  assert.deepEqual(first.doc, { permissions: { allow: ["Read", "Bash(ls)"] }, hooks: { PreToolUse: [{ matcher: "Bash" }] } });
  assert.deepEqual(first.added, { permissions: { allow: ["Bash(ls)"] }, hooks: { PreToolUse: [{ matcher: "Bash" }] } });
  const again = addSettings(first.doc, spec);
  assert.deepEqual(again.added, {});
  assert.deepEqual(again.doc, first.doc);
});

test("addSettings refuses a malformed settings file", () => {
  assert.throws(() => addSettings({ permissions: [] } as never, {}), /permissions must be an object/);
  assert.throws(() => addSettings({ permissions: { allow: "x" } }, {}), /permissions\.allow must be a list/);
  assert.throws(() => addSettings({ hooks: [] } as never, {}), /hooks must be an object/);
  assert.throws(() => addSettings({ hooks: { Stop: "x" } }, {}), /hooks\.Stop must be a list/);
});

test("removeSettings removes exactly the fragment and drops emptied containers", () => {
  const spec = { permissions: { allow: ["Bash(ls)"] }, hooks: { Stop: [{ a: 1 }] } };
  const { doc, added } = addSettings({ permissions: { deny: ["Edit"] } }, spec);
  const removed = removeSettings(doc, added);
  assert.equal(removed.changed, true);
  assert.deepEqual(removed.doc, { permissions: { deny: ["Edit"] } });
  assert.equal(removeSettings(removed.doc, added).changed, false);
});

test("presentSettings and fragmentSize report what is there", () => {
  const spec = { permissions: { allow: ["a", "b"], deny: ["c"] }, hooks: { Stop: [{ x: 1 }] } };
  const doc = { permissions: { allow: ["a"] }, hooks: { Stop: [{ x: 1 }] } };
  assert.deepEqual(presentSettings(doc, spec), { permissions: { allow: ["a"] }, hooks: { Stop: [{ x: 1 }] } });
  assert.deepEqual(presentSettings(null, spec), {});
  assert.equal(fragmentSize(spec), 4);
  assert.equal(fragmentSize({}), 0);
});
