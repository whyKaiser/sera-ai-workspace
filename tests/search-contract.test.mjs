import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("D1 searches avoid LIKE patterns with provider-specific length limits", async () => {
  const source = await readFile(new URL("../ai-worker/src/index.js", import.meta.url), "utf8");

  assert.doesNotMatch(source, /\bLIKE\s+\?/i);
  assert.match(source, /instr\(lower\(c\.title\), lower\(\?\)\) > 0/);
  assert.match(source, /instr\(lower\(u\.email\), lower\(\?\)\) > 0/);
});
