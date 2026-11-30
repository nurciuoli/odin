import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeAttr, imageTag } from "./attachment-tag.ts";

test("imageTag escapes attribute values", () => {
  assert.equal(escapeAttr(`a&"<>`), "a&amp;&quot;&lt;&gt;");
  assert.equal(imageTag({ name: `x"y.png`, mediaType: "image/png" }), `<attachment name="x&quot;y.png" media-type="image/png" />`);
});
