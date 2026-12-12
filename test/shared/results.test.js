import assert from "node:assert/strict";
import test from "node:test";
import { structuredSuccess, truncate } from "../../lib/shared/mcp/results.js";

test("structuredSuccess keeps the text and attaches structured data", () => {
  const result = structuredSuccess("hello", { a: 1 });
  assert.deepEqual(result, { content: [{ type: "text", text: "hello" }], structuredContent: { a: 1 } });
  assert.equal(result.isError, undefined);
});

test("structuredSuccess truncates oversized text like success()", () => {
  const result = structuredSuccess("x".repeat(70_000), {});
  assert.equal(result.content[0].text, truncate("x".repeat(70_000)));
});
