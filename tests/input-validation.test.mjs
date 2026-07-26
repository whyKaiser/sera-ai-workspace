import assert from "node:assert/strict";
import test from "node:test";

import { boundedInteger } from "../ai-worker/src/index.js";

test("boundedInteger rejects malformed values and clamps valid integers", () => {
  assert.equal(boundedInteger(null, 50, 1, 100), 50);
  assert.equal(boundedInteger("not-a-number", 50, 1, 100), 50);
  assert.equal(boundedInteger("12.5", 50, 1, 100), 50);
  assert.equal(boundedInteger("-4", 50, 1, 100), 1);
  assert.equal(boundedInteger("250", 50, 1, 100), 100);
  assert.equal(boundedInteger("25", 50, 1, 100), 25);
});
